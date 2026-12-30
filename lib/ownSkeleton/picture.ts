/**
 * The input picture of the skeleton net, straight from the video picture in one step: every output pixel is the average of a box as wide
 * as the shrinking (never thinner than one pixel), black outside the picture. The net was trained that way; plain linear shrinking is not the same.
 */
import type * as TF from '@tensorflow/tfjs-core';
import { IN_H, IN_W, PLAYER_PX } from './net';

/** Where the player is: waist (x, y) and standing height h, video pixels. */
export interface Win { x: number; y: number; h: number }
/** Per output pixel the source pixels and their shares, flat: [k0, w0, k1, w1, ...]. */
export type Shares = number[][];

/** Output pixel i of m looks at source place c + (i - m/2) / s; n source pixels. */
export function shares(n: number, c: number, s: number, m: number): Shares {
  const r = Math.max(1 / s, 1) / 2, out: Shares = [];
  for (let i = 0; i < m; i++) {
    const x = c + (i - m / 2) / s, a = x - r, b = x + r, q: number[] = [];
    for (let k = Math.max(0, Math.floor(a + 0.5)); k <= Math.min(n - 1, Math.ceil(b + 0.5)); k++) {
      const v = Math.min(b, k + 0.5) - Math.max(a, k - 0.5);
      if (v > 0) q.push(k, v / (2 * r));
    }
    out.push(q);
  }
  return out;
}
export function windowShares(w: number, h: number, q: Win): [Shares, Shares] {
  const s = PLAYER_PX / q.h;
  return [shares(h, q.y - 0.08 * q.h, s, IN_H), shares(w, q.x, s, IN_W)];
}
/** A whole picture shrunk to H x W. */
export function wholeShares(w: number, h: number, W: number, H: number): [Shares, Shares] {
  const f = (n: number, m: number) => shares(n, (n - 1) / 2 + n / m / 2, m / n, m);
  return [f(h, H), f(w, W)];
}
/** Input pixels back to video pixels. */
export const toVideo = (x: number, y: number, q: Win): [number, number] => [((x - IN_W / 2) * q.h) / PLAYER_PX + q.x, ((y - IN_H / 2) * q.h) / PLAYER_PX + q.y - 0.08 * q.h];

/** One video picture the net can look into. `take` gives [rows, columns, 3], RGB 0..1. */
export interface Picture { w: number; h: number; take(tf: typeof TF, rows: Shares, cols: Shares): TF.Tensor3D }

/** From plain bytes (tests, or no graphics chip). */
export class BytesPicture implements Picture {
  constructor(readonly data: ArrayLike<number>, readonly w: number, readonly h: number, private readonly step = 4) {}
  take(tf: typeof TF, rows: Shares, cols: Shares): TF.Tensor3D {
    const H = rows.length, W = cols.length, out = new Float32Array(H * W * 3), kept = new Map<number, Float32Array>(), { data, step } = this;
    const row = (k: number) => {
      let r = kept.get(k);
      if (!r) {
        r = new Float32Array(W * 3);
        for (let x = 0; x < W; x++) { const q = cols[x]; for (let j = 0; j < q.length; j += 2) { const p = (k * this.w + q[j]) * step, v = q[j + 1] / 255; r[3 * x] += data[p] * v; r[3 * x + 1] += data[p + 1] * v; r[3 * x + 2] += data[p + 2] * v; } }
        kept.set(k, r);
      }
      return r;
    };
    for (let y = 0; y < H; y++) {
      const q = rows[y];
      for (let j = 0; j < q.length; j += 2) { const r = row(q[j]), v = q[j + 1], o = y * W * 3; for (let i = 0; i < r.length; i++) out[o + i] += r[i] * v; }
      if (q.length) for (const k of [...kept.keys()]) if (k < q[0]) kept.delete(k);
    }
    return tf.tensor3d(out, [H, W, 3]);
  }
}

/** From a canvas: the same averages as two matrix products on the graphics chip; only the part that is needed goes there. */
export class CanvasPicture implements Picture {
  private static part: HTMLCanvasElement | null = null;
  constructor(readonly canvas: HTMLCanvasElement, readonly w = canvas.width, readonly h = canvas.height) {}
  take(tf: typeof TF, rows: Shares, cols: Shares): TF.Tensor3D {
    const range = (s: Shares) => { let a = Infinity, b = -1; for (const q of s) if (q.length) { a = Math.min(a, q[0]); b = Math.max(b, q[q.length - 2]); } return [a, b - a + 1]; };
    const [y0, H] = range(rows), [x0, W] = range(cols);
    if (!(H > 0 && W > 0)) return tf.zeros([rows.length, cols.length, 3]);
    const part = (CanvasPicture.part ??= document.createElement('canvas')); // drawn, not read back: the pixels stay on the graphics chip
    part.width = W; part.height = H; part.getContext('2d')!.drawImage(this.canvas, x0, y0, W, H, 0, 0, W, H);
    const table = (s: Shares, from: number, n: number) => { const m = new Float32Array(s.length * n); s.forEach((q, i) => { for (let j = 0; j < q.length; j += 2) m[i * n + q[j] - from] = q[j + 1]; }); return m; };
    return tf.tidy(() => {
      const p = tf.transpose(tf.div(tf.browser.fromPixels(part), 255), [2, 0, 1]);
      const A = tf.tile(tf.tensor3d(table(rows, y0, H), [1, rows.length, H]), [3, 1, 1]), B = tf.tile(tf.tensor3d(table(cols, x0, W), [1, cols.length, W]), [3, 1, 1]);
      return tf.transpose(tf.matMul(tf.matMul(A, p as TF.Tensor3D), B, false, true), [1, 2, 0]) as TF.Tensor3D;
    });
  }
}
