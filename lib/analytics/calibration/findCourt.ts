/**
 * AI Analytics: finding the court and the net in a picture by itself (?try=court). The coach confirms or drags what it proposes.
 *
 * Our own method, plain TypeScript, no model and no library:
 *  1. white lines: thin ridges brighter than BOTH sides, linked into straight pieces, pieces on one line joined;
 *  2. the court: two lines "across" and two "along" give a floor map for every way of naming them. Only maps a real camera could make
 *     are kept, and each is scored by how much of its nine known lines is seen, and how much white line inside it stays unexplained;
 *  3. the best maps are refined below a pixel on the centres of the painted lines;
 *  4. the net: the white tape is looked for where the camera says the net stands;
 *  5. "sure" only when enough lines agree and no other court explains the picture nearly as well. A wrong court is worse than none.
 * Works on a picture of at most about 960 px. A median of ~20 pictures of a still clip removes the players (medianPicture).
 */
import { applyH, COURT_LENGTH, SERVICE_LINE_FROM_NET, SINGLES_WIDTH, type Mat3, type Pt } from '@/lib/analytics/calibration/court';
import { DOUBLES_POST_OFFSET, MARK_ORDER, markWorld, NET_CENTRE_HEIGHT, NET_POST_HEIGHT, NET_POST_OFFSET, projectPoint, type Mark, type Mat34, type World } from '@/lib/analytics/calibration/camera';

/** RGBA, as from CanvasRenderingContext2D.getImageData. */
export interface Picture { data: ArrayLike<number>; width: number; height: number }

export interface FoundCourt {
  /** True: good enough to propose without a warning. False: a guess to check, or nothing at all (marks empty). */
  sure: boolean;
  /** Marks inside the picture, in ITS pixels (scale them to the video). Empty when nothing was found. */
  marks: Mark[];
  /** Court metres (as court.ts) -> picture pixels before the lens bends them (bendPoint), or null. */
  toImage: Mat3 | null;
  /** How much the lens bends straight lines (0 = not at all): see bendPoint. */
  bend: number;
  P: Mat34 | null;
  /** The numbers behind `sure`, for tests and reports. */
  info: FindInfo;
}
export interface FindInfo { lines: number; seen: number; acrossSeen: number; alongSeen: number; support: number; rmsPx: number; rival: number; unexplained: number; /** Metres of straight line on the near half that a court does not have. */ strange: number; past: number; /** Share of the near service line seen. */ service: number; aspect: number; tape: number; tapeRmsPx: number; netHeight: number; score: number; focal: number; bend: number; why: string }

const NET_Y = COURT_LENGTH / 2, W = SINGLES_WIDTH, L = COURT_LENGTH, ALLEY = 1.372;
/** The sizes of a court are to the OUTSIDE of its lines; a ridge gives the centre of the paint. */
const HALF_LINE = 0.025, HALF_BASE = 0.04;
/** The lines "across" (y) and "along" (x), as the centre of the paint, with the part of each that is painted. */
const ACROSS = [HALF_BASE, NET_Y - SERVICE_LINE_FROM_NET + HALF_LINE, NET_Y + SERVICE_LINE_FROM_NET - HALF_LINE, L - HALF_BASE];
const ALONG = [-ALLEY + HALF_LINE, HALF_LINE, W / 2, W - HALF_LINE, W + ALLEY - HALF_LINE];
interface CourtLine { a: Pt; b: Pt; across: boolean; half: number }
const LINES: CourtLine[] = [
  ...ACROSS.map((y, i): CourtLine => { const base = i === 0 || i === 3; return { a: { x: base ? -ALLEY : 0, y }, b: { x: base ? W + ALLEY : W, y }, across: true, half: base ? HALF_BASE : HALF_LINE }; }),
  ...ALONG.map((x, i): CourtLine => ({ a: { x, y: i === 2 ? NET_Y - SERVICE_LINE_FROM_NET : 0 }, b: { x, y: i === 2 ? NET_Y + SERVICE_LINE_FROM_NET : L }, across: false, half: HALF_LINE })),
];

/** Where no line may be: each line's run-on past its own end. Seen there, the line is another one (a service line taken for the baseline). */
const PAST: CourtLine[] = [
  ...ALONG.flatMap((x, i): CourtLine[] => { const e = i === 2 ? NET_Y - SERVICE_LINE_FROM_NET : 0; return [[e - 0.5, e - 3.5], [L - e + 0.5, L - e + 3.5]].map(([p, q]) => ({ a: { x, y: p }, b: { x, y: q }, across: false, half: HALF_LINE })); }),
  ...ACROSS.flatMap((y, i): CourtLine[] => { const base = i === 0 || i === 3, e = base ? -ALLEY : 0, d = base ? 3 : 1.15; return [[e - 0.3, e - d], [W - e + 0.3, W - e + d]].map(([p, q]) => ({ a: { x: p, y }, b: { x: q, y }, across: true, half: base ? HALF_BASE : HALF_LINE })); }),
];

const MIN_CONTRAST = 5;

/* ---------------------------------------------------------------- 1. white lines */

/** How white a pixel is: the weakest colour (a coloured court is dark in one of them) with some brightness, which is sharper in video. */
function whiteness(p: Picture): Float32Array {
  const n = p.width * p.height, o = new Float32Array(n), d = p.data;
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    const r = d[k], g = d[k + 1], b = d[k + 2];
    o[i] = 0.5 * Math.min(r, g, b) + 0.15 * r + 0.295 * g + 0.055 * b;
  }
  return o;
}

interface Seg { x0: number; y0: number; x1: number; y1: number; len: number; strength: number; flat: boolean }

/** Ridges of the profile along `step` (1 = down the picture's transposed row, see call): peak strength per pixel, with the sub-pixel offset. */
function ridges(img: Float32Array, w: number, h: number, flat: boolean): { str: Float32Array; off: Float32Array } {
  // Work along the profile direction: for flat lines the profile runs down a column, for steep ones along a row.
  const n = flat ? h : w, m = flat ? w : h, step = flat ? w : 1, jump = flat ? 1 : w;
  const str = new Float32Array(w * h), off = new Float32Array(w * h);
  const cum = new Float32Array(n + 1), best = new Float32Array(n), val = new Float32Array(n);
  for (let q = 0; q < m; q++) {
    const base = q * jump;
    for (let i = 0; i < n; i++) { val[i] = img[base + i * step]; cum[i + 1] = cum[i] + val[i]; best[i] = 0; }
    for (const s of [0, 1, 3, 6]) { // half widths of the line
      const width = 2 * s + 1, gap = s + 1 + (s >> 1), side = Math.max(1, s);
      for (let i = gap + side; i < n - gap - side; i++) {
        const c = (cum[i + s + 1] - cum[i - s]) / width;
        const l = (cum[i - gap] - cum[i - gap - side]) / side, r = (cum[i + gap + side + 1] - cum[i + gap + 1]) / side;
        const v = c - (l > r ? l : r);
        if (v > best[i]) best[i] = v;
      }
    }
    for (let i = 1; i < n - 1; i++) {
      const v = best[i];
      if (v < MIN_CONTRAST || v < best[i - 1] || v <= best[i + 1]) continue;
      const den = 2 * v - best[i - 1] - best[i + 1];
      str[base + i * step] = v; off[base + i * step] = den > 0 ? 0.5 * (best[i + 1] - best[i - 1]) / den : 0;
    }
  }
  return { str, off };
}

/** Links ridge points into straight pieces. `u` runs along the line (x for flat ones), `v` across it. */
function straightPieces(r: { str: Float32Array; off: Float32Array }, w: number, h: number, flat: boolean, near: Uint8Array): Seg[] {
  const U = flat ? w : h, V = flat ? h : w, at = (u: number, v: number) => (flat ? v * w + u : u * w + v);
  const used = new Uint8Array(w * h), out: Seg[] = [];
  const cu: number[] = [], cv: number[] = [], cs: number[] = [];
  const fit = (i0: number, i1: number) => {
    let n = 0, su = 0, sv = 0, suu = 0, suv = 0;
    for (let i = i0; i < i1; i++) { n++; su += cu[i]; sv += cv[i]; suu += cu[i] * cu[i]; suv += cu[i] * cv[i]; }
    const k = (n * suv - su * sv) / (n * suu - su * su || 1);
    return { k, c: (sv - k * su) / n };
  };
  const split = (i0: number, i1: number) => {
    if (i1 - i0 < 12) return;
    const f = fit(i0, i1);
    let far = 0, fi = -1, sum = 0, st = 0;
    for (let i = i0; i < i1; i++) { const e = Math.abs(cv[i] - f.k * cu[i] - f.c); sum += e * e; st += cs[i]; if (e > far) { far = e; fi = i; } }
    if (far > 1.6 && Math.sqrt(sum / (i1 - i0)) > 0.45) {
      // The chord's farthest point splits better than the fit's (a corner), except at the very ends.
      const du = cu[i1 - 1] - cu[i0], dv = cv[i1 - 1] - cv[i0]; let bd = 0;
      for (let i = i0; i < i1; i++) { const e = Math.abs((cv[i] - cv[i0]) * du - (cu[i] - cu[i0]) * dv); if (e > bd) { bd = e; fi = i; } }
      if (fi - i0 < 4) fi = i0 + 4; if (i1 - fi < 4) fi = i1 - 4;
      split(i0, fi); split(fi, i1); return;
    }
    const ua = cu[i0], ub = cu[i1 - 1], va = f.k * ua + f.c, vb = f.k * ub + f.c, len = Math.hypot(ub - ua, vb - va);
    for (let i = i0; i < i1; i++) for (let d = -3; d <= 3; d++) { const v = Math.round(cv[i]) + d; if (v >= 0 && v < V) { const p = at(cu[i], v); near[p] = Math.max(near[p], 4 - Math.abs(d)); } }
    if (len >= 18) out.push(flat ? { x0: ua, y0: va, x1: ub, y1: vb, len, strength: st / (i1 - i0), flat } : { x0: va, y0: ua, x1: vb, y1: ub, len, strength: st / (i1 - i0), flat });
  };
  for (let u0 = 0; u0 < U - 12; u0++) for (let v0 = 1; v0 < V - 1; v0++) {
    let p = at(u0, v0);
    if (!r.str[p] || used[p]) continue;
    cu.length = cv.length = cs.length = 0;
    let u = u0, v = v0 + r.off[p], k = 0; used[p] = 1; cu.push(u); cv.push(v); cs.push(r.str[p]);
    for (;;) {
      let found = false;
      const n = cu.length;
      if (n >= 6) { const b = Math.max(0, n - 24); k = (cv[n - 1] - cv[b]) / (cu[n - 1] - cu[b]); if (n >= 12) k = fit(b, n).k; }
      for (let g = 1; g <= (n >= 12 ? 5 : 2) && u + g < U && !found; g++) {
        const want = v + k * g, tol = n < 6 ? 1.6 : 1.3; let bd = tol, bp = -1, bv = 0;
        for (let q = Math.max(0, Math.floor(want - tol)); q <= Math.min(V - 1, Math.ceil(want + tol)); q++) {
          p = at(u + g, q);
          if (!r.str[p] || used[p]) continue;
          const e = Math.abs(q + r.off[p] - want); if (e < bd) { bd = e; bp = p; bv = q + r.off[p]; }
        }
        if (bp >= 0) { used[bp] = 1; u += g; v = bv; cu.push(u); cv.push(v); cs.push(r.str[bp]); found = true; }
      }
      if (!found || Math.abs(k) > 1.25) break;
    }
    split(0, cu.length);
  }
  return out;
}

/** A straight line a*x + b*y = c (a² + b² = 1) made of pieces; `len` = how much of it is seen. */
interface Line { a: number; b: number; c: number; len: number; weight: number; ends: Pt[] }

function fitLine(segs: Seg[]): { a: number; b: number; c: number } {
  let s = 0, mx = 0, my = 0;
  for (const g of segs) { s += g.len; mx += g.len * (g.x0 + g.x1) / 2; my += g.len * (g.y0 + g.y1) / 2; }
  mx /= s; my /= s;
  let xx = 0, xy = 0, yy = 0;
  for (const g of segs) for (const [x, y] of [[g.x0, g.y0], [g.x1, g.y1], [(g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2]]) { const dx = x - mx, dy = y - my; xx += g.len * dx * dx; xy += g.len * dx * dy; yy += g.len * dy * dy; }
  const t = 0.5 * Math.atan2(2 * xy, xx - yy), a = -Math.sin(t), b = Math.cos(t);
  return { a, b, c: a * mx + b * my };
}

function joinPieces(segs: Seg[], size: number): Line[] {
  const left = segs.slice().sort((p, q) => q.len - p.len).slice(0, 260), groups: Seg[][] = [], out: Line[] = [];
  while (left.length && groups.length < 60) {
    const group = [left.shift()!];
    let f = fitLine(group);
    for (let pass = 0; pass < 3; pass++) {
      let grew = false;
      for (let i = 0; i < left.length; i++) {
        const g = left[i], d0 = Math.abs(f.a * g.x0 + f.b * g.y0 - f.c), d1 = Math.abs(f.a * g.x1 + f.b * g.y1 - f.c);
        // How far the piece is from what is already on the line: a far one may miss by a little more.
        let gap = Infinity;
        for (const q of group) for (const [x, y] of [[q.x0, q.y0], [q.x1, q.y1]]) gap = Math.min(gap, Math.hypot(x - g.x0, y - g.y0), Math.hypot(x - g.x1, y - g.y1));
        const seen = group.reduce((s, q) => s + q.len, 0), tol = 1.3 + Math.min(2.5, 1.2 * gap / Math.max(30, seen));
        if (d0 < tol && d1 < tol && gap < size * 0.5) { group.push(g); left.splice(i--, 1); f = fitLine(group); grew = true; }
      }
      if (!grew) break;
    }
    groups.push(group);
  }
  // A phone that moves while it films bends a line a little: two long pieces, one after the other, that nearly line up
  // may be one line: it is tried as well as its pieces.
  const span = (g: Seg[], f: { a: number; b: number }) => { const t = g.flatMap((q) => [f.a * q.y0 - f.b * q.x0, f.a * q.y1 - f.b * q.x1]); return [Math.min(...t), Math.max(...t)]; };
  const n = groups.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const f = fitLine([...groups[i], ...groups[j]]), p = span(groups[i], f), q = span(groups[j], f), gap = Math.max(q[0] - p[1], p[0] - q[1]);
    if (Math.min(p[1] - p[0], q[1] - q[0]) < size * 0.06 || gap < -4 || gap > size * 0.12) continue;
    if ([...groups[i], ...groups[j]].some((g) => Math.abs(f.a * g.x0 + f.b * g.y0 - f.c) > 2.2 || Math.abs(f.a * g.x1 + f.b * g.y1 - f.c) > 2.2)) continue;
    groups.push([...groups[i], ...groups[j]]);
  }
  for (const group of groups) {
    const f = fitLine(group), len = group.reduce((s, q) => s + q.len, 0), strength = group.reduce((s, q) => s + q.len * q.strength, 0) / len;
    out.push({ ...f, len, weight: len * Math.min(1, strength / 25 + 0.25), ends: group.flatMap((g) => [{ x: g.x0, y: g.y0 }, { x: g.x1, y: g.y1 }]) });
  }
  return out.filter((l) => l.len > size * 0.03).sort((p, q) => q.weight - p.weight);
}

/* ---------------------------------------------------------------- small maths */

function solveN(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

const cross = (p: Line, q: Line): Pt | null => { const d = p.a * q.b - q.a * p.b; return Math.abs(d) < 1e-5 ? null : { x: (p.c * q.b - q.c * p.b) / d, y: (p.a * q.c - q.a * p.c) / d }; };

/** The map of the unit square onto a quad (0,0)->p0, (1,0)->p1, (1,1)->p2, (0,1)->p3. */
function squareTo(p0: Pt, p1: Pt, p2: Pt, p3: Pt): Mat3 | null {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  const d = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(d) < 1e-9) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / d, h = (dx1 * dy3 - dx3 * dy1) / d;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}

/** The camera behind a floor map, taking its centre as the picture's centre: focal length, how unequal the two axes come out, its place. */
interface Cam { f: number; aspect: number; P: Mat34; x: number; y: number; z: number }
function cameraOf(H: Mat3, w: number, h: number): Cam | null {
  const cx = w / 2, cy = h / 2, size = Math.max(w, h);
  const a = [H[0] - cx * H[6], H[3] - cy * H[6], H[6]], b = [H[1] - cx * H[7], H[4] - cy * H[7], H[7]], t0 = [H[2] - cx * H[8], H[5] - cy * H[8], H[8]];
  // The two floor directions must come out at a right angle and equally long. Both miss a little: the focal length that misses least.
  const miss = (f: number) => {
    const A = (a[0] * a[0] + a[1] * a[1]) / (f * f) + a[2] * a[2], B = (b[0] * b[0] + b[1] * b[1]) / (f * f) + b[2] * b[2], D = (a[0] * b[0] + a[1] * b[1]) / (f * f) + a[2] * b[2];
    const c = D / Math.sqrt(A * B), r = 0.5 * Math.log(A / B); return { e: c * c + r * r, r };
  };
  let bf = 0, be = Infinity;
  for (let i = 0; i <= 14; i++) { const f = size * 0.42 * Math.pow(16, i / 14), e = miss(f).e; if (e < be) { be = e; bf = f; } }
  for (let s = 1.12; s > 1.004; s = 1 + (s - 1) / 2) for (const f of [bf * s, bf / s]) { const e = miss(f).e; if (e < be) { be = e; bf = f; } }
  if (!(be < 1)) return null;
  const f = bf, ra = [a[0] / f, a[1] / f, a[2]], rb = [b[0] / f, b[1] / f, b[2]], t = [t0[0] / f, t0[1] / f, t0[2]];
  const na = Math.hypot(ra[0], ra[1], ra[2]), nb = Math.hypot(rb[0], rb[1], rb[2]), s = Math.sqrt(na * nb);
  // Up is across both floor directions (x × y), as long as they are.
  const c = [(ra[1] * rb[2] - ra[2] * rb[1]) / s, (ra[2] * rb[0] - ra[0] * rb[2]) / s, (ra[0] * rb[1] - ra[1] * rb[0]) / s];
  // The camera stands where x*ra + y*rb + z*c + t = 0.
  const at = solveN([[ra[0], rb[0], c[0]], [ra[1], rb[1], c[1]], [ra[2], rb[2], c[2]]], [-t[0], -t[1], -t[2]]);
  if (!at) return null;
  const P: Mat34 = [[H[0], H[1], f * c[0] + cx * c[2], H[2]], [H[3], H[4], f * c[1] + cy * c[2], H[5]], [H[6], H[7], c[2], H[8]]];
  return { f, aspect: Math.sqrt(be), P, x: at[0], y: at[1], z: at[2] };
}

/* ---------------------------------------------------------------- 2. which court */

/** The part of a court line in front of the camera and inside the picture (picture pixels, with the court point of each end), or null. */
function visiblePart(H: Mat3, l: { a: Pt; b: Pt }, w: number, h: number, m = 2): { p: Pt; q: Pt; s: number; t: number } | null {
  const wa = H[6] * l.a.x + H[7] * l.a.y + H[8], wb = H[6] * l.b.x + H[7] * l.b.y + H[8];
  const ax = H[0] * l.a.x + H[1] * l.a.y + H[2], ay = H[3] * l.a.x + H[4] * l.a.y + H[5], bx = H[0] * l.b.x + H[1] * l.b.y + H[2], by = H[3] * l.b.x + H[4] * l.b.y + H[5];
  // Inside = five linear conditions on (x, y, w), straight along the line's parameter: clip each one.
  let s = 0, t = 1;
  const clip = (ea: number, eb: number) => { if (ea < 0 && eb < 0) { s = 2; return; } if (ea < 0) s = Math.max(s, ea / (ea - eb)); else if (eb < 0) t = Math.min(t, ea / (ea - eb)); };
  clip(wa - 1e-6, wb - 1e-6); clip(ax - m * wa, bx - m * wb); clip(ay - m * wa, by - m * wb); clip((w - m) * wa - ax, (w - m) * wb - bx); clip((h - m) * wa - ay, (h - m) * wb - by);
  if (!(t - s > 1e-6)) return null;
  const at = (k: number): Pt => { const d = wa + k * (wb - wa); return { x: (ax + k * (bx - ax)) / d, y: (ay + k * (by - ay)) / d }; };
  return { p: at(s), q: at(t), s, t };
}

/** Quick score: how much of the court's lines falls on a white line that runs the same way (picture pixels, each line capped). */
function quickScore(H: Mat3, flat: Uint8Array, steep: Uint8Array, w: number, h: number, cap: number): number {
  let sum = 0;
  for (const l of LINES) {
    const v = visiblePart(H, l, w, h);
    if (!v) continue;
    const dx = v.q.x - v.p.x, dy = v.q.y - v.p.y, len = Math.hypot(dx, dy);
    if (len < 8) continue;
    const map = Math.abs(dx) >= Math.abs(dy) ? flat : steep, n = Math.min(24, Math.max(4, Math.round(len / 9)));
    let hit = 0;
    for (let i = 0; i < n; i++) { const k = (i + 0.5) / n; hit += map[Math.floor(v.p.y + k * dy) * w + Math.floor(v.p.x + k * dx)]; }
    sum += Math.min(len, cap) * (hit / (n * 4) - 0.25);
  }
  return sum;
}

interface Guess { H: Mat3; score: number }

/** Every plausible naming of the lines, best quick scores first. */
function guesses(lines: Line[], flat: Uint8Array, steep: Uint8Array, w: number, h: number): Guess[] {
  const N = lines.length, size = Math.max(w, h), cap = size * 0.35, cx = w / 2, cy = h / 2;
  const X: Array<Array<Pt | null>> = lines.map((p) => lines.map((q) => (p === q ? null : cross(p, q))));
  // Two lines that cross in the middle of what is seen of them are not parallel on the court.
  const inside = (p: Pt, l: Line) => { let lo = Infinity, hi = -Infinity; for (const e of l.ends) { const t = -l.b * e.x + l.a * e.y; lo = Math.min(lo, t); hi = Math.max(hi, t); } const t = -l.b * p.x + l.a * p.y, m = 0.08 * (hi - lo); return t > lo + m && t < hi - m; };
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const v = X[i][j]; if (v && (inside(v, lines[i]) || inside(v, lines[j]))) continue;
    pairs.push([i, j]);
  }
  const top: Guess[] = [], KEEP = 60;
  const flip: Mat3 = [-1, 0, W, 0, -1, L, 0, 0, 1];
  for (const [i, j] of pairs) for (const [k, l] of pairs) {
    if (i === k || i === l || j === k || j === l) continue;
    // i, j across; k, l along.
    const p00 = X[i][k], p10 = X[i][l], p11 = X[j][l], p01 = X[j][k];
    if (!p00 || !p10 || !p11 || !p01) continue;
    if (Math.max(Math.abs(p00.x), Math.abs(p10.x), Math.abs(p11.x), Math.abs(p01.x), Math.abs(p00.y), Math.abs(p10.y), Math.abs(p11.y), Math.abs(p01.y)) > 8 * size) continue;
    let Q = squareTo(p00, p10, p11, p01);
    if (!Q) continue;
    // In front of the camera: everything seen of the four lines on one side of the horizon.
    const det = Q[0] * (Q[4] * Q[8] - Q[5] * Q[7]) - Q[1] * (Q[3] * Q[8] - Q[5] * Q[6]) + Q[2] * (Q[3] * Q[7] - Q[4] * Q[6]);
    if (Math.abs(det) < 1e-6) continue;
    // Horizon a*x + b*y + c = 0: the last row of the inverse; the floor side has the sign of the quad's own points.
    const ha = (Q[3] * Q[7] - Q[4] * Q[6]) / det, hb = -(Q[0] * Q[7] - Q[1] * Q[6]) / det, hc = (Q[0] * Q[4] - Q[1] * Q[3]) / det;
    let sg = 0, ok = true;
    for (const q of [i, j, k, l]) { for (const e of lines[q].ends) { const s = ha * e.x + hb * e.y + hc; if (!sg) sg = Math.sign(s); else if (s * sg <= 0) { ok = false; break; } } if (!ok) break; }
    if (!ok) continue;
    // The floor is below the horizon, and the horizon not too tilted.
    const hn = Math.hypot(ha, hb) || 1;
    if (hb * sg < 0.85 * hn && hn * size > Math.abs(hc) * 0.02) continue;
    // Seen from above the court is not mirrored: if it is, k and l change places.
    let s0 = 1;
    if (det * sg > 0) { Q = squareTo(p10, p00, p01, p11); if (!Q) continue; }
    if (sg < 0) s0 = -1;
    // Focal length from the right angle, when the picture tells it: the same for every naming, so it is checked once.
    const u1 = [Q[0] - cx * Q[6], Q[3] - cy * Q[6], Q[6]], u2 = [Q[1] - cx * Q[7], Q[4] - cy * Q[7], Q[7]];
    const f2 = -(u1[0] * u2[0] + u1[1] * u2[1]) / (u1[2] * u2[2]), known = Math.abs(u1[2] * u2[2]) * size * size > 0.02 * Math.hypot(u1[0], u1[1]) * Math.hypot(u2[0], u2[1]);
    if (known && !(f2 > 0.1 * size * size && f2 < 60 * size * size)) continue;
    const lens = (f: number) => (Math.hypot(u1[0] / f, u1[1] / f, u1[2]) / Math.hypot(u2[0] / f, u2[1] / f, u2[2]));
    const lo = Math.min(lens(0.45 * size), lens(6 * size)) * 0.8, hi = Math.max(lens(0.45 * size), lens(6 * size)) * 1.25, mid = known ? lens(Math.sqrt(f2)) : 0;
    for (let ya = 0; ya < 4; ya++) for (let yb = ya + 1; yb < 4; yb++) for (let xa = 0; xa < 5; xa++) for (let xb = xa + 1; xb < 5; xb++) {
      const dx = ALONG[xb] - ALONG[xa], dy = ACROSS[yb] - ACROSS[ya], r = dx / dy; // the unit square is dx by dy metres: |u1| / |u2| must be that
      if (known ? r < mid * 0.72 || r > mid * 1.4 : r < lo || r > hi) continue;
      if (r < lo || r > hi) continue;
      const x0 = ALONG[xa], y0 = ACROSS[ya], q = Q, sc = s0;
      const H: Mat3 = [q[0] / dx, q[1] / dy, q[2] - q[0] * x0 / dx - q[1] * y0 / dy, q[3] / dx, q[4] / dy, q[5] - q[3] * x0 / dx - q[4] * y0 / dy, q[6] / dx, q[7] / dy, q[8] - q[6] * x0 / dx - q[7] * y0 / dy];
      // Positive in front of the camera.
      const wq = H[6] * (x0 + dx / 2) + H[7] * (y0 + dy / 2) + H[8]; if (wq * sc < 0 || sc < 0) for (let z = 0; z < 9; z++) H[z] = H[z] * (wq < 0 ? -1 : 1);
      const score = quickScore(H, flat, steep, w, h, cap);
      if (top.length === KEEP && score <= top[KEEP - 1].score) continue;
      // The same court found from other lines is kept once.
      const probe = probes(H), same = top.findIndex((g) => { const o = probes(g.H); return apart(probe, o) < size * 0.012 || apart(probe, [o[2], o[3], o[0], o[1]]) < size * 0.012; });
      if (same >= 0) { if (top[same].score >= score) continue; top.splice(same, 1); }
      let at = top.length; while (at > 0 && top[at - 1].score < score) at--;
      top.splice(at, 0, { H, score }); if (top.length > KEEP) top.pop();
    }
  }
  return top.map((g) => {
    const c = cameraOf(g.H, w, h);
    // The near side is the camera's own.
    return c && c.y > NET_Y ? { ...g, H: mul(g.H, flip) } : g;
  });
}

const PROBE: Pt[] = [{ x: 0, y: NET_Y - 4 }, { x: W, y: NET_Y - 4 }, { x: W, y: NET_Y + 4 }, { x: 0, y: NET_Y + 4 }];
const probes = (H: Mat3): Pt[] => PROBE.map((p) => applyH(H, p) ?? { x: 1e9, y: 1e9 });
const apart = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));

function mul(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o as Mat3;
}

/* ---------------------------------------------------------------- 3. refine */

function sampler(img: Float32Array, w: number, h: number) {
  // Pixel i covers i..i+1: its value stands at i + 0.5.
  return (x: number, y: number): number => {
    let u = x - 0.5, v = y - 0.5;
    u = u < 0 ? 0 : u > w - 1.001 ? w - 1.001 : u; v = v < 0 ? 0 : v > h - 1.001 ? h - 1.001 : v;
    const i = u | 0, j = v | 0, a = u - i, b = v - j, p = j * w + i;
    return (img[p] * (1 - a) + img[p + 1] * a) * (1 - b) + (img[p + w] * (1 - a) + img[p + w + 1] * a) * b;
  };
}
type Sample = ReturnType<typeof sampler>;

const prof = new Float64Array(256);
/** The painted line across a profile: its centre's distance from (x, y) along the normal and its contrast, or null. */
function peak(at: Sample, x: number, y: number, nx: number, ny: number, reach: number, half: number): { d: number; c: number } | null {
  const step = 0.5, side = Math.max(1, half), gap = half + 0.9, R = reach + gap + side + 0.5, n = Math.min(255, 2 * Math.ceil(R / step) + 1), mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) { const d = (i - mid) * step; let s = 0; for (const t of [-1.5, 0, 1.5]) s += at(x + nx * d - ny * t, y + ny * d + nx * t); prof[i] = s / 3; }
  const mean = (a: number, b: number) => { let s = 0, k = 0; for (let i = Math.max(0, Math.round(a / step + mid)); i <= Math.min(n - 1, Math.round(b / step + mid)); i++) { s += prof[i]; k++; } return k ? s / k : 0; };
  let best = 0, bd = 0, bl = 0;
  for (let i = 0; i <= 2 * reach / step; i++) {
    const d = -reach + i * step, l = mean(d - gap - side, d - gap), r = mean(d + gap, d + gap + side), c = mean(d - half * 0.7, d + half * 0.7) - Math.max(l, r), v = c * (1 - 0.25 * Math.abs(d) / (reach + 1));
    if (v > best) { best = v; bd = d; bl = Math.max(l, r); }
  }
  if (best < MIN_CONTRAST) return null;
  // Below a pixel: the centre of what is brighter than the brighter side.
  let s = 0, sd = 0;
  for (let i = 0; i < n; i++) { const d = (i - mid) * step; if (Math.abs(d - bd) > half + 1.2) continue; const v = prof[i] - bl - 0.15 * best; if (v > 0) { s += v; sd += v * d; } }
  return s > 0 ? { d: sd / s, c: best } : null;
}

/** A lens pushes points outwards (bend > 0) or inwards, with the square of the distance from the picture's centre. Phones do it by a few pixels. */
export function bendPoint(p: Pt, bend: number, w: number, h: number): Pt {
  const dx = p.x - w / 2, dy = p.y - h / 2, s = Math.max(w, h), k = 1 + (bend * (dx * dx + dy * dy)) / (s * s);
  return { x: w / 2 + dx * k, y: h / 2 + dy * k };
}

/** x, y: where the map alone puts the point (before the lens). d: how far from there, along the normal, the paint is seen. */
interface Obs { line: number; X: Pt; x: number; y: number; nx: number; ny: number; d: number | null; c: number }

/** Looks for each court line around where the map puts it. `hide(x, y)`: places to leave out (the net's tape covers far lines). */
function look(H: Mat3, bend: number, at: Sample, w: number, h: number, reach: number, per: number, hide?: (l: CourtLine, p: Pt) => boolean, lines = LINES): Obs[] {
  const out: Obs[] = [];
  lines.forEach((l, li) => {
    const v = visiblePart(H, l, w, h, 4);
    if (!v) return;
    const dx = v.q.x - v.p.x, dy = v.q.y - v.p.y, len = Math.hypot(dx, dy);
    if (len < 10) return;
    const n = Math.max(5, Math.min(per, Math.round(len / 6))), nx = -dy / len, ny = dx / len;
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n, x = v.p.x + k * dx, y = v.p.y + k * dy;
      if (hide?.(l, { x, y })) continue;
      const s = bendPoint({ x, y }, bend, w, h);
      if (s.x < 3 || s.y < 3 || s.x > w - 3 || s.y > h - 3) continue;
      const X = backTo(H, l, x, y), off = applyH(H, l.across ? { x: X.x, y: X.y + l.half } : { x: X.x + l.half, y: X.y });
      const half = off ? Math.min(9, Math.max(0.5, Math.abs((off.x - x) * nx + (off.y - y) * ny))) : 0.7;
      const p = peak(at, s.x, s.y, nx, ny, reach, half);
      out.push({ line: li, X, x, y, nx, ny, d: p ? p.d : null, c: p ? p.c : 0 });
    }
  });
  return out;
}

/** The court point of a line that shows at (x, y). */
function backTo(H: Mat3, l: CourtLine, x: number, y: number): Pt {
  // One unknown: x * w = u with the other coordinate fixed. The better conditioned of the two picture axes is used.
  const fx = l.a.x, fy = l.a.y;
  const eq = (r: number, v: number): [number, number] => (l.across ? [H[r] - v * H[6], v * (H[7] * fy + H[8]) - (H[r + 1] * fy + H[r + 2])] : [H[r + 1] - v * H[7], v * (H[6] * fx + H[8]) - (H[r] * fx + H[r + 2])]);
  const p = eq(0, x), q = eq(3, y), s = Math.abs(p[0]) > Math.abs(q[0]) ? p[1] / p[0] : q[1] / q[0];
  return l.across ? { x: s, y: fy } : { x: fx, y: s };
}

/** How well one place on a line is seen (px): the paint's centre against a straight line in real video. */
const SEEN_PX = 0.4;
/** `shaky(p)`: how far (px, one standard deviation) a floor point of the court may be off, from how well the lines seen hold the map there. */
interface Fit { H: Mat3; bend: number; shaky: (x: number, y: number) => number }
/** One least-squares step on the eight numbers of the map (around the court's middle, picture scaled) and the lens. */
function improve(H: Mat3, bend: number, obs: Obs[], w: number, h: number, soft: number, lens: boolean): Fit | null {
  const S = Math.max(w, h), ox = W / 2, oy = NET_Y;
  // The map in friendly units: court point minus the middle, tenths of a court; picture / S.
  const T: Mat3 = [10, 0, ox, 0, 10, oy, 0, 0, 1], G = mul(H, T), k = G[8];
  if (!(Math.abs(k) > 1e-12)) return null;
  const g = G.map((v, i) => v / k / (i < 6 ? S : 1));
  const N = lens ? 9 : 8, A = Array.from({ length: N }, () => new Array<number>(N).fill(0)), b = new Array<number>(N).fill(0);
  const count = new Array<number>(LINES.length).fill(0); for (const o of obs) if (o.d !== null) count[o.line]++;
  for (const o of obs) {
    if (o.d === null) continue;
    const X = (o.X.x - ox) / 10, Y = (o.X.y - oy) / 10, D = g[6] * X + g[7] * Y + 1, u = o.x / S, v = o.y / S;
    const wt = 1 / (1 + (o.d / soft) ** 2) ** 2 * Math.min(1, o.c / 20) / Math.sqrt(count[o.line]);
    const J = [o.nx * X / D, o.nx * Y / D, o.nx / D, o.ny * X / D, o.ny * Y / D, o.ny / D, -(o.nx * u + o.ny * v) * X / D, -(o.nx * u + o.ny * v) * Y / D];
    if (lens) { const ex = u - w / 2 / S, ey = v - h / 2 / S; J.push((o.nx * ex + o.ny * ey) * (ex * ex + ey * ey)); }
    for (let i = 0; i < N; i++) { b[i] += wt * J[i] * o.d / S; for (let j = 0; j < N; j++) A[i][j] += wt * J[i] * J[j]; }
  }
  let tr = 0; for (let i = 0; i < 8; i++) tr += A[i][i];
  for (let i = 0; i < 8; i++) A[i][i] += 1e-7 * tr;
  if (lens) { A[8][8] += 1e-5; b[8] -= 1e-5 * bend; } // no bend unless the lines show one
  const s = solveN(A, b);
  if (!s || s.some((v) => !Number.isFinite(v))) return null;
  const n = g.map((v, i) => (i < 8 ? v + s[i] : 1) * (i < 6 ? S : 1)) as Mat3;
  n[8] = 1;
  const out = mul(n, [0.1, 0, -ox / 10, 0, 0.1, -oy / 10, 0, 0, 1]);
  const shaky = (x: number, y: number) => {
    const X = (x - ox) / 10, Y = (y - oy) / 10, D = g[6] * X + g[7] * Y + 1, u = (g[0] * X + g[1] * Y + g[2]) / D, v = (g[3] * X + g[4] * Y + g[5]) / D;
    let sum = 0;
    for (const [nx, ny] of [[1, 0], [0, 1]]) {
      const c = nx * u + ny * v, J = [nx * X / D, nx * Y / D, nx / D, ny * X / D, ny * Y / D, ny / D, -c * X / D, -c * Y / D];
      if (lens) { const ex = u - w / 2 / S, ey = v - h / 2 / S; J.push((nx * ex + ny * ey) * (ex * ex + ey * ey)); }
      const q = solveN(A, J); if (!q) return 99;
      for (let i = 0; i < N; i++) sum += J[i] * q[i];
    }
    return SEEN_PX * Math.sqrt(Math.max(0, sum));
  };
  return { shaky, H: (k < 0 ? out.map((v) => -v) : out) as Mat3, bend: lens ? Math.max(-0.4, Math.min(0.5, bend + s[8])) : bend };
}

/** What is seen of a court: per line the share of its visible length found, and a score. */
interface Judged { H: Mat3; bend: number; cam: Cam; score: number; share: Array<number | null>; rms: number; support: number; seen: number; acrossSeen: number; alongSeen: number; expected: number; contrast: number }
function judge(H: Mat3, bend: number, cam: Cam, obs: Obs[], w: number, h: number, tol: number): Judged {
  const cap = Math.max(w, h) * 0.35, share: Array<number | null> = LINES.map(() => null);
  let sum = 0, got = 0, want = 0, sse = 0, n = 0, across = 0, along = 0;
  const cs: number[] = [];
  LINES.forEach((l, li) => {
    const own = obs.filter((o) => o.line === li), v = visiblePart(H, l, w, h, 4);
    if (own.length < 4 || !v) return;
    const hits = own.filter((o) => o.d !== null && Math.abs(o.d) < tol), len = Math.min(cap, Math.hypot(v.q.x - v.p.x, v.q.y - v.p.y)), f = hits.length / own.length;
    share[li] = f; want += len; got += len * f; sum += len * (f - 0.3) / 0.7;
    for (const o of hits) { sse += o.d! * o.d!; n++; cs.push(o.c); }
    if (f >= 0.5 && len > cap * 0.08) { if (l.across) across++; else along++; }
  });
  return { H, bend, cam, score: sum / cap, share, rms: n ? Math.sqrt(sse / n) : 99, support: want ? got / want : 0, seen: across + along, acrossSeen: across, alongSeen: along, expected: want / cap, contrast: cs.sort((a, b) => a - b)[cs.length >> 1] ?? 0 };
}

/** How many lines run on where they should have ended. */
function runOn(H: Mat3, bend: number, cam: Cam, contrast: number, at: Sample, w: number, h: number): number {
  const obs = look(H, bend, at, w, h, 1.5, 12, behindTape(cam.P, w, h, 4), PAST);
  return PAST.filter((_, i) => { const own = obs.filter((o) => o.line === i); return own.length >= 4 && own.filter((o) => o.d !== null && Math.abs(o.d) < 1.2 && o.c > 0.35 * contrast).length >= 0.7 * own.length; }).length;
}

/** White line pieces on the court that no court line explains: their share of the length seen, and the metres of them that run straight across the near half. */
function unexplained(H: Mat3, segs: Seg[], faint: number, tapeY: (x: number) => number | null, w: number, h: number): { share: number; strange: number } {
  let bad = 0, good = 0;
  // Metres of line across the near half that the court does not have, by place (steps of 0.4 m). Not along it: a standing player looks like that.
  const strange = new Map<number, number>(), add = (key: number, m: number) => strange.set(key, (strange.get(key) ?? 0) + m);
  const parts = LINES.map((l) => visiblePart(H, l, w, h, -20));
  const Hi = invert(H); if (!Hi) return { share: 1, strange: 99 };
  for (const s of segs) {
    if (s.len < 22 || s.strength < faint) continue;
    const mx = (s.x0 + s.x1) / 2 + 0.5, my = (s.y0 + s.y1) / 2 + 0.5, g = applyH(Hi, { x: mx, y: my });
    if (!g || H[6] * g.x + H[7] * g.y + H[8] <= 0) continue;
    if (g.x < -ALLEY - 0.3 || g.x > W + ALLEY + 0.3 || g.y < -0.5 || g.y > L + 0.5) continue;
    let ok = false;
    for (const v of parts) {
      if (!v) continue;
      const dx = v.q.x - v.p.x, dy = v.q.y - v.p.y, len = Math.hypot(dx, dy) || 1, d = (x: number, y: number) => Math.abs((x - v.p.x) * dy - (y - v.p.y) * dx) / len;
      if (d(s.x0 + 0.5, s.y0 + 0.5) < 4 && d(s.x1 + 0.5, s.y1 + 0.5) < 4) { ok = true; break; }
    }
    if (ok) { good += s.len; continue; }
    // The net itself hides and adds things: its tape, its foot, its writing.
    const foot = applyH(H, { x: g.x, y: NET_Y }), top = tapeY(mx);
    const base = applyH(H, { x: W / 2, y: NET_Y });
    if (top !== null && base && my > top - 5 && my < base.y + 8 && foot) continue;
    bad += s.len;
    const p = applyH(Hi, { x: s.x0 + 0.5, y: s.y0 + 0.5 }), q = applyH(Hi, { x: s.x1 + 0.5, y: s.y1 + 0.5 });
    if (!p || !q || Math.max(p.y, q.y) > NET_Y - 0.8) continue;
    const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y);
    if (s.strength < 1.3 * faint) continue;
    if (dy < 0.12 * dx) add(Math.round((p.y + q.y) / 0.8), dx);
  }
  return { share: bad / (bad + good + 1e-9), strange: Math.max(0, ...strange.values()) };
}

function invert(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-18) return null;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}

/* ---------------------------------------------------------------- 4. the net */

/** Height of the top of the net at x: straight from the centre strap to the singles sticks (`sticks`), or to the net's own posts.
 *  Beyond the sticks it hangs a little lower again (measured on four clips: about 3.5 cm at the post). */
function netTop(x: number, sticks: boolean): number {
  const half = W / 2 + (sticks ? NET_POST_OFFSET : DOUBLES_POST_OFFSET), d = Math.abs(x - W / 2);
  return d <= half ? NET_CENTRE_HEIGHT + ((NET_POST_HEIGHT - NET_CENTRE_HEIGHT) * d) / half : NET_POST_HEIGHT - (0.035 * (d - half)) / (DOUBLES_POST_OFFSET - NET_POST_OFFSET);
}
const TAPE_HALF = 0.028;

/** `height`: the net's height as found against what the floor alone says (1 = the same). */
interface Tape { P: Mat34; share: number; rms: number; sticks: boolean; height: number }
/** The white tape: looked for around where the camera puts the net's top, then the height column of the camera is fitted to it. */
function findTape(cam: Cam, H: Mat3, bend: number, straight: Sample, w: number, h: number): Tape | null {
  const at: Sample = (x, y) => { const p = bendPoint({ x, y }, bend, w, h); return straight(p.x, p.y); };
  const xs: number[] = []; for (let i = 0; i < 48; i++) xs.push(-DOUBLES_POST_OFFSET + 0.15 + ((W + 2 * DOUBLES_POST_OFFSET - 0.3) * i) / 47);
  const seg = [ACROSS[2], ACROSS[3]].map((y) => ({ a: { x: -ALLEY, y }, b: { x: W + ALLEY, y } })).map((l) => visiblePart(H, l, w, h, 0));
  let best: Tape | null = null;
  for (const sticks of [false, true]) {
    let P = cam.P, share = 0, rms = 99;
    // A share of height that fits best first (the camera's height scale is only roughly known), then the exact column.
    let bs = 0, bk = 1;
    for (let k = 0.72; k <= 1.34; k += 0.02) {
      let s = 0;
      for (const x of xs) {
        const f = projectPoint(cam.P, { x, y: NET_Y, z: 0 }), t = projectPoint(cam.P, { x, y: NET_Y, z: (netTop(x, sticks) - TAPE_HALF) * k });
        if (!f || !t || t.x < 4 || t.x > w - 4 || t.y < 6 || t.y > h - 6) continue;
        const hw = Math.max(0.6, Math.abs(f.y - t.y) * 0.03), c = at(t.x, t.y) - Math.max(at(t.x, t.y - hw - 1.3), at(t.x, t.y + hw + 1.6));
        // Under the tape hangs the net: a far line behind it does not count as tape.
        if (c > MIN_CONTRAST * 0.8 && !seg.some((v) => v && t.x > Math.min(v.p.x, v.q.x) && t.x < Math.max(v.p.x, v.q.x) && Math.abs(v.p.y + ((v.q.y - v.p.y) * (t.x - v.p.x)) / (v.q.x - v.p.x) - t.y) < 1.2)) s += Math.min(1, c / 20);
      }
      s *= 1 - 0.8 * Math.abs(Math.log(k));
      if (s > bs) { bs = s; bk = k; }
    }
    if (bs < 4) continue;
    P = P.map((r) => [r[0], r[1], r[2] * bk, r[3]]);
    for (let it = 0; it < 5; it++) {
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]; let n = 0, hit = 0, sse = 0;
      const add = (row: number[], rhs: number, wt: number) => { for (let i = 0; i < 3; i++) { b[i] += wt * row[i] * rhs; for (let j = 0; j < 3; j++) A[i][j] += wt * row[i] * row[j]; } };
      for (const x of xs) {
        const z = netTop(x, sticks) - TAPE_HALF, X: World = { x, y: NET_Y, z }, q = projectPoint(P, X), f = projectPoint(P, { x, y: NET_Y, z: 0 }), near = projectPoint(P, { ...X, x: x + 0.05 });
        if (!q || !f || !near || q.x < 4 || q.x > w - 4 || q.y < 6 || q.y > h - 6) continue;
        const l = Math.hypot(near.x - q.x, near.y - q.y) || 1, nx = -(near.y - q.y) / l, ny = (near.x - q.x) / l;
        n++;
        const p = peak(at, q.x, q.y, nx, ny, it ? 2 : 3.5, Math.min(6, Math.max(0.5, Math.abs(q.y - f.y) * 0.028)));
        const D = P[2][0] * x + P[2][1] * NET_Y + P[2][2] * z + P[2][3];
        // Sideways the tape says nothing: the posts stay where the camera put them.
        const o = projectPoint(cam.P, { x, y: NET_Y, z: z * bk }) ?? q;
        add([z / D, 0, (-q.x * z) / D], o.x - q.x, 0.02); add([0, z / D, (-q.y * z) / D], 0, 0.002);
        if (!p) continue;
        if (Math.abs(p.d) < 1.6) { hit++; sse += p.d * p.d; }
        const wt = 1 / (1 + (p.d / 1.2) ** 2) ** 2;
        add([(nx * z) / D, (ny * z) / D, (-(nx * q.x + ny * q.y) * z) / D], p.d, wt);
      }
      share = n ? hit / n : 0; rms = hit ? Math.sqrt(sse / hit) : 99;
      if (n < 10 || it === 4) { if (n < 10) share = 0; break; }
      const s = solveN(A, b); if (!s) break;
      P = P.map((r, i) => [r[0], r[1], r[2] + s[i], r[3]]);
    }
    if (share > 0.35 && (!best || share - 0.25 * rms > best.share - 0.25 * best.rms)) best = { P, share, rms, sticks, height: bk };
  }
  return best;
}

/* ---------------------------------------------------------------- the whole */

/** 0..1: how much the found tape speaks for the court. */
const tapeWorth = (t: Tape) => t.share * Math.max(0, 1 - t.rms) * Math.max(0, 1 - 3 * Math.abs(Math.log(t.height)));

const NOTHING = (why: string, lines = 0): FoundCourt => ({ sure: false, marks: [], toImage: null, bend: 0, P: null, info: { lines, seen: 0, acrossSeen: 0, alongSeen: 0, support: 0, rmsPx: 0, rival: 0, unexplained: 0, strange: 0, past: 0, service: 1, aspect: 0, tape: 0, tapeRmsPx: 0, netHeight: 0, score: 0, focal: 0, bend: 0, why } });

/** A camera a person could have used: in front, above the floor, not in the sky, not on the court's centre. */
const possible = (c: Cam | null): c is Cam => !!c && c.z > 0.4 && c.z < 45 && Math.abs(c.x - W / 2) < 45 && c.y > -60 && c.aspect < 0.3;

/** The tape hides far lines and looks like one: places close to where the net's top must be are left out for lines beyond the net. */
function behindTape(P: Mat34, w: number, h: number, pad: number): (l: CourtLine, p: Pt) => boolean {
  const top = topCurve(P, w, h);
  return (l, p) => { if (!l.across || l.a.y < NET_Y) return false; const t = top(p.x); return t !== null && Math.abs(p.y - t) < pad; };
}
/** The net's top edge as y of x in the picture (null outside the net, or when the net is seen along itself). */
function topCurve(P: Mat34, w: number, h: number): (x: number) => number | null {
  const pts: Pt[] = [];
  for (let i = 0; i <= 20; i++) { const x = -DOUBLES_POST_OFFSET + ((W + 2 * DOUBLES_POST_OFFSET) * i) / 20, q = projectPoint(P, { x, y: NET_Y, z: netTop(x, false) - TAPE_HALF }); if (q && Math.abs(q.x) < 5 * w && Math.abs(q.y) < 5 * h) pts.push(q); }
  pts.sort((a, b) => a.x - b.x);
  return (x) => { for (let i = 1; i < pts.length; i++) if (x >= pts[i - 1].x && x <= pts[i].x) return pts[i - 1].y + ((pts[i].y - pts[i - 1].y) * (x - pts[i - 1].x)) / (pts[i].x - pts[i - 1].x || 1); return null; };
}

/** Finds the court and the net in one picture (at most about 960 px; larger works, only slower). */
export function findCourt(pic: Picture): FoundCourt {
  const w = pic.width, h = pic.height, size = Math.max(w, h);
  if (w < 160 || h < 160) return NOTHING('picture too small');
  const img = whiteness(pic), flat = new Uint8Array(w * h), steep = new Uint8Array(w * h);
  const segs = [...straightPieces(ridges(img, w, h, true), w, h, true, flat), ...straightPieces(ridges(img, w, h, false), w, h, false, steep)];
  // Stands, boards and walls are full of level lines: they may not push out the short slanted ones of the court.
  const all = joinPieces(segs, size), level = (l: Line) => Math.abs(l.a) < 0.2;
  const lines = [...all.filter(level).slice(0, 16), ...all.filter((l) => !level(l)).slice(0, 14)];
  for (const l of lines) { l.c += 0.5 * (l.a + l.b); for (const e of l.ends) { e.x += 0.5; e.y += 0.5; } } // pixel centres stand at + 0.5
  if (lines.length < 4) return NOTHING('too few lines', lines.length);
  const at = sampler(img, w, h);
  const judged: Array<Judged & { left: number; strange: number; past: number; total: number }> = [];
  // One coarse step for every guess, then only the best different ones are worked out.
  const first: Array<Guess & { cam: Cam; at: Pt[] }> = [];
  for (const g of guesses(lines, flat, steep, w, h)) {
    const cam = cameraOf(g.H, w, h);
    if (!possible(cam)) continue;
    const n = improve(g.H, 0, look(g.H, 0, at, w, h, 5, 10, behindTape(cam.P, w, h, 4)), w, h, 3, false), c = n && cameraOf(n.H, w, h), H = n && possible(c) ? n.H : g.H;
    first.push({ H, score: quickScore(H, flat, steep, w, h, size * 0.35), cam: n && possible(c) ? c : cam, at: probes(H) });
  }
  first.sort((a, b) => b.score - a.score);
  const picked: typeof first = [];
  for (const g of first) { if (picked.length === 18) break; if (!picked.some((p) => apart(p.at, g.at) < size * 0.006)) picked.push(g); }
  for (const g of picked) {
    let H = g.H, bend = 0, cam = g.cam;
    for (const [reach, soft] of [[4, 2.5], [2.8, 1.5], [2, 1]]) {
      const n: Fit | null = improve(H, bend, look(H, bend, at, w, h, reach, 24, behindTape(cam.P, w, h, 4)), w, h, soft, true);
      const c: Cam | null = n && cameraOf(n.H, w, h);
      if (!n || !possible(c)) break;
      H = n.H; bend = n.bend; cam = c;
    }
    const j = judge(H, bend, cam, look(H, bend, at, w, h, 2, 24, behindTape(cam.P, w, h, 4)), w, h, 1.3), left = unexplained(H, segs, Math.max(8, 0.45 * j.contrast), topCurve(cam.P, w, h), w, h);
    const past = runOn(H, bend, cam, j.contrast, at, w, h);
    judged.push({ ...j, left: left.share, strange: left.strange, past, total: j.score * (1 - 0.5 * left.share) - 1.2 * cam.aspect - 0.7 * past });
  }
  if (!judged.length) return NOTHING('no court fits the lines', lines.length);
  judged.sort((a, b) => b.total - a.total);
  // The net is the best witness: a wrong court has no white tape where its net should be.
  for (const j of judged.slice(0, 10)) { const t = findTape(j.cam, j.H, j.bend, at, w, h); if (t) j.total += 1.5 * tapeWorth(t); }
  judged.sort((a, b) => b.total - a.total);
  let top = judged[0];
  const mine = probes(top.H);
  const rival = judged.find((j) => { const o = probes(j.H); return apart(mine, o) > size * 0.02 && apart(mine, [o[2], o[3], o[0], o[1]]) > size * 0.02; });

  // The last touch with the real tape known: then the far lines close to it can be used, or left out, exactly.
  let tape = findTape(top.cam, top.H, top.bend, at, w, h);
  let H = top.H, bend = top.bend, cam = top.cam, shaky: Fit['shaky'] = () => 99;
  for (let it = 0; it < 4; it++) {
    const n = improve(H, bend, look(H, bend, at, w, h, it ? 1.8 : 3, 60, behindTape(tape?.P ?? cam.P, w, h, 2.5)), w, h, it ? 0.8 : 1.5, true), c = n && cameraOf(n.H, w, h);
    if (!n || !possible(c)) break;
    H = n.H; bend = n.bend; cam = c; shaky = n.shaky;
  }
  top = { ...top, ...judge(H, bend, cam, look(H, bend, at, w, h, 1.8, 60, behindTape(tape?.P ?? cam.P, w, h, 2.5)), w, h, 1.2) };
  tape = findTape(cam, H, bend, at, w, h);

  const info: FindInfo = {
    lines: lines.length, seen: top.seen, acrossSeen: top.acrossSeen, alongSeen: top.alongSeen, support: top.support, rmsPx: top.rms, rival: rival ? Math.max(0, rival.total) / Math.max(1e-6, judged[0].total) : 0,
    unexplained: top.left, strange: top.strange, past: runOn(H, bend, cam, top.contrast, at, w, h), service: top.share[1] ?? 1, aspect: cam.aspect, tape: tape?.share ?? 0, tapeRmsPx: tape?.rms ?? 0, netHeight: tape?.height ?? 0, score: judged[0].total, focal: cam.f / size, bend, why: '',
  };
  info.why = doubt(info);
  const marks = marksOf(H, bend, tape, shaky, w, h);
  if (!info.why && marks.filter((m) => markWorld(m.name).z === 0).length < 5) info.why = 'too few court lines seen';
  return { sure: !info.why, marks, toImage: H, bend, P: tape?.P ?? null, info };
}

/** What speaks against being sure ('' = nothing). */
function doubt(i: FindInfo): string {
  // Low behind the baseline often only one line across shows. Then the net must stand in for the second: its tape where the lines say, at its known height.
  const byNet = i.acrossSeen === 1 && i.alongSeen >= 4 && i.support > 0.6 && i.tape > 0.85 && i.tapeRmsPx < 0.55 && Math.abs(i.netHeight - 1) < 0.07 && i.aspect < 0.05 && i.rival < 0.85;
  if (!byNet && (i.acrossSeen < 2 || i.alongSeen < 2 || i.seen < 5)) return 'too few court lines seen';
  // With the net's tape plainly there, more may be missing (people, wear) or added (dirt, other courts' lines).
  const net = i.tape > 0.8 && i.tapeRmsPx < 0.7;
  // It is on the camera's side of the net, so it must show.
  if (i.service < 0.35) return 'court lines missing';
  if (i.past > 0) return 'lines run on past the court';
  if (i.support < (net ? 0.45 : 0.6)) return 'court lines missing';
  if (i.rmsPx > 0.8) return 'lines do not fit well';
  // A cropped clip looks as if through an odd camera (the lens no longer looks at the picture's middle): fine when all the rest agrees.
  const strong = net && i.tapeRmsPx < 0.6 && Math.abs(i.netHeight - 1) < 0.12 && i.support > 0.55 && i.unexplained < 0.35 && i.rival < 0.85;
  if (i.aspect > (strong ? 0.3 : 0.08)) return 'no normal camera';
  if (i.strange > 4.5) return 'other lines on the court';
  if (i.unexplained > (net ? 0.5 : 0.35)) return 'other lines on the court';
  if (i.tape < 0.6 || i.tapeRmsPx > 0.75) return 'net not found';
  if (Math.abs(Math.log(i.netHeight)) > 0.2) return 'net height does not fit';
  if (i.rival > 0.85) return 'another court fits too';
  return '';
}

/** The marks inside the picture. The net's own posts where they show, else the place of the singles sticks. */
function marksOf(H: Mat3, bend: number, tape: Tape | null, shaky: Fit['shaky'], w: number, h: number): Mark[] {
  const out: Mark[] = [], inside = (p: Pt | null): p is Pt => !!p && p.x >= 1 && p.y >= 1 && p.x <= w - 1 && p.y <= h - 1;
  const front = (x: number, y: number) => H[6] * x + H[7] * y + H[8] > 0;
  const post = (left: boolean, off: number) => (left ? -off : W + off);
  const offs = new Map<boolean, number>();
  // One choice for both sides: the calibration takes both posts to be of the same kind. Singles sticks when the tape has its corners there.
  const ok = (left: boolean, off: number) => { const p = applyH(H, { x: post(left, off), y: NET_Y }); return front(post(left, off), NET_Y) && inside(p); };
  const useOwn = !tape?.sticks && (ok(true, DOUBLES_POST_OFFSET) || ok(false, DOUBLES_POST_OFFSET));
  for (const left of [true, false]) { const off = useOwn ? DOUBLES_POST_OFFSET : NET_POST_OFFSET; if (ok(left, off)) offs.set(left, off); }
  for (const name of MARK_ORDER) {
    const m = markWorld(name);
    let X: World = m;
    if (name.startsWith('net_left') || name.startsWith('net_right')) { const left = name.startsWith('net_left'), off = offs.get(left); if (off === undefined) continue; X = { ...m, x: post(left, off) }; }
    if (!front(X.x, X.y)) continue;
    const q = X.z > 0 ? (tape ? projectPoint(tape.P, X) : null) : applyH(H, X), p = q && bendPoint(q, bend, w, h);
    // A place the lines seen do not hold is not proposed: better no mark than a wrong one.
    if (inside(p) && shaky(X.x, X.y) < 2.5) out.push({ name, image: p });
  }
  return out;
}

/** The middle value of every pixel over several pictures of a still camera: the players and the ball go, the court stays. */
export function medianPicture(pics: Picture[]): Picture {
  const { width, height } = pics[0], n = pics.length;
  if (n === 1) return pics[0];
  const out = new Uint8ClampedArray(width * height * 4), v = new Uint8Array(n), half = n >> 1;
  for (let i = 0; i < out.length; i++) {
    if ((i & 3) === 3) { out[i] = 255; continue; }
    for (let k = 0; k < n; k++) { const x = pics[k].data[i]; let j = k; while (j > 0 && v[j - 1] > x) { v[j] = v[j - 1]; j--; } v[j] = x; }
    out[i] = v[half];
  }
  return { data: out, width, height };
}

/* ---------------------------------------------------------------- following a camera that moves */

/** How far the picture moved since the last court (px): the shift that puts the most white under the court's lines. */
function shiftOf(H: Mat3, bend: number, at: Sample, w: number, h: number, reach: number): Pt {
  const pts: Array<[Pt, Pt]> = []; // place, and the direction across the line
  for (const l of LINES) {
    const v = visiblePart(H, l, w, h, 4); if (!v) continue;
    const dx = v.q.x - v.p.x, dy = v.q.y - v.p.y, len = Math.hypot(dx, dy); if (len < 20) continue;
    for (let i = 0; i < 10; i++) { const k = (i + 0.5) / 10; pts.push([bendPoint({ x: v.p.x + k * dx, y: v.p.y + k * dy }, bend, w, h), { x: (-dy / len) * 4, y: (dx / len) * 4 }]); }
  }
  let best = -Infinity, out: Pt = { x: 0, y: 0 };
  const worth = (sx: number, sy: number) => {
    let s = 0;
    for (const [p, n] of pts) { const x = p.x + sx, y = p.y + sy; if (x < 5 || y < 5 || x > w - 5 || y > h - 5) continue; const c = at(x, y) - Math.max(at(x + n.x, y + n.y), at(x - n.x, y - n.y)); if (c > 0) s += Math.min(25, c); }
    return s * (1 - 0.15 * Math.hypot(sx, sy) / reach);
  };
  for (let sx = -reach; sx <= reach; sx += 2) for (let sy = -reach; sy <= reach; sy += 2) { const s = worth(sx, sy); if (s > best) { best = s; out = { x: sx, y: sy }; } }
  return out;
}

/** The camera of a found court: its focal length (of the picture's longer side) and where it stands (m). */
export function cameraPlace(f: FoundCourt, w: number, h: number): { f: number; x: number; y: number; z: number } | null {
  const c = f.toImage && cameraOf(f.toImage, w, h);
  return c ? { f: c.f / Math.max(w, h), x: c.x, y: c.y, z: c.z } : null;
}

/**
 * The court in the next picture of a clip, from the court of a picture shortly before: the lines are looked for near where they were
 * and refined as in findCourt, about twenty times faster. The same doubts apply; null when it is not sure (then look with findCourt).
 */
export function followCourt(pic: Picture, last: FoundCourt, reach = 24): FoundCourt | null {
  const w = pic.width, h = pic.height, size = Math.max(w, h);
  if (!last.toImage) return null;
  const at = sampler(whiteness(pic), w, h), s = shiftOf(last.toImage, last.bend, at, w, h, reach);
  let H = mul([1, 0, s.x, 0, 1, s.y, 0, 0, 1], last.toImage), bend = last.bend, cam = cameraOf(H, w, h), shaky: Fit['shaky'] = () => 99;
  if (!possible(cam)) return null;
  const hide = (c: Cam) => behindTape(c.P, w, h, 2.5);
  for (const [r, soft, per] of [[5, 3, 20], [3, 1.5, 24], [1.8, 0.8, 40], [1.8, 0.8, 40]]) {
    const n = improve(H, bend, look(H, bend, at, w, h, r, per, hide(cam)), w, h, soft, true), c: Cam | null = n && cameraOf(n.H, w, h);
    if (!n || !possible(c)) return null;
    H = n.H; bend = n.bend; cam = c; shaky = n.shaky;
  }
  const j = judge(H, bend, cam, look(H, bend, at, w, h, 1.8, 40, hide(cam)), w, h, 1.2), tape = findTape(cam, H, bend, at, w, h);
  const info: FindInfo = {
    ...last.info, seen: j.seen, acrossSeen: j.acrossSeen, alongSeen: j.alongSeen, support: j.support, rmsPx: j.rms, past: runOn(H, bend, cam, j.contrast, at, w, h), service: j.share[1] ?? 1,
    aspect: cam.aspect, tape: tape?.share ?? 0, tapeRmsPx: tape?.rms ?? 0, netHeight: tape?.height ?? 0, focal: cam.f / size, bend, why: '',
  };
  info.why = doubt(info);
  const marks = marksOf(H, bend, tape, shaky, w, h);
  if (info.why || marks.filter((m) => markWorld(m.name).z === 0).length < 5) return null;
  return { sure: true, marks, toImage: H, bend, P: tape?.P ?? null, info };
}
