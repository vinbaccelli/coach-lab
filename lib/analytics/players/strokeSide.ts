/**
 * AI Analytics, both players: forehand or backhand of the FAR player, from their skeleton around the hit only. Pure, unit-tested.
 *
 * At 50-90 px the wrists are a few pixels, so one picture is not trusted: the hands' side of the body is the middle value over the 0.1 s
 * around the hit, together with the side on which the racket moved (findHitter.ts). Not clear = 'unknown', never a guess.
 */
import type { PoseSample, StrokeKind, Hand } from '@/lib/analytics/shots';
import type { RacketSide } from '@/lib/analytics/players/findHitter';

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** The hitter moved this many times more than anybody else: nobody near them. */
const ALONE = 20;
/** Movement beside the body (racketAt) from which its side counts. */
const SEEN = 0.3;

export interface Reach { /** Where the hands are: + = the picture's right, in shoulder-to-hip lengths from the middle of the body. */ hands: number; /** How far apart the two hands are. */ apart: number; /** Above the head: a serve or a smash. */ over: boolean; /** + = the body faces away from the camera, - = towards it. */ facing: number }

export function reachAt(poses: readonly PoseSample[], t: number, mover: { x: number; lead: number } | null = null, slow = 1, side: RacketSide | null = null, ball: -1 | 0 | 1 | null = null): Reach | null {
  const w = 0.1 * Math.max(1, slow), hands: number[] = [], apart: number[] = [], facing: number[] = [], up: number[] = [], right: number[] = [], mid: Array<{ x: number; len: number }> = [];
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
    if (nose) { up.push(Math.max(nose.y - lw.y, nose.y - rw.y) / len); right.push((nose.y - rw.y) / len); }
  }
  if (!mid.length) return null;
  const cut = (v: number) => Math.max(-1.2, Math.min(1.2, v)), m = mid[mid.length >> 1];
  const h = hands.length ? cut(median(hands)) : null, r = mover === null ? null : cut(2 * (mover.x - m.x) / m.len);
  const beside = side ? side.left + side.right : 0;
  if (side && beside + side.above >= SEEN) {
    // The racket itself was seen moving: it says the side, not a free arm stretched out the other way. Above the head only when the racket hand AND the racket are there.
    const lean = (side.right - side.left) / Math.max(1e-6, beside), over = right.length > 0 && median(right) > 0.2 && side.above >= 0.5 && side.above > 0.5 * beside;
    // The ball at the hand is the second witness: alone it is enough, against the racket nothing is said.
    const says = beside >= SEEN && Math.abs(lean) >= 0.5 ? Math.sign(lean) : 0, way = ball && says && ball !== says ? 0 : says || ball || 0;
    return { hands: way * Math.max(0.3, h !== null && h * way > 0 ? Math.abs(h) : 0), apart: apart.length ? median(apart) : 0, over, facing: facing.length ? median(facing) : 0 };
  }
  if (ball) return { hands: 0.3 * ball, apart: apart.length ? median(apart) : 0, over: false, facing: facing.length ? median(facing) : 0 };
  // Both agree or one is missing: the mean. They disagree: the movement counts when nobody else moved near them (a person walking behind pulled it to
  // their side once), else the hands when they are clearly out to one side, else nothing is said.
  const v = h === null ? r : r === null ? h : h * r >= 0 ? (h + r) / 2 : mover!.lead >= ALONE && Math.abs(h) < 0.5 ? r / 2 : Math.abs(h) >= 0.5 && mover!.lead < ALONE ? h / 2 : 0;
  if (v === null) return null;
  return { hands: v, apart: apart.length ? median(apart) : 0, over: up.length > 0 && median(up) > 0.45, facing: facing.length ? median(facing) : 0 };
}

/**
 * Did an arm really swing at `t`? Two witnesses: the way of a hand round the body within 0.4 s on the skeleton (`far`, shoulder-to-hip lengths), and what moved
 * beside the body in the picture (`racket`, findHitter.ts besideBody). Measured on 174 real strokes and 85 moments without one (ready, running back, somebody
 * else's hit) at 1280 and 640 px: neither is enough alone, an arm goes round in running too. 'unsure': one of them says so. 'unseen': no skeleton.
 */
export type Swing = 'yes' | 'no' | 'unsure' | 'unseen';
const HAND_MIN = 0.65, HAND_WIDE = 1.28, RACKET = 1, RACKET_WIDE = 0.5, RACKET_NONE = 0.06, RACKET_FEW = 0.6;
export function swingAt(poses: readonly PoseSample[], t: number, racket: number | null, slow = 1): Swing {
  const win = 0.21 * Math.max(1, slow), paths: Array<Array<{ x: number; y: number }>> = [[], []], lens: number[] = [];
  let all = 0;
  for (const p of poses) {
    if (Math.abs(p.t - t) > win) continue;
    all++;
    const k = (n: string) => p.kps?.find((q) => q.name === n) ?? null;
    const ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip'), w = [k('left_wrist'), k('right_wrist')];
    if (!ls || !rs || !lh || !rh || !w[0] || !w[1]) continue;
    const mx = (ls.x + rs.x + lh.x + rh.x) / 4, my = (ls.y + rs.y + lh.y + rh.y) / 4;
    lens.push(Math.hypot((ls.x + rs.x - lh.x - rh.x) / 2, (ls.y + rs.y - lh.y - rh.y) / 2));
    paths.forEach((a, i) => a.push({ x: w[i]!.x - mx, y: w[i]!.y - my }));
  }
  if (lens.length < 4 || lens.length < 0.5 * all) return 'unseen';
  const len = Math.max(1, median(lens));
  let far = 0;
  for (const a of paths) {
    const mid3 = (i: number, c: 'x' | 'y') => median([a[Math.max(0, i - 1)][c], a[i][c], a[Math.min(a.length - 1, i + 1)][c]]); // one trembling picture is not a swing
    const b = a.map((_, i) => ({ x: mid3(i, 'x'), y: mid3(i, 'y') }));
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) far = Math.max(far, Math.hypot(b[i].x - b[j].x, b[i].y - b[j].y) / len);
  }
  if (racket === null) return far < HAND_MIN ? 'no' : far >= HAND_WIDE ? 'yes' : 'unsure';
  // A body of 25 px in the dark: the hands can stay glued to it on the skeleton while the picture shows a racket coming through.
  if (far < HAND_MIN) return racket < RACKET_FEW ? 'no' : 'unsure';
  if (racket < RACKET_NONE) return 'no';
  return racket >= RACKET || (racket >= RACKET_WIDE && far >= HAND_WIDE) ? 'yes' : 'unsure';
}

/**
 * A far player in a rally faces the net, so the camera. Started on the near player's back, the engine can give a small body the wrong way round, left for
 * right, all through a clip: then all their strokes were read on the wrong side (9 of 10 on a made-up scene). The names are put right for the whole part.
 */
export function facingCamera(poses: readonly PoseSample[]): PoseSample[] {
  const away: number[] = [];
  for (const p of poses) {
    const k = (n: string) => p.kps?.find((q) => q.name === n) ?? null, ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip');
    if (ls && rs && lh && rh) away.push((rs.x - ls.x + rh.x - lh.x) / Math.max(1, Math.abs(ls.y + rs.y - lh.y - rh.y)));
  }
  if (!away.length || median(away) <= 0) return [...poses];
  const other = (n: string) => (n.startsWith('left_') ? `right_${n.slice(5)}` : n.startsWith('right_') ? `left_${n.slice(6)}` : n);
  return poses.map((p) => ({ ...p, kps: p.kps && p.kps.map((q) => ({ ...q, name: other(q.name) })) }));
}

const CLEAR = 0.15;
/** (A wrong 'left' turns every stroke round, and with somebody moving beside them the hands of right-handers came out 0.35-0.5 apart: 0.8 is asked.)
 * The racket hand of the far player: right, unless they are clearly the other way round (their two-handed side is their forehand side). */
export function farHand(reaches: ReadonlyArray<Reach | null>): Hand {
  const right: number[] = [], left: number[] = [];
  for (const r of reaches) if (r && !r.over && Math.abs(r.hands) >= CLEAR) (sideForRight(r) ? right : left).push(r.apart);
  return right.length >= 3 && left.length >= 3 && median(left) > median(right) + 0.8 ? 'left' : 'right';
}
/** Are the hands on the side a right-hander hits forehands? They face the camera (facingCamera), also when a turn of the shoulders hides it. */
const sideForRight = (r: Reach) => r.hands < 0;

export function farStroke(r: Reach | null, hand: Hand): StrokeKind {
  if (!r) return 'unknown';
  if (r.over) return 'overhead';
  if (Math.abs(r.hands) < CLEAR) return 'unknown';
  return sideForRight(r) === (hand === 'right') ? 'forehand' : 'backhand';
}
