/**
 * AI Analytics effect geometry (pure, unit-tested): what to draw for the ball tail and the circle under the player.
 * lib/analytics/overlay.ts draws it. Each visible effect is one checkbox in the panel (see EFFECTS in overlay.ts), so
 * effects can be added one at a time.
 */
import { SURE, trackerBallPieces } from '@/lib/analytics/ball/ballPieces';
import type { BallSegment } from '@/lib/analytics/ball/track';

export interface TailPoint { x: number; y: number; t: number }

// 2026-12-17: the user wants the ball's line to be 1 s behind the ball only (it was up to 6 s: too many lines back and forth in a long rally).
/** The tail shows at least this much time ... */
export const TAIL_MIN_SEC = 1;
/** ... and at least this much distance (share of the video width): in slow motion 1.2 s is only a few pixels. */
export const TAIL_MIN_WIDTH_SHARE = 0.14;
/** ... but never more than this much time. */
export const TAIL_MAX_SEC = 1;

const len = (p: TailPoint[]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0), 0);

/**
 * The ball's recent path up to time t, oldest first: the flight piece that holds t, extended back through earlier
 * pieces that continue it, until the tail is long enough in time AND in distance. [] when the ball is not tracked at t.
 * In slow motion the tracker cuts a slowly drifting ball into many short overlapping pieces; chaining them gives one tail.
 */
export function ballTail(segments: readonly BallSegment[], t: number, videoW: number): TailPoint[] {
  const here = segments.filter((s) => s.start <= t && t <= s.end + 0.2);
  if (!here.length) return [];
  // What the user clicked (lib/analytics/manualBall.ts: track >= 100000) wins over any tracker piece that overlaps it.
  const pool = here.some((s) => s.track >= 100000) ? here.filter((s) => s.track >= 100000) : here;
  // Among the tracker's pieces: the one the ball-chain picked (ballPieces.ts), else the most trustworthy.
  const chosen = pool.some((s) => s.track >= 100000) ? null : trackerBallPieces(segments, videoW).filter((s) => pool.includes(s)).reduce<BallSegment | null>((b, s) => (!b || s.end > b.end ? s : b), null);
  const cur = chosen ?? pool.reduce((b, s) => (s.confidence * s.points.length > b.confidence * b.points.length ? s : b));
  const used = new Set<BallSegment>([cur]);
  // Where the ball was lost inside a piece the checker (ballPieces.ts sureBall) left a hole: no line is drawn across it.
  let broken = false;
  const seen = (s: BallSegment, before: (p: TailPoint) => boolean): TailPoint[] => {
    const p = s.points.filter(before).map((q) => ({ x: q.x, y: q.y, t: q.t }));
    if (s.track < 100000) for (let i = p.length - 1; i > 0; i--) if (p[i].t - p[i - 1].t > SURE.holeS + 0.01) { broken = true; return p.slice(i); }
    return p;
  };
  let tail = seen(cur, (p) => p.t <= t);
  if (!tail.length) return [];
  const minLen = TAIL_MIN_WIDTH_SHARE * videoW;
  const reach = Math.max(60, 0.06 * videoW);
  for (let link = 0; link < 12 && !broken; link++) {
    const span = t - tail[0].t;
    if (span >= TAIL_MAX_SEC || (span >= TAIL_MIN_SEC && len(tail) >= minLen)) break;
    const first = tail[0];
    let best: BallSegment | null = null, bd = Infinity;
    for (const s of segments) {
      if (used.has(s) || s.end > first.t + 0.05 || s.end < first.t - 1) continue;
      const last = s.points[s.points.length - 1];
      const d = Math.hypot(last.x - first.x, last.y - first.y);
      if (d <= reach && d < bd) { bd = d; best = s; }
    }
    if (!best) break;
    used.add(best);
    tail = [...seen(best, (p) => p.t < first.t), ...tail];
  }
  return tail.filter((p) => t - p.t <= TAIL_MAX_SEC);
}

type Kp = { name?: string; x: number; y: number; score: number };

/**
 * A tracker piece that stays at the racket hand all its life is the racket (white strings, the frame) or the hand, not the ball:
 * a real flight spends only its first moments near the wrist. At least 4 points and at least `share` of them within `reach`
 * torso lengths of a wrist. What the user clicked (track >= 100000, lib/analytics/manualBall.ts) is never judged.
 */
export function racketLike(seg: BallSegment, poses: ReadonlyArray<{ t: number; kps: readonly Kp[] | null }>, reach = 1.6, share = 0.8): boolean {
  if (seg.track >= 100000 || seg.points.length < 4 || !poses.length) return false;
  let near = 0, judged = 0, pi = 0;
  for (const pt of seg.points) {
    while (pi + 1 < poses.length && Math.abs(poses[pi + 1].t - pt.t) <= Math.abs(poses[pi].t - pt.t)) pi++;
    const kps = poses[pi].kps;
    if (!kps || Math.abs(poses[pi].t - pt.t) > 0.25) continue;
    const k = (n: string) => { const q = kps.find((x) => x.name === n); return q && q.score >= 0.3 ? q : null; };
    const ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip');
    if (!ls || !rs || !lh || !rh) continue;
    const torso = Math.hypot((ls.x + rs.x) / 2 - (lh.x + rh.x) / 2, (ls.y + rs.y) / 2 - (lh.y + rh.y) / 2);
    if (!(torso > 4)) continue;
    const wrists = [k('left_wrist'), k('right_wrist')].filter((q): q is Kp => !!q);
    if (!wrists.length) continue;
    judged++;
    if (Math.min(...wrists.map((w) => Math.hypot(w.x - pt.x, w.y - pt.y))) <= reach * torso) near++;
  }
  return judged >= 4 && near / judged >= share;
}

/** Seconds of video around a contact (before, after; × slow motion) where the ball is at the hand anyway: never filtered there. */
export const CONTACT_KEEP_BEFORE_S = 0.5;
export const CONTACT_KEEP_AFTER_S = 0.3;

/**
 * The pieces worth drawing as the ball's trail: the tracker's without the racket-like ones, plus all of the user's.
 * A piece that overlaps a shot's contact window is always kept: the ball arriving at the racket is near the wrist too, and
 * dropping it cut the trail before contact (measured: 3 of 4 shots on fh / sinner12 lost the trail before contact).
 */
export function drawableSegments(
  segments: readonly BallSegment[], poses: ReadonlyArray<{ t: number; kps: readonly Kp[] | null }>,
  contactTimes: readonly number[] = [], slow = 1,
): BallSegment[] {
  const k = Math.max(1, slow);
  const atContact = (s: BallSegment) => contactTimes.some((c) => s.start <= c + CONTACT_KEEP_AFTER_S * k && s.end >= c - CONTACT_KEEP_BEFORE_S * k);
  return segments.filter((s) => atContact(s) || !racketLike(s, poses));
}
export interface PlayerRing { cx: number; cy: number; rx: number; ry: number }

/**
 * The circle on the floor under the player's feet, in video pixels (an ellipse: the floor is seen at a slant). Size follows
 * the body (torso length) and the feet apart. With a calibrated court (later) it becomes a true circle on the ground plane.
 * null when the feet or torso are not visible.
 */
export function playerRing(kps: readonly Kp[] | null | undefined, minScore = 0.3): PlayerRing | null {
  if (!kps) return null;
  const k = (n: string) => { const p = kps.find((q) => q.name === n); return p && p.score >= minScore && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null; };
  const la = k('left_ankle'), ra = k('right_ankle'), ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip');
  if (!la || !ra || !ls || !rs || !lh || !rh) return null;
  const torso = Math.hypot((ls.x + rs.x) / 2 - (lh.x + rh.x) / 2, (ls.y + rs.y) / 2 - (lh.y + rh.y) / 2);
  if (!(torso > 4)) return null;
  const spread = Math.abs(la.x - ra.x);
  // Just wider than the stance: 0.45 torso lengths for a narrow stance, 0.75 of the feet apart for a wide one.
  const rx = Math.max(0.45 * torso, 0.75 * spread);
  return { cx: (la.x + ra.x) / 2, cy: (la.y + ra.y) / 2 + 0.1 * torso, rx, ry: 0.3 * rx };
}
