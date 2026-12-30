/**
 * Smoothing for a finished clip, without delay: the calmest path near the seen places, found over the whole clip at once from both sides in time. Pure.
 * A bend of the path costs about its size, not its square: a quiet joint gets a calm line, a real swing may still bend.
 * Places the net is unsure of, or that lie off the path, count less.
 */
/** Settings, tuned at 60 pictures per second on two clips and tested on others: price of a bend; below this bend (heights per picture²) the price is its square; how far off the path a place may lie (heights); from this sureness on a place counts fully; rounds. */
export const CALM = { bend: 30, small: 0.001, off: 0.015, full: 0.6, rounds: 8 };

export interface SmoothInput {
  n: number; joints: number;
  /** n x joints x 2 pixels; n x joints sureness (0 = not shown, its place is not read); the player's height per picture. */
  xy: ArrayLike<number>; sure: ArrayLike<number>; h: ArrayLike<number>;
  /** Pictures that are the first after a scene cut. */ cuts?: readonly number[];
  fps?: number;
}
/** n x joints x 2 pixels, NaN where the sureness is 0. */
export function smoothTrack({ n, joints, xy, sure, h, cuts = [], fps = 60 }: SmoothInput, set = CALM): Float64Array {
  const out = new Float64Array(n * joints * 2).fill(NaN), f = 60 / fps, small = set.small * f * f, bend = set.bend / f ** 4;
  const ends = [0, ...[...new Set(cuts)].filter((c) => c > 0 && c < n).sort((a, b) => a - b), n];
  for (let s = 0; s + 1 < ends.length; s++) for (let j = 0; j < joints; j++) {
    const from = ends[s], m = ends[s + 1] - from, w0 = new Float64Array(m), x = new Float64Array(m), y = new Float64Array(m);
    let seen = 0;
    for (let i = 0; i < m; i++) {
      const q = (from + i) * joints + j, u = sure[q];
      if (!(u > 0)) continue;
      seen++; w0[i] = Math.min(u, set.full) / set.full; x[i] = xy[2 * q] / h[from + i]; y[i] = xy[2 * q + 1] / h[from + i];
      out[2 * q] = xy[2 * q]; out[2 * q + 1] = xy[2 * q + 1];
    }
    if (m < 6 || seen < 4) continue;
    const w = w0.slice(), g = new Float64Array(m - 2).fill(bend), a = new Float64Array(m), b = new Float64Array(m), c = new Float64Array(m), X = new Float64Array(m), Y = new Float64Array(m);
    for (let r = 0; r < set.rounds; r++) {
      // (w + bends) p = w x : five bands, a = diagonal, b and c = next to it
      b.fill(0); c.fill(0);
      for (let i = 0; i < m; i++) { a[i] = w[i] + 1e-7; X[i] = w[i] * x[i]; Y[i] = w[i] * y[i]; }
      for (let i = 0; i < m - 2; i++) { a[i] += g[i]; a[i + 1] += 4 * g[i]; a[i + 2] += g[i]; b[i] -= 2 * g[i]; b[i + 1] -= 2 * g[i]; c[i] += g[i]; }
      for (let i = 0; i < m; i++) {
        for (const [k, v] of [[1, b[i]], [2, c[i]]]) {
          if (i + k >= m || !v) continue;
          const t = v / a[i];
          a[i + k] -= t * v; X[i + k] -= t * X[i]; Y[i + k] -= t * Y[i];
          if (k === 1) b[i + 1] -= t * c[i];
        }
      }
      for (let i = m - 1; i >= 0; i--) {
        X[i] = (X[i] - (i + 1 < m ? b[i] * X[i + 1] : 0) - (i + 2 < m ? c[i] * X[i + 2] : 0)) / a[i];
        Y[i] = (Y[i] - (i + 1 < m ? b[i] * Y[i + 1] : 0) - (i + 2 < m ? c[i] * Y[i + 2] : 0)) / a[i];
      }
      for (let i = 0; i < m - 2; i++) g[i] = bend / Math.sqrt(((X[i] - 2 * X[i + 1] + X[i + 2]) ** 2 + (Y[i] - 2 * Y[i + 1] + Y[i + 2]) ** 2) / small ** 2 + 1);
      for (let i = 0; i < m; i++) w[i] = w0[i] / Math.sqrt(1 + ((X[i] - x[i]) ** 2 + (Y[i] - y[i]) ** 2) / set.off ** 2);
    }
    for (let i = 0; i < m; i++) if (w0[i] > 0) { const q = ((from + i) * joints + j) * 2; out[q] = X[i] * h[from + i]; out[q + 1] = Y[i] * h[from + i]; }
  }
  return out;
}
