/**
 * AI Analytics: which tracker pieces are THE ball (2026-12-17, KNOWN_ISSUES 105).
 *
 * The tracker (track.ts) returns every smooth flight it finds: the ball, but also yellow signs, balls lying on the court, a
 * racket edge, a shadow. They overlap in time, and the picture shows ONE ball. Choosing per frame "the piece with the most points
 * x confidence" picked the junk whenever it was longer than the real flight (measured on IMG_3904: the ball was the chosen piece
 * in 86% of the frames it was visible by colour).
 *
 * Here the ball is treated as one object: from all pieces, the set that never overlaps (a hit may share a frame or two) and has
 * the largest total of quality x duration is kept (weighted interval scheduling, exact). Quality is how ball-like a piece is:
 *  - the tracker's confidence (coverage x fit x length);
 *  - the mean candidate score of its measured points (colour, size, motion: a yellow-green blob scores higher than a grey one);
 *  - it must move: a piece that stays within a few percent of the picture width is a fixed object seen through camera shake;
 *  - and not crawl: its speed (path length / duration) against a quarter of the picture width per second, floor 0.25.
 * Measured on IMG_3904 (330 frames with the ball visible by colour, tolerance 14 px + 0.6 x blob pixels for the motion streak):
 * 96% of them on the chosen piece, against 86% for the old per-frame rule.
 */
import type { BallSegment, BallTrackResult } from '@/lib/analytics/ball/track';

/** The player's skeleton at one moment (COCO-17 joints, in the ball points' units), in time order. */
export interface BodyPose { t: number; kps: readonly { x: number; y: number; score: number }[] | null }

/** Pieces closer than this in time may touch (the ball changes piece at a hit). */
export const PIECE_OVERLAP_S = 0.05;

function measuredMean(g: BallSegment): number {
  let s = 0, n = 0;
  for (const p of g.points) if (!p.interpolated) { s += p.score; n++; }
  return n ? s / n : 0;
}

/** How ball-like a piece is, 0..~1.3 (see the file comment). `videoW` = the picture width in the points' units. */
export function ballQuality(g: BallSegment, videoW: number): number {
  const pts = g.points;
  if (pts.length < 2) return 0;
  let path = 0;
  for (let i = 1; i < pts.length; i++) path += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  const span = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
  const dur = Math.max(0.05, g.end - g.start);
  const moves = Math.min(1, span / (0.05 * videoW));
  const speed = Math.max(0.25, Math.min(1, path / dur / (0.25 * videoW)));
  return g.confidence * (0.3 + measuredMean(g)) * moves * speed;
}

/**
 * The pieces that are the ball, in time order. The user's own pieces (track >= 100000, lib/analytics/manualBall.ts) are not
 * judged here: this is for the tracker's pieces only. Fewer than two pieces: returned as they are.
 */
export function chooseBallPieces<T extends BallSegment>(segments: readonly T[], videoW: number): T[] {
  const P = segments.filter((g) => g.points.length >= 2).map((g) => ({ g, v: ballQuality(g, videoW) * Math.max(0.05, g.end - g.start) })).sort((a, b) => a.g.end - b.g.end);
  const n = P.length;
  if (n < 2) return P.map((p) => p.g);
  const best = new Array<number>(n + 1).fill(0), take = new Array<boolean>(n + 1).fill(false), before = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) { let j = i - 1; while (j >= 0 && P[j].g.end > P[i].g.start + PIECE_OVERLAP_S) j--; before[i] = j; }
  for (let i = 1; i <= n; i++) {
    const skip = best[i - 1], use = P[i - 1].v + best[before[i - 1] + 1];
    if (use > skip) { best[i] = use; take[i] = true; } else best[i] = skip;
  }
  const out: T[] = [];
  for (let i = n; i > 0;) { if (take[i]) { out.push(P[i - 1].g); i = before[i - 1] + 1; } else i--; }
  return out.reverse();
}

const chosenCache = new WeakMap<readonly BallSegment[], { w: number; pieces: BallSegment[] }>();
/** chooseBallPieces for the tracker's own pieces (not the user's), remembered per segments array: the overlay asks every frame. */
export function trackerBallPieces<T extends BallSegment>(segments: readonly T[], videoW: number): T[] {
  const hit = chosenCache.get(segments);
  if (hit && hit.w === videoW) return hit.pieces as T[];
  const pieces = chooseBallPieces(segments.filter((g) => g.track < 100000), videoW);
  chosenCache.set(segments, { w: videoW, pieces });
  return pieces;
}

/** The track without the small turns (far bounces) of things that are not the ball: a fan's ball in the stands, a coach's racket. */
export function ballTurnsOnly(r: BallTrackResult, videoW: number): BallTrackResult {
  if (!r.events.some((e) => e.small)) return r;
  const ball = chooseBallPieces(r.segments, videoW);
  const on = (e: { t: number; x: number; y: number }) => ball.some((g) => e.t >= g.start - 0.2 && e.t <= g.end + 0.2
    && g.points.some((p) => Math.abs(p.t - e.t) <= 0.2 && Math.hypot(p.x - e.x, p.y - e.y) <= 0.025 * videoW));
  return { ...r, events: r.events.filter((e) => !e.small || on(e)) };
}

/**
 * The checker (2026-12-23): a trail that is not sure is not shown. Judged by eye on two clips the detector had not seen, three models:
 * nearly all wrong pieces were short or full of holes, and led nowhere: no piece before or after from which a ball could have come.
 */
export const SURE = {
  /** A piece links to its neighbour when a ball at this speed (picture diagonals per second) gets from one to the other ... */
  linkDiagPerS: 0.6,
  /** ... within this time. */
  linkS: 0.5,
  /** Seen for less than this long (measured places / fps): short. */
  shortS: 0.23,
  /** Measured in fewer than this share of its pictures: full of holes. */
  fill: 0.6, fillShort: 0.5,
  /** Slower than this (diagonals per second) and alone: a mark, a hat, a ball in someone's hand. */
  slow: 0.09,
  /** Filled-in places across a longer hole than this (s) are guesses: right 38 times, wrong 47. */
  holeS: 0.08,
};

/** Is `s` surely the ball? `chain` = the pieces that may be the ball, one at a time, in time order (`s` among them). */
export function surePiece(s: BallSegment, chain: readonly BallSegment[], o: { fps: number; frameDiagPx: number }): boolean {
  if (s.track >= 100000) return true; // the user's own
  const seen = s.points.filter((p) => !p.interpolated), dur = s.end - s.start;
  if (seen.length < 2) return false;
  const leads = (a: BallSegment, b: BallSegment) => {
    if (a === b || b.start - a.end > SURE.linkS || b.start - a.end < -PIECE_OVERLAP_S || a.start >= b.start) return false;
    const e = a.points[a.points.length - 1], f = b.points[0];
    return Math.hypot(f.x - e.x, f.y - e.y) <= SURE.linkDiagPerS * o.frameDiagPx * Math.max(0.03, b.start - a.end + 0.03);
  };
  const from = chain.some((a) => leads(a, s)), on = chain.some((b) => leads(s, b));
  const short = seen.length < SURE.shortS * o.fps, fill = seen.length / Math.max(1, dur * o.fps + 1);
  if (from && on) return true;
  let path = 0;
  for (let i = 1; i < s.points.length; i++) path += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
  if (!from && !on && (short || fill < SURE.fill || path / Math.max(0.05, dur) < SURE.slow * o.frameDiagPx)) return false;
  return !(short && fill < SURE.fillShort);
}

/**
 * Does this piece ride on the player? A badge, a bright shoe or yellow shorts keep their place next to one joint; a ball does not.
 * Measured on the four own clips and IMG_6490 (2026-12-24): pieces on the body stay within 0.02-0.04 of the player's height of one
 * joint, real balls never below 0.07. Hands and wrists are left out: a ball held or tossed is a ball.
 */
export const RIDES = { minSeen: 4, joints: [0, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16], near: 0.3, still: 0.05, poseS: 0.04, score: 0.3 };
export function ridesOnBody(s: BallSegment, poses: readonly BodyPose[]): boolean {
  if (s.track >= 100000 || !poses.length) return false;
  const seen = s.points.filter((p) => !p.interpolated), rel: { x: number; y: number }[][] = RIDES.joints.map(() => []);
  let k = 0;
  for (const p of seen) {
    while (k + 1 < poses.length && Math.abs(poses[k + 1].t - p.t) <= Math.abs(poses[k].t - p.t)) k++;
    const kps = poses[k].kps;
    if (!kps || Math.abs(poses[k].t - p.t) > RIDES.poseS) continue;
    let lo = Infinity, hi = -Infinity;
    for (const q of kps) if (q.score >= RIDES.score) { lo = Math.min(lo, q.y); hi = Math.max(hi, q.y); }
    if (!(hi > lo)) continue;
    RIDES.joints.forEach((j, i) => { const q = kps[j]; if (q && q.score >= RIDES.score) rel[i].push({ x: (p.x - q.x) / (hi - lo), y: (p.y - q.y) / (hi - lo) }); });
  }
  const mid = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
  return rel.some((r) => {
    if (r.length < RIDES.minSeen || r.length < seen.length / 2) return false;
    const mx = mid(r.map((q) => q.x)), my = mid(r.map((q) => q.y));
    if (Math.hypot(mx, my) > RIDES.near) return false;
    const off = r.map((q) => Math.hypot(q.x - mx, q.y - my)).sort((a, b) => a - b);
    return off[Math.min(off.length - 1, Math.floor(off.length * 0.9))] < RIDES.still;
  });
}

/**
 * Only what is surely the ball: one piece at a time (chooseBallPieces), without the unsure ones, without places filled in across a long
 * hole, and without turns that lie on nothing that is left.
 */
export function sureBall(r: BallTrackResult, o: { fps: number; w: number; h: number; poses?: readonly BodyPose[] }): BallTrackResult {
  const chain = chooseBallPieces(o.poses?.length ? r.segments.filter((s) => !ridesOnBody(s, o.poses!)) : r.segments, o.w), d = { fps: o.fps, frameDiagPx: Math.hypot(o.w, o.h) };
  const segments = chain.filter((s) => surePiece(s, chain, d)).map((s) => {
    const seen = s.points.filter((p) => !p.interpolated);
    const inHole = (t: number) => { let a = -Infinity, b = Infinity; for (const p of seen) { if (p.t <= t) a = p.t; else { b = p.t; break; } } return b - a > SURE.holeS; };
    const points = s.points.filter((p) => !p.interpolated || !inHole(p.t));
    return points.length === s.points.length ? s : { ...s, points };
  });
  if (segments.length === r.segments.length && segments.every((s) => r.segments.includes(s))) return r;
  const events = r.events.filter((e) => segments.some((g) => e.t >= g.start - 0.2 && e.t <= g.end + 0.2 && g.points.some((p) => Math.abs(p.t - e.t) <= 0.2 && Math.hypot(p.x - e.x, p.y - e.y) <= 0.03 * o.w + d.frameDiagPx * Math.abs(p.t - e.t))));
  return { ...r, segments, events };
}
