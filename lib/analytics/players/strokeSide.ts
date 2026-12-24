/**
 * AI Analytics, both players: forehand or backhand of the FAR player, from their skeleton around the hit only. Pure, unit-tested.
 *
 * At 50-90 px the wrists are a few pixels, so one picture is not trusted: the hands' side of the body is the middle value over the 0.1 s
 * around the hit, together with the side on which the racket moved (findHitter.ts). Not clear = 'unknown', never a guess.
 */
import type { PoseSample, StrokeKind, Hand } from '@/lib/analytics/shots';

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** The hitter moved this many times more than anybody else: nobody near them. */
const ALONE = 20;

export interface Reach { /** Where the hands are: + = the picture's right, in shoulder-to-hip lengths from the middle of the body. */ hands: number; /** How far apart the two hands are. */ apart: number; /** Above the head: a serve or a smash. */ over: boolean; /** + = the body faces away from the camera, - = towards it. */ facing: number }

export function reachAt(poses: readonly PoseSample[], t: number, mover: { x: number; lead: number } | null = null, slow = 1): Reach | null {
  const w = 0.1 * Math.max(1, slow), hands: number[] = [], apart: number[] = [], facing: number[] = [], up: number[] = [], mid: Array<{ x: number; len: number }> = [];
  for (const p of poses) {
    if (!p.kps || Math.abs(p.t - t) > 1.5 * Math.max(1, slow)) continue;
    const k = (n: string, min = 0.1) => p.kps!.find((q) => q.name === n && q.score >= min) ?? null;
    const ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip'), lw = k('left_wrist', 0.02), rw = k('right_wrist', 0.02), nose = k('nose');
    if (!ls || !rs || !lh || !rh) continue;
    const sx = (ls.x + rs.x) / 2, sy = (ls.y + rs.y) / 2, hx = (lh.x + rh.x) / 2, hy = (lh.y + rh.y) / 2, len = Math.max(1, Math.hypot(sx - hx, sy - hy)), x = (sx + hx) / 2;
    facing.push((rh.x - lh.x + rs.x - ls.x) / 2 / len);
    if (Math.abs(p.t - t) > w) continue;
    mid.push({ x, len });
    if (!lw || !rw) continue;
    const a = (lw.x - x) / len, b = (rw.x - x) / len;
    hands.push(Math.abs(a) > Math.abs(b) ? a : b); apart.push(Math.hypot(lw.x - rw.x, lw.y - rw.y) / len);
    if (nose) up.push(Math.max(nose.y - lw.y, nose.y - rw.y) / len);
  }
  if (!mid.length) return null;
  const cut = (v: number) => Math.max(-1.2, Math.min(1.2, v)), m = mid[mid.length >> 1];
  const h = hands.length ? cut(median(hands)) : null, r = mover === null ? null : cut(2 * (mover.x - m.x) / m.len);
  // Both agree or one is missing: the mean. They disagree: the movement counts when nobody else moved near them (a person walking behind pulled it to
  // their side once), else the hands when they are clearly out to one side, else nothing is said.
  const v = h === null ? r : r === null ? h : h * r >= 0 ? (h + r) / 2 : mover!.lead >= ALONE && Math.abs(h) < 0.5 ? r / 2 : Math.abs(h) >= 0.5 && mover!.lead < ALONE ? h / 2 : 0;
  if (v === null) return null;
  return { hands: v, apart: apart.length ? median(apart) : 0, over: up.length > 0 && median(up) > 0.45, facing: facing.length ? median(facing) : 0 };
}

const CLEAR = 0.15;
/** The racket hand of the far player: right, unless they are clearly the other way round (their two-handed side is their forehand side). */
export function farHand(reaches: ReadonlyArray<Reach | null>): Hand {
  const right: number[] = [], left: number[] = [];
  for (const r of reaches) if (r && !r.over && Math.abs(r.hands) >= CLEAR) (sideForRight(r) ? right : left).push(r.apart);
  return right.length >= 3 && left.length >= 3 && median(left) > median(right) + 0.35 ? 'left' : 'right';
}
/** Are the hands on the side a right-hander hits forehands? */
const sideForRight = (r: Reach) => (r.facing >= 0 ? r.hands > 0 : r.hands < 0);

export function farStroke(r: Reach | null, hand: Hand): StrokeKind {
  if (!r) return 'unknown';
  if (r.over) return 'overhead';
  if (Math.abs(r.hands) < CLEAR || Math.abs(r.facing) < 0.08) return 'unknown';
  return sideForRight(r) === (hand === 'right') ? 'forehand' : 'backhand';
}
