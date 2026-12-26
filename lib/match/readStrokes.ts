'use client';

/**
 * Match page — the quick reading of one point's pictures: forehand or backhand and where the player stood, for the player near the camera.
 *
 * The sound already says WHEN that player hit, so only a few pictures around each hit are looked at, instead of playing the whole point slowly
 * through the ball finders and the skeleton (lib/analytics/runAnalysis.ts). It says nothing about where the ball landed. Cancelable between
 * pictures. Its own hidden video on the same file; nothing on the page is touched.
 */
import { MAX_TRACK_POSES } from '@/lib/aiTrackLock';
import { NO_PLAYER, pickPlayer, type PlayerPick } from '@/lib/analytics/followPlayer';
import type { PoseSample } from '@/lib/analytics/shots';
import { detectLockedPose, detectLockedPoseInCrop, poseCropBox, TRACK_QUALITY, type PoseCropBox } from '@/lib/mediapipePose';

/** Pictures looked at, in seconds from the hit as heard (the sound comes about 35 ms late). Six gave no better answer than these three (39 of 39 strokes). */
export const LOOK_AT_S = [-0.1, -0.068, -0.035] as const;
/** The player has moved since the last hit: look in a wider box around where they were. */
const WIDER = 1.7;
const SEEK_MS = 4000, OPEN_MS = 15000;

const within = (ms: number, start: (done: () => void, fail: (e: Error) => void) => void, late: 'fail' | 'go on') => new Promise<void>((res, rej) => {
  const timer = window.setTimeout(() => (late === 'fail' ? rej(new Error('The video does not answer. Try again.')) : res()), ms);
  start(() => { window.clearTimeout(timer); res(); }, (e) => { window.clearTimeout(timer); rej(e); });
});
const stop = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); };

export interface PosesRead { poses: PoseSample[]; w: number; h: number; ms: number; /** Of it: moving the video, and the skeleton model. */ seekMs: number; modelMs: number }

export async function posesAtHits(src: string, hits: readonly number[], o: { signal?: AbortSignal; onProgress?: (share: number) => void } = {}): Promise<PosesRead> {
  const t0 = performance.now(), v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  let seekMs = 0, modelMs = 0;
  try {
    await within(OPEN_MS, (done, fail) => { v.onloadeddata = done; v.onerror = () => fail(new Error('This browser could not open the video.')); v.src = src; v.load(); }, 'fail');
    const poses: PoseSample[] = [], total = hits.length * LOOK_AT_S.length;
    let player: PlayerPick = NO_PLAYER, box = null as PoseCropBox | null, n = 0;
    for (const hit of hits) {
      if (box) box = { ...box, side: Math.min(Math.max(v.videoWidth, v.videoHeight), box.side * WIDER) };
      for (const d of LOOK_AT_S) {
        stop(o.signal);
        const t = Math.max(0, hit + d), a = performance.now();
        await within(SEEK_MS, (done) => { v.onseeked = done; v.currentTime = t; }, 'go on');
        stop(o.signal);
        const b = performance.now();
        seekMs += b - a;
        const pick = (people: Parameters<typeof pickPlayer>[1]) => { const p = pickPlayer(player, people, t); player = p.state; return p.index; };
        const near: PoseCropBox | null = box;
        const r: { pose: Awaited<ReturnType<typeof detectLockedPose>>['pose']; available: boolean } = await (near ? detectLockedPoseInCrop(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, pick, near) : detectLockedPose(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, pick)).catch(() => ({ pose: null, available: true }));
        if (!r.available) throw new Error('The skeleton model could not be loaded. Check the connection and try again.');
        modelMs += performance.now() - b;
        poses.push({ t: v.currentTime, kps: r.pose });
        box = poseCropBox(r.pose, v.videoWidth, v.videoHeight) ?? box;
        o.onProgress?.(++n / total);
        // The model holds the page for a moment: let taps (Stop) through.
        await new Promise((r2) => window.setTimeout(r2, 0));
      }
    }
    return { poses, w: v.videoWidth, h: v.videoHeight, ms: performance.now() - t0, seekMs, modelMs };
  } finally { v.onloadeddata = v.onseeked = v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); }
}
