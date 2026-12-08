'use client';

/**
 * AI Analytics — the analysis run (plan item I2): one pass over a section of a video file that produces the
 * ball track, AI Track's skeleton and the shots. Used by the AI Analytics panel in the analysis page and by
 * the lab page (/lab/ball-tracker), so both always run the same code.
 *
 * SEPARATE FROM METRICS: it opens its OWN hidden <video> on the same file and keeps its results in its own
 * object. It never touches the analysis page's video, the Metrics skeleton, the baked AI Track or any pose
 * display (the protected analysis-mode / pose-provenance invariants are untouched).
 *
 * Per presented frame (requestVideoFrameCallback, exact media time):
 *  - ball candidates: lib/analytics/ball/motionDetect.ts (motion + colour + size; our own code);
 *  - skeleton (up to 30 per second of video): AI Track's pipeline — multi-person MediaPipe + the locked-player
 *    follow of lib/aiTrackLock.ts (the biggest person at the section start is the player), then AI Track's gap
 *    split + outlier repair + zero-lag smoothing (lib/trackSmoothing.ts).
 * The playback rate steps down (0.25x -> 0.15x -> 0.1x) when the device cannot keep up, so frames are not
 * skipped. Cancelable (AbortSignal).
 */
import { detectMovingBalls } from '@/lib/analytics/ball/motionDetect';
import { trackBall, type BallFrame, type BallTrackResult } from '@/lib/analytics/ball/track';
import { detectShots, type PoseSample, type Shot } from '@/lib/analytics/shots';
import { detectLockedPose, TRACK_QUALITY } from '@/lib/mediapipePose';
import { followStep, MAX_TRACK_POSES, poseBox, splitAtGaps, startFollow, TRACK_GAP_SPLIT_SEC, type Box, type FollowState } from '@/lib/aiTrackLock';
import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';

const DETECT_W = 640;
/** Slowest is 0.1x: Chromium refuses rates below 0.0625 (measured: 0.05 threw NotSupportedError and stalled the analysis). */
export const ANALYSIS_RATES = [0.25, 0.15, 0.1] as const;
const POSE_MAX_HZ = 30;

export interface AnalyticsResult {
  /** The section that was analysed (media seconds). */
  start: number;
  end: number;
  frames: BallFrame[];
  /** Smoothed skeleton samples (AI Track post-processing). */
  poses: PoseSample[];
  fps: number;
  /** Video size (all coordinates are video pixels). */
  w: number;
  h: number;
  ball: BallTrackResult;
  /** Ball-confirmed shots numbered 1..n; skeleton-only swings have n = 0. */
  shots: Shot[];
  ms: number;
  rate: number;
  cameraMoves: number;
  poseMs: number;
}

export interface AnalysisProgress { frac: number; rate: number; stage: string }

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export async function runAnalysis(
  src: string,
  section: { start?: number | null; end?: number | null },
  opts: { signal?: AbortSignal; onProgress?: (p: AnalysisProgress) => void } = {},
): Promise<AnalyticsResult> {
  const t0 = performance.now();
  const report = (p: AnalysisProgress) => opts.onProgress?.(p);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  try {
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
    if (typeof v.requestVideoFrameCallback !== 'function') throw new Error('This browser cannot read exact video frames (requestVideoFrameCallback).');
    const vw = v.videoWidth, vh = v.videoHeight;
    const scale = Math.min(1, DETECT_W / vw);
    const cw = Math.max(1, Math.round(vw * scale)), ch = Math.max(1, Math.round(vh * scale));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No 2D canvas available.');

    const secStart = Math.max(0, section.start ?? 0);
    const secEnd = Math.min(Number.isFinite(v.duration) ? v.duration : Infinity, section.end ?? Infinity);
    if (!(secEnd > secStart + 0.2)) throw new Error('The section is too short: set the end after the start.');
    report({ frac: 0, rate: ANALYSIS_RATES[0], stage: 'Loading the skeleton model…' });
    await new Promise<void>((res) => { v.onseeked = () => res(); v.currentTime = secStart; setTimeout(res, 3000); });
    await detectLockedPose(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, () => -1).catch(() => null);
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const frames: BallFrame[] = [];
    const rawPoses: PoseSample[] = [];
    const prev: Uint8ClampedArray[] = [];
    let follow: FollowState | null = null;
    let lastT = -1, lastPoseT = -Infinity, rateIdx = 0;
    let busyMs = 0, poseMsSum = 0, poseN = 0, cameraMoves = 0;
    const dts: number[] = [];
    v.playbackRate = ANALYSIS_RATES[rateIdx];
    report({ frac: 0, rate: ANALYSIS_RATES[0], stage: 'Analyzing' });

    await new Promise<void>((resolve, reject) => {
      let working = false;
      const onAbort = () => { v.pause(); resolve(); };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const cb = async (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (opts.signal?.aborted) return;
        if (meta.mediaTime >= secEnd) { v.pause(); resolve(); return; }
        if (!v.ended) v.requestVideoFrameCallback(cb);
        if (working || meta.mediaTime <= lastT + 1e-4) return;
        working = true;
        const s0 = performance.now();
        try {
          if (lastT >= 0) dts.push(meta.mediaTime - lastT);
          lastT = meta.mediaTime;
          ctx.drawImage(v, 0, 0, cw, ch);
          const rgba = ctx.getImageData(0, 0, cw, ch).data;
          let cands: BallFrame['candidates'] = [];
          if (prev.length === 2) {
            const r = detectMovingBalls(rgba, prev[1], prev[0], cw, ch);
            if (r.cameraMoved) cameraMoves++;
            cands = r.candidates.map((k) => ({ x: k.x / scale, y: k.y / scale, score: k.score }));
          }
          prev.push(rgba); if (prev.length > 2) prev.shift();
          frames.push({ t: meta.mediaTime, candidates: cands });
          if (meta.mediaTime - lastPoseT >= 1 / POSE_MAX_HZ - 1e-3) {
            const p0 = performance.now();
            const t = meta.mediaTime;
            const r = await detectLockedPose(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, (people) => {
              if (!follow) {
                // First sighting: the biggest person (nearest the camera) is the player being filmed.
                let best = -1, bestH = 0;
                people.forEach((k, i) => { const b = poseBox(k); if (b && b.y1 - b.y0 > bestH) { bestH = b.y1 - b.y0; best = i; } });
                if (best >= 0) {
                  const others = people.filter((_, j) => j !== best).map((k) => poseBox(k)).filter((b): b is Box => !!b);
                  follow = startFollow(poseBox(people[best])!, t, others);
                }
                return best;
              }
              const step = followStep(follow, people, t);
              follow = step.state;
              return step.index;
            }).catch(() => ({ pose: null }));
            poseMsSum += performance.now() - p0; poseN++;
            rawPoses.push({ t, kps: r.pose });
            lastPoseT = t;
          }
        } catch (e) {
          reject(e);
        } finally {
          busyMs = busyMs * 0.8 + (performance.now() - s0) * 0.2;
          // Keep up or slow down: the wall time between two video frames at this rate is (1/fps)/rate.
          const fpsEst = dts.length > 5 ? 1 / Math.max(1e-3, median(dts.slice(-30))) : 30;
          const budget = (1000 / fpsEst) / ANALYSIS_RATES[rateIdx];
          if (busyMs > 0.8 * budget && rateIdx < ANALYSIS_RATES.length - 1) {
            rateIdx++;
            try { v.playbackRate = ANALYSIS_RATES[rateIdx]; } catch { rateIdx--; }
          }
          const span = (Number.isFinite(secEnd) ? secEnd : v.duration) - secStart;
          if (span > 0) report({ frac: Math.min(1, (meta.mediaTime - secStart) / span), rate: ANALYSIS_RATES[rateIdx], stage: 'Analyzing' });
          working = false;
        }
      };
      v.onended = () => resolve();
      v.onerror = () => reject(new Error('Playback failed during analysis.'));
      v.requestVideoFrameCallback(cb);
      v.play().catch(reject);
    });
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (frames.length < 10) throw new Error('Too few video frames were read.');

    const diffs: number[] = [];
    for (let i = 1; i < frames.length; i++) diffs.push(frames[i].t - frames[i - 1].t);
    const fps = 1 / Math.max(1e-3, median(diffs));
    const ball = trackBall(frames, { fps, frameDiagPx: Math.hypot(vw, vh) });
    // AI Track's post-processing: split at gaps, then outlier repair + zero-lag smoothing per run.
    const seen: TrackSample[] = rawPoses.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! }));
    const poses: PoseSample[] = splitAtGaps(seen, TRACK_GAP_SPLIT_SEC).flatMap((run) => smoothBakedTrack(run));
    let k = 0;
    const shots = detectShots(poses, ball).map((sh) => ({ ...sh, n: sh.ballConfirmed ? ++k : 0 }));
    return {
      start: secStart, end: Number.isFinite(secEnd) ? secEnd : (frames[frames.length - 1]?.t ?? secStart),
      frames, poses, fps, w: vw, h: vh, ball, shots,
      ms: performance.now() - t0, rate: ANALYSIS_RATES[rateIdx], cameraMoves, poseMs: poseN ? poseMsSum / poseN : 0,
    };
  } finally {
    v.pause(); v.removeAttribute('src'); v.load();
  }
}
