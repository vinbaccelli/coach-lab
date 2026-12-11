/**
 * AI Analytics — court calibration from coach taps (docs/RESEARCH_ai_analytics.md §6, plan item A3).
 *
 * The coach taps >= 4 known court points in the image. We solve the homography between the image and
 * the court's ground plane (metres) by normalised DLT with least squares, so extra taps average out
 * tap error. A homography is valid ONLY for points ON the ground: a ball in the air maps to a wrong
 * ground position (it is displaced along the camera ray). Use it for lines, players' feet, bounces and
 * as a scale reference, not for ball height.
 *
 * Court coordinates (metres): origin at the near-left singles corner on the near baseline,
 * x across the court (0..8.23), y along it toward the far baseline (0..23.77). Pure, unit-tested.
 */

export const SINGLES_WIDTH = 8.23;
export const COURT_LENGTH = 23.77;
export const DOUBLES_WIDTH = 10.97;
export const SERVICE_LINE_FROM_NET = 6.4;
const NET_Y = COURT_LENGTH / 2;

export interface Pt { x: number; y: number }

/** Named, tappable court points. */
export const COURT_POINTS = {
  near_left_baseline: { x: 0, y: 0 },
  near_right_baseline: { x: SINGLES_WIDTH, y: 0 },
  far_left_baseline: { x: 0, y: COURT_LENGTH },
  far_right_baseline: { x: SINGLES_WIDTH, y: COURT_LENGTH },
  near_left_service: { x: 0, y: NET_Y - SERVICE_LINE_FROM_NET },
  near_right_service: { x: SINGLES_WIDTH, y: NET_Y - SERVICE_LINE_FROM_NET },
  far_left_service: { x: 0, y: NET_Y + SERVICE_LINE_FROM_NET },
  far_right_service: { x: SINGLES_WIDTH, y: NET_Y + SERVICE_LINE_FROM_NET },
  near_center_service: { x: SINGLES_WIDTH / 2, y: NET_Y - SERVICE_LINE_FROM_NET },
  far_center_service: { x: SINGLES_WIDTH / 2, y: NET_Y + SERVICE_LINE_FROM_NET },
  near_center_baseline: { x: SINGLES_WIDTH / 2, y: 0 },
  far_center_baseline: { x: SINGLES_WIDTH / 2, y: COURT_LENGTH },
} as const satisfies Record<string, Pt>;
export type CourtPointName = keyof typeof COURT_POINTS;

export interface Tap { name: CourtPointName; image: Pt }

/** 3x3 row-major. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface Calibration {
  /** image px -> court metres */
  toCourt: Mat3;
  /** court metres -> image px */
  toImage: Mat3;
  /** Root-mean-square distance, taps to where the fit puts them, in image pixels. */
  rmsPx: number;
  /** The tap to redo. With 6+ taps: the one whose removal makes the rest fit best (its error vs the others' prediction, px). With fewer: the largest residual. */
  worst: { name: CourtPointName; px: number };
  taps: number;
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function mul(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o as Mat3;
}

function inv(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}

/** Hartley normalisation: centroid to origin, mean distance sqrt(2). */
function normaliser(pts: Pt[]): { T: Mat3; pts: Pt[] } {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p.x, 0) / n;
  const cy = pts.reduce((s, p) => s + p.y, 0) / n;
  const md = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / n || 1;
  const k = Math.SQRT2 / md;
  return { T: [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1], pts: pts.map((p) => ({ x: k * (p.x - cx), y: k * (p.y - cy) })) };
}

export function applyH(h: Mat3, p: Pt): Pt | null {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  if (!(Math.abs(w) > 1e-12)) return null;
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

/** Homography mapping `from[i]` to `to[i]`. Needs >= 4 pairs, no three collinear all round. */
export function solveHomography(from: Pt[], to: Pt[]): Mat3 | null {
  if (from.length < 4 || from.length !== to.length) return null;
  const a = normaliser(from);
  const b = normaliser(to);
  // h33 = 1: for each pair two equations in the 8 unknowns; least squares via the normal equations.
  const AtA = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const Atb = new Array<number>(8).fill(0);
  const add = (row: number[], rhs: number) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < from.length; i++) {
    const { x, y } = a.pts[i];
    const { x: u, y: v } = b.pts[i];
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solveLinear(AtA, Atb);
  if (!h) return null;
  const Hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const Tbi = inv(b.T);
  if (!Tbi) return null;
  const H = mul(mul(Tbi, Hn), a.T);
  const s = H[8];
  return Math.abs(s) > 1e-12 ? (H.map((v) => v / s) as Mat3) : null;
}

/** Calibrate from the coach's taps. Null when the taps cannot define a plane (collinear / too few). */
export function calibrateCourt(taps: Tap[]): Calibration | null {
  if (taps.length < 4) return null;
  const img = taps.map((t) => t.image);
  const crt = taps.map((t) => COURT_POINTS[t.name]);
  const toCourt = solveHomography(img, crt);
  const toImage = solveHomography(crt, img);
  if (!toCourt || !toImage) return null;
  let sse = 0;
  let worst = { name: taps[0].name, px: 0 };
  for (const t of taps) {
    const p = applyH(toImage, COURT_POINTS[t.name]);
    if (!p) return null;
    const d = Math.hypot(p.x - t.image.x, p.y - t.image.y);
    sse += d * d;
    if (d > worst.px) worst = { name: t.name, px: d };
  }
  // With 6+ taps, blame the tap whose REMOVAL makes the remaining taps fit best. Plain residuals smear one
  // bad tap's error onto its neighbours and can point at the wrong one. (With 5 taps the remaining 4 always
  // fit exactly, so nothing can be told apart: the largest residual stays.)
  if (taps.length >= 6) {
    let blame: { name: CourtPointName; px: number; rest: number } | null = null;
    for (let i = 0; i < taps.length; i++) {
      const rest = taps.filter((_, j) => j !== i);
      const h = solveHomography(rest.map((t) => COURT_POINTS[t.name]), rest.map((t) => t.image));
      if (!h) continue;
      let restSse = 0;
      for (const t of rest) {
        const q = applyH(h, COURT_POINTS[t.name]);
        if (!q) { restSse = Infinity; break; }
        restSse += (q.x - t.image.x) ** 2 + (q.y - t.image.y) ** 2;
      }
      const q = applyH(h, COURT_POINTS[taps[i].name]);
      if (!q) continue;
      const restRms = Math.sqrt(restSse / rest.length);
      if (!blame || restRms < blame.rest) {
        blame = { name: taps[i].name, px: Math.hypot(q.x - taps[i].image.x, q.y - taps[i].image.y), rest: restRms };
      }
    }
    if (blame) worst = { name: blame.name, px: blame.px };
  }
  const rmsPx = Math.sqrt(sse / taps.length);
  if (!Number.isFinite(rmsPx)) return null;
  return { toCourt, toImage, rmsPx, worst, taps: taps.length };
}

export const imageToCourt = (c: Calibration, p: Pt): Pt | null => applyH(c.toCourt, p);
export const courtToImage = (c: Calibration, p: Pt): Pt | null => applyH(c.toImage, p);

/**
 * Metres per image pixel for GROUND-LEVEL motion around image point `p`, measured along unit direction
 * `dir` in the image. A ball in the air is not on the ground plane, so this is a scale reference, not a
 * measurement of ball speed (see lib/analytics/speed.ts, which cross-checks it against gravity).
 */
export function groundScaleAt(c: Calibration, p: Pt, dir: Pt): number | null {
  const n = Math.hypot(dir.x, dir.y);
  if (!(n > 0)) return null;
  const eps = 2;
  const a = applyH(c.toCourt, { x: p.x - (dir.x / n) * eps, y: p.y - (dir.y / n) * eps });
  const b = applyH(c.toCourt, { x: p.x + (dir.x / n) * eps, y: p.y + (dir.y / n) * eps });
  if (!a || !b) return null;
  const m = Math.hypot(b.x - a.x, b.y - a.y);
  return m > 0 ? m / (2 * eps) : null;
}
