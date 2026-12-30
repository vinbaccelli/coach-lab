/**
 * AI Analytics — one height per crossing (2026-12-21). The user: "detect the highest point of the trajectory from one side to
 * the other, so the height shows on every change of direction, near side to far side and far side to near side". It replaces
 * the flight-by-flight heights of 2026-12-19 (bounce to bounce): the ball can be volleyed, and the other player's hit between
 * two bounces is often not seen, so a "flight" from one bounce to the next could span a hit it knew nothing about.
 *
 * A crossing starts at a change of direction (a hit, by either player) and ends at the next one. Its height is the highest
 * point of the ball between the two, from the flights inside it whose two ends are known (lib/analytics/maxHeight.ts
 * apexBetween): the hit to the first bounce (or to the next hit when the ball was volleyed) and the last bounce to the next hit.
 *
 * The changes of direction:
 *  - the shots (the followed player's, from the skeleton) and the contacts the user placed with the Fix bar, near or far;
 *  - a tracker deflection of at least TURN_MIN_ANGLE_DEG away from those (the other player's hit, when the ball is seen
 *    there: in a side view the ball reverses its way across the picture);
 *  - whose hit a contact or deflection is: the followed player's when their skeleton swings then (racket wrist speed), else
 *    the players take turns. Not where it is in the picture: from behind, the near player's body covers the far player;
 *  - hits alternate between the two players, so two hits in a row by the same player mean that the other one's hit in
 *    between was not seen. A crossing starts there, at a time that is not known: the flight time gives it no height, but with
 *    the court marked the 3D fit of the ball seen in it does (lib/analytics/flight3d.ts).
 * Which crossing a bounce belongs to around a hit that was not seen: its side of the net when the court or the net is marked,
 * else its timing (RECEIVER_HIT_MAX_S, FIRST_BOUNCE_MAX_S). A bounce that fits neither is left out rather than given to the wrong
 * crossing.
 * Pure and unit-tested (tests/crossingHeights.test.ts).
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { guessHand, wristSpeeds, type PoseSample } from '@/lib/analytics/shots';
import { applyH, type Pt } from '@/lib/analytics/calibration/court';
import { asFloorCalibration, projectPoint, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { arcAt, fitFlight, G, NET_Y, type PixelObs } from '@/lib/analytics/flight3d';
import { apexBetween, contactHeightM, MAX_PLAUSIBLE_APEX_M, MIN_FLIGHT_S } from '@/lib/analytics/maxHeight';
import type { NetRef } from '@/lib/analytics/netApprox';
import { EMPTY_MANUAL, saidNoBounce, SHOT_REACH_S, type ManualBall } from '@/lib/analytics/manualBall';

export interface CrossingHeight {
  /** Video seconds of the change of direction it starts at; null = the other player's hit, not seen. */
  t0: number | null;
  /** The next change of direction; null = not seen, or the point ended. */
  t1: number | null;
  /** Highest point above the floor (m), and when and where to draw it. */
  apexM: number;
  apex: { t: number; image: Pt };
  /** 'time' = from the flight time (no marks needed); '3d' = from the 3D fit (the court marked). */
  source: 'time' | '3d';
}

/** Contact is this far in time before the flight we fit (real seconds): the racket and the ball are one blob there. */
export const SKIP_AFTER_CONTACT = 0.03;
/** A tracker deflection is a change of direction only when the ball turns at least this much (degrees). */
export const TURN_MIN_ANGLE_DEG = 60;
/** A hit followed by the next hit with no bounce between is a volley only this quickly (real s), or when the user said "No bounce". */
export const VOLLEY_MAX_S = 0.9;
/**
 * A bounce whose side of the net is not known, between two hits of the same player: it is the first crossing's (the other
 * side's) when the player's next hit is at least this long after it (real s). The receiver hits the ball ~0.2-0.8 s after
 * its bounce on their side; after a bounce on the other side the player's next hit is much later (a whole crossing back).
 */
export const RECEIVER_HIT_MAX_S = 1.0;
/**
 * A hit's flight to its first bounce on the other side takes at most this long (real s) when the bounce's side is not known:
 * longer is most likely a bounce after the other player's unseen return (a 1.8 s flight already peaks ~4.5 m up).
 */
export const FIRST_BOUNCE_MAX_S = 1.8;
/** Two changes of direction closer than this (video seconds per slow-motion factor) are the same one. */
const SAME_TURN_S = 0.3;
/** The 3D fit may reach back this far (real s) from the first seen point to the top of the arc. */
const APEX_EXTRAPOLATE_S = 0.35;
/** The label goes where the ball was seen nearest the top when seen this close to it (real s); else at the highest seen point. */
const LABEL_NEAR_S = 0.35;
/** The followed player is swinging when their racket wrist moves at least this fast (torso lengths per real second). */
const SWING_MIN = 3;

/** The ball's seen positions between two times (tracker pieces, the user's path), one per time, in time order. */
export function flightPixels(a: AnalyticsResult, from: number, to: number): PixelObs[] {
  const out: PixelObs[] = [];
  for (const s of a.ball.segments) {
    if (s.end < from || s.start > to) continue;
    for (const p of s.points) {
      if (p.t < from || p.t > to || p.interpolated) continue;
      out.push({ t: p.t, x: p.rawX ?? p.x, y: p.rawY ?? p.y });
    }
  }
  out.sort((p, q) => p.t - q.t);
  // Overlapping pieces can repeat a frame: keep one point per time.
  return out.filter((p, i) => i === 0 || p.t - out[i - 1].t > 1e-4);
}

type Who = 'player' | 'other';
const otherOf = (w: Who): Who => (w === 'player' ? 'other' : 'player');
interface Turn { t: number; who: Who | null; h: number; x: number; y: number }
interface Bounce { t: number; x: number; y: number; manual: boolean; side: Who | null }

/**
 * Is the followed player swinging around video time t (within SAME_TURN_S)? Their racket wrist moving fast is their own hit;
 * the other player's hit happens while they wait. (2026-12-21: the place in the picture cannot tell: from behind, the near
 * player's body covers where the far player stands, measured in Chromium on IMG_6664.)
 */
export function playerSwings(poses: readonly PoseSample[], speeds: ReadonlyArray<number | null>, t: number, slow = 1): boolean {
  for (let i = 0; i < poses.length; i++) {
    if (Math.abs(poses[i].t - t) > SAME_TURN_S * slow) continue;
    const v = speeds[i];
    if (v !== null && v !== undefined && v * slow >= SWING_MIN) return true;
  }
  return false;
}

export interface CrossingOptions {
  /** The camera from the court marks (sides of the net, and the 3D fit when it has P). */
  cal?: CameraCalibration | null;
  /** The net's centre (two taps): the side of the net from the picture (a camera behind a baseline). */
  net?: NetRef | null;
  manual?: ManualBall;
}

/** One height per crossing, in time order (see the top of this file). `slow` = how many times slower than real life. */
export function crossingHeights(a: AnalyticsResult, slow = 1, opts: CrossingOptions = {}): CrossingHeight[] {
  const k = slow > 0 ? slow : 1;
  const manual = opts.manual ?? EMPTY_MANUAL;
  const floor = opts.cal ? asFloorCalibration(opts.cal) : null;
  const P = opts.cal?.P ?? null;

  // ── The changes of direction we know ──
  const userShot = (t: number) => (manual.shots ?? []).some((q) => Math.abs(q.t - t) < 1e-6);
  const speeds = a.poses.length ? wristSpeeds(a.poses as PoseSample[], guessHand(a.poses as PoseSample[])) : [];
  const whoAt = (t: number): Who | null => (playerSwings(a.poses, speeds, t, k) ? 'player' : null);
  const known: Turn[] = a.shots.filter((s) => s.n).map((s) => {
    // The skeleton's own shots are the followed player's. A contact the user placed can be either player's.
    const who = userShot(s.t) ? whoAt(s.t) : 'player';
    // The contact height is read from the followed player's body: the other player's is a typical 1 m.
    return { t: s.t, who, h: who === 'player' ? contactHeightM(s.contactHeight) : contactHeightM(null), x: s.contact.x, y: s.contact.y };
  });
  for (const e of a.ball.events) {
    if (e.kind !== 'deflection' || e.angleDeg < TURN_MIN_ANGLE_DEG) continue;
    if (known.some((q) => Math.abs(q.t - e.t) <= SAME_TURN_S * k)) continue;
    if ((manual.noShots ?? []).some((q) => Math.abs(q.t - e.t) <= SHOT_REACH_S * k)) continue; // "No contact here"
    known.push({ t: e.t, who: whoAt(e.t), h: contactHeightM(null), x: e.x, y: e.y });
  }
  known.sort((p, q) => p.t - q.t);
  // Whose hit it is, when the skeleton could not tell: the players take turns.
  const firstWho = known.findIndex((q) => q.who !== null);
  for (let i = 0; i < known.length; i++) {
    if (known[i].who !== null) continue;
    if (i > 0) known[i].who = otherOf(known[i - 1].who!);
    else if (firstWho > 0) known[i].who = (firstWho % 2 === 0 ? known[firstWho].who : otherOf(known[firstWho].who!));
    else known[i].who = 'player';
  }
  const turns = known as Array<Turn & { who: Who }>;

  // ── The bounces, and their side of the net when it can be known ──
  // The followed player's side: their feet on the court, else the near side (a camera behind the baseline).
  const feet = a.shots.find((s) => s.n && s.feet)?.feet ?? null;
  const playerNear = feet && floor ? (applyH(floor.toCourt, feet)?.y ?? 0) < NET_Y : feet && opts.net ? feet.y > opts.net.baseY : true;
  const sideOf = (b: Pt): Who | null => {
    let near: boolean | null = null;
    if (floor) { const c = applyH(floor.toCourt, b); if (c) near = c.y < NET_Y; }
    else if (opts.net) near = b.y > opts.net.baseY;
    return near === null ? null : near === playerNear ? 'player' : 'other';
  };
  const bounces: Bounce[] = a.ball.events.filter((e) => e.kind === 'bounce').sort((p, q) => p.t - q.t)
    .map((e) => ({ t: e.t, x: e.x, y: e.y, manual: !!e.manual, side: sideOf(e) }));
  const inside = (lo: number, hi: number) => bounces.filter((b) => b.t > lo && b.t < hi);

  // ── The crossings ──
  const out: CrossingHeight[] = [];
  const crossing = (start: Turn | null, end: (Turn & { who: Who }) | null, bs0: Bounce[], from: number, to: number) => {
    // What the user tapped wins over the tracker in the same crossing.
    const bs = bs0.some((b) => b.manual) ? bs0.filter((b) => b.manual) : bs0;
    // The user said this shot has no bounce: a volley, or the bounce is not in the video.
    const noBounce = !!start && saidNoBounce(manual, start.t, k);
    const flights = noBounce ? [] : bs;
    let c = start ? byTime(a, k, start, end, flights, noBounce) : P ? by3d(a, k, P, flights[0]?.t ?? end?.t ?? null, flights.length > 0, from, to, end?.who ?? null, playerNear) : null;
    // A known hit whose bounce was not seen (from behind: the far bounce, 2026-12-22 "many heights not detected between the two
    // players' strokes"): with the court marked, the 3D fit of the ball seen right after the hit.
    if (!c && start && P) c = by3dAfter(a, k, P, start, Math.min(flights[0]?.t ?? Infinity, end?.t ?? Infinity, start.t + 2.6 * k), playerNear);
    if (c) out.push(c);
  };
  if (!turns.length) return out;
  // Before the first hit we know: the end of a crossing whose start was not seen (only the 3D fit can tell its height).
  {
    const B = turns[0];
    const bs = inside(-Infinity, B.t).filter((b) => b.side === B.who || (b.side === null && (B.t - b.t) / k < RECEIVER_HIT_MAX_S));
    if (bs.length) crossing(null, B, bs.slice(-1), bs[bs.length - 1].t - 2.6 * k, B.t);
  }
  for (let i = 0; i < turns.length; i++) {
    const A = turns[i], B = turns[i + 1] ?? null;
    const lo = A.t + SKIP_AFTER_CONTACT * k;
    // A "bounce" right after a hit is the racket (the ball turning on the strings), not a bounce on the other side: no shot
    // reaches the other side in under MIN_FLIGHT_S. Measured in Chromium on IMG_6664: a tracker bounce 0.03 s after a hit.
    const after = A.t + MIN_FLIGHT_S * k;
    if (!B) {
      // After the last hit we know: its own crossing, to its first bounce on the other side.
      crossing(A, null, inside(after, Infinity).filter((b) => b.side === null ? (b.t - A.t) / k <= FIRST_BOUNCE_MAX_S : b.side !== A.who), lo, Infinity);
      continue;
    }
    const bs = inside(after, B.t);
    if (A.who !== B.who) { crossing(A, B, bs, lo, B.t); continue; }
    // Two hits in a row by the same player: the other one's hit between them was not seen. Split the bounces between the
    // two crossings: A's lands on the other side, the unseen hit's on A's side.
    const first: Bounce[] = [], second: Bounce[] = [];
    for (const b of bs) {
      if (b.side !== null) (b.side === A.who ? second : first).push(b);
      else ((B.t - b.t) / k >= RECEIVER_HIT_MAX_S && (b.t - A.t) / k <= FIRST_BOUNCE_MAX_S ? first : second).push(b);
    }
    crossing(A, null, first, lo, B.t);
    crossing(null, B, second, first.length ? first[first.length - 1].t : lo, B.t);
  }
  return out.sort((p, q) => p.apex.t - q.apex.t);
}

/** The highest point from the flight times, when the crossing's start is known. */
function byTime(a: AnalyticsResult, k: number, start: Turn, end: Turn | null, bs: readonly Bounce[], volleyOk: boolean): CrossingHeight | null {
  type Flight = { t0: number; t1: number; h0: number; h1: number; fromHit: boolean; p0: Pt; p1: Pt };
  const flights: Flight[] = [];
  const at = (q: { x: number; y: number }): Pt => ({ x: q.x, y: q.y });
  if (bs.length) {
    flights.push({ t0: start.t, t1: bs[0].t, h0: start.h, h1: 0, fromHit: true, p0: at(start), p1: at(bs[0]) });
    if (end) flights.push({ t0: bs[bs.length - 1].t, t1: end.t, h0: 0, h1: end.h, fromHit: false, p0: at(bs[bs.length - 1]), p1: at(end) });
  } else if (end && (volleyOk || (end.t - start.t) / k <= VOLLEY_MAX_S)) {
    // No bounce: a volley. A longer flight with no bounce seen most likely had a bounce that was missed: no number then.
    flights.push({ t0: start.t, t1: end.t, h0: start.h, h1: end.h, fromHit: true, p0: at(start), p1: at(end) });
  }
  let best: CrossingHeight | null = null;
  for (const f of flights) {
    const ap = apexBetween((f.t1 - f.t0) / k, f.h0, f.h1);
    if (!ap) continue;
    const tApex = f.t0 + ap.apexAfterS * k;
    const obs = flightPixels(a, f.t0 + (f.fromHit ? SKIP_AFTER_CONTACT * k : 0), f.t1);
    let label: { t: number; image: Pt };
    if (obs.length >= 2) {
      const near = obs.reduce((b, o) => (Math.abs(o.t - tApex) < Math.abs(b.t - tApex) ? o : b), obs[0]);
      const seen = Math.abs(near.t - tApex) <= LABEL_NEAR_S * k;
      const top = seen ? near : obs.reduce((b, o) => (o.y < b.y ? o : b), obs[0]);
      label = { t: seen ? tApex : top.t, image: { x: top.x, y: top.y } };
    } else {
      // The ball was not tracked in this flight (often the far ball, or a flight the user marked by hand): the height needs
      // only the two times, so it is still shown, on the line between the flight's two ends at the moment of its top.
      const u = (tApex - f.t0) / Math.max(1e-6, f.t1 - f.t0);
      label = { t: tApex, image: { x: f.p0.x + u * (f.p1.x - f.p0.x), y: f.p0.y + u * (f.p1.y - f.p0.y) } };
    }
    if (!best || ap.apexM > best.apexM) best = { t0: start.t, t1: end?.t ?? null, apexM: ap.apexM, apex: label, source: 'time' };
  }
  return best;
}

/** The 3D fit looks at most this much of the flight before its end (real s), then this much if that fails: an incoming ball's
 *  flight lasts ~0.6-1.4 s, so its last 0.6 s are normally all after the unseen hit. Two fits per crossing at most (speed). */
const FIT_WINDOWS_S = [0.6, 0.35];
/** At least this many seen points for the 3D fit (a few points fit any curve), and at most this many are used (speed). */
const FIT_MIN_POINTS = 10;
const FIT_MAX_POINTS = 14;

/**
 * The highest point from the 3D fit, for a crossing whose start was not seen: the ball seen in the last part of the flight
 * before `endT` (its bounce, or the next hit), when one gravity arc explains it, coming toward the side of the next hitter,
 * down at the floor at its bounce, with its top inside the seen part or a little before it.
 */
function by3d(a: AnalyticsResult, k: number, P: NonNullable<CameraCalibration['P']>, endT: number | null, endIsBounce: boolean, from: number, to: number, endWho: Who | null, playerNear: boolean): CrossingHeight | null {
  if (endT === null) return null;
  // Toward the side of whoever hits it next (the end's player): the player's side is court y < NET_Y when they are near.
  const towardNear = endWho === null ? null : (endWho === 'player') === playerNear;
  for (const w of FIT_WINDOWS_S) {
    const seen = flightPixels(a, Math.max(from, endT - w * k), Math.min(endT, to));
    if (seen.length < FIT_MIN_POINTS || endT - seen[seen.length - 1].t > 0.1 * k) continue;
    const step = Math.max(1, Math.ceil(seen.length / FIT_MAX_POINTS));
    const obs = seen.filter((_, i) => i % step === 0 || i === seen.length - 1);
    const fit = fitFlight(P, obs, k, { maxRmsPx: 4 });
    if (!fit) continue;
    const { arc } = fit;
    if (towardNear !== null && (arc.v.y < 0) !== towardNear) continue;
    const zEnd = arcAt(arc, endT).z;
    if (endIsBounce ? Math.abs(zEnd) > 0.3 : !(zEnd > 0.2 && zEnd < 3)) continue;
    const tTop = arc.t0 + (arc.v.z / G) * k;
    if (tTop < obs[0].t - APEX_EXTRAPOLATE_S * k || tTop > endT) continue;
    const top = arcAt(arc, tTop);
    if (!(top.z > 0.3 && top.z <= MAX_PLAUSIBLE_APEX_M)) continue;
    const img = projectPoint(P, top);
    if (!img) continue;
    return { t0: null, t1: endT, apexM: top.z, apex: { t: Math.max(tTop, obs[0].t), image: img }, source: '3d' };
  }
  return null;
}

/**
 * The highest point from the 3D fit, for a crossing whose start (a hit) is known but whose bounce was not seen: the ball seen in
 * the first part of the flight after the hit (up to FIT_WINDOWS_S), when one gravity arc explains it, going away from the hitter's
 * side, with its top inside the seen part or a little after it.
 */
function by3dAfter(a: AnalyticsResult, k: number, P: NonNullable<CameraCalibration["P"]>, start: Turn, until: number, playerNear: boolean): CrossingHeight | null {
  const from = start.t + SKIP_AFTER_CONTACT * k;
  // Away from the hitter: the player's side is court y < NET_Y when they are near.
  const awayFromNear = (start.who === 'player') === playerNear;
  for (const w of FIT_WINDOWS_S) {
    const seen = flightPixels(a, from, Math.min(until, from + w * k));
    if (seen.length < FIT_MIN_POINTS || seen[0].t - from > 0.15 * k) continue;
    const step = Math.max(1, Math.ceil(seen.length / FIT_MAX_POINTS));
    const obs = seen.filter((_, i) => i % step === 0 || i === seen.length - 1);
    const fit = fitFlight(P, obs, k, { maxRmsPx: 4 });
    if (!fit) continue;
    const { arc } = fit;
    if ((arc.v.y > 0) !== awayFromNear) continue;
    const z0 = arcAt(arc, obs[0].t).z;
    if (!(z0 > 0.2 && z0 < 3)) continue; // it starts at racket height
    const tTop = arc.t0 + (arc.v.z / G) * k;
    if (tTop < obs[0].t || tTop > obs[obs.length - 1].t + APEX_EXTRAPOLATE_S * k) continue;
    const top = arcAt(arc, tTop);
    if (!(top.z > 0.3 && top.z <= MAX_PLAUSIBLE_APEX_M)) continue;
    const img = projectPoint(P, top);
    if (!img) continue;
    return { t0: start.t, t1: null, apexM: top.z, apex: { t: tTop, image: img }, source: '3d' };
  }
  return null;
}
