'use client';

/**
 * MediaPipe Pose Landmarker (33 landmarks, incl. real heel + toe) for the
 * NON-latency-critical paths:
 *   1. the frame-stepped Precision AI Track pass (full pose per frame)
 *   2. the one-shot AI Detect enrichment on a paused frame
 * The realtime skeleton stays on MoveNet (worker) — this module never runs
 * during live playback.
 *
 * One landmarker instance in IMAGE runningMode: the callers always operate on
 * a PAUSED, seeked frame, so IMAGE mode is correct and sidesteps VIDEO mode's
 * monotonic-timestamp requirement entirely.
 *
 * Output convention: MoveNet-compatible COCO-17 array (same indices/names all
 * existing consumers assume) + the four real foot keypoints APPENDED at
 * indices 17+ as named entries (left_heel, right_heel, left_foot_index,
 * right_foot_index). Consumers look feet up by name.
 *
 * Assets are self-hosted (no CDN a blocker could kill):
 *   /mediapipe-wasm/*  (copied from @mediapipe/tasks-vision)
 *   /models/pose_landmarker_full.task
 */

import { GRAPHICS_LOST, modelWorkersOn, openModelWorker, type ModelWorker } from '@/lib/modelWorkers/client';
import { unpackLandmarks } from '@/lib/modelWorkers/landmarks';
import { cropRect, shouldCrop, acceptCropPose, mapFromCrop, trackBox, type Box as CropBox, type Rect as CropRect } from './skeletonCrop';
export type PoseKeypoint = { x: number; y: number; score: number; name: string };

export interface FootPoints {
  left_heel?: { x: number; y: number; score: number };
  right_heel?: { x: number; y: number; score: number };
  left_foot_index?: { x: number; y: number; score: number };
  right_foot_index?: { x: number; y: number; score: number };
}

/** BlazePose/Tasks landmark index → COCO-17 slot (MoveNet order + names). */
const COCO_FROM_MEDIAPIPE: Array<{ mp: number; name: string }> = [
  { mp: 0, name: 'nose' },
  { mp: 2, name: 'left_eye' },
  { mp: 5, name: 'right_eye' },
  { mp: 7, name: 'left_ear' },
  { mp: 8, name: 'right_ear' },
  { mp: 11, name: 'left_shoulder' },
  { mp: 12, name: 'right_shoulder' },
  { mp: 13, name: 'left_elbow' },
  { mp: 14, name: 'right_elbow' },
  { mp: 15, name: 'left_wrist' },
  { mp: 16, name: 'right_wrist' },
  { mp: 23, name: 'left_hip' },
  { mp: 24, name: 'right_hip' },
  { mp: 25, name: 'left_knee' },
  { mp: 26, name: 'right_knee' },
  { mp: 27, name: 'left_ankle' },
  { mp: 28, name: 'right_ankle' },
];

const FOOT_FROM_MEDIAPIPE: Array<{ mp: number; name: keyof FootPoints }> = [
  { mp: 29, name: 'left_heel' },
  { mp: 30, name: 'right_heel' },
  { mp: 31, name: 'left_foot_index' },
  { mp: 32, name: 'right_foot_index' },
];

type PoseLandmarkerT = import('@mediapipe/tasks-vision').PoseLandmarker;
/** What the detections below need of a model: the one in the page answers at once, the one in a worker (phones) a moment later. */
type Answer = { landmarks: Array<Array<{ x: number; y: number; visibility?: number }>> };
type Picture = HTMLVideoElement | HTMLCanvasElement | ImageBitmap;
interface Detector { detect(picture: Picture): Answer | Promise<Answer>; close(): void; readonly dead?: boolean }

export type PoseModel = 'full' | 'heavy';

const MODEL_ASSET: Record<PoseModel, string> = {
  full: '/models/pose_landmarker_full.task',
  heavy: '/models/pose_landmarker_heavy.task',
};

/** Files a cold start has to download for this model (model + the SIMD wasm runtime): used to show real download progress. */
export function trackAssetUrls(model: PoseModel): string[] {
  return [MODEL_ASSET[model], '/mediapipe-wasm/vision_wasm_internal.wasm'];
}

// One cached landmarker per model. FULL (9.4MB) backs the live AI-Detect + the
// fast track tier; HEAVY (30MB) is lazily loaded only when the coach picks a
// more precise track speed.
const landmarkerPromises: Partial<Record<PoseModel, Promise<Detector | null>>> = {};

export function preloadFeetDetector(): void {
  if (typeof window === 'undefined') return;
  void getLandmarker('full');
}

/** Loads (or finds loaded) the IMAGE-mode full landmarker; false when it is unavailable. For the export's live skeleton. */
export async function warmFullLandmarker(): Promise<boolean> {
  return (await getLandmarker('full')) !== null;
}

/**
 * AI Analytics keeps the models' answers on the device (lib/analytics/checkpoints.ts), so a pass that was cut off runs again without
 * asking the model for what it already answered. Set for the length of one pass; null = every detection asks the model.
 */
export interface DetectBook { get(name: string): Answer['landmarks'] | undefined; put(name: string, answer: Answer['landmarks']): void }
let book: DetectBook | null = null;
export function setDetectBook(b: DetectBook | null): void { book = b; }
/** One detection. `what` names the picture (region, mirrored, how many people), so that with the video's time it is unique in a pass. */
async function ask(lm: Detector, picture: Picture, video: HTMLVideoElement, model: PoseModel, what: string): Promise<Answer> {
  const b = book, name = `${model}|${video.currentTime.toFixed(5)}|${what}`, kept = b?.get(name);
  if (kept) return { landmarks: kept };
  const got = await lm.detect(picture);
  b?.put(name, got.landmarks);
  return got;
}
const region = (r: { x: number; y: number; w: number; h: number }) => [r.x, r.y, r.w, r.h].map((q) => q.toFixed(3)).join(',');

// ── The AI Track models in a worker (phones; lib/modelWorkers/client.ts) ────
let worker: ModelWorker | null = null;
/** Set when a worker could not start or died: from then on the models run in the page, as before. */
let workerFailed = false;
let sendScratch: HTMLCanvasElement | null = null;

async function workerDetector(model: PoseModel, numPoses: number): Promise<Detector | null> {
  if (workerFailed || !modelWorkersOn()) return null;
  try {
    if (!worker || worker.dead) worker = openModelWorker('skeleton', () => new Worker(new URL('./modelWorkers/skeleton.worker.ts', import.meta.url)));
    const own = worker, key = `${model}/${numPoses}`;
    const delegate = await own.call<string>({ op: 'open', key, asset: MODEL_ASSET[model], numPoses });
    console.log(`[mediapipePose] ${key} runs in a worker (${delegate})`);
    return {
      get dead() { return own.dead; },
      close: () => own.close(),
      async detect(picture) {
        // The page's picture is copied before anything waits, so the video may move on.
        let from: HTMLCanvasElement | ImageBitmap;
        if (typeof HTMLVideoElement !== 'undefined' && picture instanceof HTMLVideoElement) {
          const c = (sendScratch ||= document.createElement('canvas'));
          if (c.width !== picture.videoWidth || c.height !== picture.videoHeight) { c.width = picture.videoWidth; c.height = picture.videoHeight; }
          c.getContext('2d')!.drawImage(picture, 0, 0, c.width, c.height);
          from = c;
        } else from = picture as HTMLCanvasElement | ImageBitmap;
        const copy = await createImageBitmap(from);
        const packed = await own.call<Float32Array>({ op: 'detect', key, picture: copy }, [copy])
          .catch((e: Error) => { if (e.message === GRAPHICS_LOST) void own.close(); throw e; }); // the next picture opens a new one
        return { landmarks: unpackLandmarks(packed) };
      },
    };
  } catch (e) {
    console.warn('[mediapipePose] the skeleton worker is not usable here, the page runs the model:', e);
    workerFailed = true;
    worker?.close(); worker = null;
    return null;
  }
}

/** A cached model whose worker died is forgotten: the next detection loads it again, in the page. */
async function alive(cache: Partial<Record<PoseModel, Promise<Detector | null>>>, model: PoseModel): Promise<void> {
  const d = await cache[model];
  if (d?.dead) { workerFailed = true; delete cache[model]; }
}

async function getLandmarker(model: PoseModel = 'full'): Promise<Detector | null> {
  if (landmarkerPromises[model]) await alive(landmarkerPromises, model);
  if (!landmarkerPromises[model]) {
    landmarkerPromises[model] = (async () => {
      const away = await workerDetector(model, 1);
      if (away) return away;
      try {
        const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
        const fileset = await FilesetResolver.forVisionTasks('/mediapipe-wasm');
        const make = (delegate: 'GPU' | 'CPU') =>
          PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_ASSET[model], delegate },
            runningMode: 'IMAGE',
            numPoses: 1,
          });
        try {
          return await make('GPU');
        } catch {
          return await make('CPU');
        }
      } catch (e) {
        console.warn(`[mediapipePose] Pose Landmarker (${model}) unavailable:`, e);
        return null;
      }
    })();
  }
  return landmarkerPromises[model]!;
}

/**
 * Close the AI Track models and free their memory; the next use loads them again. For AI Analytics after its skeleton pass
 * (phones). A model in a worker gives everything back (the worker ends); one in the page only a part. Call it between passes.
 */
export async function releaseTrackModels(): Promise<void> {
  const held: Array<Promise<Detector | null>> = [];
  for (const cache of [landmarkerPromises, multiLandmarkerPromises]) {
    for (const m of Object.keys(cache) as PoseModel[]) { const p = cache[m]; if (p) held.push(p); delete cache[m]; }
  }
  for (const p of held) { try { (await p)?.close(); } catch { /* already gone */ } }
  const w = worker;
  worker = null;
  await w?.close(); // done when its memory is given back
  if (sendScratch) { sendScratch.width = 0; sendScratch.height = 0; sendScratch = null; }
}

/** COCO-17 left/right slot pairs, for un-mirroring a flipped-frame detection. */
const LR_PAIRS: Array<[number, number]> = [
  [1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16],
];
const FOOT_SWAP: Record<string, string> = {
  left_heel: 'right_heel',
  right_heel: 'left_heel',
  left_foot_index: 'right_foot_index',
  right_foot_index: 'left_foot_index',
};

/**
 * Map a Tasks-Vision landmark list → our COCO-17 + feet array, in video pixels.
 * When `flip` is set the source image was horizontally mirrored, so x is
 * un-flipped and anatomical left/right are swapped back to real orientation.
 */
export function landmarksToKeypoints(
  pts: Array<{ x?: number; y?: number; visibility?: number }> | undefined,
  vw: number,
  vh: number,
  flip: boolean,
): PoseKeypoint[] | null {
  if (!pts || pts.length < 33) return null;
  const out: PoseKeypoint[] = COCO_FROM_MEDIAPIPE.map(({ mp, name }) => {
    const p = pts[mp];
    const x = (p?.x ?? 0) * vw;
    return { x: flip ? vw - x : x, y: (p?.y ?? 0) * vh, score: p ? (p.visibility ?? 0.5) : 0, name };
  });
  if (flip) {
    for (const [a, b] of LR_PAIRS) {
      const t = { x: out[a].x, y: out[a].y, score: out[a].score };
      out[a].x = out[b].x; out[a].y = out[b].y; out[a].score = out[b].score;
      out[b].x = t.x; out[b].y = t.y; out[b].score = t.score;
    }
  }
  // ALWAYS append all four foot landmarks, carrying their REAL visibility.
  //
  // This used to drop any foot below visibility 0.3, which made the appended set
  // variable-length AND — far worse — indistinguishable downstream from "this
  // pose has no feet at all". A consumer that found no foot fell through to the
  // shin-perpendicular ESTIMATE, which measured up to 121° wrong and collapsed to
  // a flat backward line. MediaPipe always returns all 33 landmarks; dropping
  // them here threw away the very information that says "the model did look at
  // the foot, and this is where it thinks it is".
  //
  // Consumers gate on `score` themselves (the draw path fades below 0.3 and
  // ignores below 0.1), so nothing starts trusting a weak landmark — they simply
  // stop mistaking a weak one for a missing one. Every pose from this module now
  // carries exactly 21 entries, which also makes the appended block positionally
  // stable frame to frame.
  for (const { mp, name } of FOOT_FROM_MEDIAPIPE) {
    const p = pts[mp];
    if (!p) continue;
    out.push({
      x: flip ? vw - (p.x ?? 0) * vw : (p.x ?? 0) * vw,
      y: (p.y ?? 0) * vh,
      score: p.visibility ?? 0,
      name: flip ? FOOT_SWAP[name] : name,
    });
  }
  // Reject junk detections: require a minimally-visible core body.
  const core = [5, 6, 11, 12].filter((i) => out[i].score >= 0.3).length;
  return core >= 2 ? out : null;
}

/**
 * Full 33-landmark detection on the CURRENT (paused) video frame, returned as
 * COCO-17 (MoveNet-compatible) + appended foot keypoints, in VIDEO PIXELS.
 * Returns null when the model is unavailable or no pose is found.
 */
export async function detectFullPoseOnFrame(video: HTMLVideoElement): Promise<PoseKeypoint[] | null> {
  if (!video || video.videoWidth < 16 || video.readyState < 2) return null;
  const lm = await getLandmarker('full');
  if (!lm) return null;
  try {
    return landmarksToKeypoints((await lm.detect(video))?.landmarks?.[0], video.videoWidth, video.videoHeight, false);
  } catch (e) {
    console.warn('[mediapipePose] detect failed:', e);
    return null;
  }
}

/**
 * Same detection, on an ALREADY-CAPTURED frame instead of the live video element.
 *
 * The Motion Layer batch works from bitmaps it has already seeked and captured,
 * and it must not seek again: the pose has to come from the very pixels that get
 * segmented, or the zone and the mask describe different moments. Tasks-vision's
 * `detect()` takes any ImageSource, so this is the same model, the same cached
 * landmarker and the same COCO-17 + named-feet output convention as
 * `detectFullPoseOnFrame` — only the input differs.
 *
 * `vw`/`vh` are the dimensions the returned pixels should be expressed in. Pass
 * the VIDEO-NATIVE size (not the bitmap's) when the bitmap is a scaled capture,
 * so the result lands in the same space every other consumer assumes.
 */
export async function detectFullPoseOnBitmap(
  src: ImageBitmap | HTMLCanvasElement,
  vw: number,
  vh: number,
): Promise<PoseKeypoint[] | null> {
  if (!src || vw < 16 || vh < 16) return null;
  const lm = await getLandmarker('full');
  if (!lm) return null;
  try {
    // Landmarks come back NORMALIZED, so the source's own pixel size never enters
    // the maths — scaling to vw/vh here is what puts them in video space.
    return landmarksToKeypoints(
      (await lm.detect(src as unknown as HTMLCanvasElement))?.landmarks?.[0], vw, vh, false,
    );
  } catch (e) {
    console.warn('[mediapipePose] bitmap detect failed:', e);
    return null;
  }
}

/**
 * ONE ATTEMPT of a pose detection on a bitmap, with an optional bigger model and
 * optional horizontal-flip test-time augmentation.
 *
 * WHY THIS EXISTS — AND WHY IT IS NOT A "RETRY".
 * `getLandmarker` runs in `runningMode: 'IMAGE'` and `lm.detect()` is a STATELESS
 * forward pass: identical pixels in ⇒ identical landmarks out, every time. So
 * calling `detectFullPoseOnBitmap` again on the same frame cannot produce a
 * different answer — there is no per-call randomness to re-roll. Recovering a
 * joint the default pass dropped therefore requires genuinely DIFFERENT
 * COMPUTATION, not another roll of the same dice.
 *
 * The two levers that change the computation are the ones `detectPosePrecise`
 * already uses for the Precision AI Track tiers, reused here for a single frame:
 *   - MODEL: 'heavy' sees detail 'full' misses, at a latency cost that is
 *     irrelevant for a one-frame, coach-initiated action.
 *   - FLIP: mirroring removes the model's own left/right bias, which is exactly
 *     the bias that drops a FAR (occluded) arm on a side-on stance. The mirror is
 *     undone by `landmarksToKeypoints(..., flip=true)`, which also swaps
 *     anatomical L/R back — reusing that here rather than re-deriving it is the
 *     whole reason this lives in this module.
 *
 * PURELY ADDITIVE: no existing caller, model choice, threshold or option is
 * changed by this function.
 */
export async function detectPoseAttemptOnBitmap(
  src: ImageBitmap | HTMLCanvasElement,
  vw: number,
  vh: number,
  opts: { model?: PoseModel; flip?: boolean } = {},
): Promise<PoseKeypoint[] | null> {
  if (!src || vw < 16 || vh < 16) return null;
  const want = opts.model ?? 'full';
  const lm = (await getLandmarker(want)) ?? (await getLandmarker('full'));
  if (!lm) return null;

  let input: ImageBitmap | HTMLCanvasElement = src;
  if (opts.flip) {
    // Mirror into a scratch canvas. Sized from the SOURCE, not from vw/vh: the
    // bitmap may be a scaled capture, and landmarks come back normalized so only
    // the aspect matters here.
    const sw = (src as ImageBitmap).width ?? vw;
    const sh = (src as ImageBitmap).height ?? vh;
    if (!flipScratch) flipScratch = document.createElement('canvas');
    if (flipScratch.width !== sw) flipScratch.width = sw;
    if (flipScratch.height !== sh) flipScratch.height = sh;
    const ctx = flipScratch.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(-1, 0, 0, 1, sw, 0);
    ctx.drawImage(src as CanvasImageSource, 0, 0, sw, sh);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    input = flipScratch;
  }

  try {
    return landmarksToKeypoints(
      (await lm.detect(input as unknown as HTMLCanvasElement))?.landmarks?.[0], vw, vh, !!opts.flip,
    );
  } catch (e) {
    console.warn('[mediapipePose] attempt detect failed:', e);
    return null;
  }
}

// ── Precision AI Track quality tiers ───────────────────────────────────────
// The coach picks a "tracking speed" (0.1×–0.5×). Slower = more precise, mapped
// to a bigger model + test-time augmentation + denser frame sampling. Sampling
// HIGH is safe: redundant samples on low-fps footage collapse in smoothing,
// while high-fps footage keeps every fast-motion frame.
export type TrackQuality = 'fast' | 'balanced' | 'max';
export interface TrackParams {
  model: PoseModel;
  tta: boolean;
  fps: number;
  speedLabel: string;
}
export const TRACK_QUALITY: Record<TrackQuality, TrackParams> = {
  fast:     { model: 'full',  tta: false, fps: 30, speedLabel: '0.5×' },
  balanced: { model: 'heavy', tta: false, fps: 45, speedLabel: '0.25×' },
  max:      { model: 'heavy', tta: true,  fps: 60, speedLabel: '0.1×' },
};

/** Warm the landmarker for a chosen quality (so the popup's Start is snappy). */
export function preloadTrackModel(quality: TrackQuality): void {
  if (typeof window === 'undefined') return;
  void getLandmarker(TRACK_QUALITY[quality].model);
}

let flipScratch: HTMLCanvasElement | null = null;
function drawFlipped(video: HTMLVideoElement): HTMLCanvasElement {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!flipScratch) flipScratch = document.createElement('canvas');
  if (flipScratch.width !== w) flipScratch.width = w;
  if (flipScratch.height !== h) flipScratch.height = h;
  const ctx = flipScratch.getContext('2d')!;
  ctx.setTransform(-1, 0, 0, 1, w, 0); // mirror horizontally
  ctx.drawImage(video, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return flipScratch;
}

/**
 * Precision detection on the current PAUSED frame for the bake pass. Uses the
 * tier's model, and — when `tta` is set — refines with a horizontally-flipped
 * pass (test-time augmentation) that removes per-frame bias. TTA only adjusts a
 * joint when the flipped estimate AGREES with the base (within 8% of frame
 * width); on disagreement the base wins, so augmentation can never drag a joint
 * off the athlete. Falls back to the FULL model if the tier model won't load.
 */
/**
 * Is the precision (MediaPipe) model usable on this device? For a pass that must not fall back to MoveNet just because the first
 * frame shows nobody the model can find (a small player far away: KNOWN_ISSUES 108).
 */
export async function precisionModelReady(params: TrackParams): Promise<boolean> {
  return !!((await getLandmarker(params.model)) ?? (await getLandmarker('full')));
}

export async function detectPosePrecise(
  video: HTMLVideoElement,
  params: TrackParams,
): Promise<PoseKeypoint[] | null> {
  if (!video || video.videoWidth < 16 || video.readyState < 2) return null;
  const lm = (await getLandmarker(params.model)) ?? (await getLandmarker('full'));
  if (!lm) return null;

  let base: PoseKeypoint[] | null;
  try {
    base = landmarksToKeypoints((await ask(lm, video, video, params.model, 'one'))?.landmarks?.[0], video.videoWidth, video.videoHeight, false);
  } catch {
    return null;
  }
  if (!base || !params.tta) return base;

  let flip: PoseKeypoint[] | null = null;
  try {
    flip = landmarksToKeypoints((await ask(lm, drawFlipped(video), video, params.model, 'one,mirrored'))?.landmarks?.[0], video.videoWidth, video.videoHeight, true);
  } catch {
    flip = null;
  }
  if (!flip) return base;

  const AGREE = video.videoWidth * 0.08;
  const byName = new Map(flip.map((k) => [k.name, k]));
  return base.map((ka) => {
    const kb = byName.get(ka.name);
    if (!kb) return ka;
    if (Math.hypot(ka.x - kb.x, ka.y - kb.y) > AGREE) return ka;
    const w = ka.score + kb.score;
    if (w <= 0) return ka;
    return {
      name: ka.name,
      x: (ka.x * ka.score + kb.x * kb.score) / w,
      y: (ka.y * ka.score + kb.y * kb.score) / w,
      score: Math.max(ka.score, kb.score),
    };
  });
}

// ── Crop-tracked single-player pass (lib/skeletonCrop.ts) ───────────────────
// For a SMALL tracked player, detect inside a crop around them (more pixels on
// the body; stays on the same person), falling back to the unchanged full-frame
// `detectPosePrecise` whenever the crop result fails its checks. Large players
// never leave the full-frame path. `detectPosePrecise` itself is untouched.
export interface CropTracker {
  box: CropBox | null;
  cropFrames: number;
  fullFrames: number;
  reacquires: number;
}
export const newCropTracker = (seed?: CropBox | null): CropTracker => ({ box: seed ?? null, cropFrames: 0, fullFrames: 0, reacquires: 0 });

let cropScratch: HTMLCanvasElement | null = null;
let cropFlipScratch: HTMLCanvasElement | null = null;
const CROP_MAX_SIDE = 640; // model input is 256 px; more than this is wasted pixels

function drawCrop(video: HTMLVideoElement, r: CropRect, flip: boolean): HTMLCanvasElement | null {
  const side = Math.max(16, Math.round(Math.min(r.w, CROP_MAX_SIDE)));
  const h = Math.max(16, Math.round(side * (r.h / r.w)));
  const target = flip ? (cropFlipScratch ||= document.createElement('canvas')) : (cropScratch ||= document.createElement('canvas'));
  if (target.width !== side) target.width = side;
  if (target.height !== h) target.height = h;
  const ctx = target.getContext('2d');
  if (!ctx) return null;
  if (flip) { ctx.setTransform(-1, 0, 0, 1, side, 0); }
  ctx.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, side, h);
  if (flip) ctx.setTransform(1, 0, 0, 1, 0, 0);
  return target;
}

async function detectInCrop(lm: Detector, video: HTMLVideoElement, r: CropRect, { tta, model }: TrackParams): Promise<PoseKeypoint[] | null> {
  let base: PoseKeypoint[] | null;
  try {
    const c = drawCrop(video, r, false);
    if (!c) return null;
    const k = landmarksToKeypoints((await ask(lm, c, video, model, region(r)))?.landmarks?.[0], r.w, r.h, false);
    base = k ? mapFromCrop(k, r) : null;
  } catch { return null; }
  if (!base || !tta) return base;
  let flip: PoseKeypoint[] | null = null;
  try {
    const c = drawCrop(video, r, true);
    const k = c ? landmarksToKeypoints((await ask(lm, c, video, model, `${region(r)},mirrored`))?.landmarks?.[0], r.w, r.h, true) : null;
    flip = k ? mapFromCrop(k, r) : null;
  } catch { flip = null; }
  if (!flip) return base;
  // Same agreeing-joints-only merge as detectPosePrecise; the agreement radius
  // scales with the crop (≈ 0.25 body heights) instead of the frame width.
  const AGREE = r.h * 0.12;
  const byName = new Map(flip.map((k) => [k.name, k]));
  return base.map((ka) => {
    const kb = byName.get(ka.name);
    if (!kb || Math.hypot(ka.x - kb.x, ka.y - kb.y) > AGREE) return ka;
    const w = ka.score + kb.score;
    if (w <= 0) return ka;
    return {
      name: ka.name,
      x: (ka.x * ka.score + kb.x * kb.score) / w,
      y: (ka.y * ka.score + kb.y * kb.score) / w,
      score: Math.max(ka.score, kb.score),
    };
  });
}

/**
 * Crop attempt ONLY: the accepted crop pose, or null (player large / unknown, or the result
 * failed its checks) — never a full-frame fallback, so the locked-player pass can fall back to
 * its own identity-safe multi-person path.
 */
export async function detectCropOnly(
  video: HTMLVideoElement,
  params: TrackParams,
  tracker: CropTracker,
): Promise<PoseKeypoint[] | null> {
  if (!video || video.videoWidth < 16 || video.readyState < 2) return null;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!shouldCrop(tracker.box, vh)) return null;
  const lm = (await getLandmarker(params.model)) ?? (await getLandmarker('full'));
  if (!lm) return null;
  const r = cropRect(tracker.box!, vw, vh);
  const pose = await detectInCrop(lm, video, r, params);
  if (pose && acceptCropPose(tracker.box!, pose, r, vw, vh)) {
    tracker.box = trackBox(pose) ?? tracker.box;
    tracker.cropFrames++;
    return pose;
  }
  tracker.reacquires++;
  return null;
}

export async function detectPosePreciseTracked(
  video: HTMLVideoElement,
  params: TrackParams,
  tracker: CropTracker,
): Promise<PoseKeypoint[] | null> {
  if (!video || video.videoWidth < 16 || video.readyState < 2) return null;
  const cropped = await detectCropOnly(video, params, tracker);
  if (cropped) return cropped;
  const full = await detectPosePrecise(video, params); // unchanged full-frame behaviour
  tracker.fullFrames++;
  const b = trackBox(full);
  if (b) tracker.box = b; // keep the last box (or the seed) through a miss so the next frame can crop
  return full;
}

// ── LOCKED-PLAYER path: a separate multi-person landmarker ──────────────────
//
// Used ONLY when the coach has locked a player (lib/aiTrackLock.ts). It asks
// for up to MAX_TRACK_POSES people per frame so the pass can follow the locked
// one instead of taking MediaPipe's single most salient person. A separate
// instance on purpose: the shared IMAGE landmarkers above (numPoses 1) back
// AI Track without a lock, AI Detect and the foot probe, and must stay exactly
// as they are.
const multiLandmarkerPromises: Partial<Record<PoseModel, Promise<Detector | null>>> = {};

async function getMultiLandmarker(model: PoseModel, numPoses: number): Promise<Detector | null> {
  if (multiLandmarkerPromises[model]) await alive(multiLandmarkerPromises, model);
  if (!multiLandmarkerPromises[model]) {
    multiLandmarkerPromises[model] = (async () => {
      const away = await workerDetector(model, numPoses);
      if (away) return away;
      try {
        const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
        const fileset = await FilesetResolver.forVisionTasks('/mediapipe-wasm');
        const make = (delegate: 'GPU' | 'CPU') =>
          PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_ASSET[model], delegate },
            runningMode: 'IMAGE',
            numPoses,
          });
        try {
          return await make('GPU');
        } catch {
          return await make('CPU');
        }
      } catch (e) {
        console.warn(`[mediapipePose] multi-person Pose Landmarker (${model}) unavailable:`, e);
        return null;
      }
    })();
  }
  return multiLandmarkerPromises[model]!;
}

/** Overlap of two poses' joint boxes (for pairing a flipped detection with its base). */
function kpBoxIou(a: PoseKeypoint[], b: PoseKeypoint[]): number {
  const box = (k: PoseKeypoint[]) => {
    const s = k.slice(0, 17).filter((p) => p.score >= 0.3);
    if (s.length < 4) return null;
    return {
      x0: Math.min(...s.map((p) => p.x)), x1: Math.max(...s.map((p) => p.x)),
      y0: Math.min(...s.map((p) => p.y)), y1: Math.max(...s.map((p) => p.y)),
    };
  };
  const p = box(a), q = box(b);
  if (!p || !q) return 0;
  const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0));
  const iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
  const area = (r: typeof p) => Math.max(1, r.x1 - r.x0) * Math.max(1, r.y1 - r.y0);
  return (ix * iy) / (area(p) + area(q) - ix * iy);
}

/**
 * Locked-player detection on the current PAUSED frame: every person found (up
 * to `maxPoses`), then `pick` chooses which one is the locked player (-1 =
 * none). With TTA the flipped pass is paired to the chosen person by overlap
 * and merged exactly as detectPosePrecise does (agreeing joints only).
 * `pose` is null when there is no frame, no model, or `pick` found nobody;
 * `available` is false only when the model could not be loaded.
 */
export async function detectLockedPose(
  video: HTMLVideoElement,
  params: TrackParams,
  maxPoses: number,
  pick: (candidates: PoseKeypoint[][]) => number,
): Promise<{ pose: PoseKeypoint[] | null; candidates: number; available: boolean }> {
  if (!video || video.videoWidth < 16 || video.readyState < 2) return { pose: null, candidates: 0, available: true };
  const lm = (await getMultiLandmarker(params.model, maxPoses)) ?? (await getMultiLandmarker('full', maxPoses));
  if (!lm) return { pose: null, candidates: 0, available: false };

  const vw = video.videoWidth, vh = video.videoHeight;
  let cands: PoseKeypoint[][];
  try {
    cands = ((await ask(lm, video, video, params.model, `up to ${maxPoses}`))?.landmarks ?? [])
      .map((l) => landmarksToKeypoints(l, vw, vh, false))
      .filter((k): k is PoseKeypoint[] => !!k);
  } catch {
    return { pose: null, candidates: 0, available: true };
  }
  const idx = cands.length ? pick(cands) : -1;
  if (idx < 0 || !cands[idx]) return { pose: null, candidates: cands.length, available: true };
  const base = cands[idx];
  if (!params.tta) return { pose: base, candidates: cands.length, available: true };

  let flip: PoseKeypoint[] | null = null;
  try {
    const flips = ((await ask(lm, drawFlipped(video), video, params.model, `up to ${maxPoses},mirrored`))?.landmarks ?? [])
      .map((l) => landmarksToKeypoints(l, vw, vh, true))
      .filter((k): k is PoseKeypoint[] => !!k);
    let bestIou = 0.3;
    for (const f of flips) {
      const v = kpBoxIou(base, f);
      if (v >= bestIou) { bestIou = v; flip = f; }
    }
  } catch {
    flip = null;
  }
  if (!flip) return { pose: base, candidates: cands.length, available: true };

  const AGREE = vw * 0.08;
  const byName = new Map(flip.map((k) => [k.name, k]));
  const merged = base.map((ka) => {
    const kb = byName.get(ka.name);
    if (!kb) return ka;
    if (Math.hypot(ka.x - kb.x, ka.y - kb.y) > AGREE) return ka;
    const w = ka.score + kb.score;
    if (w <= 0) return ka;
    return {
      name: ka.name,
      x: (ka.x * ka.score + kb.x * kb.score) / w,
      y: (ka.y * ka.score + kb.y * kb.score) / w,
      score: Math.max(ka.score, kb.score),
    };
  });
  return { pose: merged, candidates: cands.length, available: true };
}

// ── AI Analytics: the skeleton on a crop around the followed player ─────────
//
// Measured on a wide stadium shot (IMG_6664, player about 300 px tall in 1280x720): on the WHOLE picture the model found the
// player in 36 of 60 frames, and in several of those put every joint on the upper body (a skeleton squashed upward, ankles at
// the knees). On a square crop around the player (2.4x their shoulder-to-ankle height, scaled to 512 px) it found them in 56 of
// 60 (the 4 misses are before the first sighting) with the legs right (KNOWN_ISSUES 107). Used by AI Analytics only: AI Track,
// AI Detect and the live skeleton keep detectLockedPose / their own paths unchanged.

/** A square region of the video (video px): centre and side. */
export type PoseCropBox = { cx: number; cy: number; side: number };
const CROP_PX = 512;
let cropCanvas: HTMLCanvasElement | null = null;

/** The crop box for the next frame from a pose (null when the pose does not show shoulders and ankles well enough). */
export function poseCropBox(kps: readonly PoseKeypoint[] | null, vw: number, vh: number): PoseCropBox | null {
  if (!kps) return null;
  const k = (n: string) => kps.find((q) => q.name === n && q.score >= 0.3) ?? null;
  const sh = [k('left_shoulder'), k('right_shoulder')].filter((q): q is PoseKeypoint => !!q);
  const an = [k('left_ankle'), k('right_ankle')].filter((q): q is PoseKeypoint => !!q);
  if (!sh.length || !an.length) return null;
  const top = Math.min(...sh.map((q) => q.y)), bottom = Math.max(...an.map((q) => q.y));
  const height = bottom - top;
  if (!(height > 0.03 * vh)) return null;
  const pts = kps.slice(0, 17).filter((q) => q.score >= 0.3);
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const side = Math.min(Math.max(vw, vh), Math.max(0.15 * Math.min(vw, vh), 2.4 * height));
  return { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, side };
}

/**
 * detectLockedPose on a crop of the video around `box` (the followed player), falling back to the whole picture when the crop
 * shows nobody. Keypoints come back in video px, like detectLockedPose's.
 */
export async function detectLockedPoseInCrop(
  video: HTMLVideoElement,
  params: TrackParams,
  maxPoses: number,
  pick: (candidates: PoseKeypoint[][]) => number,
  box: PoseCropBox | null,
): Promise<{ pose: PoseKeypoint[] | null; candidates: number; available: boolean; cropped: boolean }> {
  if (!box || !video || video.videoWidth < 16 || video.readyState < 2) return { ...(await detectLockedPose(video, params, maxPoses, pick)), cropped: false };
  const lm = (await getMultiLandmarker(params.model, maxPoses)) ?? (await getMultiLandmarker('full', maxPoses));
  if (!lm) return { pose: null, candidates: 0, available: false, cropped: false };
  const vw = video.videoWidth, vh = video.videoHeight;
  const x0 = box.cx - box.side / 2, y0 = box.cy - box.side / 2;
  let cands: PoseKeypoint[][] = [];
  try {
    if (!cropCanvas) { cropCanvas = document.createElement('canvas'); cropCanvas.width = CROP_PX; cropCanvas.height = CROP_PX; }
    const g = cropCanvas.getContext('2d');
    if (!g) throw new Error('no 2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, CROP_PX, CROP_PX);
    // Only the part of the box inside the picture is copied (a source rectangle outside the video is not portable).
    const sx = Math.max(0, x0), sy = Math.max(0, y0), ex = Math.min(vw, x0 + box.side), ey = Math.min(vh, y0 + box.side);
    if (ex - sx < 8 || ey - sy < 8) throw new Error('box outside');
    const k = CROP_PX / box.side;
    g.drawImage(video, sx, sy, ex - sx, ey - sy, (sx - x0) * k, (sy - y0) * k, (ex - sx) * k, (ey - sy) * k);
    cands = ((await lm.detect(cropCanvas))?.landmarks ?? [])
      .map((l) => landmarksToKeypoints(l.map((p) => ({ x: (x0 + (p.x ?? 0) * box.side) / vw, y: (y0 + (p.y ?? 0) * box.side) / vh, visibility: p.visibility })), vw, vh, false))
      .filter((c): c is PoseKeypoint[] => !!c);
  } catch {
    cands = [];
  }
  if (!cands.length) return { ...(await detectLockedPose(video, params, maxPoses, pick)), cropped: false };
  const idx = pick(cands);
  if (idx < 0 || !cands[idx]) return { pose: null, candidates: cands.length, available: true, cropped: true };
  return { pose: cands[idx], candidates: cands.length, available: true, cropped: true };
}

// ── LIVE path: a SECOND landmarker, in VIDEO running mode ──────────────────
//
// Deliberately a separate instance from the IMAGE-mode ones above. Two reasons:
//   1. `setOptions({runningMode})` is an async graph rebuild — far too expensive
//      to flip per call, and AI Track/AI Detect interleave with live playback.
//   2. VIDEO mode is STATEFUL: it reuses the previous frame's region of interest
//      instead of re-running the person detector every frame. Measured on real
//      footage, that makes it 1.55x faster than IMAGE mode (28.8 ms vs 44.6 ms
//      per frame, FULL model, GPU delegate) — the whole reason live is viable.
// Sharing one instance between the two would destroy both properties.
//
// FULL model only. HEAVY measured 75.7 ms (p95 114 ms) and is not live-viable.

let liveLandmarker: PoseLandmarkerT | null = null;
let liveLandmarkerPromise: Promise<PoseLandmarkerT | null> | null = null;
let liveDelegateUsed: 'GPU' | 'CPU' | null = null;
/** Monotonic timestamp for detectForVideo — MediaPipe rejects non-increasing. */
let liveTimestamp = 0;

/** Which delegate the live landmarker actually got. 'CPU' is not live-viable. */
export function liveLandmarkerDelegate(): 'GPU' | 'CPU' | null {
  return liveDelegateUsed;
}

async function getLiveLandmarker(): Promise<PoseLandmarkerT | null> {
  if (!liveLandmarkerPromise) {
    liveLandmarkerPromise = (async () => {
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe-wasm');
      const make = (delegate: 'GPU' | 'CPU') =>
        PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_ASSET.full, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
        });
      let lm: PoseLandmarkerT;
      try {
        lm = await make('GPU');
        liveDelegateUsed = 'GPU';
      } catch {
        // CPU measured at 79.5 ms — returned anyway so the caller can see the
        // delegate and decide, rather than silently running an unusable path.
        lm = await make('CPU');
        liveDelegateUsed = 'CPU';
      }
      liveLandmarker = lm;
      console.log(`[mediapipePose] LIVE landmarker ready (VIDEO mode, full, ${liveDelegateUsed})`);
      return lm;
    })().catch((e) => {
      console.error('[mediapipePose] live landmarker init FAILED:', e);
      liveLandmarkerPromise = null;
      liveDelegateUsed = null;
      return null;
    });
  }
  return liveLandmarkerPromise;
}

/** Warm the live landmarker so the first toggled-on frame does not pay the load. */
export function preloadLiveLandmarker(): void {
  if (typeof window === 'undefined') return;
  void getLiveLandmarker();
}

/** Release the live landmarker (toggle off / unmount) — frees the GPU graph. */
export function disposeLiveLandmarker(): void {
  try { liveLandmarker?.close(); } catch { /* already closed */ }
  liveLandmarker = null;
  liveLandmarkerPromise = null;
  liveDelegateUsed = null;
  liveTimestamp = 0;
}

/**
 * One live detection on the CURRENT video frame, VIDEO running mode.
 *
 * Returns the COCO-17 + named-feet array and the wall-clock cost of the
 * inference, so the caller can enforce its own latency budget (Canvas treats a
 * >70 ms steady-state median as not-live-viable; poseWorker's own
 * THUNDER→LIGHTNING threshold is 55 ms — they are deliberately different models
 * with different budgets, so do not "reconcile" these two numbers).
 *
 * A returned `notReady` means the video had no decodable frame at this instant —
 * skip the tick. `null` means the landmarker itself is unavailable.
 */
export async function detectPoseLive(
  video: HTMLVideoElement,
): Promise<{ kps: PoseKeypoint[] | null; ms: number; delegate: 'GPU' | 'CPU' | null; notReady?: true } | null> {
  // NOT-READY IS NOT A FAILURE.
  //
  // This used to return `null` here, exactly as it does when the landmarker fails
  // to initialise — and the caller could only read `null` as "this device cannot
  // run the model", which latches the live model off for the session and tells the
  // coach their hardware is too slow. But `readyState < 2` is an ordinary,
  // transient state: it happens on every seek, on a buffering stall, on a source
  // swap and when returning to a throttled tab, and the live loop detects on
  // exactly those events. One scrub mid-session was enough to permanently disable
  // a perfectly capable device. A distinct `notReady` marker lets the caller skip
  // the tick, which is all this condition ever warranted.
  if (!video || video.videoWidth < 16 || video.readyState < 2) {
    return { kps: null, ms: 0, delegate: liveDelegateUsed, notReady: true };
  }
  const lm = await getLiveLandmarker();
  if (!lm) return null;
  // Strictly increasing, and never behind the clock.
  liveTimestamp = Math.max(liveTimestamp + 1, Math.round(performance.now()));
  const t0 = performance.now();
  try {
    const res = lm.detectForVideo(video, liveTimestamp);
    const kps = landmarksToKeypoints(res?.landmarks?.[0], video.videoWidth, video.videoHeight, false);
    return { kps, ms: performance.now() - t0, delegate: liveDelegateUsed };
  } catch (e) {
    console.warn('[mediapipePose] live detectForVideo failed:', e);
    return { kps: null, ms: performance.now() - t0, delegate: liveDelegateUsed };
  }
}

/** Foot landmarks only (video pixels) — thin wrapper over the full detection. */
export async function detectFeetOnFrame(video: HTMLVideoElement): Promise<FootPoints | null> {
  const kps = await detectFullPoseOnFrame(video);
  if (!kps) return null;
  const out: FootPoints = {};
  for (let i = 17; i < kps.length; i++) {
    const k = kps[i];
    if (k.name === 'left_heel' || k.name === 'right_heel' || k.name === 'left_foot_index' || k.name === 'right_foot_index') {
      out[k.name as keyof FootPoints] = { x: k.x, y: k.y, score: k.score };
    }
  }
  return out.left_foot_index || out.right_foot_index ? out : null;
}

/** Convert FootPoints into named keypoint entries for appending to a pose array. */
export function footPointsToKeypoints(fp: FootPoints): PoseKeypoint[] {
  const out: PoseKeypoint[] = [];
  for (const name of ['left_heel', 'right_heel', 'left_foot_index', 'right_foot_index'] as const) {
    const p = fp[name];
    if (p) out.push({ x: p.x, y: p.y, score: p.score, name });
  }
  return out;
}

/** Find an appended foot keypoint by name in a pose array (17 MoveNet + extras). */
export function findFootKeypoint(
  kps: Array<{ x: number; y: number; score: number; name?: string }> | null | undefined,
  name: 'left_heel' | 'right_heel' | 'left_foot_index' | 'right_foot_index',
  minScore = 0.3,
): { x: number; y: number; score: number } | null {
  if (!kps) return null;
  for (let i = 17; i < kps.length; i++) {
    const k = kps[i];
    if (k?.name === name && k.score >= minScore) return k;
  }
  return null;
}
