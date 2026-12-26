/**
 * AI Analytics - a bounce nobody saw, between two pieces of the ball's path that were seen (KNOWN_ISSUES 141). Pure.
 *
 * On the far court the ball is a few pixels, and it often fades against a line or the net band exactly where it lands: the path ends just before and starts
 * again just after. With a real camera (calibration/realCamera.ts) both pieces are flights of a real ball, and they meet on the ground in one place at one
 * moment. Nothing is guessed from one side only: both sides must be seen, one ball must explain both, and the ground must send it on the way a court does.
 */
import { projectPoint, type Mat34 } from '@/lib/analytics/calibration/camera';
import { COURT_LENGTH, SINGLES_WIDTH } from '@/lib/analytics/calibration/court';
import { flyBack, flyOn } from '@/lib/analytics/flightLanding';
import type { PixelObs } from '@/lib/analytics/flight3d';

/** How long before and after the bounce is used (real s), and the least number of places and seconds seen on each side. */
const BEFORE_S = [0.6, 0.42, 0.28], AFTER_S = [0.45, 0.25], MIN_PLACES = 4, MIN_SEEN_S = 0.1;
/** The longest hole a bounce may hide in (real s). */
export const MAX_HOLE_S = 0.6;
/** A court gives a ball back this much of its falling speed, and lets it keep this much of its speed along the ground. */
const UP = { usual: 0.75, spread: 0.12, min: 0.4, max: 1.1 }, ALONG = { usual: 0.7, spread: 0.12, min: 0.35, max: 1.05 };

export interface FoundBounce { t: number; court: { x: number; y: number }; image: { x: number; y: number }; rmsPx: number; n: number }

function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let q = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[q][i])) q = r;
    if (!(Math.abs(M[q][i]) > 1e-14)) return null;
    [M[i], M[q]] = [M[q], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const k = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/**
 * `a`: the places seen before the hole, `b`: after it (one piece each, video s and pixels). `floor`: a pixel on the ground -> court metres (for the first guess).
 * `slow` = video seconds per real second. Null when the two are not one ball that bounced on the court between them.
 */
export function bounceBetween(P: Mat34, a: readonly PixelObs[], b: readonly PixelObs[], floor: (p: { x: number; y: number }) => { x: number; y: number } | null, slow = 1, maxRmsPx = 3): FoundBounce | null {
  // A hit can lie shortly before or after (a serve flies half a second, a half volley comes at once): the longest stretches that one ball explains.
  for (const before of BEFORE_S) for (const after of AFTER_S) { const f = one(P, a, b, floor, slow, maxRmsPx, before, after); if (f) return f; }
  return null;
}

/** At most about 35 places a real second, the first one kept, never fewer than MIN_PLACES + 2. */
function thin(o: PixelObs[], slow: number): PixelObs[] {
  const out: PixelObs[] = []; for (const q of o) if (!out.length || Math.abs(q.t - out[out.length - 1].t) >= 0.028 * slow) out.push(q);
  return out.length >= MIN_PLACES + 2 ? out : o;
}

function one(P: Mat34, a: readonly PixelObs[], b: readonly PixelObs[], floor: (p: { x: number; y: number }) => { x: number; y: number } | null, slow: number, maxRmsPx: number, before: number, after: number): FoundBounce | null {
  if (!a.length || !b.length) return null;
  const endA = a[a.length - 1].t, startB = b[0].t; if ((startB - endA) / slow > MAX_HOLE_S || startB <= endA) return null;
  let A = a.filter((o) => o.t >= endA - before * slow), B = b.filter((o) => o.t <= startB + after * slow);
  if (A.length < MIN_PLACES || B.length < MIN_PLACES || (endA - A[0].t) / slow < MIN_SEEN_S || (B[B.length - 1].t - startB) / slow < MIN_SEEN_S) return null;
  // Sixty places a second say no more than thirty here, and cost twice the time (a phone).
  A = thin(A.reverse(), slow).reverse(); B = thin(B, slow);
  const obs = [...A, ...B], nA = A.length;
  // Unknowns: moment (real s after the end of a), place x y, landing velocity x y z, share of falling speed given back, share kept along the ground, turn sideways.
  const model = (q: number[]) => {
    const tb = endA + q[0] * slow, vin = [q[3], q[4], q[5]], out = [q[3] * q[7] + q[8], q[4] * q[7], -q[5] * q[6]];
    return [...flyBack({ x: q[1], y: q[2] }, vin, 0, A.map((o) => Math.min(0, (o.t - tb) / slow))), ...flyOn({ x: q[1], y: q[2], z: 0.033 }, out, 0, B.map((o) => Math.max(0, (o.t - tb) / slow)))];
  };
  const hole = (startB - endA) / slow;
  const miss = (q: number[]): number[] | null => {
    if (Math.hypot(q[3], q[4], q[5]) > 75 || q[7] < 0 || q[6] < 0) return null; const r: number[] = [];
    for (const [i, w] of model(q).entries()) { const s = projectPoint(P, w.p); if (!s || !Number.isFinite(s.x + s.y)) return null; let dx = s.x - obs[i].x, dy = s.y - obs[i].y; const d = Math.hypot(dx, dy), k = d > 3 ? Math.sqrt(3 / d) : 1; dx *= k; dy *= k; r.push(dx, dy); }
    r.push((q[6] - UP.usual) / UP.spread, (q[7] - ALONG.usual) / ALONG.spread, q[8] / 1.5, 60 * Math.max(0, -q[0] - 0.02), 60 * Math.max(0, q[0] - hole - 0.02)); return r;
  };
  const mid = { x: (a[a.length - 1].x + b[0].x) / 2, y: Math.max(a[a.length - 1].y, b[0].y) }, g0 = floor(mid); if (!g0) return null;
  const guess = { x: Math.min(SINGLES_WIDTH + 2, Math.max(-2, g0.x)), y: Math.min(COURT_LENGTH + 1, Math.max(-1, g0.y)) };
  let best: { q: number[]; e: number } | null = null;
  for (const vy of [16, 38, -16, -38]) for (const at of [0.5]) {
    let q = [hole * at, guess.x, guess.y, 0, vy, -6, UP.usual, ALONG.usual, 0], r = miss(q); if (!r) continue;
    let e = r.reduce((s, v) => s + v * v, 0), lam = 1e-2;
    for (let it = 0; it < 50; it++) {
      const J: number[][] = []; for (let k = 0; k < 9; k++) { const Q = [...q], h = k === 0 ? 1e-5 : 1e-4; Q[k] += h; const s = miss(Q); if (!s) break; J.push(s.map((v, i) => (v - r![i]) / h)); }
      if (J.length < 9) break;
      const g = J.map((c) => -c.reduce((s, v, i) => s + v * r![i], 0)), N = J.map((c) => J.map((d) => c.reduce((s, v, i) => s + v * d[i], 0)));
      let better = false;
      for (let t = 0; t < 8; t++) {
        const d = solve(N.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lam) + 1e-9 : v))), g); if (!d) break;
        const Q = q.map((v, i) => v + d[i]), s = miss(Q), E = s ? s.reduce((x, v) => x + v * v, 0) : Infinity;
        if (E < e) { better = e - E > 1e-6 * (1 + e); q = Q; r = s!; e = E; lam = Math.max(1e-8, lam / 4); break; }
        lam *= 8;
      }
      if (!better) break;
    }
    if (!best || e < best.e) best = { q, e };
    if (best.e < 2 * obs.length) break; // a pixel off on average: no other start will tell it better
  }
  if (!best) return null;
  const q = best.q, d = model(q).map((w, i) => { const s = projectPoint(P, w.p)!; return Math.hypot(s.x - obs[i].x, s.y - obs[i].y); });
  const rms = (v: number[]) => { const s = [...v].sort((x, y) => x - y).slice(0, Math.ceil(0.85 * v.length)); return Math.sqrt(s.reduce((x, y) => x + y * y, 0) / s.length); };
  const worst = Math.max(rms(d.slice(0, nA)), rms(d.slice(nA)));
  // One ball, falling, sent on the same way by the ground, on or near the court.
  if (worst > maxRmsPx || q[5] > -1.5 || Math.abs(q[4]) < 4 || q[6] < UP.min || q[6] > UP.max || q[7] < ALONG.min || q[7] > ALONG.max || Math.abs(q[8]) > 4) return null;
  if (q[0] < -0.03 || q[0] > hole + 0.03 || q[1] < -4 || q[1] > SINGLES_WIDTH + 4 || q[2] < -3 || q[2] > COURT_LENGTH + 3) return null;
  const image = projectPoint(P, { x: q[1], y: q[2], z: 0.033 }); if (!image) return null;
  return { t: endA + q[0] * slow, court: { x: q[1], y: q[2] }, image, rmsPx: worst, n: obs.length };
}

const byTime = (p: { t: number }, q: { t: number }) => p.t - q.t;
/** Pixels per second along the picture's height, a straight line through the places. */
function fallPx(o: readonly PixelObs[]): number { const n = o.length, mt = o.reduce((s, q) => s + q.t, 0) / n, my = o.reduce((s, q) => s + q.y, 0) / n; let a = 0, b = 0; for (const q of o) { a += (q.t - mt) * (q.y - my); b += (q.t - mt) ** 2; } return b > 0 ? a / b : 0; }
/** A ball in the air only ever speeds up downwards. Sent up by this much (picture heights per real second) it met the ground, a racket or a body. */
const KICK = 0.05;
/** Known bounces and hits this close (real s): nothing to look for. */
export const KNOWN_S = 0.3;

/** Every bounce the path itself proves, between or inside its pieces, away from the ones already known (`known`: video s). `px` = the picture's height. */
export function hiddenBounces(P: Mat34, places: readonly PixelObs[], known: readonly number[], floor: (p: { x: number; y: number }) => { x: number; y: number } | null, height: number, slow = 1, maxRmsPx = 3): FoundBounce[] {
  const it = searchBounces(P, places, known, floor, height, slow, maxRmsPx);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/** The same, a small step at a time (about 10 ms each), so that a phone can draw in between. */
export function* searchBounces(P: Mat34, places: readonly PixelObs[], known: readonly number[], floor: (p: { x: number; y: number }) => { x: number; y: number } | null, height: number, slow = 1, maxRmsPx = 3): Generator<void, FoundBounce[]> {
  const all = [...places].sort(byTime).filter((p, i, v) => !i || p.t - v[i - 1].t > 1e-3 * slow), out: FoundBounce[] = [];
  const free = (t: number) => !known.some((k) => Math.abs(k - t) < KNOWN_S * slow);
  const maybe: Array<{ i: number; kick: number }> = [];
  for (let i = MIN_PLACES - 1; i < all.length - MIN_PLACES; i++) {
    const t = all[i].t, u = all[i + 1].t; if ((u - t) / slow > MAX_HOLE_S || !free((t + u) / 2)) continue;
    const a = all.slice(Math.max(0, i - 7), i + 1).filter((o) => o.t > t - 0.2 * slow), b = all.slice(i + 1, i + 9).filter((o) => o.t < u + 0.2 * slow); if (a.length < 3 || b.length < 3) continue;
    const kick = ((fallPx(a) - fallPx(b)) * slow) / height; if (kick > KICK) maybe.push({ i, kick });
  }
  // The strongest kick of each moment first.
  for (const { i } of maybe.sort((p, q) => q.kick - p.kick)) {
    yield;
    const t = all[i].t; if (out.some((f) => Math.abs(f.t - t) < KNOWN_S * slow)) continue;
    const f = bounceBetween(P, all.slice(0, i + 1).filter((o) => o.t > t - 0.7 * slow), all.slice(i + 1).filter((o) => o.t < t + 1.2 * slow), floor, slow, maxRmsPx); if (f && free(f.t)) out.push(f);
  }
  return out.sort(byTime);
}
