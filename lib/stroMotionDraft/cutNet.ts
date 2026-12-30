/**
 * Our own player + racket cut-out network in the browser. Own architecture, own weights trained from zero on our own recordings.
 *
 * Three pictures go in: the one to cut, and the ones about 1/12 s before and after it. What moves with the player and is not court is
 * what a fast racket looks like, so the neighbours are what keep a blurred racket in the cut. Runs through TensorFlow.js, which the app
 * already ships. This file has no canvas and no video in it (cutNetPass.ts does), so all of it is tested without a browser.
 */
import type * as TF from '@tensorflow/tfjs-core';

export interface CutLayer { dw: boolean; k: number; s: number; d: number; cin: number; cout: number; w: string; b: string }
/** One step: a convolution, or a depthwise + pointwise pair whose third entry says if the input is added back. */
export type CutStep = [CutLayer] | [CutLayer, CutLayer, 0 | 1];
export interface CutModel { size: number; stages: Record<string, CutStep[]> }

/** float16 base64 -> numbers. */
export function f16(b64: string): Float32Array {
  const bin = atob(b64), out = new Float32Array(bin.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const h = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8), e = (h >> 10) & 31, m = h & 1023;
    out[i] = (h & 32768 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  }
  return out;
}

type Loaded = { L: CutLayer; w: TF.Tensor4D; b: TF.Tensor1D };

export class CutNet {
  private readonly st: Record<string, Array<{ a: Loaded; p?: Loaded; add: boolean }>> = {};
  constructor(private readonly tf: typeof TF, readonly model: CutModel) {
    const load = (L: CutLayer): Loaded => ({ L, b: tf.tensor1d(f16(L.b)), w: tf.tensor4d(f16(L.w), L.dw ? [L.k, L.k, L.cin, 1] : [L.k, L.k, L.cin, L.cout]) });
    for (const [n, list] of Object.entries(model.stages)) this.st[n] = list.map((q) => ({ a: load(q[0]), p: q[1] ? load(q[1]) : undefined, add: q[2] === 1 }));
  }

  private conv(x: TF.Tensor4D, { L, w, b }: Loaded): TF.Tensor4D {
    const pad = L.d * (L.k >> 1);
    const y = L.dw ? this.tf.depthwiseConv2d(x, w, L.s, pad, 'NHWC', L.d, 'floor') : this.tf.conv2d(x, w, L.s, pad, 'NHWC', 1, 'floor');
    return this.tf.add(y, b) as TF.Tensor4D;
  }

  /** `last`: the stage's last convolution stands alone, without the cut-off at zero. */
  private run(name: string, x: TF.Tensor4D, last = false): TF.Tensor4D {
    const tf = this.tf, list = this.st[name];
    list.forEach(({ a, p, add }, i) => {
      let y = this.conv(x, a);
      if (p) { y = this.conv(tf.relu(y), p); if (add) y = tf.add(y, x) as TF.Tensor4D; }
      x = last && i === list.length - 1 ? y : tf.relu(y);
    });
    return x;
  }

  /** 1 x n x n x 9 (now, before, after; blue green red, -1..1; n a multiple of 16) -> 1 x n x n x 1 scores, player above 0. */
  logits(x: TF.Tensor4D): TF.Tensor4D {
    const tf = this.tf;
    return tf.tidy(() => {
      const [now, before, after] = tf.split(x, 3, 3) as TF.Tensor4D[];
      const up = (t: TF.Tensor4D) => tf.image.resizeBilinear(t, [t.shape[1] * 2, t.shape[2] * 2], false, true);
      const plus = (a: TF.Tensor4D, b: TF.Tensor4D) => tf.add(a, b) as TF.Tensor4D;
      const x0 = this.run('s0', x), x1 = this.run('s1', x0);
      const x2 = plus(this.run('s2', x1), this.run('m', tf.concat([tf.sub(before, now), tf.sub(after, now)], 3) as TF.Tensor4D, true));
      const x3 = this.run('s3', x2), x4 = this.run('s4', x3);
      const seen = tf.mul(x4, tf.sigmoid(this.run('g', tf.mean(x4, [1, 2], true) as TF.Tensor4D, true))) as TF.Tensor4D;
      let y = this.run('d3', plus(up(this.run('u3', seen, true)), x3));
      y = this.run('d2', plus(up(this.run('u2', y, true)), x2));
      y = this.run('d1', plus(up(this.run('u1', y, true)), x1));
      y = this.run('d0', plus(up(this.run('u0', y, true)), x0));
      return this.run('o', y, true);
    });
  }

  dispose(): void { for (const l of Object.values(this.st)) for (const q of l) for (const t of [q.a, q.p]) { t?.w.dispose(); t?.b.dispose(); } }
}

export interface CutKeypoint { x: number; y: number; score: number }
export interface CutSquare { x: number; y: number; size: number; height: number }

/** Where to look: a square 1.6 x the player's longer side around the seen joints, in the unit of the joints. Null: too few joints. */
export function cutSquare(k: readonly CutKeypoint[]): CutSquare | null {
  const q = k.filter((p) => p.score > 0.3);
  if (q.length < 5) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of q) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const height = y1 - y0, size = Math.max(height, x1 - x0) * 1.6;
  if (!(size > 0)) return null;
  return { x: (x0 + x1) / 2 - size / 2, y: (y0 + y1) / 2 - 0.04 * size - size / 2, size, height };
}

/** The player's piece of a yes/no picture and every piece within `reach` of it (a blurred racket head comes loose from the hand). */
export function keepPlayer(on: Uint8Array, w: number, h: number, reach: number, minPiece = 15): Uint8Array {
  const id = new Int32Array(w * h), stack = new Int32Array(w * h), size = [0];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || id[s]) continue;
    const n = size.length; let top = 0, c = 0; stack[top++] = s; id[s] = n;
    while (top) {
      const p = stack[--top], x = p % w, y = (p / w) | 0; c++;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
        const q = j * w + i;
        if (on[q] && !id[q]) { id[q] = n; stack[top++] = q; }
      }
    }
    size.push(c);
  }
  const out = new Uint8Array(w * h);
  if (size.length < 2) return out;
  let main = 1; for (let i = 2; i < size.length; i++) if (size[i] > size[main]) main = i;
  const keep = new Uint8Array(size.length); keep[main] = 1;
  const order = size.map((_, i) => i).slice(1).filter((i) => i !== main && size[i] > minPiece);
  const r = Math.max(1, Math.ceil(reach)), r2 = reach * reach;
  for (let again = true; again;) {
    again = false;
    for (const i of order) {
      if (keep[i]) continue;
      let near = false;
      for (let p = 0; p < id.length && !near; p++) {
        if (id[p] !== i) continue;
        const x = p % w, y = (p / w) | 0;
        for (let b = Math.max(0, y - r); b <= Math.min(h - 1, y + r) && !near; b++) for (let a = Math.max(0, x - r); a <= Math.min(w - 1, x + r); a++) {
          if (keep[id[b * w + a]] && id[b * w + a] && (a - x) ** 2 + (b - y) ** 2 < r2) { near = true; break; }
        }
      }
      if (near) { keep[i] = 1; again = true; }
    }
  }
  for (let p = 0; p < id.length; p++) out[p] = id[p] && keep[id[p]] ? 1 : 0;
  return out;
}

/** How much two masks of the same size agree (shared / joint), 0..1. */
export function agreement(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let both = 0, any = 0;
  for (let i = 0; i < a.length; i++) { const p = a[i] >= 128, q = b[i] >= 128; if (p && q) both++; if (p || q) any++; }
  return any ? both / any : 0;
}

/** Below this the network and today's mask are not about the same player, and today's mask stays as it is. */
export const MIN_AGREEMENT = 0.5;
