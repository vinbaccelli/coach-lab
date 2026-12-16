/**
 * AI Analytics: tracker pieces that are part of the filmed player, not the ball (KNOWN_ISSUES 099).
 *
 * Measured on the Sinner clip (48 sampled frames): the app's best guess was on the ball in only 15-17 frames; the others sat on
 * the player's white socks and shoes, the wristband and hand, the racket strings and the cap. Those things MOVE WITH A BODY
 * PART: a piece on a sock stays at the same small distance from the ankle for its whole life. A ball flying past the player is
 * near any one joint only for a moment.
 *
 * `bodyAttached`: at least `share` of the piece's judged points lie within `reach` body heights of the SAME joint (ankle, knee,
 * hip, wrist, elbow, shoulder or head), and the piece's offset from that joint changes little (the ball passing close to a
 * joint drifts away from it). What the user clicked (track >= 100000) is never judged. A contact window is handled by the
 * caller (drawableSegments keeps every piece that overlaps a shot's contact).
 */
import type { BallSegment } from '@/lib/analytics/ball/track';

type Kp = { name?: string; x: number; y: number; score: number };

const JOINTS = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'] as const;

/** Within this many body heights of a joint counts as "at" that joint. */
export const BODY_REACH = 0.12;
/** Share of the piece's judged points that must be at the same joint. */
export const BODY_SHARE = 0.8;
/** The offset from that joint may wander this many body heights at most (a ball flying past drifts away). */
export const BODY_DRIFT = 0.12;

function bodyHeight(kps: readonly Kp[]): number | null {
  const ok = kps.filter((k) => k.score >= 0.3);
  if (ok.length < 6) return null;
  let y0 = Infinity, y1 = -Infinity;
  for (const k of ok) { y0 = Math.min(y0, k.y); y1 = Math.max(y1, k.y); }
  const h = y1 - y0;
  return h > 8 ? h : null;
}

export function bodyAttached(
  seg: BallSegment, poses: ReadonlyArray<{ t: number; kps: readonly Kp[] | null }>,
  reach = BODY_REACH, share = BODY_SHARE, drift = BODY_DRIFT,
): boolean {
  if (seg.track >= 100000 || seg.points.length < 4 || !poses.length) return false;
  const counts = new Map<string, Array<{ dx: number; dy: number; h: number }>>();
  let judged = 0, pi = 0;
  for (const pt of seg.points) {
    while (pi + 1 < poses.length && Math.abs(poses[pi + 1].t - pt.t) <= Math.abs(poses[pi].t - pt.t)) pi++;
    const kps = poses[pi].kps;
    if (!kps || Math.abs(poses[pi].t - pt.t) > 0.25) continue;
    const h = bodyHeight(kps);
    if (!h) continue;
    judged++;
    let best: { name: string; d: number; dx: number; dy: number } | null = null;
    for (const k of kps) {
      if (k.score < 0.3 || !k.name || !(JOINTS as readonly string[]).includes(k.name)) continue;
      const dx = pt.x - k.x, dy = pt.y - k.y, d = Math.hypot(dx, dy);
      if (!best || d < best.d) best = { name: k.name, d, dx, dy };
    }
    if (best && best.d <= reach * h) {
      const a = counts.get(best.name) ?? [];
      a.push({ dx: best.dx / h, dy: best.dy / h, h });
      counts.set(best.name, a);
    }
  }
  if (judged < 4) return false;
  for (const offs of counts.values()) {
    if (offs.length / judged < share) continue;
    const mx = offs.reduce((s, o) => s + o.dx, 0) / offs.length, my = offs.reduce((s, o) => s + o.dy, 0) / offs.length;
    const wander = Math.max(...offs.map((o) => Math.hypot(o.dx - mx, o.dy - my)));
    if (wander <= drift) return true;
  }
  return false;
}

/** Seconds of video around a contact (before, after; × slow motion) where the ball is at the hand anyway: never filtered there. */
const KEEP_BEFORE_S = 0.5, KEEP_AFTER_S = 0.3;

/**
 * The tracker's pieces without the ones that are part of the player (`bodyAttached`); a piece overlapping a contact window
 * (any detected swing or shot) is always kept, and the user's own pieces are never judged.
 * Replaces the racket filter (`racketLike`, effects.ts) for the trail and the Fix view: measured 2026-12-16 on the Sinner clip
 * (48 sampled frames, best guess judged by eye): all pieces 13/48 on the ball, racket filter 5/48 (it dropped real ball pieces:
 * its reach, 1.6 torso lengths, covers half the picture when the player is near the camera), this filter 20/48. On the fh clip
 * (24 samples) it changed nothing.
 */
export function bodyCleanSegments<T extends BallSegment>(
  segments: readonly T[], poses: ReadonlyArray<{ t: number; kps: readonly Kp[] | null }>, contactTimes: readonly number[] = [], slow = 1,
): T[] {
  const k = Math.max(1, slow);
  const atContact = (s: T) => contactTimes.some((c) => s.start <= c + KEEP_AFTER_S * k && s.end >= c - KEEP_BEFORE_S * k);
  return segments.filter((s) => atContact(s) || !bodyAttached(s, poses));
}
