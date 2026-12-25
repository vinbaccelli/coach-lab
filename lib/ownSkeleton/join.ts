/**
 * Joins the single pictures over time: one steady place per joint, or nothing. Pure.
 * 1 best path through the places, left and right together so they cannot sit on the same limb or trade places; 2 lone jumps out;
 * 3 gaps up to 0.1 s bridged; 4 light smoothing that follows fast wrists; 5 nothing shown where not sure.
 */
import { PLACES } from './maps';

const PAIRS = [[5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [3, 4], [1, 2]];
/** Bones [inner joint, outer joint, longest length] (of the player's height). */
const BONES = [[5, 7, 0.24], [7, 9, 0.22], [6, 8, 0.24], [8, 10, 0.22], [11, 13, 0.27], [13, 15, 0.28], [12, 14, 0.27], [14, 16, 0.28]];
/** How far a joint usually moves in 1/60 s (of the player's height). */
const REACH = [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.045, 0.045, 0.08, 0.08, 0.02, 0.02, 0.035, 0.035, 0.045, 0.045];

export interface JoinInput {
  n: number;
  /** n x 17 x 6 x 2 video pixels; n x 17 x 6 shares; the player's height per picture. */
  xy: ArrayLike<number>; w: ArrayLike<number>; h: ArrayLike<number>;
  /** Pictures that are the first after a scene cut. */ cuts?: readonly number[];
  /** Pictures per second (60 is what it was tuned on). */ fps?: number;
}
/** n x 17 x 2 video pixels (NaN = not shown) and n x 17 sureness. */
export interface Joined { xy: Float64Array; sure: Float64Array }

const median = (v: number[]) => { v.sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const moveCost = (d: number) => Math.min(0.5 * d * d, 1.5 * d) + Math.max(0, d - 3);

/** Cheapest row of states: `own` n x k, `step(i)` k x k from picture i-1 to i, null after a cut. */
function cheapest(n: number, k: number, own: Float64Array, step: (i: number) => Float64Array | null): Int32Array {
  let c = own.slice(0, k);
  const from = new Int32Array(n * k), out = new Int32Array(n);
  for (let i = 1; i < n; i++) {
    const t = step(i), next = new Float64Array(k);
    for (let b = 0; b < k; b++) {
      let best = Infinity, at = 0;
      for (let a = 0; a < k; a++) { const v = c[a] + (t ? t[a * k + b] : 0); if (v < best) { best = v; at = a; } }
      next[b] = best + own[i * k + b]; from[i * k + b] = at;
    }
    c = next;
  }
  for (let a = 1; a < k; a++) if (c[a] < c[out[n - 1]]) out[n - 1] = a;
  for (let i = n - 1; i > 0; i--) out[i - 1] = from[i * k + out[i]];
  return out;
}

/** Solves the k x k system (row by row, k <= 3). */
function solve(M: number[][], k: number): number[] | null {
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-14) return null;
    for (let r = 0; r < k; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let q = c; q < M[r].length; q++) M[r][q] -= f * M[c][q]; }
  }
  return M.slice(0, k).flatMap((r, i) => r.slice(k).map((v) => v / r[i]));
}

export function joinSkeleton({ n, xy, w, h, cuts = [], fps = 60 }: JoinInput, sureFrom = 0.12): Joined {
  const K = PLACES, P = new Float64Array(n * 34), Q = new Float64Array(n * 17), S = new Float64Array(n * 17), O = new Float64Array(n * 34).fill(NaN);
  if (!n) return { xy: O, sure: S };
  const cut = new Set(cuts), f = 60 / fps, reach = REACH.map((r) => r * f), gap = Math.max(1, Math.round(0.1 * fps)), half = Math.max(2, Math.round((3 * fps) / 60));
  const X = (i: number, j: number, k: number, a: number) => xy[((i * 17 + j) * K + k) * 2 + a] / h[i], U = (i: number, j: number, k: number) => -Math.log(w[(i * 17 + j) * K + k] + 2e-3);
  const move = (i: number, j: number, k: number, r: number) => { const t = new Float64Array(k * k); for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) t[a * k + b] = moveCost(Math.hypot(X(i - 1, j, a, 0) - X(i, j, b, 0), X(i - 1, j, a, 1) - X(i, j, b, 1)) / r); return t; };
  const put = (i: number, j: number, k: number) => { const o = (i * 17 + j) * K + k; P[(i * 17 + j) * 2] = xy[2 * o]; P[(i * 17 + j) * 2 + 1] = xy[2 * o + 1]; Q[i * 17 + j] = w[o]; };
  { // nose
    const own = new Float64Array(n * K); for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) own[i * K + k] = U(i, 0, k);
    cheapest(n, K, own, (i) => (cut.has(i) ? null : move(i, 0, K, reach[0] * 1.5))).forEach((k, i) => put(i, 0, k));
  }
  for (const [l, r] of PAIRS) {
    const far = l === 5 || l === 7 || l === 11 || l === 13 ? 0.05 : 0.035, own = new Float64Array(n * 16);
    for (let i = 0; i < n; i++) for (let s = 0; s < 16; s++) { const a = s >> 2, b = s & 3; own[i * 16 + s] = U(i, l, a) + U(i, r, b) + (l > 4 ? 1.2 * Math.max(0, 1 - Math.hypot(X(i, l, a, 0) - X(i, r, b, 0), X(i, l, a, 1) - X(i, r, b, 1)) / far) : 0); }
    cheapest(n, 16, own, (i) => {
      if (cut.has(i)) return null;
      const a = move(i, l, 4, reach[l]), b = move(i, r, 4, reach[r]), t = new Float64Array(256);
      for (let s = 0; s < 16; s++) for (let u = 0; u < 16; u++) t[s * 16 + u] = a[(s >> 2) * 4 + (u >> 2)] + b[(s & 3) * 4 + (u & 3)];
      return t;
    }).forEach((s, i) => { put(i, l, s >> 2); put(i, r, s & 3); });
  }
  const C = Q.slice(), px = (i: number, j: number, a: number) => P[(i * 17 + j) * 2 + a];
  for (const [a, b, longest] of BONES) for (let i = 0; i < n; i++) if (Math.hypot(px(i, a, 0) - px(i, b, 0), px(i, a, 1) - px(i, b, 1)) / h[i] > longest * 1.15) C[i * 17 + b] *= 0.2; // longer than any body has: the outer joint is wrong
  const seg = new Int32Array(n); for (let i = 1; i < n; i++) seg[i] = seg[i - 1] + (cut.has(i) ? 1 : 0);
  for (let j = 0; j < 17; j++) {
    const q = Array.from({ length: n }, (_, i) => C[i * 17 + j]);
    for (let i = 0; i < n; i++) {
      let c = median([q[Math.max(0, i - 1)], q[i], q[Math.min(n - 1, i + 1)]]) * 0.5 + q[i] * 0.5;
      const d = [0, 1].map((a) => { const v: number[] = []; for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) v.push(px(k, j, a) / h[k]); return px(i, j, a) / h[i] - median(v); });
      if (Math.hypot(d[0], d[1]) > reach[j] * 2) c *= 0.3; // a lone jump
      S[i * 17 + j] = c >= sureFrom ? c : 0;
    }
    const x = new Float64Array(n * 2), s0 = Array.from({ length: n }, (_, i) => S[i * 17 + j]);
    let last = -1;
    for (let i = 0; i < n; i++) {
      x[2 * i] = px(i, j, 0) / h[i]; x[2 * i + 1] = px(i, j, 1) / h[i];
      if (!s0[i]) continue;
      if (last >= 0 && i - last > 1 && i - last <= gap + 1 && seg[i] === seg[last]) for (let t = last + 1; t < i; t++) {
        const u = (t - last) / (i - last);
        for (const a of [0, 1]) x[2 * t + a] = (px(last, j, a) * (1 - u) + px(i, j, a) * u) / h[t];
        S[t * 17 + j] = Math.min(s0[last], s0[i]) * 0.5;
      }
      last = i;
    }
    for (let i = 0; i < n; i++) {
      if (!(S[i * 17 + j] > 0)) continue;
      const o = (i * 17 + j) * 2; O[o] = x[2 * i] * h[i]; O[o + 1] = x[2 * i + 1] * h[i];
      const v = i > 0 && i < n - 1 ? Math.hypot(x[2 * i + 2] - x[2 * i - 2], x[2 * i + 3] - x[2 * i - 1]) / 2 / f : 0, width = (1.6 / (1 + v / 0.012) + 0.6) / f, k = v > 0.006 ? 3 : 2;
      const M = Array.from({ length: k }, () => new Array<number>(k + 2).fill(0));
      let many = 0;
      for (let t = Math.max(0, i - half); t <= Math.min(n - 1, i + half); t++) {
        const g = seg[t] === seg[i] ? S[t * 17 + j] * Math.exp(-0.5 * ((t - i) / width) ** 2) : 0;
        if (g > 1e-6) many++;
        const T = [1, t - i, (t - i) ** 2];
        for (let a = 0; a < k; a++) { for (let b = 0; b < k; b++) M[a][b] += g * T[a] * T[b]; M[a][k] += g * T[a] * x[2 * t]; M[a][k + 1] += g * T[a] * x[2 * t + 1]; }
      }
      if (many < Math.min(4, 2 * half)) continue;
      for (let a = 0; a < k; a++) M[a][a] += 1e-9;
      const c = solve(M, k);
      if (c) { O[o] = c[0] * h[i]; O[o + 1] = c[1] * h[i]; }
    }
  }
  return { xy: O, sure: S };
}
