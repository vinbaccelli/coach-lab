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
