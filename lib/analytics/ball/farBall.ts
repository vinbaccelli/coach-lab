/**
 * AI Analytics — our own far-ball model in the browser (2026-12-21, docs/BALL_BASELINE_2026-12-17.md E3).
 *
 * The small-ball finder (smallBall.ts) offers 30-40 pale moving specks per full-resolution picture, almost all clutter (court
 * lines, crowd, logos). This model looks at each one over three pictures about 0.05 s apart (20x20 px each) and gives the
 * probability that it is the ball. Own architecture (four 3x3 conv blocks, average, one output), own weights trained only on our
 * own recordings plus synthetic balls we render on them (ml/ball/far_train.py). Plain TypeScript, no dependency. Pure.
 */
import { FAR_BALL_MODEL } from '@/lib/analytics/ball/farBallWeights';
import { SmallBallFinder } from '@/lib/analytics/ball/smallBall';

/** Patch side (px) around a candidate; the candidate sits at index HALF. Matches ml/ball/far_data.py (24 cut, centre 20). */
export const FAR_PATCH = 20;
const HALF = 10;

interface Layer { cin: number; cout: number; stride: number; w: Float32Array; b: Float32Array }
interface Model { layers: Layer[]; fcW: Float32Array; fcB: number; threshold: number }

function f32(b64: string): Float32Array {
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer); // little-endian, as every browser and Node on the platforms we run
}

let model: Model | null = null;
function load(): Model {
  if (!model) {
    model = {
      layers: FAR_BALL_MODEL.convs.map((c) => ({ cin: c.cin, cout: c.cout, stride: c.stride, w: f32(c.w), b: f32(c.b) })),
      fcW: f32(FAR_BALL_MODEL.fc.w), fcB: FAR_BALL_MODEL.fc.b, threshold: FAR_BALL_MODEL.threshold,
    };
  }
  return model;
}

/** The probability threshold the model was checked at (a candidate below it is dropped). */
export function farBallThreshold(): number { return load().threshold; }

/** 3x3 convolution, padding 1, folded batch-norm bias, ReLU. `x` is cin x n x n. The input is zero-padded once, so the inner
 *  loops have no bounds checks (measured ~2x faster in Node). */
function conv(x: Float32Array, n: number, L: Layer): { y: Float32Array; n: number } {
  const s = L.stride, m = Math.floor((n - 1) / s) + 1, y = new Float32Array(L.cout * m * m);
  const q = n + 2, xp = new Float32Array(L.cin * q * q);
  for (let ci = 0; ci < L.cin; ci++) for (let iy = 0; iy < n; iy++) xp.set(x.subarray(ci * n * n + iy * n, ci * n * n + iy * n + n), ci * q * q + (iy + 1) * q + 1);
  for (let co = 0; co < L.cout; co++) {
    const yo = co * m * m, bias = L.b[co];
    for (let i = 0; i < m * m; i++) y[yo + i] = bias;
    for (let ci = 0; ci < L.cin; ci++) {
      const xo = ci * q * q, wo = (co * L.cin + ci) * 9;
      for (let ky = 0; ky < 3; ky++) {
        for (let kx = 0; kx < 3; kx++) {
          const wv = L.w[wo + ky * 3 + kx];
          if (wv === 0) continue;
          for (let oy = 0; oy < m; oy++) {
            const row = xo + (oy * s + ky) * q + kx, orow = yo + oy * m;
            if (s === 1) for (let ox = 0; ox < m; ox++) y[orow + ox] += wv * xp[row + ox];
            else for (let ox = 0; ox < m; ox++) y[orow + ox] += wv * xp[row + ox * s];
          }
        }
      }
    }
  }
  for (let i = 0; i < y.length; i++) if (y[i] < 0) y[i] = 0;
  return { y, n: m };
}

/** The model on one input: 9 channels (pictures t-2L, t-L, t; RGB each, 0..1) x 20 x 20. */
export function farBallLogit(x9: Float32Array): number {
  const M = load(), N = FAR_PATCH * FAR_PATCH;
  // The two picture differences are given explicitly (motion is the main cue): 15 channels.
  const x = new Float32Array(15 * N); x.set(x9);
  for (let c = 0; c < 3; c++) for (let i = 0; i < N; i++) {
    x[(9 + c) * N + i] = x9[(6 + c) * N + i] - x9[(3 + c) * N + i];
    x[(12 + c) * N + i] = x9[(3 + c) * N + i] - x9[c * N + i];
  }
  let cur: Float32Array = x, n = FAR_PATCH;
  for (const L of M.layers) ({ y: cur, n } = conv(cur, n, L));
  const C = M.fcW.length, nn = n * n;
  let z = M.fcB;
  for (let c = 0; c < C; c++) { let s = 0; for (let i = 0; i < nn; i++) s += cur[c * nn + i]; z += M.fcW[c] * (s / nn); }
  return z;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** The 9-channel input around (cx, cy) from three RGBA pictures (w x h): oldest (t-2L), middle (t-L), newest (t). Edge-padded. */
export function farBallInput(p2: Uint8ClampedArray, p1: Uint8ClampedArray, cur: Uint8ClampedArray, w: number, h: number, cx: number, cy: number): Float32Array {
  const N = FAR_PATCH * FAR_PATCH, x = new Float32Array(9 * N);
  const x0 = Math.round(cx) - HALF, y0 = Math.round(cy) - HALF;
  const frames = [p2, p1, cur];
  for (let f = 0; f < 3; f++) {
    const src = frames[f];
    for (let py = 0; py < FAR_PATCH; py++) {
      const sy = Math.min(h - 1, Math.max(0, y0 + py));
      for (let px = 0; px < FAR_PATCH; px++) {
        const sx = Math.min(w - 1, Math.max(0, x0 + px)), i = (sy * w + sx) * 4, o = py * FAR_PATCH + px;
        x[(f * 3) * N + o] = src[i] / 255; x[(f * 3 + 1) * N + o] = src[i + 1] / 255; x[(f * 3 + 2) * N + o] = src[i + 2] / 255;
      }
    }
  }
  return x;
}

/** Ball probability for each candidate (full-resolution pixels) from three RGBA pictures about 0.05 s apart. */
export function farBallProbabilities(p2: Uint8ClampedArray, p1: Uint8ClampedArray, cur: Uint8ClampedArray, w: number, h: number, cands: ReadonlyArray<{ x: number; y: number }>): number[] {
  return cands.map((c) => sigmoid(farBallLogit(farBallInput(p2, p1, cur, w, h, c.x, c.y))));
}

// ── In the analysis loop ─────────────────────────────────────────────────────────────────────────────────────────────

/** Grid cell (px) and memory (pictures) of the clutter filter, and the share of recent pictures that makes a cell clutter. */
const HOT_CELL = 32, HOT_WINDOW = 60, HOT_SHARE = 0.25, HOT_WARMUP = 10;
/** At most this many candidates go to the model per picture (the ones in the least busy cells first). */
export const FAR_MAX_PER_FRAME = 12;

/**
 * The far-ball step of the analysis, on the full-resolution picture: the small-ball finder's specks, minus the clutter that keeps
 * appearing in the same place (a court line, a logo, the near player's clothes: measured on our clips, 35 -> ~10 specks per
 * picture while every far ball the finder offered was kept), then our far-ball model. Returns the specks it believes are the ball,
 * with its probability as the score (full-resolution pixels).
 */
/**
 * Where the small-ball finder keeps firing: grid cells (HOT_CELL px) counted over the last HOT_WINDOW pictures. A cell busy in at
 * least HOT_SHARE of them is clutter (a ball passes through a cell, it does not stay). Pure.
 */
export class ClutterCells {
  private readonly recent: Array<Set<number>> = [];
  private readonly count = new Map<number, number>();
  static cell(c: { x: number; y: number }): number { return Math.floor(c.y / HOT_CELL) * 4096 + Math.floor(c.x / HOT_CELL); }
  /** Share of the remembered pictures with a speck in this place's cell (0 until HOT_WARMUP pictures were seen). */
  busy(c: { x: number; y: number }): number {
    const n = this.recent.length;
    return n >= HOT_WARMUP ? (this.count.get(ClutterCells.cell(c)) ?? 0) / n : 0;
  }
  isClutter(c: { x: number; y: number }): boolean { return this.busy(c) >= HOT_SHARE; }
  /** Remember one picture's specks. */
  add(specks: ReadonlyArray<{ x: number; y: number }>): void {
    const cells = new Set(specks.map(ClutterCells.cell));
    this.recent.push(cells); for (const k of cells) this.count.set(k, (this.count.get(k) ?? 0) + 1);
    if (this.recent.length > HOT_WINDOW) for (const k of this.recent.shift()!) this.count.set(k, (this.count.get(k) ?? 1) - 1);
  }
}

export class FarBallFinder {
  private readonly small: SmallBallFinder;
  private readonly prev: Uint8ClampedArray[] = [];
  private readonly clutter = new ClutterCells();
  constructor(private readonly w: number, private readonly h: number) { this.small = new SmallBallFinder(w, h); }

  step(cur: Uint8ClampedArray, lag: number, skip?: { x0: number; y0: number; x1: number; y1: number } | null): Array<{ x: number; y: number; score: number }> {
    const L = Math.max(1, lag);
    let out: Array<{ x: number; y: number; score: number }> = [];
    if (this.prev.length >= 2 * L) {
      const cands = this.small.step(cur, this.prev[this.prev.length - L]).candidates;
      const pick = cands
        .filter((c) => !(skip && c.x >= skip.x0 && c.x <= skip.x1 && c.y >= skip.y0 && c.y <= skip.y1))
        .filter((c) => !this.clutter.isClutter(c))
        .sort((a, b) => this.clutter.busy(a) - this.clutter.busy(b))
        .slice(0, FAR_MAX_PER_FRAME);
      if (pick.length) {
        const p = farBallProbabilities(this.prev[this.prev.length - 2 * L], this.prev[this.prev.length - L], cur, this.w, this.h, pick);
        const thr = farBallThreshold();
        out = pick.map((c, i) => ({ x: c.x, y: c.y, score: p[i] })).filter((c) => c.score >= thr);
      }
      this.clutter.add(cands);
    }
    this.prev.push(cur); while (this.prev.length > 2 * L + 1) this.prev.shift();
    return out;
  }
}
