/**
 * AI Analytics, both players: the second skeleton, one hit at a time. Starts at the person who hit (findHitter.ts) and follows only them, forwards
 * and backwards. Every pose must stand on the far side of the marked court, be as tall as a person is there, be where they can have
 * run to, and wear the same shirt, the same shorts and have the same legs. A pose that fails is thrown away whole: a hole, never a joint of somebody else.
 * Lost for a moment (behind somebody, a crossing): nothing is taken until three pictures in a row are surely them.
 * The skeleton engine is handed in (seededPose.ts in the browser), so this file is pure and unit-tested.
 */
import { applyH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { Kp } from '@/lib/analytics/shots';
import { bodyPx, floorPoint, sideOf, type Rect } from '@/lib/analytics/players/court';
import { apartness, TELLS_ONCE, clothesDiff, clothesOf, ratherSomebodyElse, halvesOf, OTHER_CLOTHES, partsDiff, SAME_CLOTHES, usualClothes, type Clothes, type Picture } from '@/lib/analytics/players/clothes';
import { findHitter, movementAt, ballAtHand, racketAt, swingShares, type BallAt, type Person, type Mover, type RacketSide } from '@/lib/analytics/players/findHitter';
import { alwaysThere, company, moversIn, moversNear, standingNear, withoutStanding, type StillView } from '@/lib/analytics/players/standing';
import { COURT_LENGTH } from '@/lib/analytics/calibration/court';

export interface Box { cx: number; cy: number; side: number }
/** The skeleton inside one square of a picture. `fresh`: do not go on from the last answer, start again. */
export type DetectPose = (pic: Picture, box: Box, fresh: boolean) => Promise<Kp[] | null>;

/** The square around a body, in body heights. */
const BOX = 1.6;
/** Running (body heights a second) and the free play of one look. */
const RUN = 4.5, SLACK = 0.22;
/** Two bodies closer than this (body heights) are one and the same. */
const APART = 0.4;
/** Movement at the hand (0-255 per pixel) of somebody hitting: 47 real hits 8.7-34, the lowest of all a man who stood waiting while a coach fed (6.6). */
const SWINGS = 8;
/** The square is moved this far (body heights) to see whether the body stays. */
const NUDGE = 0.2;
/** Lost for this long: look around, not only straight ahead. */
const LOOK_AROUND_S = 0.12, LOOK_EVERY_S = 0.15;
/** Lost for longer than the first: only every so often (s) is worth a look. */
const GIVE_UP_S = 0.6, RETRY_S = 0.1;
/**
 * Shirt, shorts and legs may each differ this much from what the player wears; `SURE` after they were lost. Measured on 3,101 far poses at 640x360: 99% of
 * the player's own are within 25 / 24 / 37, a line judge in other clothes is 80 / 90 / 35 away. A body put together from two people fails on one part.
 */
const PART: readonly number[] = [36, 38, 52], SURE: readonly number[] = [29, 31, 44];
/** The same for one half of the body, which trembles more; and how much wider than usual (nine of ten pictures) a body may be. */
const HALF_SHIRT = 45, HALF_SHORTS = 50, WIDE = 1.5;
/** Lost longer than this: `SURE` counts, and so many pictures in a row must be them before the first is taken. */
const LOST_S = 0.15, IN_A_ROW = 3, AWAY = 0.9;
/** Nobody found at the hit itself (a lunge, a blur): the pictures just before and after it are tried (s). */
/** Share of the biggest swing in the picture below which somebody did not hit. */
const IDLE = 0.15;
/** From the place of the hit (body heights): nobody further away is started on. */
const ZONE = 1.5;
const START_AT = [0, -0.1, 0.1, -0.2, 0.2, -0.33, 0.33];

const k = (p: readonly Kp[], n: string) => p.find((q) => q.name === n) ?? null;
const hipOf = (p: readonly Kp[]): Pt | null => { const a = k(p, 'left_hip'), b = k(p, 'right_hip'); return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null; };

const across = (p: readonly Kp[], n: string) => Math.abs((k(p, `left_${n}`)?.x ?? 0) - (k(p, `right_${n}`)?.x ?? 0));

export type Refused = 'no body' | 'wrong side' | 'wrong size' | 'too far' | 'other clothes' | 'the near player' | 'stands still';
export interface Look { ok: boolean; why?: Refused; hip?: Pt; feet?: Pt; body?: number; clothes?: Clothes | null }

/** Do two people wear the same, part by part? */
export const sameParts = (a: Clothes, b: Clothes, sure = false): boolean => partsDiff(a, b).every((d, i) => d <= (sure ? SURE : PART)[i]);

/** Two people in one skeleton: its left and its right half wear quite different things. */
function twoInOne(pic: Picture, pose: readonly Kp[]): boolean {
  const [a, b] = halvesOf(pic, pose);
  if (!a || !b) return false;
  const d = partsDiff(a, b);
  return d[0] > 55 || d[1] > 65;
}

/** Is this pose the far player? `sure`: they were lost, so the clothes must fit well; `view`: who stands still there. `last`: where they were and how long ago; `wear`: their clothes, when known; `near`: the near player's body in this picture. */
export function isFarPlayer(cal: Calibration, pic: Picture, pose: readonly Kp[] | null, last: { hip: Pt; dt: number } | null, wear: Clothes | null, near: Rect | null = null, view: StillView | null = null, sure = false): Look {
  const hip = pose && hipOf(pose), feet = floorPoint(pose, 0.1);
  if (!pose || !hip || !feet) return { ok: false, why: 'no body' };
  const core = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip'].map((n) => k(pose, n)?.score ?? 0);
  if (core.reduce((a, b) => a + b, 0) / 4 < 0.5) return { ok: false, why: 'no body' };
  // In a small picture one line is half a metre or more: a foot read a little high must not put somebody who stands far back off the court.
  const guess = Math.max(2, 0.18 * Math.abs(feet.y - hip.y));
  if (sideOf(applyH(cal.toCourt, feet)) !== 'far' && sideOf(applyH(cal.toCourt, { x: feet.x, y: feet.y + guess })) !== 'far') return { ok: false, why: 'wrong side' };
  const tall = bodyPx(cal, feet), sh = ((k(pose, 'left_shoulder')?.y ?? 0) + (k(pose, 'right_shoulder')?.y ?? 0)) / 2;
  if (!tall) return { ok: false, why: 'wrong side' };
  // Twice as wide as anybody: two people in one skeleton. (99.9% of 5,000 far poses: under 0.34 and 0.21.)
  if (across(pose, 'shoulder') > 0.42 * tall || across(pose, 'hip') > 0.28 * tall) return { ok: false, why: 'wrong size' };
  // Shoulders to the lowest foot: 0.82 of a body standing, down to half of that in a low stretch.
  const has = (feet.y - sh) / tall;
  if (has < 0.4 || has > 1.12 || hip.y >= feet.y - 0.1 * tall || hip.y <= sh) return { ok: false, why: 'wrong size' };
  const clothes = clothesOf(pic, pose), differ = wear && clothes ? clothesDiff(wear, clothes) : null;
  if (last && Math.hypot(hip.x - last.hip.x, 0.7 * (hip.y - last.hip.y)) > (SLACK + RUN * last.dt) * tall) return { ok: false, why: 'too far' };
  if (differ !== null && (differ > OTHER_CLOTHES || !sameParts(wear!, clothes!, sure))) return { ok: false, why: 'other clothes' };
  if (view && alwaysThere(pic, view, hip, tall)) return { ok: false, why: 'stands still' };
  // In front of or behind the near player only the clothes can tell.
  if (near && hip.x > near.x && hip.x < near.x + near.w && hip.y > near.y && hip.y < near.y + near.h && (differ === null || differ > SAME_CLOTHES)) return { ok: false, why: 'the near player' };
  return { ok: true, hip, feet, body: tall, clothes };
}

export interface FollowInput {
  cal: Calibration;
  /** Pictures in time order around one hit, and which of them is the hit. */
  pics: readonly Picture[];
  at: number;
  detect: DetectPose;
  /** The far player's clothes, once known from other hits. */
  wear?: Clothes | null;
  /** The near player's body box at a time. */
  near?: (t: number) => Rect | null;
  /** What other people in this rally wear, when known: who fits one of them better is not the player. */
  rivals?: readonly Clothes[];
  /** Where the ball was seen (video px), when it was. */
  ball?: readonly BallAt[];
  /** Who stands still on the far side: they are painted over before the engine looks (standing.ts). */
  view?: StillView | null;
  signal?: AbortSignal;
}
export interface Sight { /** Somebody else moved right beside them. */ company?: boolean; clothes: Clothes | null; halves: Clothes[]; shoulders: number; hips: number }
export interface FollowResult {
  /** One per picture; null = not seen (hidden, out of the picture, or not sure). */
  poses: Array<Kp[] | null>;
  mover: Mover | null;
  /** What moved beside their body at the hit (besideBody): a racket, or nothing. Null = not seen then. */
  racket: number | null;
  /** On which side of the body, and above the head. */
  racketSide?: RacketSide | null;
  /** Per picture: what the body wore, whole and in halves, and how wide it was (body heights): for a last look once the player is known (onlyThem). */
  sight?: Array<Sight | null>;
  /** The ball was seen at their hand: on this side of the body (-1 = the picture's left). Null = not seen there. */
  ballSide?: -1 | 0 | 1 | null;
  /** Everybody found at the hit, the followed one first: clothes and share of the racket's movement. */
  people?: Array<{ clothes: Clothes | null; swing: number; /** The ball was at their hand. */ ball?: boolean }>;
  /** What the followed person wears (middle value of all pictures). */
  clothes: Clothes | null;
  /** Pictures after a loss from which they came back more than a body away: only worth something when the neighbouring part says the same. */
  doubt: boolean[];
  refused: Partial<Record<Refused, number>>;
  looks: number;
}

export async function followFarPlayer(o: FollowInput): Promise<FollowResult> {
  const { cal, pics, at } = o, n = pics.length, view = o.view ?? null;
  let held: { i: number; pic: Picture } | null = null;
  const clean = (i: number): Picture => { if (!view?.people.length) return pics[i]; if (held?.i !== i) held = { i, pic: withoutStanding(pics[i], view) }; return held.pic; };
  const poses: Array<Kp[] | null> = pics.map(() => null), refused: FollowResult['refused'] = {}, doubt = pics.map(() => false), sight: Array<Sight | null> = pics.map(() => null);
  const note = (i: number, f: { pose: Kp[]; hip: Pt; body: number; clothes: Clothes | null; pic: Picture }) => { sight[i] = { company: !!view && company(pics[i], view, f.hip, f.body), clothes: f.clothes, halves: halvesOf(f.pic, f.pose), shoulders: across(f.pose, 'shoulder') / f.body, hips: across(f.pose, 'hip') / f.body }; };
  let looks = 0;
  let found: NonNullable<FollowResult['people']> = [], rivals: Clothes[] = [...(o.rivals ?? [])];
  let beside: Array<{ x: number; y: number; body: number }> = [];
  const out = (mover: Mover | null, clothes: Clothes | null): FollowResult => ({ poses, mover, racket: null, racketSide: null, sight, people: found, clothes, doubt, refused, looks });
  if (at < 0 || at >= n) return out(null, null);
  const line = applyH(cal.toImage, { x: 4.115, y: COURT_LENGTH }), body = line && bodyPx(cal, line);
  if (!line || !body) return out(null, null);
  const nearAt = (t: number) => o.near?.(t) ?? null;
  const closest = (t: number) => { let b = 0; for (let i = 1; i < n; i++) if (Math.abs(pics[i].t - t) < Math.abs(pics[b].t - t)) b = i; return b; };
  const before = clean(closest(pics[at].t - 0.1)), after = clean(closest(pics[at].t + 0.1)), now = clean(at);
  const mover = findHitter(before, now, after, body, nearAt(pics[at].t));
  if (!mover) return out(null, null);
  const look = async (i: number, box: Box, fresh: boolean, last: { hip: Pt; dt: number } | null, wear: Clothes | null, sure = false) => {
    // Everybody painted over first. Right in front of somebody standing there the paint can take a part of the player with it: then the picture as filmed.
    for (const own of view && wear && standingNear(view, { x: box.cx, y: box.cy }) ? [false, true] : [false]) {
      looks++;
      const pic = own ? pics[i] : clean(i), pose = await o.detect(pic, box, fresh || own), r = isFarPlayer(cal, pic, pose, last, wear, nearAt(pic.t), view, sure || own);
      if (r.ok && wear && r.clothes && ratherSomebodyElse(r.clothes, wear, rivals)) { refused['other clothes'] = (refused['other clothes'] ?? 0) + 1; continue; }
      if (r.ok) return { pose: pose!, hip: r.hip!, body: r.body!, clothes: r.clothes ?? null, pic };
      refused[r.why!] = (refused[r.why!] ?? 0) + 1;
    }
    return null;
  };

  // The person at the movement. How deep in the court is not known yet: behind the baseline first, then further in, up to the net.
  // Two people can stand within a step of it. When the hand of the one in the middle does not move, the others there are looked at too.
  type Found = NonNullable<Awaited<ReturnType<typeof look>>>;
  const swinging = (f: Found): number => Math.max(...['left', 'right'].map((s) => {
    const w = k(f.pose, `${s}_wrist`); if (!w) return 0;
    const out = Math.hypot(w.x - f.hip.x, 0.5 * (w.y - f.hip.y)) / f.body;
    return movementAt(before, now, after, { x: w.x + 0.4 * (w.x - f.hip.x), y: w.y }, 0.15 * f.body) * Math.min(1, out / 0.4);
  }));
  /**
   * A body stays where it is when the square is moved a little; a skewed answer moves along with the square. Moved to both sides until they agree.
   */
  let from = at;
  const settle = async (f: Found): Promise<Found> => {
    let cur = f;
    for (let round = 0; round < 3; round++) {
      let other: Found | null = null, far = -1, agree = 0;
      for (const s of [1, -1]) {
        const cx = cur.hip.x + s * NUDGE * cur.body, q = await look(from, { cx, cy: cur.hip.y, side: BOX * cur.body }, true, { hip: cur.hip, dt: 0.1 }, o.wear ?? null);
        if (!q) continue;
        if (Math.abs(q.hip.x - cur.hip.x) < 0.5 * NUDGE * cur.body) agree++;
        else if (Math.abs(q.hip.x - cx) > far) { far = Math.abs(q.hip.x - cx); other = q; }
      }
      if (agree > 0 || !other) return cur;
      cur = (await look(from, { cx: other.hip.x, cy: other.hip.y, side: BOX * other.body }, true, { hip: other.hip, dt: 0 }, o.wear ?? null)) ?? other;
    }
    return cur;
  };
  let first: Found | null = null, zone: { x: number; body: number } | null = null;
  const far = (f: Found) => !!zone && Math.abs(f.hip.x - zone.x) > ZONE * zone.body;
  for (const s0 of START_AT) {
    if (first) break;
    from = closest(pics[at].t + s0);
    if (s0 !== 0 && (from === at || Math.abs(pics[from].t - pics[at].t - s0) > 0.05)) continue;
    // Everybody who moves, each looked at on their own: two people can stand within a step of the ball, and the engine takes whichever body it likes.
    if (view) {
      const person = (f: Found): Person => { const s = ['left', 'right'].map((n) => k(f.pose, `${n}_shoulder`)); return { x: (2 * f.hip.x + (s[0]?.x ?? f.hip.x) + (s[1]?.x ?? f.hip.x)) / 4, y: f.hip.y, body: f.body, hands: ['left', 'right'].flatMap((n) => { const w = k(f.pose, `${n}_wrist`); return w ? [w] : []; }) }; };
      const crowd: Found[] = [];
      const movers = moversIn(clean(from), view, body, nearAt(pics[from].t));
      // Where the ball is at the hit there is a player within an arm and a racket of it, also when somebody beside them moves more.
      for (const q of from === at ? (o.ball ?? []).filter((q) => Math.abs(q.t - pics[at].t) <= 0.07).slice(0, 2) : []) {
        const m = movers.filter((z) => Math.abs(z.x - q.x) < 1.6 * body && q.y > z.feet - 1.5 * body && q.y < z.feet + 0.2 * body)[0];
        if (m) for (const s of [-0.55, 0.55]) if (movers.every((z) => Math.abs(z.x - q.x - s * body) > 0.2 * body)) movers.push({ x: q.x + s * body, feet: m.feet });
      }
      for (const m of movers) {
        const b = bodyPx(cal, { x: m.x, y: m.feet }) ?? body;
        for (const dx of [0, 0.15, -0.15]) {
          const hip = { x: m.x + dx * b, y: m.feet - 0.5 * b }, a = await look(from, { cx: hip.x, cy: hip.y, side: BOX * b }, true, { hip, dt: 0.04 }, null), c = a && (await look(from, { cx: a.hip.x, cy: a.hip.y, side: BOX * a.body }, true, { hip: a.hip, dt: 0 }, null));
          if (c && twoInOne(clean(from), c.pose)) continue;
          if (c && !crowd.some((q) => Math.hypot(q.hip.x - c.hip.x, q.hip.y - c.hip.y) < APART * c.body)) { crowd.push(c); break; }
        }
        if (o.signal?.aborted) return out(mover, null);
      }
      if (crowd.length > 1 || (crowd.length === 1 && from === at && ballAtHand(o.ball ?? [], pics[at].t, [person(crowd[0])]))) {
        const folk = crowd.map(person), swing = swingShares(clean(closest(pics[from].t - 0.1)), clean(from), clean(closest(pics[from].t + 0.1)), folk, nearAt(pics[from].t));
        const hitBy = from === at ? ballAtHand(o.ball ?? [], pics[at].t, folk) : null;
        if (hitBy) swing[hitBy.who] += 3 * (swing.reduce((a, v) => a + v, 0) + 1);
        const known = rivals, wear0 = o.wear ?? null, mine = crowd.map((f) => !far(f) && (!wear0 || !f.clothes || (sameParts(wear0, f.clothes) && !ratherSomebodyElse(f.clothes, wear0, known))));
        let best = -1;
        crowd.forEach((_, i) => { if (mine[i] && (best < 0 || swing[i] > swing[best])) best = i; });
        // The right clothes, but next to nothing of the racket's movement: a bystander in the player's colours, and the player hidden or not found. Rather nobody.
        if (best < 0 || swing[best] < IDLE * Math.max(...swing)) {
          const top = folk[swing.indexOf(Math.max(...swing))]; // the hit was here: a moment before or after it nobody far from this place is them either
          if (from === at) zone = { x: top.x, body: top.body };
          continue;
        }
        first = crowd[best];
        const order = [best, ...crowd.map((_, i) => i).filter((i) => i !== best)];
        found = order.map((i) => ({ clothes: crowd[i].clothes, swing: swing[i], ball: hitBy?.who === i }));
        beside = order.slice(1).map((i) => person(crowd[i]));
        if (first.clothes) rivals = [...rivals, ...order.slice(1).flatMap((i) => (crowd[i].clothes && apartness(crowd[i].clothes!, wear0 ?? first!.clothes!) >= TELLS_ONCE ? [crowd[i].clothes!] : []))];
        break;
      }
    }
    for (const y of [COURT_LENGTH + 1, COURT_LENGTH - 2.5, COURT_LENGTH - 7, COURT_LENGTH / 2 + 2]) {
      const f = applyH(cal.toImage, { x: 4.115, y }), b = f && bodyPx(cal, f);
      if (!f || !b || o.signal?.aborted) break;
      const people: Found[] = [];
      for (const dx of [0, 0.35, -0.35, 0.7, -0.7]) {
        if (dx !== 0 && people.length && (swinging(people[0]) >= SWINGS || Math.abs(dx) > 0.5)) break; // the one in the middle swings: right 48 of 48, nobody else is looked for
        const hip = { x: mover.x + dx * b, y: f.y - 0.5 * b };
        const a = await look(from, { cx: hip.x, cy: hip.y, side: BOX * b }, true, { hip, dt: 0.1 + Math.abs(s0) }, o.wear ?? null, s0 !== 0);
        // Looked at again with the body in the middle of the square: the first look was only a guess of the place, and beside the middle the same man can come back askew.
        const c = a && ((await look(from, { cx: a.hip.x, cy: a.hip.y, side: BOX * a.body }, dx !== 0, { hip: a.hip, dt: 0 }, o.wear ?? null)) ?? (dx === 0 ? a : null));
        if (c && !people.some((q) => Math.hypot(q.hip.x - c.hip.x, q.hip.y - c.hip.y) < APART * b)) people.push(c);
      }
      if (people.length) {
        // Somebody else only when their hand moves clearly more.
        const s = people.map(swinging);
        first = await settle(people[s.reduce((m, v, i) => (v > 1.5 * s[m] ? i : m), 0)]);
        if (far(first)) first = null;
        break;
      }
    }
  }
  if (!first) return out(mover, null);
  poses[from] = first.pose; note(from, first);
  if (!found.length) found = [{ clothes: first.clothes, swing: 1 }];
  let wear = o.wear ?? first.clothes;
  const worn: Clothes[] = first.clothes ? [first.clothes] : [];

  for (const step of [1, -1]) {
    let hip = first.hip, tall = first.body, seenAt = pics[from].t, v = { x: 0, y: 0 }, lookedAround = -Infinity, triedAt = -Infinity, fresh = true;
    // Found again after a loss, not yet sure: kept here until there are enough in a row, with where they were surely seen last.
    let maybe: Array<{ i: number; f: Found }> = [], safe = { hip, tall, seenAt }, far = false;
    if (step === -1) { await o.detect(pics[from], { cx: hip.x, cy: hip.y, side: BOX * tall }, true); fresh = false; }
    for (let i = from + step; i >= 0 && i < n; i += step) {
      if (o.signal?.aborted) return out(mover, usualClothes(worn));
      if (i % 8 === 0) await new Promise((r) => setTimeout(r, 0));
      const lost = Math.abs(pics[i].t - safe.seenAt);
      if (!maybe.length && lost > GIVE_UP_S && Math.abs(pics[i].t - triedAt) < RETRY_S - 0.004) continue;
      triedAt = pics[i].t;
      const sure = maybe.length > 0 || lost > LOST_S;
      const seek = async (): Promise<Found | null> => {
        const dt = Math.abs(pics[i].t - seenAt), go = Math.min(dt, 0.15), where = { x: hip.x + v.x * go, y: hip.y + v.y * go };
        let f = await look(i, { cx: where.x, cy: where.y, side: BOX * tall }, fresh, { hip, dt }, wear, sure);
        if (!f && !fresh) f = await look(i, { cx: where.x, cy: where.y, side: BOX * tall }, true, { hip, dt }, wear, sure);
        // Lost: first where something moves (what differs from the still view), then at every step around.
        if (!f && view) for (const x of moversNear(clean(i), view, hip, (SLACK + RUN * Math.min(dt, 0.6)) * tall, tall)) {
          if (Math.abs(x - where.x) > 0.08 * tall) f = await look(i, { cx: x, cy: hip.y, side: BOX * tall }, true, { hip, dt }, wear, sure);
          if (f) break;
        }
        if (!f && dt >= LOOK_AROUND_S && Math.abs(pics[i].t - lookedAround) >= LOOK_EVERY_S) {
          lookedAround = pics[i].t;
          const reach = Math.min(3, SLACK + RUN * dt);
          for (let d = 0.6; d <= reach && !f; d += 0.6) for (const s of [1, -1]) {
            f = await look(i, { cx: hip.x + s * d * tall, cy: hip.y, side: BOX * tall }, true, { hip, dt }, wear, sure);
            if (f) break;
          }
        }
        return f;
      };
      let found = await seek();
      if (!found && maybe.length) { // it was not them after all: back to where they were surely seen
        maybe = []; ({ hip, tall, seenAt } = safe); v = { x: 0, y: 0 }; fresh = true;
        found = await seek();
      }
      fresh = !found;
      if (!found) continue;
      const dt = Math.abs(pics[i].t - seenAt), m = Math.max(dt, 1e-3);
      v = dt > 0.2 ? { x: 0, y: 0 } : { x: 0.5 * v.x + 0.5 * (found.hip.x - hip.x) / m, y: 0.5 * v.y + 0.5 * (found.hip.y - hip.y) / m };
      hip = found.hip; tall = found.body; seenAt = pics[i].t;
      if (sure) maybe.push({ i, f: found });
      if (sure && maybe.length < IN_A_ROW) continue;
      if (sure && Math.hypot(maybe[0].f.hip.x - safe.hip.x, maybe[0].f.hip.y - safe.hip.y) > AWAY * tall) far = true;
      for (const q of sure ? maybe : [{ i, f: found }]) {
        poses[q.i] = q.f.pose; note(q.i, q.f); doubt[q.i] = far;
        if (q.f.clothes) worn.push(q.f.clothes);
      }
      maybe = []; safe = { hip, tall, seenAt };
      // Known from one picture only so far: from here on the middle of the first ones.
      if (!o.wear && worn.length === 9) wear = usualClothes(worn);
    }
  }
  let racket: number | null = null, racketSide: RacketSide | null = null;
  for (const s of [-0.06, 0, 0.06]) {
    const i = closest(pics[at].t + s), k0 = poses[i] ?? poses[Math.max(0, i - 1)] ?? poses[Math.min(n - 1, i + 1)], hip = k0 && hipOf(k0), ls = k0 && k(k0, 'left_shoulder'), rs = k0 && k(k0, 'right_shoulder'), feet = floorPoint(k0 ?? null, 0.1), tall = feet && bodyPx(cal, feet);
    if (!hip || !ls || !rs || !tall) continue;
    const a = clean(closest(pics[i].t - 0.1)), b = clean(i), c = clean(closest(pics[i].t + 0.1));
    const m = racketAt(a, b, c, { x: (2 * hip.x + ls.x + rs.x) / 4, y: hip.y }, tall, nearAt(pics[i].t), beside);
    if (m && m.left + m.right >= (racket ?? 0)) { racket = m.left + m.right; racketSide = m; }
  }
  const own = poses[at], seen = own && isFarPlayer(cal, pics[at], own, null, null), ls = own && k(own, 'left_shoulder'), rs = own && k(own, 'right_shoulder');
  const ball = own && seen?.ok && ls && rs ? ballAtHand(o.ball ?? [], pics[at].t, [{ x: (2 * seen.hip!.x + ls.x + rs.x) / 4, y: seen.hip!.y, body: seen.body!, hands: ['left', 'right'].flatMap((q) => { const w = k(own, `${q}_wrist`); return w ? [w] : []; }) }]) : null;
  return { ...out(mover, usualClothes(worn)), racket, racketSide, ballSide: ball ? ball.side : null };
}

/** The upper end of how wide the player's own body is (9 of 10 pictures), body heights. */
export function usualWidth(all: ReadonlyArray<Sight | null>): { shoulders: number; hips: number } | null {
  const s = all.filter((q): q is Sight => !!q);
  if (s.length < 20) return null;
  const top = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(0.9 * a.length)];
  return { shoulders: top(s.map((q) => q.shoulders)), hips: top(s.map((q) => q.hips)) };
}
/**
 * The last look, once it is known what the player wears and how wide they are: is this body them, and only them? When the clothes say no, nothing is drawn,
 * whatever moved there. One half in another shirt, or a body much too wide with one half in other shorts, is put together from two people.
 */
export function onlyThem(q: Sight, wear: Clothes, width: { shoulders: number; hips: number } | null): boolean {
  if (!q.clothes || !sameParts(wear, q.clothes)) return false;
  const wide = Math.max(width ? q.shoulders / Math.max(0.2, width.shoulders) : 0, width ? q.hips / Math.max(0.13, width.hips) : 0);
  if (wide > WIDE) return false;
  return q.halves.every((h) => { const d = partsDiff(wear, h); return d[0] <= HALF_SHIRT && (wide < 1.15 || d[1] <= HALF_SHORTS); });
}
