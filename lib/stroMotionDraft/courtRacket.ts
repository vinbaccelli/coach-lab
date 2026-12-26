import type { AlphaMask } from '@/lib/stroMotionDraft/types';

/**
 * RACKET FROM THE EMPTY COURT — for videos filmed with a still camera (tripod, fence mount).
 *
 * The median of pictures spread over the clip is the court without the player. What differs from it, close to a hand, is the
 * racket (or the arm, which belongs in the cut-out as well). No model, no download, no network.
 *
 * It only ADDS to a finished mask, like the SAM racket pass. OFF by default:
 *   window.__stroCourtRacket = true            // this session
 *   localStorage.setItem('stroCourtRacket', '1') // remembered; '0' or removing the key = off
 *
 * With a moving camera the whole picture differs from the median, so `measurePlateMotion` refuses it (see MAX_PLATE_MOTION).
 * This file is pure array code (no canvas), so it runs in tests and can move into a worker.
 */
/** Share of the picture that may differ from the plate. Measured: still clips 0.04-0.10 at worst, hand-held clips 0.42-0.58. */
export const MAX_PLATE_MOTION = 0.2;

/** RGB(A) picture, 0..255. `ch` = values per pixel (3 or 4). */
export interface Pixels { width: number; height: number; ch: 3 | 4; data: Uint8ClampedArray | Uint8Array }
export interface CourtKeypoint { x: number; y: number; score: number }

// All lengths below are shares of the player's height in the picture.
const REACH = 0.62;       // how far from a hand the racket may be
const TOUCH = 0.12;       // a piece must come this close to a hand...
const LINK = 0.11;        // ...or this close to a piece already accepted (blur cuts a fast racket into pieces)
const T_MIN = 8, T_MAX = 20, T_NOISE = 1.15;
const TRIM = 0.35;
/** COCO order: [wrist, elbow] */
const ARMS: ReadonlyArray<readonly [number, number]> = [[9, 7], [10, 8]];

type Bits = Uint8Array;

/** Median per pixel and colour of equally sized pictures. */
export function medianPlate(frames: Pixels[]): Pixels | null {
  const n = frames.length;
  if (!n) return null;
  const { width, height } = frames[0];
  if (frames.some((f) => f.width !== width || f.height !== height)) return null;
  const out = new Uint8ClampedArray(width * height * 3);
  const v = new Uint8Array(n);
  const mid = (n - 1) >> 1;
  for (let p = 0; p < width * height; p++) {
    for (let c = 0; c < 3; c++) {
      for (let k = 0; k < n; k++) {
        const x = frames[k].data[p * frames[k].ch + c];
        let j = k - 1;
        while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; }
        v[j + 1] = x;
      }
      out[p * 3 + c] = v[mid];
    }
  }
  return { width, height, ch: 3, data: out };
}

/** Median over the samples of the share of the picture that differs from the plate (checked on every 4th pixel both ways). */
export function measurePlateMotion(frames: Pixels[], plate: Pixels): number {
  const { width: w, height: h } = plate;
  const B = 4;
  const shares = frames.map((f) => {
    let diff = 0, all = 0;
    for (let y = 0; y + B <= h; y += B) {
      for (let x = 0; x + B <= w; x += B) {
        let r = 0, g = 0, b = 0;
        for (let yy = y; yy < y + B; yy++) {
          for (let xx = x; xx < x + B; xx++) {
            const i = yy * w + xx, o = i * f.ch, q = i * plate.ch;
            r += f.data[o] - plate.data[q]; g += f.data[o + 1] - plate.data[q + 1]; b += f.data[o + 2] - plate.data[q + 2];
          }
        }
        all++;
        if (Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) > 14 * B * B) diff++;
      }
    }
    return all ? diff / all : 1;
  }).sort((a, b) => a - b);
  return shares.length ? shares[shares.length >> 1] : 1;
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
    tmp[y * w + x] = a;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
    out[y * w + x] = a;
  }
  return out;
}

/** Highest (sign 1) or lowest (sign -1) value in a (2r+1) square. */
function extreme(src: Float32Array, w: number, h: number, r: number, sign: 1 | -1): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = -Infinity;
    for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) m = Math.max(m, sign * src[y * w + i]);
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = -Infinity;
    for (let i = Math.max(0, y - r); i <= Math.min(h - 1, y + r); i++) m = Math.max(m, tmp[i * w + x]);
    out[y * w + x] = sign * m;
  }
  return out;
}

/** Squared distance to the nearest set pixel (exact, two passes of parabolas). */
function distance2(m: Bits, w: number, h: number): Float32Array {
  const INF = 1e12;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const line = (start: number, step: number, len: number) => {
    for (let q = 0; q < len; q++) f[q] = d[start + q * step];
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[start + q * step] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  for (let x = 0; x < w; x++) line(x, w, h);
  for (let y = 0; y < h; y++) line(y * w, 1, w);
  return d;
}
function dilate(m: Bits, w: number, h: number, r: number): Bits {
  const d = distance2(m, w, h), o = new Uint8Array(m.length), r2 = r * r + 0.5;
  for (let i = 0; i < o.length; i++) o[i] = d[i] <= r2 ? 1 : 0;
  return o;
}
const invert = (m: Bits): Bits => m.map((v) => (v ? 0 : 1));
const erode = (m: Bits, w: number, h: number, r: number): Bits => invert(dilate(invert(m), w, h, r));
const open = (m: Bits, w: number, h: number, r: number): Bits => dilate(erode(m, w, h, r), w, h, r);
const close = (m: Bits, w: number, h: number, r: number): Bits => erode(dilate(m, w, h, r), w, h, r);

interface Piece { id: number; area: number; x0: number; y0: number; x1: number; y1: number; border: boolean }
function pieces(m: Bits, w: number, h: number, eight: boolean): { label: Int32Array; list: Piece[] } {
  const label = new Int32Array(w * h), list: Piece[] = [], stack: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || label[s]) continue;
    const p: Piece = { id: list.length + 1, area: 0, x0: w, y0: h, x1: 0, y1: 0, border: false };
    label[s] = p.id; stack.push(s);
    while (stack.length) {
      const i = stack.pop() as number, x = i % w, y = (i / w) | 0;
      p.area++;
      if (x < p.x0) p.x0 = x; if (x > p.x1) p.x1 = x; if (y < p.y0) p.y0 = y; if (y > p.y1) p.y1 = y;
      if (!x || !y || x === w - 1 || y === h - 1) p.border = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!eight && dx && dy)) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (m[j] && !label[j]) { label[j] = p.id; stack.push(j); }
      }
    }
    list.push(p);
  }
  return { label, list };
}

type Pt = [number, number];
function hullOf(label: Int32Array, p: Piece, w: number): Pt[] {
  const pts: Pt[] = [];
  for (let y = p.y0; y <= p.y1; y++) {
    let a = -1, b = -1;
    for (let x = p.x0; x <= p.x1; x++) if (label[y * w + x] === p.id) { if (a < 0) a = x; b = x; }
    if (a >= 0) { pts.push([a, y]); if (b > a) pts.push([b, y]); }
  }
  pts.sort((q, r) => q[0] - r[0] || q[1] - r[1]);
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Pt[]) => {
    const s: Pt[] = [];
    for (const q of list) { while (s.length > 1 && cross(s[s.length - 2], s[s.length - 1], q) <= 0) s.pop(); s.push(q); }
    s.pop();
    return s;
  };
  return pts.length < 3 ? pts : [...half(pts), ...half([...pts].reverse())];
}
function polyArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return Math.abs(a) / 2;
}
/** Area of the smallest turned box around a hull. */
function boxArea(p: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length], l = Math.hypot(q[0] - p[i][0], q[1] - p[i][1]) || 1;
    const ux = (q[0] - p[i][0]) / l, uy = (q[1] - p[i][1]) / l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of p) { const a = x * ux + y * uy, b = y * ux - x * uy; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    best = Math.min(best, (a1 - a0) * (b1 - b0));
  }
  return best;
}
function fillHull(m: Bits, w: number, h: number, p: Pt[]): void {
  const ys = p.map((q) => q[1]);
  for (let y = Math.max(0, Math.min(...ys)); y <= Math.min(h - 1, Math.max(...ys)); y++) {
    let a = Infinity, b = -Infinity;
    for (let i = 0; i < p.length; i++) {
      const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
      if ((y < y0 && y < y1) || (y > y0 && y > y1)) continue;
      if (y0 === y1) { a = Math.min(a, x0, x1); b = Math.max(b, x0, x1); continue; }
      const x = x0 + ((y - y0) / (y1 - y0)) * (x1 - x0); a = Math.min(a, x); b = Math.max(b, x);
    }
    for (let x = Math.max(0, Math.round(a)); x <= Math.min(w - 1, Math.round(b)); x++) m[y * w + x] = 1;
  }
}

/** Close small breaks, then fill the holes that look like a racket head: roundish, with a thin rim. */
function fillHeads(m: Bits, w: number, h: number, H: number, rad: (f: number) => number): Bits {
  const c = close(m, w, h, rad(0.026)), thick = open(c, w, h, rad(0.022)), out = m.slice();
  const holes = pieces(invert(c), w, h, false);
  for (const p of holes.list) {
    if (p.border) continue;
    if (p.area < 0.0004 * H * H) { for (let i = 0; i < out.length; i++) if (holes.label[i] === p.id) out[i] = 1; continue; }
    if (p.area > 0.045 * H * H) continue;
    const hull = hullOf(holes.label, p, w), ha = polyArea(hull);
    if (p.area / (ha + 1) < 0.8 || p.area / (boxArea(hull) + 1) <= 0.62) continue;
    const hole = new Uint8Array(w * h);
    for (let i = 0; i < hole.length; i++) hole[i] = holes.label[i] === p.id ? 1 : 0;
    const d = distance2(hole, w, h), r3 = rad(0.03) ** 2, rr = rad(0.026) ** 2;
    let t = 0, n = 0;
    for (let i = 0; i < d.length; i++) if (d[i] <= r3) { n++; t += thick[i]; }
    if (t / n >= 0.22) continue;
    for (let i = 0; i < d.length; i++) if (hole[i] || (d[i] <= rr && c[i])) out[i] = 1;
  }
  return out;
}

/** 75th percentile of the player's height in the batch, never below this picture's own: a crouch must not shrink the search. */
export function steadyHeight(own: number, batch: number[]): number {
  const v = batch.filter((b) => b > 0).sort((a, b) => a - b);
  if (!v.length) return own;
  return Math.min(Math.max(own, v[Math.min(v.length - 1, Math.floor(v.length * 0.75))]), own * 1.4);
}

/** One gain per colour that brings the plate to this picture's light, from the pixels that already look like the court. */
function lightGain(img: Pixels, plate: Pixels): [number, number, number] {
  const n = img.width * img.height, gain: [number, number, number] = [1, 1, 1], hist = [new Uint32Array(512), new Uint32Array(512), new Uint32Array(512)];
  let calm = 0;
  for (let i = 0; i < n; i++) {
    const o = i * img.ch, q = i * plate.ch;
    if (Math.abs(img.data[o] - plate.data[q]) < 14 && Math.abs(img.data[o + 1] - plate.data[q + 1]) < 14 && Math.abs(img.data[o + 2] - plate.data[q + 2]) < 14) {
      calm++;
      for (let c = 0; c < 3; c++) hist[c][Math.min(511, Math.round(((img.data[o + c] + 4) / (plate.data[q + c] + 4)) * 256))]++;
    }
  }
  if (calm > 300) for (let c = 0; c < 3; c++) { let a = 0, k = 0; while (a + hist[c][k] < calm / 2) a += hist[c][k++]; gain[c] = k / 256; }
  return gain;
}

/**
 * One plate out of several, taking at every pixel the plate that fits this picture best. A player who waits in one spot for a third
 * of the clip leaves a ghost in that third's plate only, so the other plates win there.
 */
export function closestPlate(img: Pixels, plates: Pixels[], H: number): Pixels {
  if (plates.length === 1) return plates[0];
  const { width: w, height: h } = img, n = w * h, best = new Float32Array(n).fill(Infinity), data = new Uint8ClampedArray(n * 3);
  for (const p of plates) {
    const g = lightGain(img, p), e = new Float32Array(n);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) e[i] += (img.data[i * img.ch + c] - p.data[i * p.ch + c] * g[c]) ** 2;
    const s = blur(e, w, h, Math.max(0.6, 0.012 * H));
    for (let i = 0; i < n; i++) if (s[i] < best[i]) { best[i] = s[i]; for (let c = 0; c < 3; c++) data[i * 3 + c] = p.data[i * p.ch + c]; }
  }
  return { width: w, height: h, ch: 3, data };
}

/**
 * The racket (and any arm the person cut missed) in one picture. All inputs share one crop and one size.
 * `person`: the finished person mask, 1 = player. `kps`: COCO joints in PIXELS of this crop. `H`: player height in pixels of this crop.
 * Returns null when there is no hand to start from or nothing passes.
 */
export function racketFromCourt(img: Pixels, plate: Pixels, person: Bits, kps: CourtKeypoint[], H: number): Bits | null {
  const { width: w, height: h } = img, n = w * h;
  if (plate.width !== w || plate.height !== h || person.length !== n || !(H > 20) || kps.length < 11) return null;
  const rad = (f: number) => Math.max(1, Math.round(f * H));
  const hands: Pt[] = [];
  for (const min of [0.2, 0.0001]) {
    if (hands.length) break;
    for (const [a, b] of ARMS) {
      if (!(kps[a]?.score >= min)) continue;
      const dx = kps[a].x - kps[b].x, dy = kps[a].y - kps[b].y, l = Math.hypot(dx, dy) || 1, go = min === 0.2 ? 0.045 * H : 0;
      hands.push([kps[a].x + (dx / l) * go, kps[a].y + (dy / l) * go]);
    }
  }
  if (!hands.length) return null;

  const gain = lightGain(img, plate);

  // ── difference, forgiving on strong court edges (lines, net)
  const sum = new Float32Array(n), greyI = new Float32Array(n), greyG = new Float32Array(n), ratio = new Float32Array(n), spread = new Float32Array(n);
  let tex = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    const D = new Float32Array(n), G = new Float32Array(n);
    for (let i = 0; i < n; i++) { G[i] = plate.data[i * plate.ch + c] * gain[c]; const a = img.data[i * img.ch + c]; D[i] = a - G[i]; greyI[i] += a / 3; greyG[i] += G[i] / 3; }
    const B = blur(D, w, h, Math.max(0.6, 0.0035 * H)), S = blur(G, w, h, 0.7), hi = extreme(S, w, h, 1, 1), lo = extreme(S, w, h, 1, -1);
    for (let i = 0; i < n; i++) { sum[i] += B[i] * B[i]; tex[i] = Math.max(tex[i], hi[i] - lo[i]); }
  }
  tex = extreme(tex, w, h, 1, 1) as Float32Array<ArrayBuffer>;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    d[i] = Math.sqrt(sum[i]) - Math.min(tex[i] * 0.2, 20);
    let a = Infinity, b = -Infinity, m = 0;
    for (let c = 0; c < 3; c++) { const r = (img.data[i * img.ch + c] + 4) / (plate.data[i * plate.ch + c] * gain[c] + 4); m += r / 3; a = Math.min(a, r); b = Math.max(b, r); }
    ratio[i] = m; spread[i] = b - a;
  }

  // ── where to look, and how much difference is noise here
  const hd = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i % w, y = (i / w) | 0; let m = Infinity; for (const p of hands) m = Math.min(m, Math.hypot(x - p[0], y - p[1])); hd[i] = m; }
  const wide = dilate(person, w, h, rad(0.12)), body = open(person, w, h, rad(0.018));
  const calmD: number[] = [];
  for (let i = 0; i < n; i++) if (hd[i] < REACH * H && !wide[i]) calmD.push(d[i]);
  let T = T_MIN;
  if (calmD.length > 200) { calmD.sort((a, b) => a - b); T = Math.min(T_MAX, Math.max(T_MIN, T_NOISE * calmD[Math.floor(calmD.length * 0.88)])); }

  // ── candidate pixels, without soft shadow on the ground
  let feet = -Infinity;
  for (const f of [15, 16]) if (kps[f]?.score > 0.2) feet = Math.max(feet, kps[f].y);
  if (feet === -Infinity) for (const k of kps) if (k.score > 0) feet = Math.max(feet, k.y);
  const ground = feet - 0.22 * H, soft = blur(ratio, w, h, 2.6);
  let low: Bits = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (d[i] <= T || hd[i] >= REACH * H || body[i]) continue;
    const m = ratio[i];
    if (((i / w) | 0) > ground && m < 1.03 && m > 0.4 && spread[i] < 0.1 + 0.2 * (1 - m) && Math.abs(m - soft[i]) < 0.06) continue;
    low[i] = 1;
  }
  const two = new Uint8Array(n);      // drop single-pixel specks: keep pixels that belong to a full 2x2 block
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x; if (low[i] && low[i + 1] && low[i + w] && low[i + w + 1]) two[i] = two[i + 1] = two[i + w] = two[i + w + 1] = 1; }
  low = close(two, w, h, rad(0.006));

  // ── which pieces are the racket
  const { label, list } = pieces(low, w, h, true);
  if (!list.length) return null;
  const strong = new Float64Array(list.length + 1), nearest = new Float64Array(list.length + 1).fill(Infinity), eI = new Float64Array(list.length + 1), eG = new Float64Array(list.length + 1);
  const bi = blur(greyI, w, h, 1), bg = blur(greyG, w, h, 1);
  const slope = (g: Float32Array, i: number) => Math.hypot(g[i + 1 - w] + 2 * g[i + 1] + g[i + 1 + w] - g[i - 1 - w] - 2 * g[i - 1] - g[i - 1 + w], g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1]);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = label[i];
    if (l) { if (d[i] > 2 * T) strong[l]++; nearest[l] = Math.min(nearest[l], hd[i]); }
    // outline: a pixel with a different label next to it counts for every piece it borders
    const seen: number[] = [];
    let edge = false;
    for (const j of [i, i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) { const q = label[j]; if (q !== l) edge = true; if (q && !seen.includes(q)) seen.push(q); }
    if (!edge || !seen.length) continue;
    const a = slope(bi, i), b = slope(bg, i);
    for (const q of seen) { eI[q] += a; eG[q] += b; }
  }
  const good = list.filter((p) => {
    if (p.area < 0.0003 * H * H || strong[p.id] < 0.08 * p.area) return false;
    if (eI[p.id] < 0.75 * eG[p.id]) return false;                       // its outline is in the plate, not in the picture: a ghost of the player
    const bw = p.x1 - p.x0 + 1, bh = p.y1 - p.y0 + 1;
    return !(nearest[p.id] > 0.05 * H && Math.max(bw, bh) < 0.075 * H && p.area > 0.55 * bw * bh);    // small and compact: the ball
  });
  const ok: Bits = new Uint8Array(n), taken = new Set<number>();
  const take = (ids: number[]) => { ids.forEach((q) => taken.add(q)); for (let i = 0; i < n; i++) if (label[i] && taken.has(label[i])) ok[i] = 1; };
  take(good.filter((p) => nearest[p.id] < TOUCH * H).map((p) => p.id));
  if (!taken.size) return null;
  for (let round = 0; round < 3; round++) {
    const dist = distance2(ok, w, h), lim = (LINK * H) ** 2, close_ = new Set<number>();
    for (let i = 0; i < n; i++) if (label[i] && dist[i] < lim) close_.add(label[i]);
    const add = good.filter((p) => !taken.has(p.id) && close_.has(p.id)).map((p) => p.id);
    if (!add.length) break;
    take(add);
  }

  // ── fill the strings, complete a half-seen head, trim the outer rim
  const f = fillHeads(ok, w, h, H, rad), m: Bits = f.slice();
  for (const [a, b] of ARMS) {
    if (!(kps[a]?.score > 0.2)) continue;
    const ax = kps[a].x, ay = kps[a].y, vx = kps[b].x - ax, vy = kps[b].y - ay, L = vx * vx + vy * vy || 1, half = 0.045 * H;
    for (let i = 0; i < n; i++) if (m[i]) { const x = i % w, y = (i / w) | 0, t = Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / L)); if (Math.hypot(x - ax - t * vx, y - ay - t * vy) <= half) m[i] = 0; }
  }
  const solid = pieces(open(close(m, w, h, rad(0.02)), w, h, rad(0.008)), w, h, true);
  const big = solid.list.reduce<Piece | null>((a, p) => (!a || p.area > a.area ? p : a), null);
  if (big) {
    const hull = hullOf(solid.label, big, w), ar = polyArea(hull);
    if (ar > 0.004 * H * H && ar < 0.05 * H * H && big.area > 0.66 * ar) fillHull(f, w, h, hull);
  }
  const core = erode(f, w, h, rad(0.012)), on = new Float32Array(n);
  for (let i = 0; i < n; i++) on[i] = ok[i] ? Math.max(0, d[i]) : 0;
  const peak = extreme(on, w, h, rad(0.014), 1);
  let any = false;
  for (let i = 0; i < n; i++) { f[i] = !body[i] && (core[i] || (f[i] && d[i] > TRIM * peak[i])) ? 1 : 0; if (f[i]) any = true; }
  return any ? f : null;
}

/** Raise the mask where the racket is; never lowers a pixel. `at` = where the crop sits in the mask, `scale` = mask pixels per crop pixel. */
export function addRacketToMask(mask: AlphaMask, racket: Bits, rw: number, rh: number, at: { x: number; y: number }, scale: number): AlphaMask {
  const data = new Uint8ClampedArray(mask.data);
  const soft = blur(Float32Array.from(racket, (v) => v * 255), rw, rh, 0.6);
  const x1 = Math.min(mask.width, Math.ceil(at.x + rw * scale)), y1 = Math.min(mask.height, Math.ceil(at.y + rh * scale));
  for (let y = Math.max(0, Math.floor(at.y)); y < y1; y++) for (let x = Math.max(0, Math.floor(at.x)); x < x1; x++) {
    const u = Math.min(rw - 1, Math.max(0, (x + 0.5 - at.x) / scale - 0.5)), v = Math.min(rh - 1, Math.max(0, (y + 0.5 - at.y) / scale - 0.5));
    const a = u | 0, b = v | 0, a1 = Math.min(rw - 1, a + 1), b1 = Math.min(rh - 1, b + 1), fu = u - a, fv = v - b;
    const s = (soft[b * rw + a] * (1 - fu) + soft[b * rw + a1] * fu) * (1 - fv) + (soft[b1 * rw + a] * (1 - fu) + soft[b1 * rw + a1] * fu) * fv;
    const i = y * mask.width + x;
    if (s > data[i]) data[i] = s;
  }
  return { width: mask.width, height: mask.height, data };
}
