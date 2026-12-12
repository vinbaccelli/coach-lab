/**
 * AI Analytics — the ball's flight in 3D, from ONE camera (plan item C1). Pure and unit-tested.
 *
 * With the court and the net marked (lib/analytics/calibration/camera.ts gives the full camera P), a flight seen in the
 * picture can be lifted into the court: the ball flies a gravity arc, so its 6 numbers (where it starts and its velocity)
 * are the ones whose arc, projected through P, lands on the pixels the tracker saw. Gravity is what removes the depth
 * ambiguity of a single camera, which is why the real-time scale (the slow-motion factor) must be right.
 *
 * From the arc:
 *  - net clearance: the height above the net tape where the arc crosses the net plane (the net's height at that point:
 *    0.914 m at the centre, 1.07 m at the posts);
 *  - speed: how fast the ball left the racket (the arc's speed at its first seen point).
 *
 * Air drag is not modelled (a tennis ball loses ~20-30% of its speed over a court length), so the fit is done on the
 * part of the flight that is seen and the clearance is read inside or very near it. Measured on simulated flights with
 * marks off by ~1.5 px: clearance within ~2 cm (median) / ~8 cm (90%), speed within ~4% (median) / ~9% (90%); see tests/flight3d.test.ts.
 */
import { netHeightAt, projectPoint, backProject, type Mat34, type World } from '@/lib/analytics/calibration/camera';
import { COURT_LENGTH } from '@/lib/analytics/calibration/court';

export const G = 9.81;
export const NET_Y = COURT_LENGTH / 2;

export interface PixelObs { t: number; x: number; y: number }
export interface Arc {
  /** Real-time origin (video seconds of the first observation). */
  t0: number;
  /** Video seconds per real second (the slow-motion factor; 1 = normal speed). */
  slow: number;
  p0: World;
  v: World;
}
export interface FlightFit {
  arc: Arc;
  /** Reprojection error, px rms. */
  rmsPx: number;
  n: number;
}

/** Where the arc is at video time t (court metres). */
export function arcAt(a: Arc, t: number): World {
  const s = (t - a.t0) / a.slow;
  return { x: a.p0.x + a.v.x * s, y: a.p0.y + a.v.y * s, z: a.p0.z + a.v.z * s - 0.5 * G * s * s };
}

function residuals(P: Mat34, obs: readonly PixelObs[], t0: number, slow: number, q: number[]): number[] | null {
  const a: Arc = { t0, slow, p0: { x: q[0], y: q[1], z: q[2] }, v: { x: q[3], y: q[4], z: q[5] } };
  const r: number[] = [];
  for (const o of obs) {
    const p = projectPoint(P, arcAt(a, o.t));
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    r.push(p.x - o.x, p.y - o.y);
  }
  return r;
}

const ss = (r: number[]) => r.reduce((s, x) => s + x * x, 0);

/** Solve the 6x6 system A x = b (Gaussian elimination, partial pivoting); null when singular. */
function solveN(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-14) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < n; r++) { const k = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c]; x[i] = s / M[i][i]; }
  return x;
}

/**
 * A first guess: each pixel lifted onto a plane at a typical ball height, then a straight line through those points in
 * time, and a vertical speed that starts the arc going up a little. Levenberg-Marquardt does the rest.
 */
function initialGuess(P: Mat34, obs: readonly PixelObs[], t0: number, slow: number, h: number): number[] | null {
  const pts: Array<{ s: number; x: number; y: number }> = [];
  for (const o of obs) { const g = backProject(P, o, h); if (g) pts.push({ s: (o.t - t0) / slow, x: g.x, y: g.y }); }
  if (pts.length < 3) return null;
  const n = pts.length, ms = pts.reduce((a, p) => a + p.s, 0) / n;
  const mx = pts.reduce((a, p) => a + p.x, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
  let sss = 0, sx = 0, sy = 0;
  for (const p of pts) { sss += (p.s - ms) ** 2; sx += (p.s - ms) * (p.x - mx); sy += (p.s - ms) * (p.y - my); }
  if (sss < 1e-12) return null;
  const vx = sx / sss, vy = sy / sss;
  const span = pts[n - 1].s - pts[0].s;
  return [mx - vx * ms, my - vy * ms, h, vx, vy, 0.5 * G * span];
}

/**
 * Fit a gravity arc to a flight's pixels. `slow` = how many times slower than real life the video plays (1 = normal).
 * null when there are too few points, the fit fails or does not explain the pixels (rms above `maxRmsPx`).
 */
export function fitFlight(P: Mat34, obs: readonly PixelObs[], slow = 1, opts: { maxRmsPx?: number } = {}): FlightFit | null {
  if (obs.length < 6 || !(slow > 0)) return null;
  const t0 = obs[0].t;
  const maxRms = opts.maxRmsPx ?? 6;
  let best: { q: number[]; e: number } | null = null;
  // Several starting heights: the depth of a single camera's first guess can be far off.
  for (const h of [0.6, 1.0, 1.6, 2.4]) {
    const q0 = initialGuess(P, obs, t0, slow, h);
    if (!q0) continue;
    const r0 = residuals(P, obs, t0, slow, q0);
    if (!r0) continue;
    let q: number[] = q0, r: number[] = r0;
    let e = ss(r), lambda = 1e-2;
    for (let it = 0; it < 60; it++) {
      // Numerical Jacobian (2N x 6).
      const J: number[][] = r.map(() => new Array<number>(6).fill(0));
      let ok = true;
      for (let k = 0; k < 6; k++) {
        const d = Math.max(1e-6, Math.abs(q[k]) * 1e-6);
        const qk = q.slice(); qk[k] += d;
        const rk = residuals(P, obs, t0, slow, qk);
        if (!rk) { ok = false; break; }
        for (let i = 0; i < r.length; i++) J[i][k] = (rk[i] - r[i]) / d;
      }
      if (!ok) break;
      const JtJ = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => J.reduce((s, row) => s + row[i] * row[j], 0)));
      const Jtr = Array.from({ length: 6 }, (_, i) => J.reduce((s, row, n) => s + row[i] * r[n], 0));
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const A = JtJ.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) + 1e-9 : v)));
        const step = solveN(A, Jtr.map((v) => -v));
        if (!step) { lambda *= 10; continue; }
        const qn: number[] = q.map((v, i) => v + step[i]);
        const rn = residuals(P, obs, t0, slow, qn);
        if (rn && ss(rn) < e) { q = qn; r = rn; const de = e - ss(rn); e = ss(rn); lambda = Math.max(1e-7, lambda / 3); improved = true; if (de < 1e-10 * (1 + e)) it = 999; break; }
        lambda *= 10;
      }
      if (!improved) break;
    }
    if (!best || e < best.e) best = { q, e };
  }
  if (!best) return null;
  const rmsPx = Math.sqrt(best.e / obs.length);
  if (!Number.isFinite(rmsPx) || rmsPx > maxRms) return null;
  const q = best.q;
  return { arc: { t0, slow, p0: { x: q[0], y: q[1], z: q[2] }, v: { x: q[3], y: q[4], z: q[5] } }, rmsPx, n: obs.length };
}

export interface NetCrossing {
  /** Video time when the arc crosses the net plane. */
  t: number;
  /** Where along the net (court x, metres) and how high the ball is there. */
  x: number;
  z: number;
  /** Height above the net tape at that x, metres (negative = into the net). */
  clearance: number;
  /** True when the crossing lies inside the seen part of the flight (not extrapolated). */
  seen: boolean;
}

/**
 * Where the arc crosses the net plane (court y = NET_Y). `seenFrom`/`seenTo` (video seconds) bound the observed part;
 * a crossing more than `maxExtrapolateSec` (real seconds) outside it is not trusted (null).
 */
export function netCrossing(a: Arc, seenFrom: number, seenTo: number, maxExtrapolateSec = 0.12): NetCrossing | null {
  if (Math.abs(a.v.y) < 0.5) return null;
  const s = (NET_Y - a.p0.y) / a.v.y;
  const t = a.t0 + s * a.slow;
  const out = Math.max(seenFrom - t, t - seenTo, 0) / a.slow;
  if (out > maxExtrapolateSec || s < -maxExtrapolateSec) return null;
  const w = arcAt(a, t);
  return { t, x: w.x, z: w.z, clearance: w.z - netHeightAt(w.x), seen: out === 0 };
}

/** Speed of the arc at video time t, km/h (real time). */
export function arcSpeedKmh(a: Arc, t: number): number {
  const s = (t - a.t0) / a.slow;
  return 3.6 * Math.hypot(a.v.x, a.v.y, a.v.z - G * s);
}
