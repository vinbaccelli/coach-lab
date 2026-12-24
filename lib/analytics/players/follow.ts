/**
 * AI Analytics, both players: the second skeleton, one hit at a time. Starts at the person who hit (findHitter.ts) and follows only them, forwards
 * and backwards. Every pose must stand on the far side of the marked court, be as tall as a person is there, be where they can have
 * run to, and wear the same clothes. A pose that fails is thrown away whole: a hole, never a joint of somebody else.
 * The skeleton engine is handed in (seededPose.ts in the browser), so this file is pure and unit-tested.
 */
import { applyH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { Kp } from '@/lib/analytics/shots';
import { bodyPx, floorPoint, sideOf, type Rect } from '@/lib/analytics/players/court';
import { clothesDiff, clothesOf, OTHER_CLOTHES, SAME_CLOTHES, usualClothes, type Clothes, type Picture } from '@/lib/analytics/players/clothes';
import { findHitter, movementAt, type Mover } from '@/lib/analytics/players/findHitter';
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

const k = (p: readonly Kp[], n: string) => p.find((q) => q.name === n) ?? null;
const hipOf = (p: readonly Kp[]): Pt | null => { const a = k(p, 'left_hip'), b = k(p, 'right_hip'); return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null; };

export type Refused = 'no body' | 'wrong side' | 'wrong size' | 'too far' | 'other clothes' | 'the near player';
export interface Look { ok: boolean; why?: Refused; hip?: Pt; body?: number; clothes?: Clothes | null }

/** Is this pose the far player? `last`: where they were and how long ago; `wear`: their clothes, when known; `near`: the near player's body in this picture. */
export function isFarPlayer(cal: Calibration, pic: Picture, pose: readonly Kp[] | null, last: { hip: Pt; dt: number } | null, wear: Clothes | null, near: Rect | null = null): Look {
  const hip = pose && hipOf(pose), feet = floorPoint(pose, 0.1);
  if (!pose || !hip || !feet) return { ok: false, why: 'no body' };
  const core = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip'].map((n) => k(pose, n)?.score ?? 0);
  if (core.reduce((a, b) => a + b, 0) / 4 < 0.5) return { ok: false, why: 'no body' };
  if (sideOf(applyH(cal.toCourt, feet)) !== 'far') return { ok: false, why: 'wrong side' };
  const tall = bodyPx(cal, feet), sh = ((k(pose, 'left_shoulder')?.y ?? 0) + (k(pose, 'right_shoulder')?.y ?? 0)) / 2;
  if (!tall) return { ok: false, why: 'wrong side' };
  // Shoulders to the lowest foot: 0.82 of a body standing, down to half of that in a low stretch.
  const has = (feet.y - sh) / tall;
  if (has < 0.4 || has > 1.12 || hip.y >= feet.y - 0.1 * tall || hip.y <= sh) return { ok: false, why: 'wrong size' };
  const clothes = clothesOf(pic, pose), differ = wear && clothes ? clothesDiff(wear, clothes) : null;
  if (last && Math.hypot(hip.x - last.hip.x, 0.7 * (hip.y - last.hip.y)) > (SLACK + RUN * last.dt) * tall) return { ok: false, why: 'too far' };
  if (differ !== null && differ > OTHER_CLOTHES) return { ok: false, why: 'other clothes' };
  // In front of or behind the near player only the clothes can tell.
  if (near && hip.x > near.x && hip.x < near.x + near.w && hip.y > near.y && hip.y < near.y + near.h && (differ === null || differ > SAME_CLOTHES)) return { ok: false, why: 'the near player' };
  return { ok: true, hip, body: tall, clothes };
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
  signal?: AbortSignal;
}
export interface FollowResult {
  /** One per picture; null = not seen (hidden, out of the picture, or not sure). */
  poses: Array<Kp[] | null>;
  mover: Mover | null;
  /** What the followed person wears (middle value of all pictures). */
  clothes: Clothes | null;
  refused: Partial<Record<Refused, number>>;
  looks: number;
}

export async function followFarPlayer(o: FollowInput): Promise<FollowResult> {
  const { cal, pics, at } = o, n = pics.length;
  const poses: Array<Kp[] | null> = pics.map(() => null), refused: FollowResult['refused'] = {};
  let looks = 0;
  const out = (mover: Mover | null, clothes: Clothes | null): FollowResult => ({ poses, mover, clothes, refused, looks });
  if (at < 0 || at >= n) return out(null, null);
  const line = applyH(cal.toImage, { x: 4.115, y: COURT_LENGTH }), body = line && bodyPx(cal, line);
  if (!line || !body) return out(null, null);
  const nearAt = (t: number) => o.near?.(t) ?? null;
  const closest = (t: number) => { let b = 0; for (let i = 1; i < n; i++) if (Math.abs(pics[i].t - t) < Math.abs(pics[b].t - t)) b = i; return b; };
  const before = pics[closest(pics[at].t - 0.1)], after = pics[closest(pics[at].t + 0.1)];
  const mover = findHitter(before, pics[at], after, body, nearAt(pics[at].t));
  if (!mover) return out(null, null);
  const look = async (i: number, box: Box, fresh: boolean, last: { hip: Pt; dt: number } | null, wear: Clothes | null) => {
    looks++;
    const pose = await o.detect(pics[i], box, fresh), r = isFarPlayer(cal, pics[i], pose, last, wear, nearAt(pics[i].t));
    if (!r.ok) refused[r.why!] = (refused[r.why!] ?? 0) + 1;
    return r.ok ? { pose: pose!, hip: r.hip!, body: r.body!, clothes: r.clothes ?? null } : null;
  };

  // The person at the movement. How deep in the court is not known yet: behind the baseline first, then further in, up to the net.
  // Two people can stand within a step of it. When the hand of the one in the middle does not move, the others there are looked at too.
  type Found = NonNullable<Awaited<ReturnType<typeof look>>>;
  const swinging = (f: Found): number => Math.max(...['left', 'right'].map((s) => {
    const w = k(f.pose, `${s}_wrist`); if (!w) return 0;
    const out = Math.hypot(w.x - f.hip.x, 0.5 * (w.y - f.hip.y)) / f.body;
    return movementAt(before, pics[at], after, { x: w.x + 0.4 * (w.x - f.hip.x), y: w.y }, 0.15 * f.body) * Math.min(1, out / 0.4);
  }));
  /**
   * A body stays where it is when the square is moved a little; a skewed answer moves along with the square. Moved to both sides until they agree.
   */
  const settle = async (f: Found): Promise<Found> => {
    let cur = f;
    for (let round = 0; round < 3; round++) {
      let other: Found | null = null, far = -1, agree = 0;
      for (const s of [1, -1]) {
        const cx = cur.hip.x + s * NUDGE * cur.body, q = await look(at, { cx, cy: cur.hip.y, side: BOX * cur.body }, true, { hip: cur.hip, dt: 0.1 }, o.wear ?? null);
        if (!q) continue;
        if (Math.abs(q.hip.x - cur.hip.x) < 0.5 * NUDGE * cur.body) agree++;
        else if (Math.abs(q.hip.x - cx) > far) { far = Math.abs(q.hip.x - cx); other = q; }
      }
      if (agree > 0 || !other) return cur;
      cur = (await look(at, { cx: other.hip.x, cy: other.hip.y, side: BOX * other.body }, true, { hip: other.hip, dt: 0 }, o.wear ?? null)) ?? other;
    }
    return cur;
  };
  let first: Found | null = null;
  for (const y of [COURT_LENGTH + 1, COURT_LENGTH - 2.5, COURT_LENGTH - 7, COURT_LENGTH / 2 + 2]) {
    const f = applyH(cal.toImage, { x: 4.115, y }), b = f && bodyPx(cal, f);
    if (!f || !b || o.signal?.aborted) break;
    const people: Found[] = [];
    for (const dx of [0, 0.35, -0.35, 0.7, -0.7]) {
      if (dx !== 0 && people.length && (swinging(people[0]) >= SWINGS || Math.abs(dx) > 0.5)) break; // the one in the middle swings: right 48 of 48, nobody else is looked for
      const hip = { x: mover.x + dx * b, y: f.y - 0.5 * b };
      const a = await look(at, { cx: hip.x, cy: hip.y, side: BOX * b }, true, { hip, dt: 0.1 }, o.wear ?? null);
      // Looked at again with the body in the middle of the square: the first look was only a guess of the place, and beside the middle the same man can come back askew.
      const c = a && ((await look(at, { cx: a.hip.x, cy: a.hip.y, side: BOX * a.body }, dx !== 0, { hip: a.hip, dt: 0 }, o.wear ?? null)) ?? (dx === 0 ? a : null));
      if (c && !people.some((q) => Math.hypot(q.hip.x - c.hip.x, q.hip.y - c.hip.y) < APART * b)) people.push(c);
    }
    if (people.length) {
      // Somebody else only when their hand moves clearly more.
      const s = people.map(swinging);
      first = await settle(people[s.reduce((m, v, i) => (v > 1.5 * s[m] ? i : m), 0)]);
      break;
    }
  }
  if (!first) return out(mover, null);
  poses[at] = first.pose;
  const wear = o.wear ?? first.clothes, worn: Clothes[] = first.clothes ? [first.clothes] : [];

  for (const step of [1, -1]) {
    let hip = first.hip, tall = first.body, seenAt = pics[at].t, v = { x: 0, y: 0 }, lookedAround = -Infinity, fresh = true;
    if (step === -1) { await o.detect(pics[at], { cx: hip.x, cy: hip.y, side: BOX * tall }, true); fresh = false; }
    for (let i = at + step; i >= 0 && i < n; i += step) {
      if (o.signal?.aborted) return out(mover, usualClothes(worn));
      if (i % 8 === 0) await new Promise((r) => setTimeout(r, 0));
      const dt = Math.abs(pics[i].t - seenAt), go = Math.min(dt, 0.15);
      const where = { x: hip.x + v.x * go, y: hip.y + v.y * go };
      let found = await look(i, { cx: where.x, cy: where.y, side: BOX * tall }, fresh, { hip, dt }, wear);
      if (!found && !fresh) found = await look(i, { cx: where.x, cy: where.y, side: BOX * tall }, true, { hip, dt }, wear);
      if (!found && dt >= LOOK_AROUND_S && Math.abs(pics[i].t - lookedAround) >= LOOK_EVERY_S) {
        lookedAround = pics[i].t;
        const reach = Math.min(3, SLACK + RUN * dt);
        for (let d = 0.6; d <= reach && !found; d += 0.6) for (const s of [1, -1]) {
          found = await look(i, { cx: hip.x + s * d * tall, cy: hip.y, side: BOX * tall }, true, { hip, dt }, wear);
          if (found) break;
        }
      }
      fresh = !found;
      if (!found) continue;
      poses[i] = found.pose;
      if (found.clothes) worn.push(found.clothes);
      const m = Math.max(dt, 1e-3);
      v = dt > 0.2 ? { x: 0, y: 0 } : { x: 0.5 * v.x + 0.5 * (found.hip.x - hip.x) / m, y: 0.5 * v.y + 0.5 * (found.hip.y - hip.y) / m };
      hip = found.hip; tall = found.body; seenAt = pics[i].t;
    }
  }
  return out(mover, usualClothes(worn));
}
