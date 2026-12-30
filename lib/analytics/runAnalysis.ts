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
import { CutDetector } from '@/lib/analytics/cuts';
import { MAX_TRACK_POSES, splitAtGaps, TRACK_GAP_SPLIT_SEC } from '@/lib/aiTrackLock';
import { NO_PLAYER, pickPlayer, type PlayerPick } from '@/lib/analytics/followPlayer';
import { detectionLag, DUPLICATE_FRAME_DIFF, evenFrameTimes, MAX_DETECTION_LAG, meanFrameDiff } from '@/lib/analytics/ball/frameSampling';
import { BackgroundBallFinder, detectMovingBalls, mergeCandidates, type MotionCandidate } from '@/lib/analytics/ball/motionDetect';
import { BrightBallFinder } from '@/lib/analytics/ball/brightBlob';
import { ColorBallFinder } from '@/lib/analytics/ball/colorBlob';
import { verifyCandidates } from '@/lib/analytics/ball/ballVerifier';
import { FarBallFinder } from '@/lib/analytics/ball/farBall';
import { giveHeat, HEAT_MAX_MS, heatRates, heatScale, type BallFinder } from '@/lib/analytics/ball/heatBall';
import { carryOn } from '@/lib/analytics/checkpoints';
import { openBallFinder } from '@/lib/analytics/ball/remoteHeatBall';
import { SMALL_MAX_W } from '@/lib/analytics/ball/smallBall';
import { trackBall, type BallFrame, type BallTrackResult } from '@/lib/analytics/ball/track';
import { ballTurnsOnly, sureBall } from '@/lib/analytics/ball/ballPieces';
import { detectShots, type PoseSample, type Shot } from '@/lib/analytics/shots';
import { detectLockedPose, detectLockedPoseInCrop, poseCropBox, TRACK_QUALITY, type PoseCropBox, type TrackQuality } from '@/lib/mediapipePose';

import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';
import { tryFeature } from '@/lib/tryFeature';
import { listen, WHY } from '@/lib/analytics/sound/readSound';
import { hearHits } from '@/lib/analytics/sound/hitSound';
import { groundClicks, heardLandings, notAtHits } from '@/lib/analytics/sound/heardLandings';
import type { Contact, Rally } from '@/lib/analytics/sound/joinHits';
import { joinSound } from '@/lib/analytics/sound/serves';

export const DETECT_W = 640;
/** Slowest is 0.1x: Chromium refuses rates below 0.0625 (measured: 0.05 threw NotSupportedError and stalled the analysis). */
export const ANALYSIS_RATES = [0.25, 0.15, 0.1] as const;
export const POSE_MAX_HZ = 30;
/** The reading speeds for a chosen one (0.1 / 0.25 / 0.5): the chosen speed first, then only slower ones if the device lags. */
export function analysisRates(chosen?: number): number[] {
  const out = [0.5, ...ANALYSIS_RATES].filter((r) => r <= (chosen ?? ANALYSIS_RATES[0]) + 1e-9);
  return out.length ? out : [ANALYSIS_RATES[ANALYSIS_RATES.length - 1]];
}
/** The bright-ball finder adds at most this many candidates per frame, scored lower than the others (the tracker's flight fit decides). */
const BRIGHT_PER_FRAME = 8;
/** Above 1: where the motion finders also find things, the bright candidates must not be crowded out (measured on the 960 fps clip: weight 0.7 gave 0% of the ball path, 1.2 gave 94%). */
const BRIGHT_WEIGHT = 1.2;
/**
 * The far-ball step (lib/analytics/ball/farBall.ts, our own model, 2026-12-21): on the full-resolution picture when the video is
 * wider than the detection picture. Its finds join the other finders' at this weight. Measured offline (docs/BALL_BASELINE E3).
 */
export const FAR_BALL_ON = true;
const FAR_WEIGHT = 0.8;
/**
 * Our own whole-picture detector (lib/analytics/ball/heatBall.ts, docs/BALL_BASELINE E6-E7). When the device can run it, its places
 * lead, the older finders only fill in where it saw nothing, and the far-ball step (which it replaces) is not run.
 */
export const HEAT_BALL_ON = true;
/**
 * The SOUND of the clip joined with the skeleton and the ball (lib/analytics/sound): better contact moments, strokes the pictures missed, the
 * other player's hits and the rallies. OFF: nothing is read and every result is exactly as before (to try it: /analysis?try=sound,
 * lib/tryFeature.ts). Measured: docs/SOUND_HITS_2026-12-24.md.
 */
export const SOUND_HITS_ON: boolean = false;
/** No frame for this long (and not inside a skeleton call) = playback has stalled: try to resume it. */
export const STALL_MS = 6000;
/** At the end of the section the last frame may never arrive: finish after this long without one. */
export const STALL_AT_END_MS = 1500;
export const STALLS_BEFORE_GIVING_UP = 3;
/** The resume after holding the video still must settle within this, or the video is no longer held still. */
export const RESUME_TIMEOUT_MS = 2000;
/** Carrying on after a cut-off reading: this much is read again before the new part, so the finders know the scene. */
const REREAD_S = 1.2;
/** The found balls go to the device this often. */
const KEEP_EVERY_MS = 4000;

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
  /** Where the video changes to another take (video seconds; lib/analytics/cuts.ts). The user's clicks and the follow never
   *  cross one. Missing in analyses made before 2026-12-16. */
  cuts?: number[];
  /** Ball-confirmed shots numbered 1..n; skeleton-only swings have n = 0. */
  shots: Shot[];
  ms: number;
  rate: number;
  cameraMoves: number;
  poseMs: number;
  /** The video stopped delivering frames on this device: `end` is where the analysis got to, not the section's end. */
  stoppedEarly: boolean;
  /** Our whole-picture ball detector's time per picture on this device (ms); null = it could not run or was too slow, the older
   *  finders were used. Missing in analyses made before 2026-12-22. */
  heatMs?: number | null;
  /** True when AI Track read a frozen picture (KNOWN_ISSUES 116) and the skeleton was taken in the ball pass instead. */
  skeletonFromPlayback?: boolean;
  /** Why the clip's sound could not be read, in plain words (SOUND_HITS_ON). */
  noSound?: string;
  /** Every racket contact of both players and the rallies, when the sound could be used (SOUND_HITS_ON). */
  contacts?: Contact[];
  rallies?: Rally[];
  /** The court picture by picture, for a camera held by hand (?try=court). Missing: the camera stands still, or nothing was found. */
  courtTrack?: import('@/lib/analytics/calibration/steadyCourt').CourtTrack;
  /** The court marks the added bounces (`placed`) belong to (lib/analytics/placeBounces.ts). */
  placedFor?: string;
}

export interface AnalysisProgress { frac: number; rate: number; stage: string }

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export async function runAnalysis(
  src: string,
  section: { start?: number | null; end?: number | null },
  opts: {
    signal?: AbortSignal; onProgress?: (p: AnalysisProgress) => void;
    /** The coach tapped the player to follow (video pixels); else the biggest person. */ player?: { x: number; y: number } | null;
    /** The speed the video is read at (the coach's choice, like AI Track's 0.1x / 0.25x / 0.5x); slower ones are taken if the device cannot keep up. */
    rate?: number;
    /**
     * The skeleton from AI Track (the frame-exact pass, KNOWN_ISSUES 108). Given: no skeleton is detected here, the poses are
     * AI Track's at every analysed frame. Not given: the old quick skeleton during the ball pass.
     */
    poseAt?: ((t: number) => Array<{ x: number; y: number; score: number; name: string }> | null) | null;
    /** The finished skeleton, already smoothed (lib/analytics/playbackSkeleton.ts). Given: none is detected here. */
    poses?: PoseSample[] | null;
    /** The ball found so far in an analysis that was cut off: the reading carries on after it. `done`: it was read to the end. */
    saved?: { frames: BallFrame[]; cuts: number[]; done: boolean };
    /** Newly read pictures, every few seconds and at the end, to keep on the device. */
    onRead?: (frames: BallFrame[], cuts: number[]) => void;
    /** The video was read to the end of the section: the ball step need not run again. */
    onReadAll?: () => void | Promise<unknown>;
    /** The skeleton model used when it is detected here (no poseAt). Default: fast. */
    skeletonQuality?: TrackQuality;
  } = {},
): Promise<AnalyticsResult> {
  const t0 = performance.now();
  const report = (p: AnalysisProgress) => opts.onProgress?.(p);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  let heat: BallFinder | null = null;
  try {
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
    if (typeof v.requestVideoFrameCallback !== 'function') throw new Error('This browser cannot read exact video frames (requestVideoFrameCallback).');
    const vw = v.videoWidth, vh = v.videoHeight;
    const scale = Math.min(1, DETECT_W / vw);
    const cw = Math.max(1, Math.round(vw * scale)), ch = Math.max(1, Math.round(vh * scale));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    // The slow-ball finder (motionDetect.ts BackgroundBallFinder): adds finds where the frame difference has none, for a
    // ball that drifts too slowly between nearby frames (slow motion, a ball high in the air at its peak).
    const slowFinder = new BackgroundBallFinder(cw, ch);
    // The bright-ball finder: a small WHITE ball in slow motion, which the two motion finders cannot see (KNOWN_ISSUES 093).
    const brightFinder = new BrightBallFinder(cw, ch);
    // The colour finder: a yellow-green ball by its colour, for a small ball the motion finders miss (KNOWN_ISSUES 105).
    const colorFinder = new ColorBallFinder(cw, ch);
    // Where the video changes to another take (a cut or a cross-fade): nothing the user marks is joined across one.
    const cutFinder = new CutDetector();
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No 2D canvas available.');
    // The far ball is 1-4 px at full resolution and gone at 640 wide: our far-ball model reads the full picture (up to 1280).
    const fscale = Math.min(1, SMALL_MAX_W / vw), fw = Math.round(vw * fscale), fh = Math.round(vh * fscale);
    const hscale = heatScale(vw, vh);
    const whole = opts.saved?.done === true, before = opts.saved?.frames ?? [], beforeEnd = before.length ? before[before.length - 1].t : -Infinity;
    heat = HEAT_BALL_ON && !whole ? await openBallFinder(Math.round(vw * hscale), Math.round(vh * hscale)) : null;
    let heatMs = Infinity;
    if (heat) {
      opts.signal?.addEventListener('abort', () => heat?.stop?.(), { once: true });
      report({ frac: 0, rate: analysisRates(opts.rate)[0], stage: 'Loading the ball model…' });
      heatMs = await heat.warmUp().catch(() => Infinity);
      if (heatMs > HEAT_MAX_MS) { await heat.dispose(); heat = null; } // too slow here: it would read too few pictures to follow the ball
    }
    const far = !heat && !whole && FAR_BALL_ON && fw > cw ? (() => {
      const fc = document.createElement('canvas'); fc.width = fw; fc.height = fh;
      const fctx = fc.getContext('2d', { willReadFrequently: true });
      return fctx ? { fctx, finder: new FarBallFinder(fw, fh) } : null;
    })() : null;

    const secStart = Math.max(0, section.start ?? 0);
    const secEnd = Math.min(Number.isFinite(v.duration) ? v.duration : Infinity, section.end ?? Infinity);
    if (!(secEnd > secStart + 0.2)) throw new Error('The section is too short: set the end after the start.');
    const RATES = heat ? heatRates(analysisRates(opts.rate), heatMs) : analysisRates(opts.rate);
    const external = opts.poses ? () => null : opts.poseAt ?? null;
    const poseParams = TRACK_QUALITY[opts.skeletonQuality ?? 'fast'];
    report({ frac: 0, rate: RATES[0], stage: external ? 'Loading the video…' : 'Loading the skeleton model…' });
    await new Promise<void>((res) => { v.onseeked = () => res(); v.currentTime = Math.max(secStart, beforeEnd - REREAD_S); setTimeout(res, 3000); });
    if (!external) await detectLockedPose(v, poseParams, MAX_TRACK_POSES, () => -1).catch(() => null);
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const frames: BallFrame[] = [];
    const rawPoses: PoseSample[] = [];
    const prev: Uint8ClampedArray[] = [];
    let player: PlayerPick = NO_PLAYER;
    // The skeleton runs on a crop around the followed player once found (mediapipePose.ts detectLockedPoseInCrop, KNOWN_ISSUES
    // 107); the box comes from the last good pose and is dropped after half a second without one.
    let cropBox: PoseCropBox | null = null, cropBoxT = -Infinity;
    let lastT = -1, lastPoseT = -Infinity, rateIdx = 0;
    let busyMs = 0, poseMsSum = 0, poseN = 0, cameraMoves = 0;
    const dts: number[] = [];
    v.playbackRate = RATES[rateIdx];
    report({ frac: 0, rate: RATES[0], stage: 'Analyzing' });

    // The analysis must always end. WebKit can refuse or delay the resume after the video was held still for the
    // skeleton, and then no further frame ever arrives (seen on an iPhone: stuck at 99-100%). So: the resume gets a
    // timeout (after which the video is no longer held still), and a watchdog notices when frames stop coming, tries to
    // resume, and finishes with what was read after a few failures.
    let lastActivity = performance.now();
    let poseRunning = false;
    let holdStill = true;
    let stoppedEarly = false;
    let over = false;
    let watchdog = 0;
    // What is new and settled goes to the device: an answer can still arrive for the last few pictures, so those wait.
    let kept = 0, keptAt = performance.now();
    const keep = (upTo: number) => {
      if (!opts.onRead) return;
      const list = frames.slice(kept, upTo).filter((f) => f.t > beforeEnd + 1e-4).map((f) => ({ t: f.t, candidates: f.candidates }));
      kept = Math.max(kept, upTo); keptAt = performance.now();
      if (list.length) opts.onRead(list, [...(opts.saved?.cuts ?? []).filter((c) => c <= beforeEnd), ...cutFinder.cuts.filter((c) => c > beforeEnd)]);
    };
    if (!whole) try {
    await new Promise<void>((resolve, reject) => {
      let working = false;
      let stalls = 0;
      watchdog = window.setInterval(() => {
        if (poseRunning || opts.signal?.aborted) return;
        const idle = performance.now() - lastActivity;
        if ((v.ended || v.currentTime >= secEnd - 0.15) && idle > STALL_AT_END_MS) { v.pause(); resolve(); return; }
        if (idle > STALL_MS) {
          stalls++; holdStill = false; lastActivity = performance.now();
          if (stalls > STALLS_BEFORE_GIVING_UP) { stoppedEarly = true; v.pause(); resolve(); return; }
          void v.play().catch(() => { /* counted as another stall if frames do not come */ });
        }
      }, 1000);
      const onAbort = () => { v.pause(); resolve(); };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const cb = async (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (opts.signal?.aborted) return;
        lastActivity = performance.now();
        // Never go on without the ball model and call that a result: what was read is saved, the next Analyze goes on from there.
        if (heat?.dead) { v.pause(); reject(new Error('This device stopped the ball step. What was found so far is saved: press Analyze to carry on.')); return; }
        if (meta.mediaTime >= secEnd) { v.pause(); resolve(); return; }
        if (!v.ended) v.requestVideoFrameCallback(cb);
        if (working || meta.mediaTime <= lastT + 1e-4) return;
        working = true;
        const s0 = performance.now();
        let workMs = -1;
        try {
          ctx.drawImage(v, 0, 0, cw, ch);
          const rgba = ctx.getImageData(0, 0, cw, ch).data;
          cutFinder.step(rgba, cw, ch, meta.mediaTime);
          // The same picture shown again (a 20 fps clip in a 60 fps container): not a new frame.
          if (prev.length && meanFrameDiff(rgba, prev[prev.length - 1]) < DUPLICATE_FRAME_DIFF) return;
          if (lastT >= 0) dts.push(meta.mediaTime - lastT);
          lastT = meta.mediaTime;
          let cands: BallFrame['candidates'] = [];
          // Compare pictures about 0.05 s apart, whatever the frame rate (slow ball motion needs a longer gap).
          const fpsNow = dts.length > 5 ? 1 / Math.max(1e-3, median(dts.slice(-30))) : 30;
          const lag = detectionLag(fpsNow);
          // Takes its copy of this picture now (before anything waits) and answers below.
          const seen = heat?.step(v, lag).catch(() => null) ?? null;
          const slow = slowFinder.step(rgba);
          const bright = brightFinder.step(rgba).candidates.slice(0, BRIGHT_PER_FRAME).map((c) => ({ ...c, score: c.score * BRIGHT_WEIGHT }));
          const colour = colorFinder.step(rgba).candidates.map((q) => ({ ...q, score: q.score * 1.1 }));
          if (prev.length >= 2 * lag) {
            const r = detectMovingBalls(rgba, prev[prev.length - lag], prev[prev.length - 2 * lag], cw, ch);
            if (r.cameraMoved) cameraMoves++;
            const moving = r.cameraMoved ? r.candidates : mergeCandidates(r.candidates, slow.candidates, 4);
            const found = mergeCandidates(mergeCandidates(moving, colour, 4, 14), bright, 4, 16);
            // Our own model re-scores every candidate (ball in play or not) and drops the hopeless ones (ballVerifier.ts).
            let checked: MotionCandidate[] = verifyCandidates(found, rgba, prev.length >= lag ? prev[prev.length - lag] : null, prev.length >= 2 * lag ? prev[prev.length - 2 * lag] : null, cw, ch);
            if (far) {
              far.fctx.drawImage(v, 0, 0, fw, fh);
              const full = far.fctx.getImageData(0, 0, fw, fh).data;
              // The followed player's body (last skeleton, video px) is left to the other finders: their clothes and racket are clutter here.
              const kps = rawPoses[rawPoses.length - 1]?.kps?.filter((k) => k.score >= 0.3) ?? [];
              const skip = kps.length >= 4 ? (() => {
                const xs = kps.map((k) => k.x * fscale), ys = kps.map((k) => k.y * fscale), pad = 0.2 * (Math.max(...ys) - Math.min(...ys));
                return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
              })() : null;
              const add = far.finder.step(full, lag, skip).map((q) => ({ x: (q.x / fscale) * scale, y: (q.y / fscale) * scale, score: q.score * FAR_WEIGHT, area: 1 }));
              checked = mergeCandidates(checked, add, 3, 40);
            }
            cands = checked.map((k) => ({ x: k.x / scale, y: k.y / scale, score: k.score }));
          }
          const places = await seen;
          if (over) return; // the section ended (or was cancelled) while the detector was answering
          prev.push(rgba); while (prev.length > 2 * MAX_DETECTION_LAG) prev.shift();
          frames.push({ t: meta.mediaTime, candidates: cands });
          // Every picture that reaches heat.step gets one place in `frames`, so counting back finds the picture the answer is for.
          if (places && heat) giveHeat(frames, places, heat.back(lag), hscale);
          if (performance.now() - keptAt > KEEP_EVERY_MS) keep(frames.length - 2 * MAX_DETECTION_LAG);
          workMs = performance.now() - s0; // the ball step alone: the skeleton holds the video still, so it costs no frames
          if (external) {
            // AI Track's frame-exact skeleton: read, never detected here (no pause, no model).
            const kps = external(meta.mediaTime);
            rawPoses.push({ t: meta.mediaTime, kps: kps ? kps.map((k) => ({ ...k })) : null });
          } else if (meta.mediaTime - lastPoseT >= 1 / POSE_MAX_HZ - 1e-3) {
            const p0 = performance.now();
            const t = meta.mediaTime;
            // The skeleton model blocks the page for 0.1-0.5 s. Frames that pass meanwhile are never seen (measured:
            // a 60 fps clip read at 20 fps, the ball jumping 3 frames between samples and the tracker losing it), so
            // the video is held still on this frame while the model runs, then resumed.
            poseRunning = true;
            if (holdStill) { try { v.pause(); } catch { /* keep playing */ } }
            if (cropBox && t - cropBoxT > 0.5) cropBox = null;
            const r = await detectLockedPoseInCrop(v, poseParams, MAX_TRACK_POSES, (people) => {
              // First sighting: the person the coach tapped, else the biggest person (nearest the camera); if the follow is
              // lost for a second the biggest person is taken again (lib/analytics/followPlayer.ts).
              const pick = pickPlayer(player, people, t, opts.player ?? null);
              player = pick.state;
              return pick.index;
            }, cropBox).catch(() => ({ pose: null }));
            const nextBox = poseCropBox(r.pose, vw, vh);
            if (nextBox) { cropBox = nextBox; cropBoxT = t; }
            if (holdStill && !opts.signal?.aborted && !v.ended) {
              const resumed = await Promise.race([
                v.play().then(() => true, () => false),
                new Promise<boolean>((r) => window.setTimeout(() => r(false), RESUME_TIMEOUT_MS)),
              ]);
              if (!resumed) holdStill = false; // this browser does not resume reliably: stop holding the video still
            }
            poseRunning = false;
            lastActivity = performance.now();
            poseMsSum += performance.now() - p0; poseN++;
            rawPoses.push({ t, kps: r.pose });
            lastPoseT = t;
          }
        } catch (e) {
          poseRunning = false;
          reject(e);
        } finally {
          busyMs = busyMs * 0.8 + (workMs >= 0 ? workMs : performance.now() - s0) * 0.2;
          // Keep up or slow down: the wall time between two video frames at this rate is (1/fps)/rate.
          const fpsEst = dts.length > 5 ? 1 / Math.max(1e-3, median(dts.slice(-30))) : 30;
          const budget = (1000 / fpsEst) / RATES[rateIdx];
          if (busyMs > 0.8 * budget && rateIdx < RATES.length - 1) {
            rateIdx++;
            try { v.playbackRate = RATES[rateIdx]; } catch { rateIdx--; }
          }
          const span = (Number.isFinite(secEnd) ? secEnd : v.duration) - secStart;
          if (span > 0) report({ frac: Math.min(1, (meta.mediaTime - secStart) / span), rate: RATES[rateIdx], stage: 'Analyzing' });
          working = false;
        }
      };
      v.onended = () => resolve();
      v.onerror = () => reject(new Error('Playback failed during analysis.'));
      v.requestVideoFrameCallback(cb);
      v.play().catch(reject);
    });
    } finally { over = true; window.clearInterval(watchdog); }
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    keep(frames.length);
    if (!whole && !stoppedEarly) await opts.onReadAll?.();
    if (before.length) {
      frames.splice(0, frames.length, ...carryOn(before, frames));
      if (external) rawPoses.splice(0, rawPoses.length, ...frames.map((f) => { const kps = external(f.t); return { t: f.t, kps: kps ? kps.map((k) => ({ ...k })) : null }; }));
    }
    const cuts = [...(opts.saved?.cuts ?? []).filter((c) => c <= beforeEnd), ...cutFinder.cuts.filter((c) => c > beforeEnd)];
    // Freed before the last steps: the ball model is done.
    const heatTook = heat ? Math.round(heatMs) : null;
    await heat?.dispose(); heat = null;
    if (frames.length < 10) throw new Error('Too few video frames were read.');

    // Pictures that are evenly spaced in truth (24 fps film at 60 Hz, repeats skipped above) get even times.
    const even = evenFrameTimes(frames.map((f) => f.t));
    frames.forEach((f, i) => { f.t = even[i]; });
    const diffs: number[] = [];
    for (let i = 1; i < frames.length; i++) diffs.push(frames[i].t - frames[i - 1].t);
    const fps = 1 / Math.max(1e-3, median(diffs));
    const tracked = ballTurnsOnly(trackBall(frames, { fps, frameDiagPx: Math.hypot(vw, vh) }), vw);
    // AI Track's post-processing: split at gaps, then outlier repair + zero-lag smoothing per run.
    const seen: TrackSample[] = rawPoses.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! }));
    // AI Track's poses are already repaired and smoothed (its own post-processing): used as they are.
    const poses: PoseSample[] = opts.poses ?? (external ? seen.map((p) => ({ t: p.t, kps: p.kps })) : splitAtGaps(seen, TRACK_GAP_SPLIT_SEC).flatMap((run) => smoothBakedTrack(run)));
    // Strokes are read from everything the tracker found; only what is surely the ball is shown (ballPieces.ts).
    let ball = sureBall(tracked, { fps, w: vw, h: vh, poses });
    let k = 0;
    let shots = detectShots(poses, tracked, { videoW: vw }).map((sh) => ({ ...sh, n: sh.ballConfirmed ? ++k : 0 }));
    let heard: { contacts: Contact[]; rallies: Rally[] } | null = null, noSound: string | null = null;
    if (SOUND_HITS_ON || tryFeature('sound') || tryFeature('players')) { // both players: the far player's hits are only in the sound
      report({ frac: 1, rate: RATES[rateIdx], stage: 'Listening for the hits…' });
      const sound = await listen(src, secStart, stoppedEarly ? lastT : secEnd, { signal: opts.signal });
      const clicks = 'why' in sound ? null : sound.clicks, soundFrom = 'why' in sound ? 0 : sound.start;
      if ('why' in sound) noSound = WHY[sound.why];
      if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const at = <T extends { t: number }>(q: T[]): T[] => q.map((c) => ({ ...c, t: c.t + soundFrom }));
      const ground = at(groundClicks(clicks ?? []));
      // Serves come from the skeleton, so they are also found without any sound.
      const { joined, shots: better } = joinSound({ clicks: clicks ? at(hearHits(clicks)) : null, shots, poses, ball: tracked, ground });
      shots = better;
      if (joined.delay !== null) {
        heard = joined;
        // The hits are known: the landings between them that the tracker could not tell from a racket.
        const more = heardLandings({ frames, events: ball.events, contacts: joined.contacts, clicks: ground, delay: joined.delay, diag: Math.hypot(vw, vh), poses });
        const events = [...notAtHits(ball.events, joined.contacts), ...more.map((e) => ({ kind: 'bounce' as const, t: e.t, x: e.x, y: e.y, angleDeg: 0, heard: e.sure }))].sort((p, q) => p.t - q.t);
        ball = { ...ball, events };
      }
    }
    return {
      start: secStart, end: stoppedEarly ? (frames[frames.length - 1]?.t ?? secStart) : Number.isFinite(secEnd) ? secEnd : (frames[frames.length - 1]?.t ?? secStart),
      frames, poses, fps, w: vw, h: vh, ball, shots,
      cuts,
      ms: performance.now() - t0, rate: RATES[rateIdx], cameraMoves, poseMs: poseN ? poseMsSum / poseN : 0, stoppedEarly, heatMs: heatTook,
      ...(heard ? { contacts: heard.contacts, rallies: heard.rallies } : {}),
      ...(noSound ? { noSound } : {}),
    };
  } finally {
    heat?.dispose();
    v.pause(); v.removeAttribute('src'); v.load();
  }
}
