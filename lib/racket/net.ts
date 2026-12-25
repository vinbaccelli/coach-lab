/**
 * Our own racket model in the browser (ml/racket: own design, trained from zero on our own clips), on TensorFlow.js, which the app already ships.
 * Two small networks of the same shape: the wide one looks at 2.2 player heights around the player, the zoom one at 1.25 around the places
 * the wide one proposes. In: five pictures; out: for handle end, throat, head centre and tip a share of belief per place.
 */
import type * as TF from '@tensorflow/tfjs-core';
import { MAP, NET_IN, type Maps, type Win } from '@/lib/racket/join';

export const RACKET_MODEL_URL = '/models/racket/racket-v1.bin';

type LayerHead = [name: string, k: number, cin: number, cout: number, dw: 0 | 1];
interface Layer { w: Float32Array; b: Float32Array; k: number; cin: number; cout: number; dw: boolean }
export interface RacketModel { ratio: number[]; nets: Record<'wide' | 'zoom', Map<string, Layer>> }

/** Reads the file ml/racket/export_web.py writes: whole-number weights times one scale per channel. */
export function readRacketModel(buf: ArrayBuffer): RacketModel {
  const headLen = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLen))) as { ratio: number[]; nets: Record<'wide' | 'zoom', LayerHead[]> };
  let at = 4 + headLen;
  const read = (list: LayerHead[]) => new Map(list.map(([name, k, cin, cout, dw]) => {
    const n = k * k * cin * cout, q = new Int8Array(buf, at, n); at += Math.ceil(n / 4) * 4;
    const s = new Float32Array(buf, at, cout); at += 4 * cout;
    const b = new Float32Array(buf, at, cout); at += 4 * cout;
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = q[i] * s[i % cout]; // the channel is the last number of a layer's order, also depthwise (times 1)
    return [name, { w, b, k, cin, cout, dw: !!dw }] as [string, Layer];
  }));
  return { ratio: head.ratio, nets: { wide: read(head.nets.wide), zoom: read(head.nets.zoom) } };
}

export class RacketNet {
  private readonly t = new Map<string, { L: Layer; w: TF.Tensor; b: TF.Tensor }>();
  constructor(private readonly tf: typeof TF, layers: Map<string, Layer>) {
    for (const [name, L] of layers) {
      const w = L.dw ? tf.tensor4d(L.w, [L.k, L.k, L.cout, 1]) : name === 'n' ? tf.tensor2d(L.w, [L.cin, L.cout]) : tf.tensor4d(L.w, [L.k, L.k, L.cin, L.cout]);
      this.t.set(name, { L, w, b: tf.tensor1d(L.b) });
    }
  }

  private conv(name: string, x: TF.Tensor4D, stride = 1): TF.Tensor4D {
    const { L, w, b } = this.t.get(name)!, pad = L.k === 5 ? 2 : L.k === 4 ? 1 : 0;
    const y = L.dw ? this.tf.depthwiseConv2d(x, w as TF.Tensor4D, stride, pad, 'NHWC', 1, 'floor') : this.tf.conv2d(x, w as TF.Tensor4D, stride, pad, 'NHWC', 1, 'floor');
    return this.tf.add(y, b);
  }
  private block(n: string, x: TF.Tensor4D): TF.Tensor4D {
    return this.tf.add(x, this.conv(`${n}.d`, this.tf.relu(this.conv(`${n}.c`, this.conv(`${n}.a`, x)))));
  }
  private down(n: string, x: TF.Tensor4D): TF.Tensor4D {
    return this.block(`${n}.2`, this.block(`${n}.1`, this.tf.relu(this.conv(`${n}.0.1`, this.conv(`${n}.0.0`, x, 2)))));
  }

  /** x: n x 224 x 224 x 15, colours / 64 - 2. Out: n x 4 x (56 * 56 + 1), before the softmax. */
  logits(x: TF.Tensor4D): TF.Tensor3D {
    const tf = this.tf;
    return tf.tidy(() => {
      const x1 = this.down('d1', tf.relu(this.conv('s.0', x, 2))), x2 = this.down('d2', x1), x3 = this.down('d3', x2), x4 = this.down('d4', x3);
      const up = (t: TF.Tensor4D) => tf.image.resizeBilinear(t, [t.shape[1] * 2, t.shape[2] * 2], false, true);
      let y = this.block('r3', tf.add(x3, up(this.conv('u3', x4))));
      y = this.block('r2', tf.add(x2, up(this.conv('u2', y))));
      y = this.block('r1.1', this.block('r1.0', tf.add(x1, up(this.conv('u1', y)))));
      const n = x.shape[0], maps = tf.transpose(tf.slice(tf.reshape(this.conv('h', y), [n, MAP * MAP, 5]), [0, 0, 0], [n, MAP * MAP, 4]), [0, 2, 1]);
      const last = this.t.get('n')!, no = tf.add(tf.matMul(tf.concat([tf.mean(x4, [1, 2]), tf.max(y, [1, 2])], 1) as TF.Tensor2D, last.w as TF.Tensor2D), last.b);
      return tf.concat([maps, tf.reshape(no, [n, 4, 1])], 2) as TF.Tensor3D;
    });
  }

  /** The belief, averaged over the picture and its mirror image, as in training's own test. */
  private belief(x: TF.Tensor4D): TF.Tensor3D {
    const tf = this.tf, n = x.shape[0], cells = MAP * MAP;
    const p = tf.softmax(this.logits(tf.concat([x, tf.reverse(x, 2)], 0) as TF.Tensor4D)), a = tf.slice(p, [0, 0, 0], [n, 4, cells + 1]) as TF.Tensor3D;
    const m = tf.reshape(tf.reverse(tf.reshape(tf.slice(p, [n, 0, 0], [n, 4, cells]), [n * 4, MAP, MAP]), 2), [n, 4, cells]);
    return tf.div(tf.add(a, tf.concat([m, tf.slice(p, [n, 0, cells], [n, 4, 1])], 2)), 2) as TF.Tensor3D;
  }

  /**
   * Looks at `wins` (windows of the picture) in five pictures; one belief array per window.
   * frames: 1 x S x S x 3 (0..255), each a square cut of its picture: cut place = g * p + (ox, oy).
   */
  async look(frames: ReadonlyArray<{ img: TF.Tensor4D; g: number; ox: number; oy: number }>, wins: readonly Win[]): Promise<Maps[]> {
    const tf = this.tf;
    const out = tf.tidy(() => this.belief(tf.concat(frames.map((f) => sample(tf, f, wins)), 3) as TF.Tensor4D));
    try {
      const d = (await out.data()) as Float32Array, size = 4 * (MAP * MAP + 1);
      return wins.map((_, i) => d.slice(i * size, (i + 1) * size));
    } finally { out.dispose(); }
  }

  dispose(): void { for (const { w, b } of this.t.values()) { w.dispose(); b.dispose(); } this.t.clear(); }
}

/** One picture's part of the network's input: each window sampled at 448 px and averaged to 224. */
function sample(tf: typeof TF, f: { img: TF.Tensor4D; g: number; ox: number; oy: number }, wins: readonly Win[]): TF.Tensor4D {
  const S = f.img.shape[1], big = 2 * NET_IN;
  const boxes = wins.map((w) => {
    const x = (i: number) => (f.g * (i - w.bx) / w.a + f.ox) / (S - 1), y = (i: number) => (f.g * (i - w.by) / w.a + f.oy) / (S - 1);
    return [y(0), x(0), y(big - 1), x(big - 1)];
  });
  const s = tf.image.cropAndResize(f.img, tf.tensor2d(boxes), tf.tensor1d(wins.map(() => 0), 'int32'), [big, big], 'bilinear', 0);
  return tf.sub(tf.div(tf.avgPool(s, 2, 2, 'valid'), 64), 2);
}
