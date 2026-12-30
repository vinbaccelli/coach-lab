/**
 * Auto swing path — from the racket head positions to the stroke that is drawn.
 *
 *   1. keep the usable points of the section
 *   2. drop the false ones: the smoothest well-scored chain through the track, then single points that jump off it
 *   3. split where the head was not seen for long; keep the main piece; fail when too little of the stroke is left
 *   4. smooth, but never where the path turns quickly (top of the backswing, contact)
 *   5. fill the short holes left (a blurred head) with the curve its neighbours describe
 *   6. thin to the few points the drawn curve needs
 *
 * The result is what a coach's own taps give: points and the video time of each. Pure: video pixels and seconds, no DOM.
 */
import type { RacketHeadTrack } from '@/lib/swingPath/source';
import type { TimeRange } from '@/lib/swingPath/range';

export interface PathPt { x: number; y: number }
type P = { t: number; x: number; y: number; score: number };

export type SwingPathFailure =
  /** The head was found in too few pictures, or only in a small part of the section. */
  | 'not-seen'
  /** The head was found but hardly moves: no swing in this section. */
  | 'no-swing';

export type SwingPathResult =
  | {
    ok: true;
    /** Video pixels. */
    pts: PathPt[];
    /** Video seconds, one per point, increasing. */
    times: number[];
    /** Part of the section missing at each end because the head was not seen there (s); 0 = covered. */
    missingStart: number;
    missingEnd: number;
  }
  | { ok: false; reason: SwingPathFailure };

const MIN_SCORE = 0.3;
/** Fewer real sightings than this is not a path. */
const MIN_POINTS = 6;
/** The path must cover this part of the section, */
const MIN_COVER = 0.5;
/** and the head must be really seen in this part of the pictures between its first and last point. */
const MIN_SEEN = 0.6;
/** Longest hole that is filled: this many seconds, or this part of the section when longer (slow motion). */
const FILL_S = 0.15;
const FILL_FRAC = 0.1;
/** A head that stays inside this part of the picture's diagonal did not swing. */
const MIN_EXTENT = 0.04;
/** Fastest believable racket head, picture diagonals per second. */
const MAX_SPEED = 9;
/** Most points ever returned. */
export const MAX_POINTS = 60;

const dist = (a: PathPt, b: PathPt) => Math.hypot(a.x - b.x, a.y - b.y);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const lerpAt = (a: P, b: P, t: number): PathPt => { const k = (t - a.t) / (b.t - a.t); return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; };

function usable(track: RacketHeadTrack, range: TimeRange, min = MIN_SCORE): P[] {
  const inside = track
    .filter((p) => [p.t, p.x, p.y, p.score].every(Number.isFinite) && p.score >= min && p.t >= range.start - 1e-3 && p.t <= range.end + 1e-3)
    .map((p) => ({ t: p.t, x: p.x, y: p.y, score: Math.min(1, p.score) }))
    .sort((a, b) => a.t - b.t || b.score - a.score);
  return inside.filter((p, i) => i === 0 || p.t - inside[i - 1].t > 1e-4); // one per picture: the best one
}

/** How far the track reaches, without its few wildest points: the ruler for "a jump" at any distance from the camera. */
function sizeOf(pts: readonly PathPt[], diag: number): number {
  const spread = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(0.9 * (s.length - 1))] - s[Math.floor(0.1 * (s.length - 1))]; };
  return Math.min(diag, Math.max(0.04 * diag, Math.hypot(spread(pts.map((p) => p.x)), spread(pts.map((p) => p.y)))));
}

/** How many earlier points a link may start from: a run of false points up to this long can be stepped over. */
const LOOK_BACK = 10;

/**
 * The best chain: as many well-scored points as possible, paying for every point that lies off the straight line between its
 * neighbours in the chain (squared, so a racket's own curve is nearly free and a jump to something else is not).
 */
function bestChain(pts: readonly P[], size: number, diag: number): P[] {
  const n = pts.length;
  const free = 0.15 * size;
  // best[i][k]: the best chain ending with the link (i-1-k) -> i; k = LOOK_BACK: the chain starts at i.
  const best: number[][] = [];
  const from: number[][] = [];
  let top = -Infinity, ti = 0, tk = LOOK_BACK;
  for (let i = 0; i < n; i++) {
    best.push(new Array<number>(LOOK_BACK + 1).fill(-Infinity));
    from.push(new Array<number>(LOOK_BACK + 1).fill(LOOK_BACK));
    best[i][LOOK_BACK] = pts[i].score;
    for (let k = 0; k < LOOK_BACK && i - 1 - k >= 0; k++) {
      const j = i - 1 - k;
      if (dist(pts[i], pts[j]) > MAX_SPEED * diag * (pts[i].t - pts[j].t)) continue;
      for (let m = 0; m <= LOOK_BACK; m++) {
        if (best[j][m] === -Infinity) continue;
        const h = j - 1 - m;
        const off = m === LOOK_BACK ? 0 : dist(pts[j], lerpAt(pts[h], pts[i], pts[j].t)) / free;
        const v = best[j][m] + pts[i].score - off * off;
        if (v > best[i][k]) { best[i][k] = v; from[i][k] = m; }
      }
    }
    for (let k = 0; k <= LOOK_BACK; k++) if (best[i][k] > top) { top = best[i][k]; ti = i; tk = k; }
  }
  const out: P[] = [];
  for (let i = ti, k = tk; ;) {
    out.push(pts[i]);
    if (k === LOOK_BACK) break;
    const m = from[i][k];
    i = i - 1 - k;
    k = m;
  }
  return out.reverse();
}

/** Cubic through two points before and two after `t`: where the head should be. */
function cubicAt(q: readonly P[], t: number): PathPt {
  let x = 0, y = 0;
  for (let i = 0; i < q.length; i++) {
    let w = 1;
    for (let j = 0; j < q.length; j++) if (j !== i) w *= (t - q[j].t) / (q[i].t - q[j].t);
    x += w * q[i].x; y += w * q[i].y;
  }
  return { x, y };
}

/** Single points that still jump off the path (worst first). A quick turn moves less than its own steps, so it stays. */
function dropJumps(chain: P[], size: number): P[] {
  const pts = [...chain];
  for (let guard = chain.length; guard > 0 && pts.length > MIN_POINTS; guard--) {
    let worst = -1, worstR = 1;
    for (let i = 2; i < pts.length - 2; i++) {
      const near = [pts[i - 2], pts[i - 1], pts[i + 1], pts[i + 2]];
      const step = Math.max(dist(near[0], near[1]), dist(near[1], near[2]) / 2, dist(near[2], near[3]));
      const r = dist(pts[i], cubicAt(near, pts[i].t)) / Math.max(0.03 * size, 0.7 * step);
      if (r > worstR) { worstR = r; worst = i; }
    }
    if (worst < 0) break;
    pts.splice(worst, 1);
  }
  return pts;
}

/** The detector's own shake (px, one axis), from how far points lie off their neighbours' cubic. */
function shakeOf(pts: readonly P[]): number {
  const r: number[] = [];
  for (let i = 2; i < pts.length - 2; i++) {
    const c = cubicAt([pts[i - 2], pts[i - 1], pts[i + 1], pts[i + 2]], pts[i].t);
    r.push(Math.abs(pts[i].x - c.x), Math.abs(pts[i].y - c.y));
  }
  return median(r) / 0.6745 / 1.39; // median -> standard deviation; the cubic adds its neighbours' own shake
}

/** Least-squares parabola over `w`, for one axis: a function of time. */
function parabola(w: readonly P[], axis: 'x' | 'y', t0: number): (t: number) => number {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const h = Math.max(...w.map((p) => Math.abs(p.t - t0))) || 1;
  for (const p of w) {
    const u = (p.t - t0) / h, row = [1, u, u * u];
    for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) m[a][b] += row[a] * row[b]; m[a][3] += row[a] * p[axis]; }
  }
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    [m[c], m[piv]] = [m[piv], m[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let b = c; b < 4; b++) m[r][b] -= f * m[c][b]; }
  }
  const [a, b, c] = [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
  return (t) => { const u = (t - t0) / h; return a + b * u + c * u * u; };
}

/**
 * Smoothing that keeps corners: each point is moved onto a parabola through its neighbourhood, taken as wide as the shake
 * alone explains. At a quick turn no wide parabola fits, so the point stays where the head was seen.
 */
function smooth(pts: readonly P[]): P[] {
  const shake = shakeOf(pts);
  if (!(shake > 0.05)) return [...pts];
  return pts.map((p, i) => {
    for (let half = 4; half >= 2; half--) {
      const lo = i - half, hi = i + half;
      if (lo < 0 || hi >= pts.length) continue;
      const w = pts.slice(lo, hi + 1);
      const fx = parabola(w, 'x', p.t), fy = parabola(w, 'y', p.t);
      if (w.some((q) => Math.hypot(q.x - fx(q.t), q.y - fy(q.t)) > 3 * shake)) continue;
      return { ...p, x: fx(p.t), y: fy(p.t) };
    }
    return p;
  });
}

/** Points between the seen ones, so that long steps and short holes follow the curve instead of cutting straight across. */
function fillCurve(pts: readonly P[], spacing: number): P[] {
  const speedAt = (i: number): PathPt => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], p = pts[i];
    if (a === p || b === p) return { x: (b.x - a.x) / (b.t - a.t), y: (b.y - a.y) / (b.t - a.t) };
    // The speed at p of the parabola through a, p, b (their times are not evenly spaced around a hole).
    const h1 = p.t - a.t, h2 = b.t - p.t;
    const d = (u: number, v: number, w: number) => ((v - u) / h1) * (h2 / (h1 + h2)) + ((w - v) / h2) * (h1 / (h1 + h2));
    return { x: d(a.x, p.x, b.x), y: d(a.y, p.y, b.y) };
  };
  const out: P[] = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], h = b.t - a.t, chord = dist(a, b);
    const n = Math.min(12, Math.ceil(chord / spacing));
    if (n > 1) {
      // Never a loop of its own: the speed at each end carries the head at most 1.6 chords (a half circle).
      const cap = (v: PathPt): PathPt => { const k = Math.min(1, (1.6 * chord) / (Math.hypot(v.x, v.y) * h || 1)); return { x: v.x * k * h, y: v.y * k * h }; };
      const va = cap(speedAt(i)), vb = cap(speedAt(i + 1));
      for (let j = 1; j < n; j++) {
        const u = j / n, u2 = u * u, u3 = u2 * u;
        const at = (p0: number, p1: number, m0: number, m1: number) => (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
        out.push({ t: a.t + h * u, x: at(a.x, b.x, va.x, vb.x), y: at(a.y, b.y, va.y, vb.y), score: 0 });
      }
    }
    out.push(b);
  }
  return out;
}

/**
 * The curve the canvas draws through a swing path's points (components/Canvas.tsx drawSmoothPath): it goes through the middle of
 * each pair and is only pulled towards the points themselves, so points far apart cut a corner. Sampled, as a line.
 */
export function drawnCurve(pts: readonly PathPt[]): PathPt[] {
  const n = pts.length;
  if (n < 3) return [...pts];
  const out: PathPt[] = [pts[0]];
  let a = pts[0];
  for (let i = 1; i < n - 1; i++) {
    const c = pts[i], b = { x: (c.x + pts[i + 1].x) / 2, y: (c.y + pts[i + 1].y) / 2 };
    for (let k = 1; k <= 6; k++) {
      const u = k / 6, v = 1 - u;
      out.push({ x: v * v * a.x + 2 * u * v * c.x + u * u * b.x, y: v * v * a.y + 2 * u * v * c.y + u * u * b.y });
    }
    a = b;
  }
  out.push(pts[n - 1]);
  return out;
}

function distToSeg(p: PathPt, a: PathPt, b: PathPt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const u = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
}

/** The fewest points whose DRAWN curve stays within `tol` of the path (greedy: add the point that is missed most). */
function thinOnce(path: readonly P[], tol: number, max: number): P[] {
  let keep = [0, path.length >> 1, path.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  while (keep.length < Math.min(max, path.length)) {
    const chosen = keep.map((i) => path[i]);
    const add: number[] = [];
    for (let s = 0; s + 1 < keep.length; s++) {
      // Only the curve next to this stretch: a path that crosses itself must not hide a miss behind its other branch.
      const near = drawnCurve(chosen.slice(Math.max(0, s - 1), s + 3));
      let worst = -1, worstD = tol;
      for (let i = keep[s] + (s === 0 ? 1 : 0); i < keep[s + 1]; i++) {
        let d = Infinity;
        for (let q = 0; q + 1 < near.length; q++) d = Math.min(d, distToSeg(path[i], near[q], near[q + 1]));
        // A chosen point that is itself missed (a cut corner) needs a closer neighbour, on either side.
        if (d > worstD) { worstD = d; worst = i; }
      }
      if (worst < 0) continue;
      if (worst > keep[s]) add.push(worst);
      else {
        if (s > 0 && keep[s] - keep[s - 1] > 1) add.push((keep[s] + keep[s - 1]) >> 1);
        if (keep[s + 1] - keep[s] > 1) add.push((keep[s] + keep[s + 1]) >> 1);
      }
    }
    if (!add.length) break;
    keep = [...new Set([...keep, ...add])].sort((a, b) => a - b);
  }
  return keep.map((i) => path[i]);
}

function thin(path: readonly P[], tol: number): P[] {
  for (let t = tol; ; t *= 1.5) {
    const out = thinOnce(path, t, MAX_POINTS + 1);
    if (out.length <= MAX_POINTS) return out;
  }
}

export function buildSwingPath(track: RacketHeadTrack, range: TimeRange, picture: { width: number; height: number }): SwingPathResult {
  const diag = Math.hypot(picture.width, picture.height);
  const seen = usable(track, range);
  if (seen.length < MIN_POINTS) return { ok: false, reason: 'not-seen' };
  const size = sizeOf(seen, diag);
  const clean = dropJumps(bestChain(seen, size, diag), size);

  // The time between two pictures: from the whole track (pictures without the head included, when the detector lists them).
  const times = [...new Set(track.map((p) => p.t).filter((t) => t >= range.start - 1e-3 && t <= range.end + 1e-3))].sort((a, b) => a - b);
  const frame = median(times.slice(1).map((t, i) => t - times[i]));
  const len = range.end - range.start;
  const longest = Math.max(FILL_S, FILL_FRAC * len, 1.5 * frame);

  const pieces: P[][] = [];
  for (const p of clean) {
    const last = pieces[pieces.length - 1];
    if (last && p.t - last[last.length - 1].t <= longest) last.push(p); else pieces.push([p]);
  }
  const span = (q: readonly P[]) => q[q.length - 1].t - q[0].t;
  const main = pieces.reduce((a, b) => (span(b) > span(a) ? b : a));
  if (main.length < MIN_POINTS || span(main) < MIN_COVER * len || main.length < MIN_SEEN * (span(main) / frame + 1)) return { ok: false, reason: 'not-seen' };

  const xs = main.map((p) => p.x), ys = main.map((p) => p.y);
  if (Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < MIN_EXTENT * diag) return { ok: false, reason: 'no-swing' };

  const mainSize = sizeOf(main, diag);
  const out = thin(fillCurve(smooth(main), 0.03 * mainSize), 0.008 * mainSize);
  const inside = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  const missing = (v: number) => (v > longest ? v : 0);
  return {
    ok: true,
    pts: out.map((p) => ({ x: inside(p.x, picture.width), y: inside(p.y, picture.height) })),
    times: out.map((p) => p.t),
    missingStart: missing(main[0].t - range.start),
    missingEnd: missing(range.end - main[main.length - 1].t),
  };
}

export type SwingPiecesResult =
  | {
    ok: true;
    pts: PathPt[];
    times: number[];
    /** Where a new piece begins (indices into pts): nothing is drawn between two pieces. */
    breaks: number[];
    missingStart: number;
    missingEnd: number;
  }
  | { ok: false; reason: SwingPathFailure };

/** A stretch of fewer pictures than this is not a piece of the path, */
const MIN_PIECE = 3;
/** and the head must be certain in this part of the section's pictures. */
const MIN_CERTAIN = 0.5;

/**
 * The path of a detector that lists EVERY picture with its certainty (lib/racket): holes stay holes. A picture below `min`, or one whose
 * point jumps off the path, ends a piece; the next certain one begins another. No curve is ever guessed across.
 */
export function buildSwingPieces(track: RacketHeadTrack, range: TimeRange, picture: { width: number; height: number }, min: number): SwingPiecesResult {
  const diag = Math.hypot(picture.width, picture.height), seen = usable(track, range, min);
  if (seen.length < MIN_POINTS) return { ok: false, reason: 'not-seen' };
  const size = sizeOf(seen, diag), clean = dropJumps(bestChain(seen, size, diag), size);
  const times = [...new Set(track.map((p) => p.t).filter((t) => t >= range.start - 1e-3 && t <= range.end + 1e-3))].sort((a, b) => a - b);
  const all: P[][] = [];
  let at = -2;
  for (const p of clean) {
    const i = times.indexOf(p.t);
    if (i === at + 1) all[all.length - 1].push(p); else all.push([p]);
    at = i;
  }
  const pieces = all.filter((q) => q.length >= MIN_PIECE), kept = pieces.flat();
  if (kept.length < MIN_POINTS || kept.length < MIN_CERTAIN * times.length) return { ok: false, reason: 'not-seen' };
  const xs = kept.map((p) => p.x), ys = kept.map((p) => p.y);
  if (Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < MIN_EXTENT * diag) return { ok: false, reason: 'no-swing' };
  const out: P[] = [], breaks: number[] = [], whole = sizeOf(kept, diag);
  for (const q of pieces) { if (out.length) breaks.push(out.length); out.push(...thin(fillCurve(smooth(q), 0.03 * whole), 0.008 * whole)); }
  const inside = (v: number, hi: number) => Math.max(0, Math.min(hi, v)), missing = (v: number) => (v > FILL_S ? v : 0);
  return {
    ok: true, breaks, times: out.map((p) => p.t), pts: out.map((p) => ({ x: inside(p.x, picture.width), y: inside(p.y, picture.height) })),
    missingStart: missing(kept[0].t - range.start), missingEnd: missing(range.end - kept[kept.length - 1].t),
  };
}
