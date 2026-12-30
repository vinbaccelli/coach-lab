/**
 * AI Analytics - our own skeleton net in the browser. Own design, own weights trained from zero on our own clips and labels.
 * Three pictures of the player go in, 17 maps come out. The net is a list of simple steps (convolution, depthwise convolution, relu,
 * add, concat, nearest resize) that TensorFlow.js runs on the graphics chip. `tf` is passed in, so nothing loads before it is wanted.
 */
import type * as TF from '@tensorflow/tfjs-core';

export const JOINTS = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'] as const;
/** Size of the input picture, of the maps, and the player's height in the input picture. */
export const IN_H = 256, IN_W = 192, OUT_H = 64, OUT_W = 48, PLAYER_PX = 150.4;

interface ConvStep { op: 'conv' | 'dwconv'; i: string; o: string; k: [number, number]; s: number; p: number; ci: number; co: number; w: number; b: number; relu: boolean }
interface JoinStep { op: 'add' | 'concat'; i: string[]; o: string }
interface GrowStep { op: 'nearest'; i: string; o: string; size: [number, number] }
export interface NetSpec {
  output: string; numbers: number; steps: Array<ConvStep | JoinStep | GrowStep>;
  /** parts: [place among all numbers, how many, scales (0 = plain float16)] */
  pack: { floats: number; scales: number; ints: number; parts: Array<[number, number, number]> };
}

/** Little-endian float16 to float32. */
function half(buf: ArrayBuffer): Float32Array {
  const v = new DataView(buf), out = new Float32Array(buf.byteLength >> 1);
  for (let i = 0; i < out.length; i++) {
    const h = v.getUint16(2 * i, true), e = (h >> 10) & 31, m = h & 1023, s = h >> 15 ? -1 : 1;
    out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return out;
}

/** The weights file: plain floats, one scale per output channel, then whole numbers (int8). */
export function unpackWeights(spec: NetSpec, buf: ArrayBuffer): Float32Array {
  const p = spec.pack;
  if (buf.byteLength !== 2 * (p.floats + p.scales) + p.ints) throw new Error('own skeleton: weights file has the wrong size');
  const F = half(buf.slice(0, 2 * p.floats)), C = half(buf.slice(2 * p.floats, 2 * (p.floats + p.scales))), Q = new Int8Array(buf, 2 * (p.floats + p.scales), p.ints);
  const w = new Float32Array(spec.numbers);
  let f = 0, c = 0, q = 0;
  for (const [o, n, k] of p.parts) {
    if (!k) for (let i = 0; i < n; i++) w[o + i] = F[f++];
    else { for (let i = 0; i < n; i++) w[o + i] = Q[q + i] * C[c + (i % k)]; q += n; c += k; }
  }
  return w;
}

export class SkeletonNet {
  private readonly vars = new Map<number, [TF.Tensor4D, TF.Tensor1D]>();
  /** Per step the maps nobody needs after it. */ private readonly done: string[][];
  constructor(private readonly tf: typeof TF, private readonly spec: NetSpec, weights: ArrayBuffer) {
    const last = new Map<string, number>(); spec.steps.forEach((s, n) => { for (const i of [s.i].flat()) last.set(i, n); });
    this.done = spec.steps.map((_, n) => [...last].filter(([k, at]) => at === n && k !== 'x').map(([k]) => k));
    const w = unpackWeights(spec, weights);
    spec.steps.forEach((a, n) => {
      if (a.op !== 'conv' && a.op !== 'dwconv') return;
      const s: [number, number, number, number] = a.op === 'conv' ? [a.k[0], a.k[1], a.ci, a.co] : [a.k[0], a.k[1], a.co, 1], z = s[0] * s[1] * s[2] * s[3];
      this.vars.set(n, [tf.tensor4d(w.slice(a.w, a.w + z), s), tf.tensor1d(w.slice(a.b, a.b + a.co))]);
    });
  }

  /** x: [n, 256, 192, 9] to [n, 64, 48, 17]. Also takes a whole picture (sides multiples of 32): maps a quarter of its size. */
  run(x: TF.Tensor4D): TF.Tensor4D {
    const tf = this.tf, fy = x.shape[1] / IN_H, fx = x.shape[2] / IN_W, whole = fy !== 1 || fx !== 1;
    return tf.tidy(() => {
      const t: Record<string, TF.Tensor4D> = { x };
      this.spec.steps.forEach((a, n) => {
        if (a.op === 'conv' || a.op === 'dwconv') {
          const [w, b] = this.vars.get(n)!, pad: 'valid' | TF.backend_util.ExplicitPadding = a.p ? [[0, 0], [a.p, a.p], [a.p, a.p], [0, 0]] : 'valid', round = a.p ? 'floor' : undefined;
          // The look over the whole window becomes a moving window when the input is a whole picture.
          const i = whole && a.op === 'dwconv' && a.k[0] === 8 ? edge(tf, t[a.i], 4, 3, 3, 2) : t[a.i];
          const y = a.op === 'conv' ? tf.conv2d(i, w, a.s, pad, 'NHWC', 1, round) : tf.depthwiseConv2d(i, w, a.s, pad, 'NHWC', 1, round), z = tf.add(y, b) as TF.Tensor4D;
          t[a.o] = a.relu ? tf.relu(z) : z;
        } else if (a.op === 'nearest') t[a.o] = tf.image.resizeNearestNeighbor(t[a.i], [Math.round(a.size[0] * fy), Math.round(a.size[1] * fx)]);
        else { const i = (a as JoinStep).i; t[a.o] = a.op === 'add' ? tf.add(t[i[0]], t[i[1]]) : tf.concat(i.map((k) => t[k]), 3); }
        for (const k of this.done[n]) { t[k].dispose(); delete t[k]; } // a whole picture's maps would fill a phone
      });
      return t[this.spec.output];
    });
  }

  dispose(): void { for (const v of this.vars.values()) v.forEach((q) => q.dispose()); this.vars.clear(); }
}

/** Border cells repeated outwards. */
function edge(tf: typeof TF, x: TF.Tensor4D, top: number, bottom: number, left: number, right: number): TF.Tensor4D {
  const [n, h, w, c] = x.shape;
  const y = tf.concat([tf.tile(tf.slice4d(x, [0, 0, 0, 0], [n, 1, w, c]), [1, top, 1, 1]), x, tf.tile(tf.slice4d(x, [0, h - 1, 0, 0], [n, 1, w, c]), [1, bottom, 1, 1])], 1), H = h + top + bottom;
  return tf.concat([tf.tile(tf.slice4d(y, [0, 0, 0, 0], [n, H, 1, c]), [1, 1, left, 1]), y, tf.tile(tf.slice4d(y, [0, 0, w - 1, 0], [n, H, 1, c]), [1, 1, right, 1])], 2);
}
