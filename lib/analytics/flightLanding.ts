/**
 * AI Analytics - a ball's flight in 3D from the pixels AND the place it landed (KNOWN_ISSUES 140). Pure.
 *
 * One camera sees direction, not distance: a flight fitted to pixels alone can start outside the court and leave the racket at any speed. The bounce is
 * a known place on the ground at a known time, so the flight is worked out backwards from there: only the velocity at the landing is unknown, plus how
 * much the spin pulls the ball down (or holds it up, a slice). The air slows a tennis ball by a quarter over a court length, so drag is in.
 */
import { netHeightAt, projectPoint, type Mat34, type World } from '@/lib/analytics/calibration/camera';
import { G, NET_Y, type PixelObs } from '@/lib/analytics/flight3d';

/** Drag of a tennis ball: 0.5 * air density * 0.55 * area / mass (1/m). */
const DRAG = 0.0195;
/** Usual size of the spin's pull (same unit) and the ball's radius (m). */
const SPIN = 0.004, RADIUS = 0.033;
const STEP_S = 1 / 60;

export interface FlightPoint { t: number; p: World; v: World }
export interface LandedFlight { path: FlightPoint[]; rmsPx: number; n: number; spin: number; /** km/h at the first moment of `path`. */ speedKmh: number }

const speedOf = (v: World) => Math.hypot(v.x, v.y, v.z);

/** Backwards from the landing: the ball at the real times `ts` (seconds before the landing, negative, any order). */
export function flyBack(land: { x: number; y: number }, vel: readonly number[], spin: number, ts: readonly number[]): Array<{ p: World; v: World }> {
  const p = { x: land.x, y: land.y, z: RADIUS }, v = { x: vel[0], y: vel[1], z: vel[2] }, out: Array<{ p: World; v: World }> = new Array(ts.length);
  let t = 0;
  for (const i of ts.map((_, k) => k).sort((a, b) => ts[b] - ts[a])) {
    while (t > ts[i] + 1e-9) {
      const h = Math.min(STEP_S, t - ts[i]), s = speedOf(v), ax = -DRAG * s * v.x, ay = -DRAG * s * v.y, az = -DRAG * s * v.z - G - spin * s * Math.hypot(v.x, v.y);
      p.x -= (v.x - (ax * h) / 2) * h; p.y -= (v.y - (ay * h) / 2) * h; p.z -= (v.z - (az * h) / 2) * h;
      v.x -= ax * h; v.y -= ay * h; v.z -= az * h; t -= h;
    }
    out[i] = { p: { ...p }, v: { ...v } };
  }
  return out;
}

/** Can a ball be hit there? Metres; behind the baselines and above the head included. */
export const canBeHit = (p: World) => p.z > -0.3 && p.z < 3.8 && p.y > -7 && p.y < 31 && p.x > -7 && p.x < 15;

function solve4(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let q = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[q][i])) q = r;
    if (!(Math.abs(M[q][i]) > 1e-14)) return null;
    [M[i], M[q]] = [M[q], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const k = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** The place of a hit is known this well (m): from the feet across and along the court, from the body in height. */
const HIT_SURE = { x: 0.6, y: 0.7, z: 0.3 };
/** Half a metre off counts as much as this many pixels. */
const PULL_PX = 2;
/**
 * A serve comes down in the service box. From behind, flights landing 14 to 25 m away fit the pixels about equally well (KNOWN_ISSUES 156), so without a
 * landing seen the rules decide: most serves land this far past the net (m, 2.3 m before the line), give or take `SERVE_SURE`; `SERVE_LONG` past the line still passes.
 */
const SERVE_PAST_NET = 4.1, SERVE_SURE = 1, SERVICE_LINE = 6.4, SERVE_LONG = 0.5;

/** One fit over `obs` (all before the landing). `hit` = where the ball was struck, `whole` real seconds before the landing. */
function fit(P: Mat34, obs: readonly PixelObs[], land: { t: number; x: number; y: number }, slow: number, whole: number, hit: World | null): { q: number[]; rms: number } | null {
  const ts = [...obs.map((o) => (o.t - land.t) / slow), ...(hit ? [-whole] : [])], side = land.y < NET_Y ? -1 : 1;
  const miss = (q: number[]): number[] | null => {
    const r: number[] = []; if (Math.hypot(q[0], q[1], q[2]) > 80) return null;
    for (const [i, b] of flyBack(land, q, q[3] * SPIN, ts).entries()) { if (i === obs.length) { r.push((PULL_PX * (b.p.x - hit!.x)) / HIT_SURE.x, (PULL_PX * (b.p.y - hit!.y)) / HIT_SURE.y, (PULL_PX * (b.p.z - hit!.z)) / HIT_SURE.z); continue; } const s = projectPoint(P, b.p); if (!s || !Number.isFinite(s.x + s.y)) return null; let dx = s.x - obs[i].x, dy = s.y - obs[i].y; const d = Math.hypot(dx, dy), k = d > 3 ? Math.sqrt(3 / d) : 1; dx *= k; dy *= k; r.push(dx, dy); } // one wrong place must not bend the flight
    r.push(1.2 * (q[3] - 0)); return r;
  };
  let best: { q: number[]; e: number } | null = null;
  for (const vy of [14, 26]) {
    let q = [0, side * vy, -6, 0], r = miss(q); if (!r) continue;
    let e = r.reduce((s, v) => s + v * v, 0), lam = 1e-2;
    for (let it = 0; it < 40; it++) {
      const J: number[][] = []; for (let k = 0; k < 4; k++) { const Q = [...q]; Q[k] += 1e-4; const s = miss(Q); if (!s) break; J.push(s.map((v, i) => (v - r![i]) / 1e-4)); }
      if (J.length < 4) break;
      const g = J.map((c) => -c.reduce((s, v, i) => s + v * r![i], 0)), A = J.map((c) => J.map((d) => c.reduce((s, v, i) => s + v * d[i], 0)));
      let better = false;
      for (let t = 0; t < 8; t++) {
        const d = solve4(A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lam) + 1e-9 : v))), g); if (!d) break;
        const Q = q.map((v, i) => v + d[i]), s = miss(Q), E = s ? s.reduce((x, v) => x + v * v, 0) : Infinity;
        if (E < e) { better = e - E > 1e-6 * (1 + e); q = Q; r = s!; e = E; lam = Math.max(1e-8, lam / 4); break; }
        lam *= 8;
      }
      if (!better) break;
    }
    if (!best || e < best.e) best = { q, e };
  }
  if (!best) return null;
  const at = flyBack(land, best.q, best.q[3] * SPIN, ts).slice(0, obs.length), d = at.map((b, i) => { const s = projectPoint(P, b.p)!; return Math.hypot(s.x - obs[i].x, s.y - obs[i].y); }).sort((a, b) => a - b);
  const kept = d.slice(0, Math.ceil(0.85 * d.length)); // the worst places in ten may be somebody's shoe
  return { q: best.q, rms: Math.sqrt(kept.reduce((s, v) => s + v * v, 0) / kept.length) };
}

/**
 * The flight from `from` (video s, the hit) to the landing (`land`: video s, court metres). `slow` = video seconds per real second.
 * `hit` = where it was struck (the player's feet and body): from behind the pixels hardly say how far away a ball is, the hit does (KNOWN_ISSUES 145).
 * Null when it does not explain the pixels (more than `maxRmsPx`) or starts where nobody can hit a ball.
 */
export function flightToLanding(P: Mat34, obs: readonly PixelObs[], land: { t: number; x: number; y: number }, from: number, slow = 1, maxRmsPx = 3, hit: World | null = null): LandedFlight | null {
  const all = obs.filter((o) => o.t >= from && o.t < land.t - 0.005 * slow).sort((a, b) => a.t - b.t), whole = (land.t - from) / slow;
  if (whole < 0.2 || whole > 2.6) return null;
  // The places right after the hit are the least sure ones (the racket, the player): without them when the whole does not fit.
  for (const share of [1, 0.85, 0.7, 0.55]) {
    const used = all.filter((o) => o.t >= land.t - share * whole * slow);
    if (used.length < 6 || (land.t - used[0].t) / slow < 0.45 * whole) return null;
    const f = fit(P, used, land, slow, whole, hit); if (!f || f.rms > maxRmsPx) continue;
    const N = Math.max(8, Math.ceil(whole * 60)), ts = Array.from({ length: N + 1 }, (_, i) => -whole * (1 - i / N)), b = flyBack(land, f.q, f.q[3] * SPIN, ts);
    if (!canBeHit(b[0].p)) continue;
    return { path: b.map((q, i) => ({ t: land.t + ts[i] * slow, ...q })), rmsPx: f.rms, n: used.length, spin: f.q[3] * SPIN, speedKmh: 3.6 * speedOf(b[0].v) };
  }
  return null;
}

/** Forwards from the hit: the ball at the real times `ts` (seconds after it, any order). */
export function flyOn(from: World, vel: readonly number[], spin: number, ts: readonly number[]): Array<{ p: World; v: World }> {
  const p = { ...from }, v = { x: vel[0], y: vel[1], z: vel[2] }, out: Array<{ p: World; v: World }> = new Array(ts.length);
  let t = 0;
  for (const i of ts.map((_, k) => k).sort((a, b) => ts[a] - ts[b])) {
    while (t < ts[i] - 1e-9) {
      const h = Math.min(STEP_S, ts[i] - t), s = speedOf(v), ax = -DRAG * s * v.x, ay = -DRAG * s * v.y, az = -DRAG * s * v.z - G - spin * s * Math.hypot(v.x, v.y);
      p.x += (v.x + (ax * h) / 2) * h; p.y += (v.y + (ay * h) / 2) * h; p.z += (v.z + (az * h) / 2) * h;
      v.x += ax * h; v.y += ay * h; v.z += az * h; t += h;
    }
    out[i] = { p: { ...p }, v: { ...v } };
  }
  return out;
}

/** Moments at which a serve's fall to the ground is looked for (real s after the hit). */
const GROUND_TS = Array.from({ length: 41 }, (_, i) => i / 20);

/**
 * The flight when the landing was not seen (from behind the far bounce often is not): it starts at the hit, whose place is known from the player's feet
 * and body. The longest stretch of ball places that one flight explains is used, so a bounce or another ball at its end does not spoil it. The path goes
 * on to the ground; `seenTo` says until when it was really seen. Null when nothing fits. `serve` = it is tied to the service box as well.
 */
export function flightFromHit(P: Mat34, obs: readonly PixelObs[], hit: { t: number } & World, slow = 1, maxRmsPx = 3, serve = false): (LandedFlight & { seenTo: number }) | null {
  const all = obs.filter((o) => o.t > hit.t + 0.02 * slow && o.t < hit.t + 1.6 * slow).sort((a, b) => a.t - b.t), side = hit.y < NET_Y ? 1 : -1;
  for (let n = all.length; n >= 7; n = Math.min(n - 1, Math.floor(n * 0.93))) {
    const used = all.slice(0, n), ts = used.map((o) => (o.t - hit.t) / slow); if (ts[n - 1] < 0.22 || ts[n - 1] - ts[0] < 0.16) return null;
    const start = (q: number[]): World => ({ x: hit.x + q[4], y: hit.y + q[5], z: hit.z + q[6] });
    const downAt = (q: number[]): World | null => { const g = flyOn(start(q), q, q[3] * SPIN, GROUND_TS), i = g.findIndex((w) => w.p.z < 0); if (i < 1) return null; const a = g[i - 1].p, b = g[i].p, u = a.z / (a.z - b.z); return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y), z: 0 }; };
    const miss = (q: number[]): number[] | null => {
      if (Math.hypot(q[0], q[1], q[2]) > 80) return null; const r: number[] = [];
      for (const [i, b] of flyOn(start(q), q, q[3] * SPIN, ts).entries()) { const s = projectPoint(P, b.p); if (!s || !Number.isFinite(s.x + s.y)) return null; let dx = s.x - used[i].x, dy = s.y - used[i].y; const d = Math.hypot(dx, dy), k = d > 3 ? Math.sqrt(3 / d) : 1; dx *= k; dy *= k; r.push(dx, dy); }
      r.push(1.2 * q[3], (PULL_PX * q[4]) / HIT_SURE.x, (PULL_PX * q[5]) / HIT_SURE.y, (PULL_PX * q[6]) / HIT_SURE.z);
      if (serve) { const g = downAt(q); if (!g) return null; r.push((PULL_PX * (side * (g.y - NET_Y) - SERVE_PAST_NET)) / SERVE_SURE); }
      return r;
    };
    let best: { q: number[]; e: number } | null = null;
    for (const vy of [16, 30]) {
      let q = [0, side * vy, serve ? -1 : 3, 0, 0, 0, 0], r = miss(q); if (!r) continue;
      let e = r.reduce((s, v) => s + v * v, 0), lam = 1e-2;
      for (let it = 0; it < 40; it++) {
        const J: number[][] = []; for (let k = 0; k < 7; k++) { const Q = [...q]; Q[k] += 1e-4; const s = miss(Q); if (!s) break; J.push(s.map((v, i) => (v - r![i]) / 1e-4)); }
        if (J.length < 7) break;
        const g = J.map((c) => -c.reduce((s, v, i) => s + v * r![i], 0)), A = J.map((c) => J.map((d) => c.reduce((s, v, i) => s + v * d[i], 0)));
        let better = false;
        for (let t = 0; t < 8; t++) {
          const d = solve4(A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lam) + 1e-9 : v))), g); if (!d) break;
          const Q = q.map((v, i) => v + d[i]), s = miss(Q), E = s ? s.reduce((x, v) => x + v * v, 0) : Infinity;
          if (E < e) { better = e - E > 1e-6 * (1 + e); q = Q; r = s!; e = E; lam = Math.max(1e-8, lam / 4); break; }
          lam *= 8;
        }
        if (!better) break;
      }
      if (!best || e < best.e) best = { q, e };
    }
    if (!best) continue;
    const q = best.q, p0 = start(q), b = flyOn(p0, q, q[3] * SPIN, ts), d = b.map((w, i) => { const s = projectPoint(P, w.p)!; return Math.hypot(s.x - used[i].x, s.y - used[i].y); }).sort((x, y) => x - y), kept = d.slice(0, Math.ceil(0.85 * n));
    const rms = Math.sqrt(kept.reduce((s, v) => s + v * v, 0) / kept.length);
    if (rms > maxRmsPx || b[n - 1].p.z < -0.05 || !canBeHit(p0) || q[1] * side < 3) continue;
    const times = Array.from({ length: 151 }, (_, i) => i / 60), fly = flyOn(p0, q, q[3] * SPIN, times), down = fly.findIndex((w, i) => i > 0 && w.p.z < RADIUS), path = fly.slice(0, down < 0 ? fly.length : down + 1);
    return { path: path.map((w, i) => ({ t: hit.t + times[i] * slow, ...w })), rmsPx: rms, n, spin: q[3] * SPIN, speedKmh: 3.6 * speedOf(fly[0].v), seenTo: used[n - 1].t };
  }
  return null;
}

/**
 * May a flight worked out from the hit be shown? It must pass over the net and come down in or near the other court: half a metre of error at the hit can make
 * a flight that fits the pixels and lands 20 m behind the court. A serve must come down in the service box. A ball that really went into the net or flew out is left without a number too.
 */
export function flightBelievable(f: LandedFlight, serve = false): boolean {
  const c = pathNetCrossing(f.path), end = f.path[f.path.length - 1].p, y = f.path[0].p.y < NET_Y ? end.y : 2 * NET_Y - end.y;
  return !!c && c.clearance > 0 && c.clearance < 5 && end.z < 0.2 && y > NET_Y + 1 && y < (serve ? NET_Y + SERVICE_LINE + SERVE_LONG : 2 * NET_Y + 3) && end.x > -3.5 && end.x < 11.7 && f.speedKmh > 30 && f.speedKmh < 230;
}

/** Where the flight crosses the net: time, place along the net, height above the tape (m). Null when it does not. */
export function pathNetCrossing(path: readonly FlightPoint[]): { t: number; x: number; z: number; clearance: number } | null {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]; if ((a.p.y - NET_Y) * (b.p.y - NET_Y) > 0 || a.p.y === b.p.y) continue;
    const u = (NET_Y - a.p.y) / (b.p.y - a.p.y), x = a.p.x + u * (b.p.x - a.p.x), z = a.p.z + u * (b.p.z - a.p.z);
    return { t: a.t + u * (b.t - a.t), x, z, clearance: z - netHeightAt(x) };
  }
  return null;
}
