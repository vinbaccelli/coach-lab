/**
 * AI Analytics: the skeleton read from the playing video, as a step of its own.
 *
 * For devices where AI Track read one frozen picture (KNOWN_ISSUES 116). It used to be read during the ball pass, which kept the
 * skeleton AND the ball model in memory at once: the iPhone closed the page there on 2026-12-30 ("Finding the ball and the
 * skeleton… 90%"). Same model, same crop around the player, same number of pictures a second and same smoothing as in runAnalysis.ts.
 */
import { detectLockedPoseInCrop, detectLockedPose, poseCropBox, TRACK_QUALITY, type PoseCropBox, type TrackQuality } from '@/lib/mediapipePose';
import { MAX_TRACK_POSES, splitAtGaps, TRACK_GAP_SPLIT_SEC } from '@/lib/aiTrackLock';
import { NO_PLAYER, pickPlayer, type PlayerPick } from '@/lib/analytics/followPlayer';
import { analysisRates, POSE_MAX_HZ, RESUME_TIMEOUT_MS, STALL_AT_END_MS, STALL_MS, STALLS_BEFORE_GIVING_UP } from '@/lib/analytics/runAnalysis';
import { carryOn } from '@/lib/analytics/checkpoints';
import type { PoseSample } from '@/lib/analytics/shots';
import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';

/** Pure: raw samples to the finished skeleton, as runAnalysis.ts does it. */
export function finishPlayedSkeleton(raw: readonly PoseSample[]): PoseSample[] {
  const seen: TrackSample[] = raw.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! }) as TrackSample);
  return splitAtGaps(seen, TRACK_GAP_SPLIT_SEC).flatMap((run) => smoothBakedTrack(run)) as PoseSample[];
}

export async function readPlaybackSkeleton(src: string, section: { start?: number | null; end?: number | null }, opts: {
  signal: AbortSignal; quality: TrackQuality; rate: number; player: { x: number; y: number } | null;
  onFrac?: (f: number) => void; saved?: PoseSample[]; onRead?: (list: PoseSample[]) => void;
}): Promise<PoseSample[]> {
  const v = document.createElement('video'), params = TRACK_QUALITY[opts.quality], raw: PoseSample[] = [], before = opts.saved ?? [];
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  let watchdog = 0;
  try {
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
    const start = Math.max(0, section.start ?? 0), end = Math.min(Number.isFinite(v.duration) ? v.duration : Infinity, section.end ?? Infinity), beforeEnd = before.length ? before[before.length - 1].t : -Infinity;
    await new Promise<void>((res) => { v.onseeked = () => res(); v.currentTime = Math.max(start, beforeEnd - 0.5); setTimeout(res, 3000); });
    await detectLockedPose(v, params, MAX_TRACK_POSES, () => -1).catch(() => null); // loads the model before the video plays
    if (opts.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    let player: PlayerPick = NO_PLAYER, box: PoseCropBox | null = null, boxT = -Infinity, last = -Infinity, busy = false, sent = 0, active = performance.now(), stalls = 0;
    let holdStill = true;
    // A resumed reading follows the same player: the first sighting is the one nearest to where they were.
    const kpsThen = before[before.length - 1]?.kps?.filter((k) => k.score >= 0.3) ?? [];
    const from = kpsThen.length ? { x: kpsThen.reduce((a, k) => a + k.x, 0) / kpsThen.length, y: kpsThen.reduce((a, k) => a + k.y, 0) / kpsThen.length } : opts.player;
    const send = () => { if (raw.length > sent) { opts.onRead?.(raw.slice(sent).filter((q) => q.t > beforeEnd + 1e-4)); sent = raw.length; } };
    v.playbackRate = analysisRates(opts.rate)[0];
    await new Promise<void>((resolve, reject) => {
      const done = () => { v.pause(); resolve(); };
      opts.signal.addEventListener('abort', done, { once: true });
      watchdog = window.setInterval(() => {
        if (busy || opts.signal.aborted) return;
        const idle = performance.now() - active;
        if ((v.ended || v.currentTime >= end - 0.15) && idle > STALL_AT_END_MS) { done(); return; }
        if (idle > STALL_MS) { stalls++; holdStill = false; active = performance.now(); if (stalls > STALLS_BEFORE_GIVING_UP) { done(); return; } void v.play().catch(() => { /* counted as another stall */ }); }
      }, 1000);
      const cb = async (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (opts.signal.aborted) return;
        active = performance.now();
        const t = meta.mediaTime;
        if (t >= end) { done(); return; }
        if (!v.ended) v.requestVideoFrameCallback(cb);
        if (busy || t <= last || t - last < 1 / POSE_MAX_HZ - 1e-3) return;
        busy = true; last = t;
        try {
          if (holdStill) v.pause();
          if (box && t - boxT > 0.5) box = null;
          const r = await detectLockedPoseInCrop(v, params, MAX_TRACK_POSES, (people) => { const pick = pickPlayer(player, people, t, from); player = pick.state; return pick.index; }, box).catch(() => ({ pose: null }));
          const next = poseCropBox(r.pose, v.videoWidth, v.videoHeight);
          if (next) { box = next; boxT = t; }
          raw.push({ t, kps: r.pose });
          if (raw.length - sent >= 24) send();
          if (end > start) opts.onFrac?.(Math.min(1, (t - start) / (end - start)));
          if (holdStill && !opts.signal.aborted && !v.ended) {
            const ok = await Promise.race([v.play().then(() => true, () => false), new Promise<boolean>((q) => window.setTimeout(() => q(false), RESUME_TIMEOUT_MS))]);
            if (!ok) holdStill = false;
          }
        } catch (e) { reject(e); } finally { busy = false; active = performance.now(); }
      };
      v.onended = done;
      v.onerror = () => reject(new Error('Playback failed during analysis.'));
      v.requestVideoFrameCallback(cb);
      v.play().catch(reject);
    });
    if (opts.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    send();
    return finishPlayedSkeleton(carryOn(before, raw));
  } finally {
    window.clearInterval(watchdog);
    v.pause(); v.removeAttribute('src'); v.load();
  }
}
