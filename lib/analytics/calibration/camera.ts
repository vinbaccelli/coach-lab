/**
 * AI Analytics: marking the court AND the net (plan item E5). Builds on the floor calibration of court.ts:
 *  - floor marks (court corners, service lines, net post bases) give the court map (a homography) as before;
 *  - raised marks (net post tops 1.07 m, net centre top 0.914 m) add the missing height direction, which gives the whole
 *    camera (a 3x4 matrix P): any 3D point -> image pixel, and an image pixel + a height -> a point on that height's plane.
 * Net clearance, the ball placement map and (later) true 3D need this. Pure and unit-tested; the marking dialog and the
 * panel only collect marks and show the results.
 *
 * The camera must not move or zoom during the clip: the marks are for one fixed picture.
 */
import { applyH, COURT_LENGTH, COURT_POINTS, SINGLES_WIDTH, solveHomography, type Calibration, type CourtPointName, type Mat3, type Pt } from '@/lib/analytics/calibration/court';

import { believable, realCamera } from '@/lib/analytics/calibration/realCamera';

const NET_Y = COURT_LENGTH / 2;
/** Net post (singles stick) 0.914 m outside the singles sideline, top 1.07 m; the net's centre strap holds it at 0.914 m. */
export const NET_POST_OFFSET = 0.914;
export const NET_POST_HEIGHT = 1.07;
export const NET_CENTRE_HEIGHT = 0.914;

/**
 * The net's own posts stand 0.914 m outside the DOUBLES sideline (1.372 m further out). A singles match on a doubles net adds thin
 * singles sticks at NET_POST_OFFSET. Which of the two was marked is found from the other marks (KNOWN_ISSUES 117).
 */
export const DOUBLES_POST_OFFSET = NET_POST_OFFSET + 1.372;

export interface World { x: number; y: number; z: number }

/** Net marks (x across the court, y along it, z up; metres). */
export const NET_POINTS = {
  net_left_base: { x: -NET_POST_OFFSET, y: NET_Y, z: 0 },
  net_right_base: { x: SINGLES_WIDTH + NET_POST_OFFSET, y: NET_Y, z: 0 },
  net_centre_base: { x: SINGLES_WIDTH / 2, y: NET_Y, z: 0 },
  net_left_top: { x: -NET_POST_OFFSET, y: NET_Y, z: NET_POST_HEIGHT },
  net_right_top: { x: SINGLES_WIDTH + NET_POST_OFFSET, y: NET_Y, z: NET_POST_HEIGHT },
  net_centre_top: { x: SINGLES_WIDTH / 2, y: NET_Y, z: NET_CENTRE_HEIGHT },
} as const satisfies Record<string, World>;
export type NetPointName = keyof typeof NET_POINTS;
export type MarkName = CourtPointName | NetPointName;
export interface Mark { name: MarkName; image: Pt }

export function markWorld(name: MarkName): World {
  if (name in NET_POINTS) return NET_POINTS[name as NetPointName];
  const c = COURT_POINTS[name as CourtPointName];
  return { x: c.x, y: c.y, z: 0 };
}

/** Net height at lateral position x: 0.914 m at the centre, 1.07 m at the posts, straight between (a good approximation). */
export function netHeightAt(x: number): number {
  const half = SINGLES_WIDTH / 2 + NET_POST_OFFSET;
  const u = Math.min(1, Math.abs(x - SINGLES_WIDTH / 2) / half);
  return NET_CENTRE_HEIGHT + (NET_POST_HEIGHT - NET_CENTRE_HEIGHT) * u;
}

export type Mat34 = number[][];

export interface CameraCalibration {
  /** image px -> court metres, and back (floor plane): same meaning as Calibration in court.ts. */
  toCourt: Mat3;
  toImage: Mat3;
  /** The full camera, or null while fewer than 2 raised marks are given. */
  P: Mat34 | null;
  floorMarks: number;
  raisedMarks: number;
  /** Floor fit: rms px of the floor marks. */
  rmsPx: number;
  /** Raised marks: rms px of where P puts them (null without P). */
  raisedRmsPx: number | null;
  /** The mark to redo: with 6+ floor marks the one whose removal fits the rest best, else the largest residual. */
  worst: { name: MarkName; px: number };
  /** A camera that can exist was fitted (realCamera.ts; only when the picture size was given): flights may be tied to their landing. */
  real?: { focal: number; place: [number, number, number]; rmsPx: number };
  /** The posts that were marked: their distance outside the singles sideline (m). */
  postOffset: number;
}

/** markWorld with the posts `post` m outside the singles sideline. */
function markWorldAt(name: MarkName, post: number): World {
  const w = markWorld(name);
  return name.startsWith('net_left') ? { ...w, x: -post } : name.startsWith('net_right') ? { ...w, x: SINGLES_WIDTH + post } : w;
}

function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-12) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < 3; r++) if (r !== i) { const k = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= k * M[i][c]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

/** Floor homography from floor marks (court metres -> image px), or null. */
function floorFit(marks: Mark[], markWorld: (n: MarkName) => World): { toImage: Mat3; toCourt: Mat3 } | null {
  const crt = marks.map((m) => { const w = markWorld(m.name); return { x: w.x, y: w.y }; });
  const img = marks.map((m) => m.image);
  const toImage = solveHomography(crt, img);
  const toCourt = solveHomography(img, crt);
  return toImage && toCourt ? { toImage, toCourt } : null;
}

/** The summed squared error of every mark (px²). */
const totalError = (c: CameraCalibration) => c.rmsPx ** 2 * c.floorMarks + (c.raisedRmsPx !== null ? c.raisedRmsPx ** 2 * c.raisedMarks : 0);

/**
 * The camera from the marks. The posts can be the singles sticks or the net's own posts further out: both are fitted and the one that
 * agrees with the other marks is kept (the singles sticks when the marks cannot tell).
 */
export function calibrateCamera(marks: Mark[], size?: { w: number; h: number }): CameraCalibration | null {
  const c = fromMarks(marks);
  if (!c || !size) return c;
  // The net marks lie in one plane: the height direction found from them alone can belong to a camera that cannot exist, and then every ball speed and
  // height is wrong although the marks fit (KNOWN_ISSUES 140). A real camera needs no net marks, and none at all is better than an impossible one.
  const fits = [NET_POST_OFFSET, DOUBLES_POST_OFFSET].map((post) => { const at = marks.map((m) => ({ ...markWorldAt(m.name, post), image: m.image })); return { post, at, cam: realCamera(at, c.toImage, size) }; });
  const [singles, doubles] = fits, { post, at, cam } = singles.cam && doubles.cam && doubles.cam.rmsPx < 0.9 * singles.cam.rmsPx ? doubles : singles;
  if (!cam || !believable(cam, size) || cam.rmsPx > REAL_MAX_MISS * Math.max(size.w, size.h)) return { ...c, P: null, raisedRmsPx: null };
  // The floor map belongs to the same posts (their bases are floor marks).
  const base = post === c.postOffset ? c : calibrateWithPosts(marks, post) ?? c;
  const up = at.filter((m) => m.z > 0), miss = up.map((m) => { const q = projectPoint(cam.P, m); return q ? (q.x - m.image.x) ** 2 + (q.y - m.image.y) ** 2 : 0; });
  return { ...base, P: cam.P, raisedRmsPx: up.length ? Math.sqrt(miss.reduce((s, v) => s + v, 0) / up.length) : null, real: { focal: cam.focal, place: cam.place, rmsPx: cam.rmsPx } };
}
/** The real camera may miss the marks by this share of the picture's longer side (6 px of 1280); more: a cropped picture or a very bent lens. */
const REAL_MAX_MISS = 0.005;

function fromMarks(marks: Mark[]): CameraCalibration | null {
  const singles = calibrateWithPosts(marks, NET_POST_OFFSET);
  if (!marks.some((m) => m.name.startsWith('net_left') || m.name.startsWith('net_right'))) return singles;
  const doubles = calibrateWithPosts(marks, DOUBLES_POST_OFFSET);
  if (!singles || !doubles) return singles ?? doubles;
  return totalError(doubles) < 0.8 * totalError(singles) - 0.01 ? doubles : singles;
}

function calibrateWithPosts(marks: Mark[], post: number): CameraCalibration | null {
  const markWorld = (n: MarkName) => markWorldAt(n, post);
  const floor = marks.filter((m) => markWorld(m.name).z === 0);
  const raised = marks.filter((m) => markWorld(m.name).z > 0);
  if (floor.length < 4) return null;
  const fit = floorFit(floor, markWorld);
  if (!fit) return null;
  const { toImage, toCourt } = fit;

  let sse = 0;
  let worst: { name: MarkName; px: number } = { name: floor[0].name, px: 0 };
  for (const m of floor) {
    const w = markWorld(m.name);
    const p = applyH(toImage, { x: w.x, y: w.y });
    if (!p) return null;
    const d = Math.hypot(p.x - m.image.x, p.y - m.image.y);
    sse += d * d;
    if (d > worst.px) worst = { name: m.name, px: d };
  }
  // 6+ floor marks: blame the mark whose REMOVAL makes the others fit best (plain residuals smear one bad mark onto its neighbours).
  if (floor.length >= 6) {
    let blame: { name: MarkName; px: number; rest: number } | null = null;
    for (let i = 0; i < floor.length; i++) {
      const rest = floor.filter((_, j) => j !== i);
      const h = floorFit(rest, markWorld);
      if (!h) continue;
      let restSse = 0;
      for (const m of rest) { const w = markWorld(m.name); const q = applyH(h.toImage, { x: w.x, y: w.y }); if (!q) { restSse = Infinity; break; } restSse += (q.x - m.image.x) ** 2 + (q.y - m.image.y) ** 2; }
      const w = markWorld(floor[i].name);
      const q = applyH(h.toImage, { x: w.x, y: w.y });
      if (!q) continue;
      const restRms = Math.sqrt(restSse / rest.length);
      if (!blame || restRms < blame.rest) blame = { name: floor[i].name, px: Math.hypot(q.x - floor[i].image.x, q.y - floor[i].image.y), rest: restRms };
    }
    if (blame) worst = { name: blame.name, px: blame.px };
  }
  const rmsPx = Math.sqrt(sse / floor.length);
  if (!Number.isFinite(rmsPx)) return null;

  // Height: P = [h1 h2 p3 h3] with the floor map's columns; the raised marks fix the unknown column p3.
  let P: Mat34 | null = null;
  let raisedRmsPx: number | null = null;
  if (raised.length >= 2) {
    const H = toImage;
    const AtA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const Atb = [0, 0, 0];
    for (const m of raised) {
      const w = markWorld(m.name);
      const hx = H[0] * w.x + H[1] * w.y + H[2], hy = H[3] * w.x + H[4] * w.y + H[5], hw = H[6] * w.x + H[7] * w.y + H[8];
      const u = m.image.x, v = m.image.y, Z = w.z;
      const rows: Array<[number[], number]> = [[[Z, 0, -u * Z], u * hw - hx], [[0, Z, -v * Z], v * hw - hy]];
      for (const [row, rhs] of rows) for (let i = 0; i < 3; i++) { Atb[i] += row[i] * rhs; for (let j = 0; j < 3; j++) AtA[i][j] += row[i] * row[j]; }
    }
    const p3 = solve3(AtA, Atb);
    if (p3) {
      P = [[H[0], H[1], p3[0], H[2]], [H[3], H[4], p3[1], H[5]], [H[6], H[7], p3[2], H[8]]];
      let rs = 0;
      for (const m of raised) {
        const w = markWorld(m.name);
        const q = projectPoint(P, w);
        if (!q) { P = null; break; }
        const d = Math.hypot(q.x - m.image.x, q.y - m.image.y);
        rs += d * d;
        if (d > worst.px) worst = { name: m.name, px: d };
      }
      raisedRmsPx = P ? Math.sqrt(rs / raised.length) : null;
    }
  }
  return { toCourt, toImage, P, floorMarks: floor.length, raisedMarks: raised.length, rmsPx, raisedRmsPx, worst, postOffset: post };
}

/** The floor part as the Calibration of court.ts (speed, bounces on the floor). */
export function asFloorCalibration(c: CameraCalibration): Calibration {
  return { toCourt: c.toCourt, toImage: c.toImage, rmsPx: c.rmsPx, worst: { name: c.worst.name as CourtPointName, px: c.worst.px }, taps: c.floorMarks };
}

/** 3D court point -> image pixel (null behind the camera). */
export function projectPoint(P: Mat34, w: World): Pt | null {
  const x = P[0][0] * w.x + P[0][1] * w.y + P[0][2] * w.z + P[0][3];
  const y = P[1][0] * w.x + P[1][1] * w.y + P[1][2] * w.z + P[1][3];
  const d = P[2][0] * w.x + P[2][1] * w.y + P[2][2] * w.z + P[2][3];
  return Math.abs(d) > 1e-12 ? { x: x / d, y: y / d } : null;
}

/** Image pixel + a height z -> the point of that height's plane the pixel looks at (court metres), or null. */
export function backProject(P: Mat34, p: Pt, z: number): Pt | null {
  // u*(r3.[X Y z 1]) = r1.[X Y z 1] ; v*(r3...) = r2...  ->  2x2 in (X, Y)
  const a1 = P[0][0] - p.x * P[2][0], b1 = P[0][1] - p.x * P[2][1], c1 = p.x * (P[2][2] * z + P[2][3]) - (P[0][2] * z + P[0][3]);
  const a2 = P[1][0] - p.y * P[2][0], b2 = P[1][1] - p.y * P[2][1], c2 = p.y * (P[2][2] * z + P[2][3]) - (P[1][2] * z + P[1][3]);
  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-14) return null;
  return { x: (c1 * b2 - c2 * b1) / det, y: (a1 * c2 - a2 * c1) / det };
}

/** The court's lines (and the net) as image segments, to draw over the video and check the marks by eye. */
export function courtLines(c: CameraCalibration): Array<[Pt, Pt]> {
  const W = SINGLES_WIDTH, L = COURT_LENGTH, S = 6.4;
  const ground: Array<[World, World]> = [
    [{ x: 0, y: 0, z: 0 }, { x: W, y: 0, z: 0 }], [{ x: 0, y: L, z: 0 }, { x: W, y: L, z: 0 }],
    [{ x: 0, y: 0, z: 0 }, { x: 0, y: L, z: 0 }], [{ x: W, y: 0, z: 0 }, { x: W, y: L, z: 0 }],
    [{ x: 0, y: NET_Y - S, z: 0 }, { x: W, y: NET_Y - S, z: 0 }], [{ x: 0, y: NET_Y + S, z: 0 }, { x: W, y: NET_Y + S, z: 0 }],
    [{ x: W / 2, y: NET_Y - S, z: 0 }, { x: W / 2, y: NET_Y + S, z: 0 }],
    [markWorldAt('net_left_base', c.postOffset), markWorldAt('net_right_base', c.postOffset)],
  ];
  const out: Array<[Pt, Pt]> = [];
  for (const [a, b] of ground) {
    const pa = applyH(c.toImage, { x: a.x, y: a.y }), pb = applyH(c.toImage, { x: b.x, y: b.y });
    if (pa && pb) out.push([pa, pb]);
  }
  if (c.P) {
    const top = [markWorldAt('net_left_top', c.postOffset), NET_POINTS.net_centre_top, markWorldAt('net_right_top', c.postOffset)].map((w) => projectPoint(c.P!, w));
    if (top[0] && top[1] && top[2]) out.push([top[0], top[1]], [top[1], top[2]]);
  }
  return out;
}

export const MARK_LABELS: Record<MarkName, string> = {
  near_left_baseline: 'Near baseline, left corner (singles)',
  near_right_baseline: 'Near baseline, right corner (singles)',
  far_left_baseline: 'Far baseline, left corner (singles)',
  far_right_baseline: 'Far baseline, right corner (singles)',
  near_left_service: 'Near service line, left end',
  near_right_service: 'Near service line, right end',
  far_left_service: 'Far service line, left end',
  far_right_service: 'Far service line, right end',
  near_center_service: 'Near service line, T (centre)',
  far_center_service: 'Far service line, T (centre)',
  near_center_baseline: 'Near baseline, centre mark',
  far_center_baseline: 'Far baseline, centre mark',
  net_left_base: 'Net, left post, at the floor',
  net_right_base: 'Net, right post, at the floor',
  net_centre_base: 'Net, centre, at the floor',
  net_left_top: 'Net, left post, top of the net',
  net_right_top: 'Net, right post, top of the net',
  net_centre_top: 'Net, centre, top of the net',
};

/** The order the dialog asks for marks (a back view: the far ones are the easiest to see). */
export const MARK_ORDER: MarkName[] = [
  'far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'far_center_service',
  'net_left_base', 'net_right_base', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_centre_top',
  'near_left_service', 'near_right_service', 'near_center_service', 'near_left_baseline', 'near_right_baseline', 'near_center_baseline', 'far_center_baseline',
];
