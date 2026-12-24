'use client';

/**
 * AI Analytics, both players: the second pass over the clip that gives the FAR player their own skeleton (?try=players, off by default).
 * Runs after the normal analysis, on its own hidden video and its own skeleton engine: the analysis, its skeleton and its strokes are only read.
 *
 * For each far hit the sound gave: play the part around it (half speed), keep only the piece of picture in which the far player can be, stop
 * the video, then follow the hitter in those pictures (follow.ts). Playing, not jumping: an iPhone can answer jumps with one frozen picture (KNOWN_ISSUES
 * 116). One part in memory at a time. Cancelable. Nothing leaves the device.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { Calibration } from '@/lib/analytics/calibration/court';
import { wristSpeeds, type Kp, type PoseSample } from '@/lib/analytics/shots';
import { splitAtGaps } from '@/lib/aiTrackLock';
import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';
import { bodyPx, farRect, type Rect } from '@/lib/analytics/players/court';
import { clothesDiff, OTHER_CLOTHES, usualClothes, type Clothes, type Picture } from '@/lib/analytics/players/clothes';
import { followFarPlayer, type FollowResult } from '@/lib/analytics/players/follow';
import { SeededPose, type SeedBody } from '@/lib/analytics/players/seededPose';
import { planParts, REST_HZ, restRate, wantPicture, type Part } from '@/lib/analytics/players/plan';
import { farHand, farStroke, reachAt, type Reach } from '@/lib/analytics/players/strokeSide';
import type { FarRead } from '@/lib/analytics/players/match';

export interface PlayersResult extends FarRead {
  /** The analysis this belongs to (its `ms` and section): another analysis drops it. */
  of: AnalyticsResult;
  /** Pictures looked at and pictures with the far player found. */
  looked: number; found: number;
  msPerLook: number; ms: number;
  /** Pictures a second between the hits: 30 = all, 8 = this device is slow, so the full skeleton is only around the hits. */
  restHz: number;
}
export type PlayersProblem = 'no sound' | 'no court' | 'no engine' | 'no near player' | 'frozen';
export class PlayersError extends Error { constructor(public problem: PlayersProblem) { super(problem); } }

/** The whole step may take about this long before the pictures between the hits are thinned out. */
const BUDGET_MS = 90_000;
/** A far body is kept at most this tall (px): a 4K clip needs no more, and a phone's memory is saved. */
const KEEP_PX = 130;
const STALL_MS = 4000;
/**
 * A hit of theirs needs an arm at least this fast (shoulder-to-hip lengths a second), else it is a coach's feed or a sound from elsewhere. Measured: 41 real
 * strokes 7.8-15.6, a feed while they stood waiting 2.3.
 */
export const ARM_MIN = 5;
/** Half speed: at most 30 pictures a second are kept, and nothing else runs while the clip plays. */
const PLAY_RATE = 0.5;

const aborted = () => new DOMException('Cancelled', 'AbortError');

/** The near player's body box at a time, a little larger than their joints. */
export function nearBox(poses: readonly PoseSample[], t: number): Rect | null {
  let best: PoseSample | null = null;
  for (const p of poses) if (p.kps && Math.abs(p.t - t) < 0.06 && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  const k = best?.kps?.filter((q) => q.score >= 0.3) ?? [];
  if (k.length < 5) return null;
  const xs = k.map((q) => q.x), ys = k.map((q) => q.y), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y, e = 0.15 * h;
  return { x: x - e, y: y - e, w: w + 2 * e, h: h + 2 * e };
}

/** Moments at which the near player's whole body is seen well: what the engine is started on. Best first, spread over the clip. */
export function seedMoments(poses: readonly PoseSample[], vw: number, vh: number): Array<{ t: number; cx: number; cy: number; side: number }> {
  const need = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip', 'left_ankle', 'right_ankle'], out: Array<{ t: number; cx: number; cy: number; side: number; s: number }> = [];
  for (const p of poses) {
    const q = need.map((n) => p.kps?.find((k) => k.name === n)), nose = p.kps?.find((k) => k.name === 'nose');
    if (!nose || q.some((k) => !k || k.score < 0.5)) continue;
    const [, , lh, rh, la, ra] = q as Kp[], h = 1.12 * (Math.max(la.y, ra.y) - nose.y), cx = (lh.x + rh.x) / 2, cy = (lh.y + rh.y) / 2;
    if (!(h > 60) || cx - 0.4 * h < 0 || cx + 0.4 * h > vw || cy + 0.6 * h > vh || cy - 0.7 * h < 0) continue;
    out.push({ t: p.t, cx, cy, side: 1.6 * h, s: Math.min(...q.map((k) => k!.score)) });
  }
  out.sort((a, b) => b.s - a.s);
  const picked: typeof out = [];
  for (const o of out) if (picked.length < 5 && picked.every((p) => Math.abs(p.t - o.t) > 0.5)) picked.push(o);
  return picked;
}

function waitSeek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((res) => { let id = 0; const done = () => { window.clearTimeout(id); v.removeEventListener('seeked', done); res(); }; id = window.setTimeout(done, 3000); v.addEventListener('seeked', done); v.currentTime = Math.max(0, t); });
}

/** Plays [from, to] and hands every presented picture to `take`, at its own time. Ends by itself when no picture comes any more. */
function playThrough(v: HTMLVideoElement, from: number, to: number, rate: number, take: (t: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let last = performance.now(), tries = 0, over = false, watch = 0;
    const finish = (e?: unknown) => { if (over) return; over = true; window.clearInterval(watch); signal?.removeEventListener('abort', stop); v.pause(); if (e) reject(e); else resolve(); };
    const stop = () => finish(aborted());
    signal?.addEventListener('abort', stop, { once: true });
    watch = window.setInterval(() => {
      if (document.hidden) { last = performance.now(); return; }
      const idle = performance.now() - last;
      if (v.ended || (v.currentTime >= to && idle > 500)) { finish(); return; }
      if (idle > STALL_MS) { if (++tries > 2) { finish(); return; } last = performance.now(); void v.play().catch(() => { /* counted */ }); }
    }, 250);
    const cb = (_n: number, m: VideoFrameCallbackMetadata) => {
      if (over) return;
      last = performance.now();
      if (m.mediaTime > to + 1e-3) { finish(); return; }
      try { if (m.mediaTime >= from - 1e-3) take(m.mediaTime); } catch (e) { finish(e); return; }
      v.requestVideoFrameCallback(cb);
    };
    void waitSeek(v, from - 0.05).then(() => { if (over) return; v.playbackRate = rate; v.requestVideoFrameCallback(cb); v.play().catch(finish); });
  });
}

/** The far player's skeleton in time order: each run cleaned like every other skeleton of the app (outliers repaired, no lag). */
export function cleanPoses(raw: readonly PoseSample[]): PoseSample[] {
  const seen: TrackSample[] = raw.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! })).sort((a, b) => a.t - b.t);
  return splitAtGaps(seen, 0.2).flatMap((run) => smoothBakedTrack(run));
}

/** The faster of the two hands around a moment, or null when it could not be measured. */
export function armSpeed(poses: readonly PoseSample[], t: number, slow = 1): number | null {
  let top: number | null = null;
  for (const hand of ['right', 'left'] as const) { const v = wristSpeeds([...poses], hand, 0.05); poses.forEach((p, i) => { if (v[i] !== null && Math.abs(p.t - t) < 0.2 * slow) top = Math.max(top ?? 0, v[i]! * slow); }); }
  return top;
}

/** The strokes of the far player from what was followed around each hit. `theirs` false: nobody swung, or somebody else did. */
export function readStrokes(parts: ReadonlyArray<{ t: number; poses: readonly PoseSample[]; follow: Pick<FollowResult, 'mover' | 'clothes'> }>, usual: Clothes | null, slow = 1): FarRead['strokes'] {
  const reach: Array<Reach | null> = parts.map((p) => reachAt(p.poses, p.t, p.follow.mover, slow)), hand = farHand(reach);
  return parts.map((p, i) => {
    const arm = armSpeed(p.poses, p.t, slow), swung = !!p.follow.mover && (arm === null || arm >= ARM_MIN);
    const other = !!usual && !!p.follow.clothes && clothesDiff(usual, p.follow.clothes) > OTHER_CLOTHES;
    return { t: p.t, kind: swung && !other ? farStroke(reach[i], hand) : 'unknown', theirs: swung && !other };
  });
}

export async function readPlayers(src: string, a: AnalyticsResult, cal: Calibration, o: { signal?: AbortSignal; slow?: number; onProgress?: (frac: number, stage: string) => void } = {}): Promise<PlayersResult> {
  const t0 = performance.now(), slow = Math.max(1, o.slow ?? 1);
  const far = (a.contacts ?? []).filter((c) => c.who === 'far').map((c) => c.t);
  if (!far.length) throw new PlayersError('no sound');
  const rect = farRect(cal, a.w, a.h);
  if (!rect) throw new PlayersError('no court');
  const tall = Math.max(...[rect.y + rect.h, rect.y + 0.6 * rect.h].map((y) => bodyPx(cal, { x: rect.x + rect.w / 2, y }) ?? 0));
  const scale = Math.min(1, KEEP_PX / Math.max(1, tall));
  // A phone takes the lighter model: half the memory, twice as fast, nobody mixed up; one low stretch in 48 hits not seen.
  const model = window.matchMedia?.('(pointer: coarse)').matches ? 'full' : 'heavy';
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  let engine: SeededPose | null = null;
  const keep = document.createElement('canvas');
  try {
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
    if (typeof v.requestVideoFrameCallback !== 'function') throw new Error('This browser cannot read exact video frames.');
    // The body the engine is started on: the followed near player, from a picture in which they are seen whole.
    o.onProgress?.(0, 'Getting ready for the other player…');
    let saw = false;
    for (const m of seedMoments(a.poses, a.w, a.h)) {
      if (o.signal?.aborted) throw aborted();
      await waitSeek(v, m.t);
      await new Promise((r) => window.setTimeout(r, 120));
      const px = Math.min(512, Math.round(m.side)), c = document.createElement('canvas'); c.width = px; c.height = px;
      const g = c.getContext('2d'); if (!g) continue;
      const x0 = Math.max(0, m.cx - m.side / 2), y0 = Math.max(0, m.cy - m.side / 2), x1 = Math.min(a.w, m.cx + m.side / 2), y1 = Math.min(a.h, m.cy + m.side / 2), z = px / m.side;
      g.drawImage(v, x0, y0, x1 - x0, y1 - y0, (x0 - m.cx + m.side / 2) * z, (y0 - m.cy + m.side / 2) * z, (x1 - x0) * z, (y1 - y0) * z);
      const seed: SeedBody = { image: c, box: { cx: px / 2, cy: px / 2, side: px } };
      engine?.close(); engine = await SeededPose.create(seed, model);
      if (!engine) throw new PlayersError('no engine');
      if (engine.ready()) { saw = true; break; }
    }
    if (!engine || !saw) throw new PlayersError('no near player');

    const parts = planParts(far, a.start, a.end, slow, (a.contacts ?? []).filter((c) => c.who === 'near').map((c) => c.t));
    keep.width = Math.max(1, Math.round(rect.w * scale)); keep.height = Math.max(1, Math.round(rect.h * scale));
    const g = keep.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('No 2D canvas available.');
    let restHz: number = REST_HZ, looked = 0, found = 0;
    const read = async (p: Part): Promise<Picture[]> => {
      const pics: Picture[] = [];
      let last = -Infinity;
      await playThrough(v, p.start, p.end, slow > 1 ? 1 : PLAY_RATE, (t) => {
        if (!wantPicture(p, t, last, restHz, slow)) return;
        last = t;
        g.drawImage(v, rect.x, rect.y, rect.w, rect.h, 0, 0, keep.width, keep.height);
        pics.push({ t, x: rect.x, y: rect.y, scale: keep.width / rect.w, w: keep.width, h: keep.height, rgba: g.getImageData(0, 0, keep.width, keep.height).data });
      }, o.signal);
      return pics;
    };
    const done: Array<{ part: Part; follow: FollowResult; poses: PoseSample[] }> = [];
    const one = async (p: Part, wear: Clothes | null) => {
      const pics = await read(p);
      if (pics.length >= 10 && isFrozen(pics)) throw new PlayersError('frozen');
      let at = 0;
      pics.forEach((q, i) => { if (Math.abs(q.t - p.hit) < Math.abs(pics[at].t - p.hit)) at = i; });
      const follow = await followFarPlayer({ cal, pics, at: pics.length && Math.abs(pics[at].t - p.hit) < 0.15 * slow ? at : -1, detect: engine!.detect, wear, near: (t) => nearBox(a.poses, t), signal: o.signal });
      if (o.signal?.aborted) throw aborted();
      looked += pics.length; found += follow.poses.filter(Boolean).length;
      return { part: p, follow, poses: follow.poses.map((kps, i) => ({ t: pics[i].t, kps })) };
    };
    const wornSoFar = () => { const c = done.flatMap((d) => (d.follow.clothes ? [d.follow.clothes] : [])); return c.length >= 3 ? usualClothes(c) : null; };
    for (let i = 0; i < parts.length; i++) {
      o.onProgress?.(i / parts.length, 'Following the other player…');
      done.push(await one(parts[i], wornSoFar()));
      if (i === 0) restHz = restRate(parts, Math.max(1, engine.cost().msEach), BUDGET_MS, slow);
    }
    // The first hits were followed before the clothes were known: if one of them was somebody else, once more.
    const usual = wornSoFar();
    if (usual) for (let i = 0; i < done.length; i++) { const c = done[i].follow.clothes; if (c && clothesDiff(usual, c) > OTHER_CLOTHES) done[i] = await one(done[i].part, usual); }
    const cost = engine.cost();
    return {
      of: a, poses: cleanPoses(done.flatMap((d) => d.poses)), strokes: readStrokes(done.map((d) => ({ t: d.part.hit, poses: d.poses, follow: d.follow })), usual, slow),
      looked, found, msPerLook: cost.msEach, ms: performance.now() - t0, restHz,
    };
  } finally {
    engine?.close();
    keep.width = 0;
    v.pause(); v.removeAttribute('src'); v.load();
  }
}

/** The same picture again and again: this device did not play the clip. */
function isFrozen(pics: readonly Picture[]): boolean {
  let most = 0;
  for (let i = 1; i < pics.length; i++) { const a = pics[i - 1].rgba, b = pics[i].rgba; let d = 0, n = 0; for (let j = 0; j < a.length; j += 404) { d += Math.abs(a[j] - b[j]); n++; } most = Math.max(most, d / Math.max(1, n)); }
  return most < 0.05;
}
