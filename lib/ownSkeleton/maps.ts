/** Reading the maps: up to six places per joint with the share of the map that lies there. Pure. */
import { OUT_H, OUT_W } from './net';
export const PLACES = 6;

/** One picture's places: `xy` 17 x 6 x 2 input pixels, `w` 17 x 6 shares (0 = no such place). */
export interface Places { xy: Float32Array; w: Float32Array }

export function readMaps(m: ArrayLike<number>, off = 0): Places {
  const N = OUT_H * OUT_W, p = new Float32Array(N), xy = new Float32Array(17 * PLACES * 2), w = new Float32Array(17 * PLACES);
  const at = (y: number, x: number) => (y < 0 || x < 0 || y >= OUT_H || x >= OUT_W ? 0 : p[y * OUT_W + x]);
  for (let j = 0; j < 17; j++) {
    let mx = -Infinity, sum = 0;
    for (let i = 0; i < N; i++) mx = Math.max(mx, m[off + i * 17 + j]);
    for (let i = 0; i < N; i++) sum += p[i] = Math.exp(m[off + i * 17 + j] - mx);
    for (let i = 0; i < N; i++) p[i] /= sum;
    const tops: Array<[number, number, number]> = [];
    for (let y = 0; y < OUT_H; y++) for (let x = 0; x < OUT_W; x++) {
      const v = at(y, x);
      if (v < 1e-7) continue;
      let top = true;
      for (let b = -1; b < 2 && top; b++) for (let a = -1; a < 2; a++) if (at(y + b, x + a) > v) { top = false; break; }
      if (top) tops.push([v, y, x]);
    }
    tops.sort((a, b) => b[0] - a[0]);
    for (let k = 0; k < PLACES; k++) {
      const o = j * PLACES + k, c = tops[k];
      if (!c) { xy[2 * o] = xy[2 * j * PLACES]; xy[2 * o + 1] = xy[2 * j * PLACES + 1]; continue; }
      let s = 0, sx = 0, sy = 0;
      for (let b = -2; b < 3; b++) for (let a = -2; a < 3; a++) { const v = at(c[1] + b, c[2] + a); s += v; sx += v * (c[2] + a); sy += v * (c[1] + b); }
      xy[2 * o] = (sx / s) * 4 + 1.5; xy[2 * o + 1] = (sy / s) * 4 + 1.5; w[o] = s;
    }
  }
  return { xy, w };
}
