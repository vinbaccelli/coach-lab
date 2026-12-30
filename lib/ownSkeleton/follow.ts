/**
 * Follows one player through a video with the skeleton net alone: the window of the next picture comes from the skeleton of this one.
 * The whole picture is searched only at the start and after a loss. A find counts above 75% sureness; else a picture 10 later is
 * tried, and after five unsure tries 60% is enough.
 */
import type * as TF from '@tensorflow/tfjs-core';
import { joinSkeleton, type Joined } from './join';
import { PLACES, readMaps, type Places } from './maps';
import { IN_H, IN_W, PLAYER_PX, type SkeletonNet } from './net';
import { toVideo, wholeShares, windowShares, type Picture, type Win } from './picture';

export const FIND_SURE = 0.75, FIND_LATER = 0.6, FIND_EVERY = 10, FIND_TRIES = 5, LOST_BELOW = 0.3, LOST_AFTER = 4;
/** Player heights looked for in the search, of the picture's longer side. */
const SEARCH = [0.095, 0.16];
/** Usual place of joints 5..16 from the waist (of the player's height). */
const USUAL = [[-0.102, -0.318], [0.095, -0.303], [-0.131, -0.162], [0.13, -0.154], [-0.084, -0.13], [0.113, -0.094], [-0.068, 0.045], [0.068, 0.045], [-0.071, 0.235], [0.093, 0.23], [-0.087, 0.439], [0.086, 0.457]];

/** Size of the search tiles and how much they overlap, input pixels. */
const TILE_H = 384, TILE_W = 512, LAP = 128;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
type XY = [number, number];
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a: XY, b: XY): XY => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Length head - hips - knee - ankle, the longer leg. */
export const chainLength = (y: XY[]) => dist(y[0], mid(y[11], y[12])) + Math.max(...[0, 1].map((s) => dist(y[11 + s], y[13 + s]) + dist(y[13 + s], y[15 + s])));
/** 0..1: mean sureness of the body joints, cut to a third when the body does not fit its window. */
export function bodySure(y: XY[], w: ArrayLike<number>, h: number): number {
  let q = 0; for (let j = 5; j < 17; j++) q += w[j * PLACES] / 12;
  const r = chainLength(y) / h, up = mid(y[11], y[12])[1] - mid(y[5], y[6])[1], legs = mid(y[13], y[14])[1] - mid(y[11], y[12])[1];
  return r > 0.5 && r < 1.35 && up > 0.02 * h && legs > -0.05 * h ? q : q * 0.3;
}
const waist = (y: XY[], h: number): XY => { const m = mid(y[11], y[12]); return [m[0], m[1] - 0.045 * h]; };
/** The value below which `q` (0..1) of the numbers lie, straight line between neighbours. */
export function quantile(v: readonly number[], q: number): number { const s = [...v].sort((a, b) => a - b), i = (s.length - 1) * q, k = Math.floor(i); return s[k] + (s[Math.min(k + 1, s.length - 1)] - s[k]) * (i - k); }

interface Look { places: Places; y: XY[]; sure: number; win: Win }
export type Three = [Picture, Picture, Picture];

export class PlayerFinder {
  /** Net runs so far, in pictures' worth of work. */ work = 0;
  constructor(private readonly tf: typeof TF, private readonly net: SkeletonNet) {}

  async look(three: Three, wins: Win[]): Promise<Look[]> {
    const { tf } = this, out: Look[] = [];
    for (let a = 0; a < wins.length; a += 4) {
      const part = wins.slice(a, a + 4), z = tf.tidy(() => this.net.run(tf.stack(part.map((q) => { const [r, c] = windowShares(three[0].w, three[0].h, q); return tf.concat(three.map((p) => p.take(tf, r, c)), 2); })) as TF.Tensor4D));
      let d: ArrayLike<number>; try { d = await z.data(); } finally { z.dispose(); }
      part.forEach((win, i) => {
        const places = readMaps(d, (i * d.length) / part.length), y = Array.from({ length: 17 }, (_, j) => toVideo(places.xy[2 * j * PLACES], places.xy[2 * j * PLACES + 1], win));
        out.push({ places, y, win, sure: bodySure(y, places.w, win.h) });
      });
      this.work += part.length;
    }
    return out;
  }

  /** The whole picture at once for one body height: where do the joints agree on a waist? The four best places. */
  private async whole(three: Three, h: number): Promise<Win[]> {
    const { tf } = this, { w, h: ph } = three[0], W = Math.max(32, Math.round((w * PLAYER_PX) / h / 32) * 32), H = Math.max(32, Math.round((ph * PLAYER_PX) / h / 32) * 32);
    // In equal overlapping tiles: at once it takes gigabytes of graphics memory, too much for a phone. Outside the picture: black.
    const [r, c] = wholeShares(w, ph, W, H), V = W / 4, A = H / 4, d = new Float32Array(A * V * 17), starts = (n: number, size: number) => { const m = Math.max(1, Math.ceil((n - LAP) / (size - LAP))); return Array.from({ length: m }, (_, i) => (m === 1 ? 0 : Math.round((Math.max(0, n - size) * i) / (m - 1) / 32) * 32)); };
    const cutOut = <T,>(a: T[][], from: number, n: number) => Array.from({ length: n }, (_, i) => a[from + i] ?? []);
    const best = new Float32Array(A * V).fill(-1);
    for (const y0 of starts(H, TILE_H)) for (const x0 of starts(W, TILE_W)) {
      const R = cutOut(r, y0, TILE_H), Q = cutOut(c, x0, TILE_W), z = tf.tidy(() => this.net.run(tf.expandDims(tf.concat(three.map((p) => p.take(tf, R, Q)), 2), 0) as TF.Tensor4D));
      let q: ArrayLike<number>; try { q = await z.data(); } finally { z.dispose(); }
      this.work += (TILE_W * TILE_H) / (IN_W * IN_H);
      // Where tiles overlap, the one that sees more around the place counts.
      for (let y = 0; y < TILE_H / 4; y++) for (let x = 0; x < TILE_W / 4; x++) {
        const Y = y + y0 / 4, X = x + x0 / 4, room = Math.min(y0 ? y : 999, y0 + TILE_H < H ? TILE_H / 4 - 1 - y : 999, x0 ? x : 999, x0 + TILE_W < W ? TILE_W / 4 - 1 - x : 999), o = Y * V + X;
        if (Y >= A || X >= V || room <= best[o]) continue;
        best[o] = room; for (let j = 0; j < 17; j++) d[o * 17 + j] = q[(y * (TILE_W / 4) + x) * 17 + j];
      }
    }
    let vote: Float32Array = new Float32Array(A * V);
    for (let j = 5; j < 17; j++) {
      let top = -Infinity; for (let i = 0; i < A * V; i++) top = Math.max(top, d[i * 17 + j]);
      let q: Float32Array = new Float32Array(A * V); for (let i = 0; i < A * V; i++) q[i] = Math.exp(d[i * 17 + j] - top);
      q = blur(q, V, A, 3); let m = 1e-12; for (const v of q) m = Math.max(m, v);
      const dx = (USUAL[j - 5][0] * PLAYER_PX) / 4, dy = (USUAL[j - 5][1] * PLAYER_PX) / 4, fx = Math.floor(dx), fy = Math.floor(dy), ax = dx - fx, ay = dy - fy, at = (y: number, x: number) => (x < 0 || y < 0 || x >= V || y >= A ? 0 : q[y * V + x]);
      for (let y = 0; y < A; y++) for (let x = 0; x < V; x++) vote[y * V + x] += ((at(y + fy, x + fx) * (1 - ax) + at(y + fy, x + fx + 1) * ax) * (1 - ay) + (at(y + fy + 1, x + fx) * (1 - ax) + at(y + fy + 1, x + fx + 1) * ax) * ay) / m;
    }
    vote = blur(vote, V, A, 1.5);
    const out: Win[] = [];
    for (let k = 0; k < 4; k++) {
      let b = 0; for (let i = 1; i < vote.length; i++) if (vote[i] > vote[b]) b = i;
      const x = b % V, y = (b - x) / V; out.push({ x: ((x * 4 + 1.5) * w) / W, y: ((y * 4 + 1.5) * ph) / H, h });
      for (let v = Math.max(0, y - 10); v <= Math.min(A - 1, y + 10); v++) for (let u = Math.max(0, x - 10); u <= Math.min(V - 1, x + 10); u++) if ((u - x) ** 2 + (v - y) ** 2 <= 100) vote[v * V + u] = 0;
    }
    return out;
  }

  /** The near player from nothing (the bigger one wins a little), or the one at `tapped`. */
  async find(three: Three, tapped?: { x: number; y: number } | null): Promise<{ win: Win; sure: number } | null> {
    const L = Math.max(three[0].w, three[0].h), C: Win[] = [];
    for (const q of SEARCH) C.push(...(await this.whole(three, q * L)));
    const on = (q: Win) => !tapped || (Math.abs(q.x - tapped.x) < 0.35 * q.h && Math.abs(q.y - tapped.y) < 0.65 * q.h);
    if (tapped) for (const q of SEARCH) C.push({ x: tapped.x, y: tapped.y, h: q * L });
    let wins = (await this.look(three, C)).sort((a, b) => b.sure - a.sure).filter((q) => on(q.win)).slice(0, 4).map((q) => q.win);
    if (!wins.length) return null;
    for (let k = 0; k < 3; k++) wins = (await this.look(three, wins)).map(({ y, sure, win: { x, y: wy, h } }) => { if (!(sure > 0.12)) return { x, y: wy, h }; const m = waist(y, h); return { x: m[0], y: m[1], h: clamp(chainLength(y) / 0.91, 0.75 * h, 1.33 * h) }; });
    const got = (await this.look(three, wins)).filter((q) => on(q.win)), best = Math.max(...got.map((q) => q.sure)), score = (q: Look) => q.sure * q.win.h ** 0.2;
    const pick = got.filter((q) => q.sure > 0.8 * best).sort((a, b) => score(b) - score(a))[0];
    return pick ? { win: pick.win, sure: pick.sure } : null;
  }
}

/** Gaussian blur, border mirrored. */
function blur(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.round(sigma * 4), g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))), sum = g.reduce((x, y) => x + y, 0);
  const m = (i: number, n: number) => { while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i; return i; }, t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += a[y * w + m(x + k, w)] * g[k + r]; t[y * w + x] = s / sum; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += t[m(y + k, h) * w + x] * g[k + r]; o[y * w + x] = s / sum; }
  return o;
}

/** Picture by picture; `join()` at the end gives the steady skeleton. Scene cuts are the caller's to announce. */
export class PlayerFollower {
  private win: Win | null = null; private heights: number[] = []; private low = 0;
  private tries = 0; private lastTry = -Infinity; private next = 0; private n = 0; private firstFind = true;
  private readonly xy: Float32Array[] = []; private readonly w: Float32Array[] = []; private readonly h: number[] = [];
  private readonly starts: number[] = [];
  readonly losses: number[] = []; readonly searches: number[] = [];
  constructor(private readonly finder: PlayerFinder, private readonly opts: { tapped?: { x: number; y: number } | null; fps?: number } = {}) {}
  get pictures(): number { return this.n; }
  /** Where it looks for the player in the next picture. */ get window(): Win | null { return this.win; }

  /** Start looking anew (after a scene cut). */
  restart(): void { this.win = null; this.next = this.n; this.tries = 0; this.lastTry = -Infinity; }

  /** The next picture with the ones 1/30 s before and after it. True when the player was followed in it. */
  async step(three: Three): Promise<boolean> {
    const f = this.n++;
    this.xy.push(new Float32Array(17 * PLACES * 2)); this.w.push(new Float32Array(17 * PLACES)); this.h.push(0);
    if (!this.win) {
      if (f < this.next) return false;
      this.searches.push(f); this.next = f + FIND_EVERY; this.tries = f - this.lastTry < 15 ? this.tries + 1 : 1; this.lastTry = f;
      const q = await this.finder.find(three, this.firstFind ? this.opts.tapped : null);
      if (!q || q.sure < (this.tries <= FIND_TRIES ? FIND_SURE : FIND_LATER)) return false;
      this.win = q.win; this.heights = new Array<number>(20).fill(q.win.h); this.low = 0; this.firstFind = false; this.starts.push(f);
    }
    const win = this.win, [{ places, y, sure }] = await this.finder.look(three, [win]);
    for (let k = 0; k < 17 * PLACES; k++) { const v = toVideo(places.xy[2 * k], places.xy[2 * k + 1], win); this.xy[f][2 * k] = v[0]; this.xy[f][2 * k + 1] = v[1]; }
    this.w[f] = places.w; this.h[f] = win.h;
    this.low = sure < LOST_BELOW ? this.low + 1 : 0;
    if (this.low >= LOST_AFTER) { for (let k = 0; k < LOST_AFTER; k++) this.h[f - k] = 0; this.losses.push(f); this.win = null; this.next = f + 1; return false; }
    if (sure >= LOST_BELOW) {
      this.heights.push(clamp(chainLength(y) / 0.91, 0.6 * win.h, 1.5 * win.h)); this.heights = this.heights.slice(-90);
      const h = clamp(quantile(this.heights, 0.75), 0.985 * win.h, 1.015 * win.h), p = waist(y, h);
      this.win = { x: win.x + 0.7 * clamp(p[0] - win.x, -0.12 * h, 0.12 * h), y: win.y + 0.7 * clamp(p[1] - win.y, -0.12 * h, 0.12 * h), h };
    }
    return true;
  }

  /** The raw places (for tests). */
  raw(): { xy: Float32Array[]; w: Float32Array[]; h: number[] } { return { xy: this.xy, w: this.w, h: this.h }; }

  /** The joined skeleton of every picture; each stretch between two losses on its own. */
  join(): Joined {
    const n = this.n, out: Joined = { xy: new Float64Array(n * 34).fill(NaN), sure: new Float64Array(n * 17) }, new_ = new Set(this.starts);
    for (let a = 0; a < n; ) {
      if (!this.h[a]) { a++; continue; }
      let b = a + 1; while (b < n && this.h[b] && !new_.has(b)) b++;
      const m = b - a, xy = new Float32Array(m * 17 * PLACES * 2), w = new Float32Array(m * 17 * PLACES);
      for (let i = 0; i < m; i++) { xy.set(this.xy[a + i], i * 17 * PLACES * 2); w.set(this.w[a + i], i * 17 * PLACES); }
      const j = joinSkeleton({ n: m, xy, w, h: this.h.slice(a, b), fps: this.opts.fps });
      out.xy.set(j.xy, a * 34); out.sure.set(j.sure, a * 17); a = b;
    }
    return out;
  }
}
