/**
 * Joins the single pictures over time: one steady place per joint, or nothing. Pure.
 * 1 best path of whole arms and whole legs, left and right together: each joint may also come from the other side's map, so the sides
 *   stay with the player when the net names them wrongly for some pictures in a swing; 2 lone jumps out;
 * 3 gaps up to 0.1 s bridged; 4 light smoothing that follows fast wrists; 5 nothing shown where not sure.
 */
import { PLACES } from './maps';

/** Ears and eyes. */
const PAIRS = [[3, 4], [1, 2]];
/** Whole limbs, left and right: shoulder-elbow-wrist and hip-knee-ankle. */
const LIMBS = [[[5, 7, 9], [6, 8, 10]], [[11, 13, 15], [12, 14, 16]]];
/** Limbs offered per picture and side; the price of a joint taken from the other side's map; of a bone too long; of both sides on one place, and how near that is. */
const OFFERS = 24, OTHER = 0.8, TOO_LONG = 4, SAME = 1.2, NEAR = [0.05, 0.05, 0.035];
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

interface Offers { x: Float64Array; u: Float64Array; k: Int32Array }
/** What it costs to go from each limb of one picture to each limb of the next. */
function limbMoves(p: Offers, q: Offers, r: number[]): Float64Array {
  const M = OFFERS, t = new Float64Array(M * M);
  for (let a = 0; a < M; a++) for (let b = 0; b < M; b++) for (let m = 0; m < 3; m++) t[a * M + b] += moveCost(Math.hypot(p.x[a * 6 + 2 * m] - q.x[b * 6 + 2 * m], p.x[a * 6 + 2 * m + 1] - q.x[b * 6 + 2 * m + 1]) / r[m]);
  return t;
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
  const cut = new Set(cuts), f = 60 / fps, reach = REACH.map((r) => r * f), gap = Math.max(1, Math.round(0.1 * fps)), half = Math.max(2, Math.round((8 * fps) / 60)), side = Math.max(1, Math.round((3 * fps) / 60));
  const X = (i: number, j: number, k: number, a: number) => xy[((i * 17 + j) * K + k) * 2 + a] / h[i], U = (i: number, j: number, k: number) => -Math.log(w[(i * 17 + j) * K + k] + 2e-3);
  const move = (i: number, j: number, k: number, r: number) => { const t = new Float64Array(k * k); for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) t[a * k + b] = moveCost(Math.hypot(X(i - 1, j, a, 0) - X(i, j, b, 0), X(i - 1, j, a, 1) - X(i, j, b, 1)) / r); return t; };
  /** Joint j of picture i sits on place k; from 4 on: place k - 4 of the `other` side. */
  const put = (i: number, j: number, k: number, other = j) => { const own = other === j || k < 4, o = (i * 17 + (own ? j : other)) * K + (own ? k : k - 4); P[(i * 17 + j) * 2] = xy[2 * o]; P[(i * 17 + j) * 2 + 1] = xy[2 * o + 1]; Q[i * 17 + j] = own ? w[o] : w[o] * 0.9; };
  /** The cheapest whole limbs of one side in picture i. */
  const offers = (i: number, side: number[], other: number[], long: number[]): Offers => {
    const c = side.map((j, m) => {
      const o: { x: number; y: number; u: number; k: number }[] = [];
      for (let k = 0; k < 4; k++) o.push({ x: X(i, j, k, 0), y: X(i, j, k, 1), u: U(i, j, k), k });
      for (let k = 0; k < 4; k++) { const x = X(i, other[m], k, 0), y = X(i, other[m], k, 1), u = U(i, other[m], k) + OTHER; if (!o.some((q) => q.k < 4 && Math.hypot(q.x - x, q.y - y) < 0.02 && q.u <= u)) o.push({ x, y, u, k: k + 4 }); }
      return o;
    });
    const all: { u: number; t: (typeof c)[0] }[] = [];
    for (const a of c[0]) for (const b of c[1]) { const d1 = Math.max(0, Math.hypot(a.x - b.x, a.y - b.y) / long[0] - 1); for (const e of c[2]) all.push({ u: a.u + b.u + e.u + TOO_LONG * (d1 + Math.max(0, Math.hypot(b.x - e.x, b.y - e.y) / long[1] - 1)), t: [a, b, e] }); }
    all.sort((p, q) => p.u - q.u);
    const out: Offers = { x: new Float64Array(OFFERS * 6), u: new Float64Array(OFFERS), k: new Int32Array(OFFERS * 3) };
    for (let s = 0; s < OFFERS; s++) { const q = all[s]; out.u[s] = q.u; q.t.forEach((p, m) => { out.x[s * 6 + 2 * m] = p.x; out.x[s * 6 + 2 * m + 1] = p.y; out.k[s * 3 + m] = p.k; }); }
    return out;
  };
  { // nose
    const own = new Float64Array(n * K); for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) own[i * K + k] = U(i, 0, k);
    cheapest(n, K, own, (i) => (cut.has(i) ? null : move(i, 0, K, reach[0] * 1.5))).forEach((k, i) => put(i, 0, k));
  }
  for (const [l, r] of PAIRS) {
    const own = new Float64Array(n * 16);
    for (let i = 0; i < n; i++) for (let s = 0; s < 16; s++) { const a = s >> 2, b = s & 3; own[i * 16 + s] = U(i, l, a) + U(i, r, b); }
    cheapest(n, 16, own, (i) => {
      if (cut.has(i)) return null;
      const a = move(i, l, 4, reach[l]), b = move(i, r, 4, reach[r]), t = new Float64Array(256);
      for (let s = 0; s < 16; s++) for (let u = 0; u < 16; u++) t[s * 16 + u] = a[(s >> 2) * 4 + (u >> 2)] + b[(s & 3) * 4 + (u & 3)];
      return t;
    }).forEach((s, i) => { put(i, l, s >> 2); put(i, r, s & 3); });
  }
  for (const [left, right] of LIMBS) {
    const long = [0, 1].map((m) => BONES.find((b) => b[0] === left[m])![2]), rch = left.map((j) => reach[j]);
    const L = Array.from({ length: n }, (_, i) => offers(i, left, right, long)), R = Array.from({ length: n }, (_, i) => offers(i, right, left, long));
    const M = OFFERS, from = new Int32Array(n * M * M);        // from: state a * M + b of the picture before
    let c = new Float64Array(M * M);
    for (let i = 0; i < n; i++) {
      const next = new Float64Array(M * M);
      if (i && cut.has(i)) { let b = 0; for (let s = 1; s < M * M; s++) if (c[s] < c[b]) b = s; next.fill(c[b]); from.fill(b, i * M * M, (i + 1) * M * M); }
      else if (i) {
        const tl = limbMoves(L[i - 1], L[i], rch), tr = limbMoves(R[i - 1], R[i], rch), z = new Float64Array(M * M), at = new Int32Array(M * M);
        for (let a = 0; a < M; a++) for (let b0 = 0; b0 < M; b0++) { let v = Infinity, k = 0; for (let a0 = 0; a0 < M; a0++) { const q = c[a0 * M + b0] + tl[a0 * M + a]; if (q < v) { v = q; k = a0; } } z[a * M + b0] = v; at[a * M + b0] = k; }
        for (let a = 0; a < M; a++) for (let b = 0; b < M; b++) { let v = Infinity, k = 0; for (let b0 = 0; b0 < M; b0++) { const q = z[a * M + b0] + tr[b0 * M + b]; if (q < v) { v = q; k = b0; } } next[a * M + b] = v; from[(i * M + a) * M + b] = at[a * M + k] * M + k; }
      }
      for (let a = 0; a < M; a++) for (let b = 0; b < M; b++) { let v = L[i].u[a] + R[i].u[b]; for (let m = 0; m < 3; m++) v += SAME * Math.max(0, 1 - Math.hypot(L[i].x[a * 6 + 2 * m] - R[i].x[b * 6 + 2 * m], L[i].x[a * 6 + 2 * m + 1] - R[i].x[b * 6 + 2 * m + 1]) / NEAR[m]); next[a * M + b] += v; }
      c = next;
    }
    let s = 0; for (let k = 1; k < M * M; k++) if (c[k] < c[s]) s = k;
    for (let i = n - 1; i >= 0; i--) {
      const a = Math.floor(s / M);
      for (let m = 0; m < 3; m++) { put(i, left[m], L[i].k[a * 3 + m], right[m]); put(i, right[m], R[i].k[(s % M) * 3 + m], left[m]); }
      s = from[i * M * M + s];
    }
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
      const p0 = Math.max(0, i - side), p1 = Math.min(n - 1, i + side), v = Math.hypot(x[2 * p1] - x[2 * p0], x[2 * p1 + 1] - x[2 * p0 + 1]) / Math.max(1, p1 - p0) / f, width = (4 / (1 + v / 0.012) + 1) / f, k = v > 0.006 ? 3 : 2;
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
