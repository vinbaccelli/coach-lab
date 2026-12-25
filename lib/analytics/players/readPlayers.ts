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
import { type Kp, type PoseSample } from '@/lib/analytics/shots';
import { splitAtGaps } from '@/lib/aiTrackLock';
import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';
import { bodyPx, farRect, type Rect } from '@/lib/analytics/players/court';
import { PieceReader } from '@/lib/analytics/players/framePixels';
import { usualClothes, type Clothes, type Picture } from '@/lib/analytics/players/clothes';
import { followFarPlayer, isFarPlayer, onlyThem, usualWidth, sameParts, type DetectPose, type FollowResult } from '@/lib/analytics/players/follow';
import { SeededPose, type SeedBody } from '@/lib/analytics/players/seededPose';
import { planParts, REST_HZ, restRate, wantPicture, type Part } from '@/lib/analytics/players/plan';
import { findStanding, type StillView } from '@/lib/analytics/players/standing';
import { facingCamera, farHand, farStroke, reachAt, swingAt, type Reach } from '@/lib/analytics/players/strokeSide';
import type { FarRead } from '@/lib/analytics/players/match';

export interface PlayersResult extends FarRead {
  /** The analysis this belongs to (its `ms` and section): another analysis drops it. */
  of: AnalyticsResult;
  /** Pictures looked at and pictures with the far player found. */
  looked: number; found: number;
  msPerLook: number; ms: number;
  /** Pictures a second between the hits: 15, or 8 = this device is slow, so the full skeleton is only around the hits. */
  restHz: number;
}
export type PlayersProblem = 'no sound' | 'no court' | 'no engine' | 'no near player' | 'frozen';
export class PlayersError extends Error { constructor(public problem: PlayersProblem) { super(problem); } }

/** The whole step may take about this long before the pictures between the hits are thinned out. */
const BUDGET_MS = 90_000;
/** A far body is kept at most this tall (px): a 4K clip needs no more, and a phone's memory is saved. */
const KEEP_PX = 130;
const STALL_MS = 4000;
/** Half speed around a hit, where 30 pictures a second are kept; between the hits half as many are enough to follow somebody running, and the clip plays at its own speed. */
const PLAY_RATE = 0.5, BETWEEN_HZ = 15;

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
function playThrough(v: HTMLVideoElement, from: number, to: number, rate: (t: number) => number, take: (t: number) => void, signal?: AbortSignal): Promise<void> {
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
      const r = rate(m.mediaTime);
      if (v.playbackRate !== r) v.playbackRate = r;
      try { if (m.mediaTime >= from - 1e-3) take(m.mediaTime); } catch (e) { finish(e); return; }
      v.requestVideoFrameCallback(cb);
    };
    void waitSeek(v, from - 0.05).then(() => { if (over) return; v.playbackRate = rate(from); v.requestVideoFrameCallback(cb); v.play().catch(finish); });
  });
}

/** The far player's skeleton in time order: each run cleaned like every other skeleton of the app (outliers repaired, no lag). */
export function cleanPoses(raw: readonly PoseSample[]): PoseSample[] {
  const seen: TrackSample[] = raw.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! })).sort((a, b) => a.t - b.t);
  return splitAtGaps(seen, 0.2).flatMap((run) => smoothBakedTrack(run));
}

/** The strokes of the far player from what was followed around each hit. `theirs` false: the picture says no (nobody swung, or somebody else did). */
export function readStrokes(parts: ReadonlyArray<{ t: number; poses: readonly PoseSample[]; follow: Pick<FollowResult, 'mover' | 'clothes'> & { racket?: number | null; racketSide?: FollowResult['racketSide'] } }>, usual: Clothes | null, slow = 1): FarRead['strokes'] {
  const reach: Array<Reach | null> = parts.map((p) => reachAt(p.poses, p.t, p.follow.mover, slow, p.follow.racketSide ?? null)), hand = farHand(reach);
  return parts.map((p, i) => {
    const swing = p.follow.mover ? swingAt(p.poses, p.t, p.follow.racket ?? null, slow) : 'no';
    const other = !!usual && !!p.follow.clothes && !sameParts(usual, p.follow.clothes), theirs = swing !== 'no' && !other;
    // A side is only said when an arm was seen to swing.
    return { t: p.t, kind: theirs && swing === 'yes' ? farStroke(reach[i], hand) : 'unknown', theirs };
  });
}

/** What most parts agree the player wears (three at least): one part spent on somebody else does not count. */
export function wornByMost(all: readonly Clothes[]): Clothes | null {
  let best: Clothes[] = [];
  for (const c of all) { const same = all.filter((q) => sameParts(c, q, true)); if (same.length > best.length) best = same; }
  return best.length >= 3 ? usualClothes(best) : null;
}

/** What the people wear who were seen to swing: a line judge who moves their arms does not. Two who agree, or the only one; else what most parts say. */
export function wornBySwingers(done: readonly FollowedPart[], slow = 1): Clothes | null {
  const c = done.flatMap((d) => (d.follow.clothes && swingAt(d.poses, d.part.hit, d.follow.racket, slow) === 'yes' ? [d.follow.clothes] : []));
  let best: Clothes[] = [];
  for (const a of c) { const same = c.filter((q) => sameParts(a, q, true)); if (same.length > best.length) best = same; }
  return best.length >= 2 || (c.length === 1 && best.length) ? usualClothes(best) : wornByMost(done.flatMap((d) => (d.follow.clothes ? [d.follow.clothes] : [])));
}

/** Pictures the still view is made of, and how far apart (s). */
const STILL_N = 15, STILL_EVERY_S = 1.1;

export interface FollowedPart { part: Part; follow: FollowResult; poses: PoseSample[] }
export interface PartsInput {
  cal: Calibration; parts: readonly Part[]; near: readonly PoseSample[]; detect: DetectPose;
  /** The pictures of one part, played through; and single pictures at given times. */
  read: (p: Part) => Promise<Picture[]>; still: (times: number[]) => Promise<Picture[]>;
  slow?: number; signal?: AbortSignal; onPart?: (i: number) => void;
}
/** All parts, one after the other: who stands still is found and painted over first, then the hitter is followed. The browser's part (video, engine) is handed in. */
export async function followParts(o: PartsInput): Promise<{ done: FollowedPart[]; usual: Clothes | null; standing: number }> {
  const slow = Math.max(1, o.slow ?? 1), done: FollowedPart[] = [];
  const stop = () => { if (o.signal?.aborted) throw aborted(); };
  // Who stands still, per quarter of a minute: a line judge changes place between games.
  const span = STILL_N * STILL_EVERY_S * slow, from = o.parts.length ? Math.min(...o.parts.map((p) => p.start)) : 0, to = o.parts.length ? Math.max(...o.parts.map((p) => p.end)) : 0;
  const blocks = Math.max(1, Math.round((to - from) / span)), views = new Map<number, Promise<StillView | null>>();
  let standing = 0;
  const viewAt = (t: number): Promise<StillView | null> => {
    const b = Math.max(0, Math.min(blocks - 1, Math.floor(((t - from) / Math.max(1e-6, to - from)) * blocks))), len = (to - from) / blocks;
    if (!views.has(b)) {
      views.clear(); // one in memory
      views.set(b, (async () => {
        const pics = await o.still(Array.from({ length: STILL_N }, (_, i) => from + b * len + ((i + 0.5) * len) / STILL_N));
        stop();
        const v = await findStanding(o.cal, pics, o.detect, (pic, pose) => isFarPlayer(o.cal, pic, pose, null, null), o.signal);
        standing = Math.max(standing, v?.people.length ?? 0);
        return v;
      })());
    }
    return views.get(b)!;
  };
  const one = async (p: Part, wear: Clothes | null): Promise<FollowedPart> => {
    const view = await viewAt(p.hit);
    stop();
    const pics = await o.read(p);
    if (pics.length >= 10 && isFrozen(pics)) throw new PlayersError('frozen');
    let at = 0;
    pics.forEach((q, i) => { if (Math.abs(q.t - p.hit) < Math.abs(pics[at].t - p.hit)) at = i; });
    const follow = await followFarPlayer({ cal: o.cal, pics, at: pics.length && Math.abs(pics[at].t - p.hit) < 0.15 * slow ? at : -1, detect: o.detect, wear, near: (t) => nearBox(o.near, t), view, signal: o.signal });
    stop();
    return { part: p, follow, poses: facingCamera(follow.poses.map((kps, i) => ({ t: pics[i].t, kps }))) };
  };
  const worn = () => wornBySwingers(done, slow), went: Array<Clothes | null> = [];
  for (let i = 0; i < o.parts.length; i++) {
    went[i] = worn();
    done.push(await one(o.parts[i], went[i]));
    o.onPart?.(i);
  }
  // Followed before the clothes were known, or by clothes that turned out to be somebody else's: once more.
  const usual = worn();
  if (usual) for (let i = 0; i < done.length; i++) {
    const c = done[i].follow.clothes, w = went[i];
    if (w ? !sameParts(usual, w) : c && !sameParts(usual, c)) done[i] = await one(done[i].part, usual);
  }
  // The last look: whatever moved there, a body in other clothes or put together from two people is not drawn. Nobody known at all: only where somebody swung.
  const width = usualWidth(done.flatMap((d) => (usual && d.follow.clothes && sameParts(usual, d.follow.clothes) ? d.follow.sight ?? [] : [])));
  for (const d of done) {
    if (!usual) { if (swingAt(d.poses, d.part.hit, d.follow.racket, slow) !== 'yes') for (const q of d.poses) q.kps = null; continue; }
    const ok = d.poses.map((q, i) => !q.kps || !d.follow.sight?.[i] || onlyThem(d.follow.sight[i]!, usual, width));
    const all = d.poses.filter((q) => q.kps).length, none = ok.filter((q) => !q).length > 0.6 * all;
    d.poses.forEach((q, i) => { if (none || !ok[i]) q.kps = null; });
  }
  // Found again far from where they were lost, and maybe somebody else in the same colours: kept only when the next part, followed from its own hit, is there too.
  const hipX = (q: PoseSample) => { const a = q.kps!.find((z) => z.name === 'left_hip')!, b = q.kps!.find((z) => z.name === 'right_hip')!; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const sure = done.map((d) => d.poses.filter((q, i) => q.kps && !d.follow.doubt[i]));
  done.forEach((d, i) => {
    for (const side of [-1, 1]) {
      const mine = d.poses.filter((q, j) => q.kps && d.follow.doubt[j] && (q.t - d.part.hit) * side > 0), last = side > 0 ? mine[mine.length - 1] : mine[0], theirs = side > 0 ? sure[i + 1]?.[0] : sure[i - 1]?.[sure[i - 1].length - 1];
      if (!last) continue;
      const a = hipX(last), b = theirs && hipX(theirs), tall = bodyPx(o.cal, { x: a.x, y: a.y }) ?? 1;
      if (b && Math.abs(theirs.t - last.t) < 0.5 * slow && Math.hypot(a.x - b.x, a.y - b.y) < (0.4 + (3 * Math.abs(theirs.t - last.t)) / slow) * tall) continue;
      for (const q of mine) q.kps = null;
    }
  });
  return { done, usual, standing };
}

export async function readPlayers(src: string, a: AnalyticsResult, cal: Calibration, o: { signal?: AbortSignal; slow?: number; onProgress?: (frac: number, stage: string) => void } = {}): Promise<PlayersResult> {
  const t0 = performance.now(), slow = Math.max(1, o.slow ?? 1);
  const far = (a.contacts ?? []).filter((c) => c.who === 'far').map((c) => c.t);
  if (!far.length) throw new PlayersError('no sound');
  const whole = farRect(cal, a.w, a.h), even = (q: number) => q - (q % 2);
  // Even numbers: colour is stored for two pixels at a time.
  const rect = whole && { x: even(whole.x), y: even(whole.y), w: even(whole.w), h: even(whole.h) };
  if (!rect) throw new PlayersError('no court');
  const tall = Math.max(...[rect.y + rect.h, rect.y + 0.6 * rect.h].map((y) => bodyPx(cal, { x: rect.x + rect.w / 2, y }) ?? 0));
  const scale = Math.min(1, KEEP_PX / Math.max(1, tall));
  // A phone takes the lighter model: half the memory, twice as fast, nobody mixed up; one low stretch in 48 hits not seen.
  const model = window.matchMedia?.('(pointer: coarse)').matches ? 'full' : 'heavy';
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  let engine: SeededPose | null = null;
  let piece: PieceReader | null = null;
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
      // One engine for all tries: loading it again costs seconds and, for a moment, its memory twice.
      if (engine) engine.startOn(seed); else engine = await SeededPose.create(seed, model);
      if (!engine) throw new PlayersError('no engine');
      if (engine.ready()) { saw = true; break; }
    }
    if (!engine || !saw) throw new PlayersError('no near player');

    const parts = planParts(far, a.start, a.end, slow, (a.contacts ?? []).filter((c) => c.who === 'near').map((c) => c.t));
    const w = Math.max(1, Math.round(rect.w * scale)), h = Math.max(1, Math.round(rect.h * scale)), eye = new PieceReader(v, rect, w, h);
    piece = eye;
    const take = (t: number): Promise<Picture> => eye.take().then((rgba) => ({ t, x: rect.x, y: rect.y, scale: w / rect.w, w, h, rgba }));
    let restHz: number = BETWEEN_HZ, looked = 0, found = 0;
    const read = async (p: Part): Promise<Picture[]> => {
      const pics: Array<Promise<Picture>> = [];
      let last = -Infinity;
      await playThrough(v, p.start, p.end, (t) => (slow > 1 || t < p.dense[0] - 0.15 || t > p.dense[1] ? 1 : PLAY_RATE), (t) => {
        if (!wantPicture(p, t, last, restHz, slow)) return;
        last = t;
        const q = take(t);
        q.catch(() => { /* told by Promise.all below */ });
        pics.push(q);
      }, o.signal);
      return Promise.all(pics);
    };
    const still = async (times: number[]): Promise<Picture[]> => {
      const pics: Picture[] = [];
      for (const t of times) {
        if (o.signal?.aborted) throw aborted();
        await waitSeek(v, t);
        await new Promise((r) => window.setTimeout(r, 60));
        pics.push(await take(t));
      }
      return pics;
    };
    o.onProgress?.(0, 'Following the other player…');
    const { done, usual } = await followParts({
      cal, parts, near: a.poses, detect: engine.detect, read, still, slow, signal: o.signal,
      onPart: (i) => {
        if (i === 0) restHz = Math.min(BETWEEN_HZ, restRate(parts, Math.max(1, engine!.cost().msEach), BUDGET_MS, slow));
        o.onProgress?.((i + 1) / parts.length, 'Following the other player…');
      },
    });
    for (const d of done) { looked += d.poses.length; found += d.poses.filter((p) => p.kps).length; }
    const cost = engine.cost();
    return {
      of: a, poses: cleanPoses(done.flatMap((d) => d.poses)), strokes: readStrokes(done.map((d) => ({ t: d.part.hit, poses: d.poses, follow: d.follow })), usual, slow),
      looked, found, msPerLook: cost.msEach, ms: performance.now() - t0, restHz,
    };
  } finally {
    engine?.close();
    piece?.close();
    v.pause(); v.removeAttribute('src'); v.load();
  }
}

/** The same picture again and again: this device did not play the clip. */
function isFrozen(pics: readonly Picture[]): boolean {
  let most = 0;
  for (let i = 1; i < pics.length; i++) { const a = pics[i - 1].rgba, b = pics[i].rgba; let d = 0, n = 0; for (let j = 0; j < a.length; j += 404) { d += Math.abs(a[j] - b[j]); n++; } most = Math.max(most, d / Math.max(1, n)); }
  return most < 0.05;
}
