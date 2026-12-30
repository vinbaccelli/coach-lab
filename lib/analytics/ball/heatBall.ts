/**
 * AI Analytics — our own whole-picture ball detector in the browser (docs/BALL_BASELINE_2026-12-17.md E6).
 *
 * Three pictures about 0.05 s apart go in, a map of where the ball in play is comes out (half resolution). Own architecture, own
 * weights trained from zero on our own recordings (ml/ball/heatmap.py). It runs on the graphics chip through TensorFlow.js,
 * which the app already ships; a device where that fails keeps the older finders (runAnalysis.ts).
 */
import type * as TF from '@tensorflow/tfjs-core';

export interface HeatLayer { dw: boolean; k: number; s: number; cin: number; cout: number; w: string; b: string }
/** `middle`: its answer is for the MIDDLE one of the three pictures (it has seen what comes after); else for the newest. */
export interface HeatModel { threshold: number; middle?: boolean; stages: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'o', HeatLayer[]> }
export interface HeatPeak { x: number; y: number; p: number }

function f32(b64: string): Float32Array {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** The network on one input, 1 x h x w x 9 (oldest, middle, newest picture; RGB 0..1; h and w multiples of 8): 1 x h/2 x w/2 x 1 scores. */
export class HeatNet {
  private readonly layers: Record<string, Array<{ L: HeatLayer; w: TF.Tensor4D; b: TF.Tensor1D }>> = {};
  constructor(private readonly tf: typeof TF, model: HeatModel) {
    for (const [name, list] of Object.entries(model.stages)) {
      this.layers[name] = list.map((L) => ({
        L, b: tf.tensor1d(f32(L.b)),
        w: tf.tensor4d(f32(L.w), L.dw ? [L.k, L.k, L.cin, 1] : [L.k, L.k, L.cin, L.cout]),
      }));
    }
  }

  /**
   * One stage. Every in-between picture is freed as soon as the next one exists (`x` too, when `free`): kept to the end of the network,
   * as a plain tidy does, they add up to more than 1 GB of graphics memory at 1280 x 720 (docs/IPHONE_MEMORY.md). The numbers are the same.
   */
  private run(name: string, x: TF.Tensor4D, free: boolean, relu = true): TF.Tensor4D {
    const tf = this.tf;
    let owned = free;
    for (const { L, w, b } of this.layers[name]) {
      const pad = L.k === 3 ? 1 : 0;
      const y = L.dw ? tf.depthwiseConv2d(x, w, L.s, pad, 'NHWC', 1, 'floor') : tf.conv2d(x, w, L.s, pad, 'NHWC', 1, 'floor');
      if (owned) x.dispose();
      const z = tf.add(y, b) as TF.Tensor4D;
      y.dispose();
      x = relu ? tf.relu(z) : z;
      if (relu) z.dispose();
      owned = true;
    }
    return x;
  }

  /** `free`: the input is freed as soon as it has been read. */
  logits(x9: TF.Tensor4D, free = false): TF.Tensor4D {
    const tf = this.tf;
    /** `small` enlarged to the size of `large`, in front of it; both are freed. */
    const join = (small: TF.Tensor4D, large: TF.Tensor4D) => {
      const up = tf.image.resizeNearestNeighbor(small, [large.shape[1], large.shape[2]]);
      small.dispose();
      const both = tf.concat([up, large], 3) as TF.Tensor4D;
      up.dispose(); large.dispose();
      return both;
    };
    return tf.tidy(() => { // the tidy only catches what an error leaves behind
      const x = tf.tidy(() => {
        const [old, mid, now] = tf.split(x9, 3, 3);
        return tf.concat([x9, tf.sub(now, mid), tf.sub(mid, old)], 3) as TF.Tensor4D;
      });
      if (free) x9.dispose();
      const a = this.run('a', x, true), b = this.run('b', a, false), c = this.run('c', b, false);
      const d = this.run('d', join(c, b), true);
      return this.run('o', this.run('e', join(d, a), true), true, false);
    });
  }

  dispose(): void { for (const l of Object.values(this.layers)) for (const q of l) { q.w.dispose(); q.b.dispose(); } }
}

/** The strongest places of a score map (w x h, before the sigmoid), full-picture pixels: local maxima of a 9x9 window, best first. Pure. */
export function heatPeaks(z: ArrayLike<number>, w: number, h: number, threshold: number, max = 5): HeatPeak[] {
  const zt = Math.log(threshold / (1 - threshold)), out: HeatPeak[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = z[y * w + x];
    if (!(v >= zt)) continue;
    let top = true;
    for (let j = Math.max(0, y - 4); top && j <= Math.min(h - 1, y + 4); j++) for (let i = Math.max(0, x - 4); i <= Math.min(w - 1, x + 4); i++) {
      const u = z[j * w + i];
      if (u > v || (u === v && (j < y || (j === y && i < x)))) { top = false; break; }
    }
    if (top) out.push({ x: x * 2 + 1, y: y * 2 + 1, p: 1 / (1 + Math.exp(-v)) });
  }
  return out.sort((a, b) => b.p - a.p).slice(0, max);
}

/**
 * Weak places (from the model's threshold up to this) count only in a picture where nothing strong was seen: they fill holes in the
 * path, and next to a strong place they only pull the path away. Measured 2026-12-29 (docs/BENCHMARKS_2026-12-26.md).
 */
export const HEAT_STRONG = 0.5;
export function strongFirst(places: readonly HeatPeak[], strong = HEAT_STRONG): HeatPeak[] {
  return places.some((q) => q.p >= strong) ? places.filter((q) => q.p >= strong) : [...places];
}

/**
 * A ball in play is never at the same place in two pictures 0.05 s apart, so the picture changes there from before AND to after. Most
 * of our detector's wrong places (beams, trees, letters, marks on the clay) do not. On five videos no network ever saw (377 moments,
 * 26 to 29 December 2026) this check took away 108 of 176 wrong places and none of 236 balls (docs/BENCHMARKS_2026-12-26.md).
 * The change is the largest of the three colours, 0..1, averaged over 3 x 3 px; the highest within 2 px of the place counts.
 */
export const HEAT_MOVE_MIN = 10 / 255;
/** Of one input, 1 x h x w x 9: how much the picture changed around each place of the score map, the smaller of before and after. 1 x h/2 x w/2 x 1. */
export function changeMap(tf: typeof TF, x9: TF.Tensor4D): TF.Tensor4D {
  return tf.tidy(() => {
    const [old, mid, now] = tf.split(x9, 3, 3);
    const side = (other: TF.Tensor) => {
      const d = tf.avgPool(tf.max(tf.abs(tf.sub(mid, other)), 3, true) as TF.Tensor4D, 3, 1, 'same');
      return tf.maxPool(tf.pad(d, [[0, 0], [1, 2], [1, 2], [0, 0]]), 5, 2, 'valid');
    };
    return tf.minimum(side(old), side(now)) as TF.Tensor4D;
  });
}
/** The scores with every place where nothing moved taken out. */
export function onlyMoving(tf: typeof TF, logits: TF.Tensor4D, x9: TF.Tensor4D, min = HEAT_MOVE_MIN): TF.Tensor4D {
  return tf.tidy(() => tf.where(tf.greaterEqual(changeMap(tf, x9), min), logits, tf.fill(logits.shape, -30)) as TF.Tensor4D);
}

/**
 * The scores of one step from its three pictures (oldest first), w x h, padded to W x H. What moved is worked out before the network
 * runs, so the input pictures can be freed as soon as the network has taken them in (graphics memory, docs/IPHONE_MEMORY.md).
 */
export function heatScores(tf: typeof TF, net: HeatNet, pictures: Picture[], w: number, h: number, W: number, H: number, middle: boolean): TF.Tensor4D {
  return tf.tidy(() => {
    const x9 = tf.tidy(() => {
      const x = tf.tidy(() => {
        const all = tf.tidy(() => tf.concat(pictures.map((q) => tf.browser.fromPixels(q as HTMLCanvasElement)), 2));
        const scaled = tf.div(all, 255) as TF.Tensor3D;
        all.dispose();
        return scaled;
      });
      const padded = tf.pad(x, [[0, H - h], [0, W - w], [0, 0]]);
      x.dispose();
      return tf.expandDims(padded, 0) as TF.Tensor4D;
    });
    const change = middle ? changeMap(tf, x9) : null;
    const scores = net.logits(x9, true);
    return change ? tf.where(tf.greaterEqual(change, HEAT_MOVE_MIN), scores, tf.fill(scores.shape, -30)) as TF.Tensor4D : scores;
  });
}

/** The detector's places first; the older finders' only where it saw nothing near (`radius`), at `weight`. Pure. */
export function withHeat(heat: readonly HeatPeak[], others: ReadonlyArray<{ x: number; y: number; score: number }>, radius = 8, weight = 0.7): Array<{ x: number; y: number; score: number }> {
  return [...heat.map((q) => ({ x: q.x, y: q.y, score: Math.min(1, 0.3 + q.p) })),
    ...others.filter((k) => !heat.some((q) => Math.hypot(q.x - k.x, q.y - k.y) < radius)).map((k) => ({ x: k.x, y: k.y, score: k.score * weight }))];
}

/** Gives the detector's places to the picture they belong to: `back` pictures before the newest one of `frames`. `toVideo` = detector px per video px. Pure. */
export function giveHeat(frames: Array<{ candidates: Array<{ x: number; y: number; score: number }> }>, places: readonly HeatPeak[], back: number, toVideo: number): void {
  const f = frames[frames.length - 1 - back];
  if (f) f.candidates = withHeat(places.map((q) => ({ x: q.x / toVideo, y: q.y / toVideo, p: q.p })), f.candidates);
}

/**
 * Slower than this per picture (ms), the detector is not used. The tracker needs at least 30 pictures per second of video (measured on
 * our four back-view clips: 20 per second loses a tenth to a third of the known balls, 10 loses most); at the slowest reading speed,
 * 0.1x, 30 per second is one every 333 ms, and the other finders need a part of it.
 */
export const HEAT_MAX_MS = 250;
/** The reading speeds that leave the detector time for every picture of a 60 per second video (else the slowest one). Pure. */
export function heatRates(rates: readonly number[], ms: number): number[] {
  const ok = rates.filter((r) => ms <= 0.8 * (1000 / 60) / r);
  return ok.length ? ok : [rates[rates.length - 1]];
}

/** The detector over a video, picture by picture. Keeps the last few pictures as canvases (light on phone memory). */
/**
 * How large the picture is made for our detector: at most 1280 wide, and a SMALL video (longer side under 960, like clips shared in a chat) is
 * enlarged, at most twice. There a far ball is only 2-3 px wide and the detector, trained on 1280 px, misses it (KNOWN_ISSUES 132).
 */
export const HEAT_LONG = 1280;
export function heatScale(w: number, h: number): number {
  const long = Math.max(w, h);
  return long < 960 ? Math.min(2, HEAT_LONG / long) : Math.min(1, HEAT_LONG / w);
}

export interface BallFinder {
  back(lag: number): number;
  step(source: CanvasImageSource, lag: number): Promise<HeatPeak[]>;
  warmUp(): Promise<number>;
  /** In a worker it is done when the memory is given back: await it before the next model is loaded. */
  dispose(): void | Promise<void>;
  /** Cancelled while it is still busy: give the memory back now (only where it runs in a worker). */
  stop?(): void;
  /** Its worker is gone (the device ended it, or its graphics memory was taken away): no more answers will come. */
  readonly dead?: boolean;
}
type Picture = HTMLCanvasElement | OffscreenCanvas;
/** A canvas in the page, or in a worker (which has no document). */
const newPicture = (w: number, h: number): Picture => {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return c;
};
const pen = (c: Picture) => c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

export class HeatBallFinder implements BallFinder {
  private readonly prev: Picture[] = [];
  private readonly spare: Picture[] = [];
  private constructor(private readonly tf: typeof TF, private readonly net: HeatNet, private readonly model: Pick<HeatModel, 'threshold' | 'middle'>, private readonly w: number, private readonly h: number) {}

  /** Null when this device cannot run it (no WebGL): the caller keeps the older finders. */
  static async create(w: number, h: number): Promise<HeatBallFinder | null> {
    try {
      const [tf, , { HEAT_BALL_MODEL }] = await Promise.all([import('@tensorflow/tfjs-core'), import('@tensorflow/tfjs-backend-webgl'), import('@/lib/analytics/ball/heatBallWeights')]);
      if (tf.getBackend() !== 'webgl' && !(await tf.setBackend('webgl'))) return null;
      await tf.ready();
      return new HeatBallFinder(tf, new HeatNet(tf, HEAT_BALL_MODEL), HEAT_BALL_MODEL, w, h);
    } catch { return null; }
  }

  /** The graphics context it computes on (its worker hands that back at the end). */
  graphics(): WebGLRenderingContext | null {
    return (this.tf.backend() as unknown as { gpgpu?: { gl?: WebGLRenderingContext } }).gpgpu?.gl ?? null;
  }

  get middle(): boolean { return !!this.model.middle; }

  /** How many pictures ago the picture was that step(.., lag) answers for. */
  back(lag: number): number { return this.model.middle ? Math.max(1, lag) : 0; }

  /** The likely balls (pixels of the w x h picture) from this picture and the ones `lag` and 2 x `lag` pictures ago; for the picture back(lag) ago. */
  async step(source: CanvasImageSource, lag: number): Promise<HeatPeak[]> {
    const { tf, w, h } = this, L = Math.max(1, lag), c = this.spare.pop() ?? newPicture(w, h);
    pen(c)!.drawImage(source, 0, 0, w, h);
    this.prev.push(c);
    let out: HeatPeak[] = [];
    if (this.prev.length > 2 * L) {
      const n = this.prev.length, H = Math.ceil(h / 8) * 8, W = Math.ceil(w / 8) * 8;
      const z = heatScores(tf, this.net, [this.prev[n - 1 - 2 * L], this.prev[n - 1 - L], c], w, h, W, H, !!this.model.middle);
      try { out = strongFirst(heatPeaks(await z.data(), W / 2, H / 2, this.model.threshold).filter((q) => q.x < w && q.y < h)); } finally { z.dispose(); }
    }
    while (this.prev.length > 2 * L + 1) this.spare.push(this.prev.shift()!);
    this.spare.length = Math.min(this.spare.length, 1);
    return out;
  }

  /** Run it on empty pictures: the graphics programs get built before the video plays. Returns its time per picture (ms) on this device. */
  async warmUp(): Promise<number> {
    const c = newPicture(this.w, this.h), ms: number[] = [];
    for (let i = 0; i < 7; i++) { const t0 = performance.now(); await this.step(c, 1); const d = performance.now() - t0; if (i >= 4) ms.push(d); else if (i === 3 && d > 4 * HEAT_MAX_MS) return d; } // hopeless: do not wait for three more
    while (this.prev.length) this.spare.push(this.prev.shift()!);
    this.spare.length = Math.min(this.spare.length, 1);
    return ms.sort((x, y) => x - y)[1];
  }

  dispose(): void { this.net.dispose(); for (const c of [...this.prev, ...this.spare]) { c.width = 0; c.height = 0; } this.prev.length = 0; this.spare.length = 0; }
}
