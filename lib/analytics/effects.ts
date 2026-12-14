/**
 * AI Analytics effect geometry (pure, unit-tested): what to draw for the ball tail and the circle under the player.
 * lib/analytics/overlay.ts draws it. Each visible effect is one checkbox in the panel (see EFFECTS in overlay.ts), so
 * effects can be added one at a time.
 */
import type { BallSegment } from '@/lib/analytics/ball/track';

export interface TailPoint { x: number; y: number; t: number }

/** The tail shows at least this much time ... */
export const TAIL_MIN_SEC = 1.2;
/** ... and at least this much distance (share of the video width): in slow motion 1.2 s is only a few pixels. */
export const TAIL_MIN_WIDTH_SHARE = 0.14;
/** ... but never more than this much time. */
export const TAIL_MAX_SEC = 6;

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
  const cur = pool.reduce((b, s) => (s.confidence * s.points.length > b.confidence * b.points.length ? s : b));
  const used = new Set<BallSegment>([cur]);
  let tail: TailPoint[] = cur.points.filter((p) => p.t <= t).map((p) => ({ x: p.x, y: p.y, t: p.t }));
  if (!tail.length) return [];
  const minLen = TAIL_MIN_WIDTH_SHARE * videoW;
  const reach = Math.max(60, 0.06 * videoW);
  for (let link = 0; link < 12; link++) {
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
    tail = [...best.points.filter((p) => p.t < first.t).map((p) => ({ x: p.x, y: p.y, t: p.t })), ...tail];
  }
  return tail.filter((p) => t - p.t <= TAIL_MAX_SEC);
}

type Kp = { name?: string; x: number; y: number; score: number };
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
