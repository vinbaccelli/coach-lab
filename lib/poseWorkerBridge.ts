/**
 * PoseWorkerBridge — MoveNet SinglePose Lightning in a dedicated Web Worker (WASM).
 * One shared worker per tab session so the model is not reloaded each time skeleton toggles.
 * Falls back to main-thread WebGL only if the worker cannot start.
 */

import { OneEuroKeypointSmoother } from '@/lib/keypointSmooth';
import { poseDbg, poseDebugForcedModel } from '@/lib/tempDebugPose'; // TEMP-DEBUG-POSE

/** Init budget once the model is loaded and the worker is compiling its GPU graph. */
const WARMUP_TIMEOUT_MS = 180_000;

/**
 * A frame in flight longer than this is treated as failed (the watchdog).
 *
 * Nothing used to bound the single in-flight slot on this side: the worker's own
 * 2 s estimatePoses timeout cannot fire while WebGL blocks the worker thread, and
 * it never covered the frame capture. One hung call therefore froze the live
 * skeleton until it returned — an iPhone showed a frame in flight for 25.7 s
 * while every other frame was skipped as "busy" and the page ran at 60 fps.
 * Healthy inference is 30–100 ms; 2 s is far outside it.
 */
const INFLIGHT_WATCHDOG_MS = 2000;
/**
 * After the watchdog fires, a worker that still says nothing for this long is
 * replaced (terminated and restarted on LIGHTNING). Not shorter: a worker busy
 * compiling a model is alive, just blocked, and a replacement must compile too.
 * Paused while the worker reports a model switch in progress.
 */
const WORKER_DEAD_MS = 12_000;

/** Crop fraction used when the caller gives no explicit focus ratio. */
const DEFAULT_FOCUS_RATIO = 0.6;

export type PoseKeypoint = { x: number; y: number; score: number; name: string };
/**
 * Which frame a result belongs to: the video time when the frame was handed to
 * the detector, and when (performance.now()). A result can arrive after the
 * coach has scrubbed elsewhere; the caller uses this to refuse a pose that
 * belongs to a frame no longer on screen.
 */
export type PoseResultMeta = { videoTime: number; requestedAt: number; /** Only with `pictureTime` set: the media time of the picture sent, and the result before smoothing. */ pictureT?: number; raw?: PoseKeypoint[] };
type ResultCb = (keypoints: PoseKeypoint[] | null, meta?: PoseResultMeta) => void;

let globalWorker: Worker | null = null;
let globalWorkerReady = false;
let globalInitTimeout: ReturnType<typeof setTimeout> | null = null;
let activeBridge: PoseWorkerBridge | null = null;

function attachWorkerResultRouting() {
  if (!globalWorker) return;
  globalWorker.onmessage = (e: MessageEvent) => {
    const { data } = e;
    if (data?.type === 'result') {
      activeBridge?.handleWorkerMessage(e);
    } else if (data?.type === 'switch') {
      activeBridge?.handleSwitchSignal(data.phase === 'start');
    } else if (data?.type === 'error') {
      poseDbg.workerError(String(data.message)); // TEMP-DEBUG-POSE (ignored after ready)
    } else if (data?.type === 'dbg') {
      poseDbg.event(String(data.message)); // TEMP-DEBUG-POSE
    }
  };
}

/** @deprecated — bridge handles worker lifecycle internally */
export function warmupMoveNetWorker() {}

export function terminateGlobalPoseWorker() {
  if (globalInitTimeout) {
    clearTimeout(globalInitTimeout);
    globalInitTimeout = null;
  }
  if (globalWorker) {
    try {
      globalWorker.terminate();
    } catch {
      /* noop */
    }
    globalWorker = null;
  }
  globalWorkerReady = false;
}

export class PoseWorkerBridge {
  private worker: Worker | null = null;
  private mode: 'worker' | 'main-thread' | 'initializing' = 'initializing';
  private disposed = false;
  private inFlight = false;
  private pendingResendVideo: HTMLVideoElement | null = null;
  /** The media time of the picture `video` shows now (?try=live); null = not asked for. */
  pictureTime: ((video: HTMLVideoElement) => number) | null = null;
  private frameCount = 0;
  private _frameSkip: number;
  private resultCb: ResultCb | null = null;
  private readyCb: (() => void) | null = null;
  private statusCb: ((msg: string) => void) | null = null;
  // Speed-adaptive smoothing: steady at rest, near-zero lag on fast swings.
  private smoother = new OneEuroKeypointSmoother();

  private fallbackDetector: any = null;
  private idleId: number | null = null;
  private _focusPoint: { x: number; y: number } | null = null;
  /**
   * Crop size as a fraction of the frame, both axes. Sized by the caller from
   * the athlete's joint bounding box; the 0.6 default is the historical fixed
   * value and is what an omitted ratio resets to.
   */
  private _focusRatio = DEFAULT_FOCUS_RATIO;
  /** Id of the frame in flight, and whether it has actually reached the worker. */
  private inFlightId = 0;
  /** The video time and request time of the frame in flight. */
  private inFlightMeta: PoseResultMeta | undefined;
  private inFlightPosted = false;
  /** A frame the watchdog gave up on: its result, if it ever arrives, is stale. */
  private droppedId = -1;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private deadTimer: ReturnType<typeof setTimeout> | null = null;
  /** performance.now() when the current stall began; null while healthy. */
  private stallSince: number | null = null;
  /** The worker reported a model switch in progress (it is alive, just busy). */
  private workerSwitching = false;
  /** Start the next worker on LIGHTNING (set when a hung worker is replaced). */
  private forceLightning = false;
  private recreateStartedAt: number | null = null;
  /** Video-px per bitmap-px of the frame currently in flight (downscaled send). */
  private lastSentScale = 1;
  /** One retry with a fresh wasm-only worker before the main-thread fallback. */
  private triedWasmOnly = false;

  constructor(opts?: { frameSkip?: number; onStatus?: (msg: string) => void }) {
    this._frameSkip = opts?.frameSkip ?? 0;
    this.statusCb = opts?.onStatus ?? null;
    activeBridge = this;
    this.tryWorker();
  }

  onResult(cb: ResultCb) {
    this.resultCb = cb;
  }

  onReady(cb: () => void) {
    if (this.mode !== 'initializing') {
      cb();
    } else {
      this.readyCb = cb;
    }
  }

  sendFrame(video: HTMLVideoElement) {
    if (this.disposed) return;
    poseDbg.sendCall(); // TEMP-DEBUG-POSE
    if (this.mode === 'initializing') { poseDbg.skip('init'); return; } // TEMP-DEBUG-POSE
    if (video.readyState < 2 || video.videoWidth === 0) { poseDbg.skip('notReady'); return; } // TEMP-DEBUG-POSE

    this.frameCount++;
    if (this._frameSkip > 0 && this.frameCount % (this._frameSkip + 1) !== 0) { poseDbg.skip('frameSkip'); return; } // TEMP-DEBUG-POSE

    if (this.mode === 'worker') {
      if (this.inFlight) {
        poseDbg.skip('busy'); // TEMP-DEBUG-POSE
        this.pendingResendVideo = video;
        return;
      }
      this.sendToWorker(video);
    } else {
      if (this.inFlight) {
        poseDbg.skip('busy'); // TEMP-DEBUG-POSE
        this.pendingResendVideo = video;
        return;
      }
      this.sendToMainThread(video);
    }
  }

  set frameSkip(n: number) {
    this._frameSkip = Math.max(0, n);
  }

  get frameSkip() {
    return this._frameSkip;
  }

  get isReady() {
    return this.mode !== 'initializing';
  }

  /**
   * True while the live pose cannot be trusted to be current: the watchdog has
   * given up on a frame and the worker has not answered since. The canvas hides
   * the (stale) live skeleton while this holds.
   */
  get stalled() {
    return this.stallSince !== null;
  }

  resetSmoothing() {
    this.smoother.reset();
  }

  /**
   * Clear transient in-flight/pending state. Called when the skeleton is
   * re-enabled and an existing bridge is reused, so a frame left in-flight by a
   * previous disable can never permanently block new sends. Safe on a healthy
   * bridge — the worker processes sequentially and clears inFlight per result.
   */
  resume() {
    this.inFlight = false;
    this.pendingResendVideo = null;
    this.clearWatchdog();
    // Re-claim worker-result routing. A single shared worker delivers results
    // only to the last-active bridge (set in the constructor). A reused bridge
    // (skeleton re-enabled without reconstruction) must re-assert itself, or its
    // results would be routed to another bridge — or nowhere — and the skeleton
    // would never come back. Root cause of the repeated-toggle desync.
    if (!this.disposed) {
      activeBridge = this;
      if (this.mode === 'worker') attachWorkerResultRouting();
    }
  }

  setFocusPoint(pt: { x: number; y: number } | null, ratio?: number) {
    this._focusPoint = pt;
    // An omitted ratio means "no opinion" — reset rather than keep a stale one
    // from a previous subject, which would crop the next one to the wrong size.
    this._focusRatio = ratio === undefined
      ? DEFAULT_FOCUS_RATIO
      : Math.min(1, Math.max(0.2, ratio));
  }


  dispose() {
    this.disposed = true;
    if (activeBridge === this) activeBridge = null;

    if (this.worker && this.worker !== globalWorker) {
      try {
        this.worker.terminate();
      } catch {
        /* noop */
      }
    }
    this.worker = null;

    if (this.idleId != null) {
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(this.idleId);
      this.idleId = null;
    }
    if (this.mode === 'main-thread') {
      import('@/lib/sharedPoseDetector').then((m) => m.releasePoseDetector()).catch(() => {});
    }
    this.resultCb = null;
    this.pendingResendVideo = null;
    this.inFlight = false;
    this.clearWatchdog();
  }

  /** Called from module worker router */
  handleWorkerMessage(e: MessageEvent) {
    if (this.disposed) return;
    const { data } = e;
    if (data.type === 'result') {
      this.clearWatchdog();
      this.inFlight = false;
      if (this.stallSince !== null) {
        poseDbg.event(`stall end ${Math.round(performance.now() - this.stallSince)}ms`); // TEMP-DEBUG-POSE
        this.stallSince = null;
      }
      if (data.frameId === this.droppedId) {
        // The worker is alive again, but this pose belongs to a frame seconds
        // behind the video: never display it. Just restart the flow.
        this.droppedId = -1;
        poseDbg.event(`late result for dropped frame ${data.frameId} discarded`); // TEMP-DEBUG-POSE
        const late = this.pendingResendVideo;
        this.pendingResendVideo = null;
        if (late && !this.disposed) queueMicrotask(() => { if (!this.disposed) this.sendFrame(late); });
        return;
      }
      poseDbg.result(!!data.keypoints, data.inferMs); // TEMP-DEBUG-POSE
      if (data.model) poseDbg.set('model', String(data.model)); // TEMP-DEBUG-POSE
      if (data.backend) poseDbg.set('backend', String(data.backend)); // TEMP-DEBUG-POSE
      // Worker coords are in (possibly downscaled) bitmap space — map back to
      // video-native pixels before smoothing/consumption.
      let kps: PoseKeypoint[] | null = data.keypoints ?? null;
      if (kps && this.lastSentScale !== 1) {
        const f = this.lastSentScale;
        kps = kps.map((k) => ({ ...k, x: k.x * f, y: k.y * f }));
      }
      this.deliverKeypoints(kps, this.inFlightMeta);
      const v = this.pendingResendVideo;
      this.pendingResendVideo = null;
      if (v && !this.disposed) {
        queueMicrotask(() => {
          if (!this.disposed) this.sendFrame(v);
        });
      }
    }
  }

  /** The worker began (true) or finished (false) swapping its model. */
  handleSwitchSignal(start: boolean) {
    if (this.disposed) return;
    this.workerSwitching = start;
    if (start) {
      // Alive and busy: do not replace it for being slow to answer.
      if (this.deadTimer) { clearTimeout(this.deadTimer); this.deadTimer = null; }
    } else if (this.stallSince !== null && !this.deadTimer) {
      this.deadTimer = setTimeout(() => this.replaceWorker(), WORKER_DEAD_MS);
    }
  }

  private clearWatchdog() {
    if (this.watchdogTimer) { clearTimeout(this.watchdogTimer); this.watchdogTimer = null; }
    if (this.deadTimer) { clearTimeout(this.deadTimer); this.deadTimer = null; }
  }

  private armWatchdog(id: number) {
    if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
    this.watchdogTimer = setTimeout(() => this.onWatchdog(id), INFLIGHT_WATCHDOG_MS);
  }

  /**
   * A frame has been in flight for INFLIGHT_WATCHDOG_MS. Treat it as failed:
   * its result is dropped whenever it comes, the canvas hides the stale
   * skeleton, and the worker is asked to switch to LIGHTNING.
   *
   * If the frame never reached the worker (the capture itself hung), the slot is
   * simply freed. If it did, the slot stays taken: a blocked worker handed more
   * frames would only queue them behind the stuck one. It frees when the worker
   * answers, or the worker is replaced after WORKER_DEAD_MS of silence.
   */
  private onWatchdog(id: number) {
    this.watchdogTimer = null;
    if (this.disposed || !this.inFlight || this.inFlightId !== id) return;
    if (this.stallSince === null) {
      this.stallSince = performance.now();
      poseDbg.event('stall start'); // TEMP-DEBUG-POSE
    }
    poseDbg.event(`watchdog: frame ${id} > ${INFLIGHT_WATCHDOG_MS}ms, dropped`); // TEMP-DEBUG-POSE
    if (!this.inFlightPosted) {
      this.inFlight = false;
      return;
    }
    this.droppedId = id;
    try { this.worker?.postMessage({ type: 'degrade', reason: 'watchdog' }); } catch { /* noop */ }
    if (!this.workerSwitching && !this.deadTimer) {
      this.deadTimer = setTimeout(() => this.replaceWorker(), WORKER_DEAD_MS);
    }
  }

  /** The worker stayed silent after the watchdog: restart it on LIGHTNING. */
  private replaceWorker() {
    this.deadTimer = null;
    if (this.disposed || this.mode !== 'worker') return;
    poseDbg.event('worker recreate start (lightning)'); // TEMP-DEBUG-POSE
    console.warn('[PoseWorkerBridge] Worker unresponsive after watchdog — restarting it on Lightning');
    this.recreateStartedAt = performance.now();
    this.forceLightning = true;
    this.inFlight = false;
    this.droppedId = -1;
    this.workerSwitching = false;
    this.mode = 'initializing';
    this.worker = null;
    terminateGlobalPoseWorker();
    this.tryWorker(this.triedWasmOnly);
  }

  /**
   * Failure ladder: a broken/hung GPU worker retries ONCE as a fresh wasm-only
   * worker (the configuration that works in every browser) before falling back
   * to main-thread WebGL.
   */
  private failOver() {
    if (this.disposed) return;
    terminateGlobalPoseWorker();
    if (!this.triedWasmOnly) {
      this.triedWasmOnly = true;
      this.statusCb?.('Retrying skeleton engine…');
      this.tryWorker(true);
    } else {
      this.initMainThread();
    }
  }

  private tryWorker(wasmOnly = false) {
    try {
      // Fast path: worker already loaded from a previous session
      if (globalWorker && globalWorkerReady) {
        this.statusCb?.('Skeleton ready');
        this.worker = globalWorker;
        this.mode = 'worker';
        poseDbg.set('mode', 'worker (reused)'); // TEMP-DEBUG-POSE
        attachWorkerResultRouting();
        this.readyCb?.();
        this.readyCb = null;
        return;
      }

      // Kill any stale worker that never finished loading
      if (globalWorker && !globalWorkerReady) {
        terminateGlobalPoseWorker();
      }

      this.statusCb?.('Downloading skeleton model…');

      const w = new Worker(new URL('./poseWorker.ts', import.meta.url));
      globalWorker = w;
      globalWorkerReady = false;

      // 30s timeout — model download can be slow on first load. Once the worker
      // reports 'warming' (model loaded, GPU shaders compiling) the budget
      // becomes WARMUP_TIMEOUT_MS: an iPhone measured 37 s for that step alone,
      // and failing over then would drop it to the slow WASM path.
      poseDbg.set('mode', wasmOnly ? 'initializing (wasm-only retry)' : 'initializing'); // TEMP-DEBUG-POSE
      const armInitTimeout = (ms: number) => {
        if (globalInitTimeout) clearTimeout(globalInitTimeout);
        globalInitTimeout = setTimeout(() => {
          poseDbg.event(`worker init timed out (${ms / 1000}s)`); // TEMP-DEBUG-POSE
          console.warn(`[PoseWorkerBridge] Worker timed out after ${ms / 1000}s — failing over`);
          this.statusCb?.('Worker timed out — using fallback…');
          this.failOver();
        }, ms);
      };
      armInitTimeout(30_000);

      w.onmessage = (e: MessageEvent) => {
        const { data } = e;
        if (data.type === 'ready') {
          if (globalInitTimeout) { clearTimeout(globalInitTimeout); globalInitTimeout = null; }
          globalWorkerReady = true;
          // Always notify the CURRENT active bridge (which may differ from `this`)
          const target = activeBridge ?? this;
          if (!target.disposed) {
            target.worker = globalWorker;
            target.mode = 'worker';
            poseDbg.set('mode', 'worker'); // TEMP-DEBUG-POSE
            if (data.backend) poseDbg.set('backend', String(data.backend)); // TEMP-DEBUG-POSE
            attachWorkerResultRouting();
            target.statusCb?.('Skeleton ready');
            target.readyCb?.();
            target.readyCb = null;
            if (target.recreateStartedAt !== null) {
              poseDbg.event(`worker recreate end ${Math.round(performance.now() - target.recreateStartedAt)}ms`); // TEMP-DEBUG-POSE
              target.recreateStartedAt = null;
            }
          }
          console.log('[PoseWorkerBridge] Worker ready');
        } else if (data.type === 'dbg') {
          poseDbg.event(String(data.message)); // TEMP-DEBUG-POSE (before ready)
        } else if (data.type === 'warming') {
          armInitTimeout(WARMUP_TIMEOUT_MS);
          poseDbg.event('warming up GPU'); // TEMP-DEBUG-POSE
        } else if (data.type === 'status') {
          const target = activeBridge ?? this;
          if (!target.disposed) target.statusCb?.(data.message);
        } else if (data.type === 'error') {
          if (globalInitTimeout) { clearTimeout(globalInitTimeout); globalInitTimeout = null; }
          poseDbg.workerError(String(data.message)); // TEMP-DEBUG-POSE
          console.error('[PoseWorkerBridge] Worker error:', data.message);
          this.statusCb?.('Skeleton engine hiccup — retrying…');
          this.failOver();
        }
      };

      w.onerror = () => {
        poseDbg.workerOnerror(); // TEMP-DEBUG-POSE
        if (globalInitTimeout) { clearTimeout(globalInitTimeout); globalInitTimeout = null; }
        console.warn('[PoseWorkerBridge] Worker onerror — failing over');
        this.statusCb?.('Skeleton engine hiccup — retrying…');
        this.failOver();
      };

      const forceModel = poseDebugForcedModel(); // TEMP-DEBUG-POSE
      if (forceModel) poseDbg.event(`forced model: ${forceModel}`); // TEMP-DEBUG-POSE
      w.postMessage({ type: 'init', wasmOnly, forceModel: this.forceLightning ? 'lightning' : forceModel });
    } catch {
      console.warn('[PoseWorkerBridge] Worker creation failed — falling back');
      this.initMainThread();
    }
  }

  private sendToWorker(video: HTMLVideoElement) {
    if (!this.worker || !globalWorkerReady) return;
    this.inFlight = true;
    const frameId = this.frameCount;
    this.inFlightMeta = { videoTime: video.currentTime, requestedAt: performance.now(), ...(this.pictureTime ? { pictureT: this.pictureTime(video) } : null) };
    this.inFlightId = frameId;
    this.inFlightPosted = false;
    this.armWatchdog(frameId);
    poseDbg.sent(); // TEMP-DEBUG-POSE
    const tBmp = performance.now(); // TEMP-DEBUG-POSE
    try {
      // The model's input is only 192–256px — shipping full-res frames wastes
      // capture, transfer, and tensor-conversion time (the dominant cost on
      // the WASM path). 512px keeps ample margin for the 0.6 focus crop.
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      // MoveNet resizes internally to 192 (Lightning) / 256 (Thunder). With the
      // 0.6 focus crop, a 384px send left the crop (~230px) BELOW Thunder's 256
      // input, so joints were undersampled. 512px keeps the crop (~307px) above
      // 256 so Thunder gets full detail → visibly tighter keypoints, while still
      // far cheaper than full-res on the WASM path.
      const TARGET = 512;
      const scale = vw > 0 ? Math.min(1, TARGET / Math.max(vw, vh)) : 1;
      const make: Promise<ImageBitmap> = scale < 1
        ? createImageBitmap(video, {
            resizeWidth: Math.max(1, Math.round(vw * scale)),
            resizeHeight: Math.max(1, Math.round(vh * scale)),
            resizeQuality: 'low',
          }).catch(() => createImageBitmap(video)) // older engines: no resize options
        : createImageBitmap(video);

      make
        .then((bmp) => {
          poseDbg.bitmap(performance.now() - tBmp); // TEMP-DEBUG-POSE
          if (this.disposed || !this.worker) {
            bmp.close();
            this.inFlight = false;
            return;
          }
          this.lastSentScale = bmp.width > 0 && vw > 0 ? vw / bmp.width : 1;
          this.worker.postMessage({ type: 'detect', bitmap: bmp, frameId, focusPoint: this._focusPoint, focusRatio: this._focusRatio }, [bmp]);
          this.inFlightPosted = true;
        })
        .catch(() => {
          poseDbg.bitmapFailed(); // TEMP-DEBUG-POSE
          this.inFlight = false;
        });
    } catch {
      this.inFlight = false;
    }
  }

  private async initMainThread() {
    this.statusCb?.('Loading pose model…');
    try {
      const { acquirePoseDetector } = await import('@/lib/sharedPoseDetector');
      const det = await acquirePoseDetector();
      if (this.disposed) return;
      this.fallbackDetector = det;
      this.mode = 'main-thread';
      poseDbg.set('mode', 'MAIN-THREAD fallback'); // TEMP-DEBUG-POSE
      poseDbg.set('backend', 'main-thread tfjs'); // TEMP-DEBUG-POSE
      if (process.env.NODE_ENV !== 'production') {
        console.log('[PoseWorkerBridge] Main-thread fallback active (WebGL)');
      }
      this.statusCb?.('Skeleton ready');
      this.readyCb?.();
      this.readyCb = null;
    } catch (err: any) {
      console.error('[PoseWorkerBridge] Main-thread init failed:', err);
      this.statusCb?.(`Skeleton load failed: ${err?.message}`);
    }
  }

  private sendToMainThread(video: HTMLVideoElement) {
    if (!this.fallbackDetector) return;
    this.inFlight = true;
    poseDbg.sent(); // TEMP-DEBUG-POSE
    const det = this.fallbackDetector;

    const run = async () => {
      // TEMP-DEBUG-DETECTORRACE — this fallback shares the SAME singleton
      // detector as Canvas.detectPoseAtTime. See lib/sharedPoseDetector.ts.
      const { markDetectStart, markDetectEnd } = await import('@/lib/sharedPoseDetector');
      markDetectStart('poseWorkerBridge main-thread fallback');
      try {
        const tInf = performance.now(); // TEMP-DEBUG-POSE
        const meta: PoseResultMeta = { videoTime: video.currentTime, requestedAt: performance.now(), ...(this.pictureTime ? { pictureT: this.pictureTime(video) } : null) };
        const poses = await det.estimatePoses(video, { flipHorizontal: false });
        const raw = poses?.[0]?.keypoints as PoseKeypoint[] | undefined;
        poseDbg.result(!!raw?.length, performance.now() - tInf); // TEMP-DEBUG-POSE
        this.deliverKeypoints(raw?.length ? raw : null, meta);
      } catch {
        this.deliverKeypoints(null);
      } finally {
        markDetectEnd();
        this.inFlight = false;
        const v = this.pendingResendVideo;
        this.pendingResendVideo = null;
        if (v && !this.disposed) {
          queueMicrotask(() => {
            if (!this.disposed) this.sendFrame(v);
          });
        }
      }
    };

    if (typeof requestIdleCallback === 'function') {
      this.idleId = requestIdleCallback(
        () => {
          this.idleId = null;
          void run();
        },
        { timeout: 32 },
      );
    } else {
      setTimeout(() => {
        void run();
      }, 0);
    }
  }

  private deliverKeypoints(raw: PoseKeypoint[] | null, meta?: PoseResultMeta) {
    if (!raw?.length) {
      this.resultCb?.(null, meta);
      return;
    }

    if (meta?.pictureT !== undefined) meta.raw = raw;
    const smoothed = this.smoother.apply(raw, performance.now());
    this.resultCb?.(smoothed as PoseKeypoint[], meta);
  }
}
