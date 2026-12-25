/**
 * AI Analytics — every racket contact of BOTH players, from the sound, the skeleton and the ball together.
 *
 * Each click in the sound that may be a hit, and each stroke found today, is a candidate. The best chain of candidates is chosen (one pass,
 * dynamic programming) from: how much the click sounds like a hit, whether the followed player's racket arm moves fast at that moment, whether
 * the ball is beside the player or far away, and that the two players take turns. RULE: a missing sound never removes a stroke found today; it only gives way to a surer one
 * less than 1.2 s away, which cannot be a second stroke of the same player.
 *
 * Time: a sound arrives about 3 ms late per metre. The followed player's delay is measured on the clip itself (the sound against the strokes
 * seen); the other player stands a court length further, about 70 ms more.
 * Pure and unit-tested. Real-time clips only: in slow motion the sound is stretched or missing, and nothing is changed.
 */
import { guessHand, strokeAt, wristSpeeds, type PoseSample, type Shot, type StrokeKind } from '@/lib/analytics/shots';
import type { BallEvent, BallTrackResult } from '@/lib/analytics/ball/track';
import type { HeardClick } from '@/lib/analytics/sound/hitSound';
import { likeness, patternOf, repeated, sourcePoint, type Pattern, type SourceModel } from '@/lib/analytics/sound/ours';

export interface Contact {
  /** Contact moment in video seconds, the sound's travel taken off. */
  t: number;
  who: 'near' | 'far';
  kind: StrokeKind;
  /** What showed it. All three false = not seen or heard: the ball came back between two hits of the followed player, so it was hit. */
  sound: boolean; arm: boolean; ball: boolean;
  /** 0-1. */
  sure: number;
  /** 0-1: how surely it is a hit on this court and not on the one next door (ours.ts). Missing: not heard, or too few hits to compare with. */
  ours?: number;
  /** The stroke found today that this is, if any (index in the given list). */
  shot: number | null;
}
export interface Rally { /** Contact times of its first and last hit. */ start: number; end: number; hits: number; near: number; far: number }
export interface JoinResult { contacts: Contact[]; rallies: Rally[]; /** Sound delay of the followed player (s); null = no sound used. */ delay: number | null; /** Clicks that prove another court (`secondCourt`). */ second?: { proof: boolean; foreign: number; exchanges: number }; /** Why the sound was not used, for the console. */ why?: 'no sound' | 'no hits heard' | 'slow motion' | 'not this video' }

/** Extra delay of the player on the other baseline: 24 m at 343 m/s. */
export const ACROSS_S = 0.07;
const DEFAULT_DELAY = 0.035, MIN_DELAY = 0.005, MAX_DELAY = 0.13;
/** Nobody hits again sooner than this; the ball never crosses the net to the other racket sooner than ACROSS_MIN_S. */
const SAME_MIN_S = 1.2, ACROSS_MIN_S = 0.55;
/** From baseline to baseline (24 m at 60-120 km/h on average) the ball takes about this long. Quicker = at the net, rare. */
const ACROSS_FROM_S = 0.85, ACROSS_TO_S = 2.4;
/** A better moment for a stroke found today is looked for this far away; further than 0.25 s only for a click that is surely a hit. */
const OWN_S = 0.25, OWN_FAR_S = 0.45;
/** Within this the click and the stroke are surely the same (s). */
const LOCK_S = 0.12;
/** Longer than this between two hits: the rally is over. */
export const RALLY_GAP_S = 3.2;
/** The hips look at least this wide (torso lengths) from behind or from the front. Side-on the hands say nothing about left and right. */
const OPEN_MIN = 0.2;
/** A racket arm seen slower than this did not hit (torso lengths / s; real hits 10-16). */
const ARM_STILL = 3;
/** What that costs: only a sure sound in its turn between two hits of the other player outweighs it (a hidden wrist can be drawn standing still). */
const IDLE = 3;
/** A ball this far above the middle of the body (torso lengths) is over the head: in the picture that is the other half of the court. */
const ABOVE = 1.2;
/** What a stroke found today counts without a sound of its own: it only gives way to a surer stroke too close to be a second one. */
const BARE = 5;
/** Where the skeleton has a hole (up to a second), the sound must be this sure to be a stroke on its own. */
const SURE_ALONE = 0.9;
/** Another court (ours.ts): what a hit's likeness to its player's other hits counts, never less than LIKE_MIN or more than LIKE_MAX before that. */
const LIKE = 0.6, LIKE_MIN = -8, LIKE_MAX = 4;
/** A stroke seen never takes a click less like the player's own than this. */
const LIKE_OWN = -4;
/** The other player hits half way between two hits of the followed one (measured 0.50, spread 0.045): what being there counts, and the spread allowed. */
const BEAT = 2, BEAT_AT = 0.495, BEAT_SD = 0.07;
/** The ball lands at most this long before it is hit (s). */
const LANDS_S = 0.65;
/** Exchanges with a foreign click that prove another court: at least this many, and this share of all (0.17 was seen on a film with one court). */
const FOREIGN_MIN = 4, FOREIGN_SHARE = 0.25;
/** An answer from the other baseline quicker than this, or two more hit-like sounds in one exchange, is foreign too (measured in our rallies: 1.0 s and more). */
const QUICK_S = 0.9;
/**
 * Is there proof of another court? Between two of our hits in a row the only other sound of the ball is its landing, shortly before the second
 * one. A click that sounds like a hit at any other moment of an exchange cannot belong to it.
 * Without proof every hit is judged as if there were no other court: what separates sources on one recording can split one player on another.
 */
export function secondCourt(hits: readonly { t: number; p: number }[], clicks: readonly { t: number; p: number }[], ground: readonly GroundClick[] = []): { proof: boolean; foreign: number; exchanges: number } {
  const down = new Set(ground.filter((g) => g.ground >= 0.5).map((g) => g.t)), sure = clicks.filter((c) => c.p > 0.7 && !down.has(c.t)).sort((a, b) => a.t - b.t);
  let foreign = 0, exchanges = 0;
  for (let i = 1; i < hits.length; i++) {
    const a = hits[i - 1], b = hits[i];
    if (!a.p || !b.p || b.t - a.t < ACROSS_MIN_S || b.t - a.t > ACROSS_TO_S) continue;
    exchanges++;
    const more = within(sure, (a.t + b.t) / 2, (b.t - a.t) / 2).filter((c) => c.t > a.t + 0.2 && c.t < b.t - 0.1);
    if (b.t - a.t < QUICK_S || more.length >= 2 || more.some((c) => c.t < b.t - LANDS_S)) foreign++;
  }
  return { proof: foreign >= FOREIGN_MIN && foreign >= FOREIGN_SHARE * exchanges, foreign, exchanges };
}
/** What it costs a click to be the same sound again at once (ours.ts, `repeated`), unless the arm swung. */
const REPEAT = 6;
/** One player cannot hit twice within this: two strokes found today this close are one. */
const TWICE_S = 0.7;
/** An arm this fast (torso lengths / s) was the last stroke before a serve. */
const ARM_SWUNG = 8;
/** Nor does the wait for a serve reach further back than this from the ball hand going up (s). */
const WAIT_S = 4;
/** From the last stroke to one's own next serve no player needs less than this (s): what falls in it is never a hit, whatever the arm does. */
const TOSS_S = 1.5;
/** Bounces come in a series, this far apart at most, or just before the ball hand goes up (s): a lone click earlier than that stays. */
const SERIES_S = 2, LAST_S = 2;
/** Length of the parts of a recording that share a pattern (s). */
const PART_S = 60;
/** Weights measured on mixes with another court (docs/SOUND_HITS_2026-12-24.md, part 4). */
const oursOf = (like: number, beat: number, arm: boolean, seen: boolean, near: boolean) => 1 / (1 + Math.exp(-(1.1 + 0.25 * like + 2.45 * beat + (near ? 1.1 + (arm ? 1.75 : 0) + (seen ? 0.55 : 0) : 0))));
/** Below this top wrist speed (torso lengths / s) the clip is slow motion (shots.ts). */
const REAL_TIME_PEAK = 6;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/** First place in a list sorted by time that is not before `t`. */
const placeOf = (a: readonly { t: number }[], t: number): number => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t < t) lo = m + 1; else hi = m; } return lo; };
/** Everything within `d` of `t` in such a list (a match has hundreds of thousands of pictures: never walk through all of them for one click). */
const around = <T extends { t: number }>(a: readonly T[], t: number, d: number, f: (p: T, i: number) => void) => { for (let i = placeOf(a, t - d - 1e-6); i < a.length && a[i].t <= t + d + 1e-6; i++) f(a[i], i); };
const within = <T extends { t: number }>(a: readonly T[], t: number, d: number): T[] => a.slice(placeOf(a, t - d - 1e-6), placeOf(a, t + d + 1e-6));
/** The one closest in time; the earlier of two. */
const nearest = <T extends { t: number }>(a: readonly T[], t: number): T | null => { const i = placeOf(a, t); let q: T | null = null; for (let k = Math.max(0, i - 1); k <= i && k < a.length; k++) if (!q || Math.abs(a[k].t - t) < Math.abs(q.t - t)) q = a[k]; return q; };

/** A sound that may be the ball on the ground: when, how far above the sound around it (dB), how much it sounds like the ground (0-1). */
export interface GroundClick { t: number; rise: number; ground: number }
/** The ground sounds about this much later than the racket of the same player (measured 0-12 ms). */
export const GROUND_LATER_S = 0.005;

/**
 * How late the ground sounds on this clip, from the landings the tracker saw itself just before `hits` of the followed player; null with
 * fewer than `min`. A landing is timed better by eye than a hit: nothing hides the ball there (measured within 12 ms, hits within 21 ms).
 */
export function groundDelay(events: readonly BallEvent[], hits: readonly number[], ground: readonly GroundClick[], min = 4): number | null {
  const d: number[] = [];
  for (const e of events) {
    if (e.kind !== 'bounce' || !hits.some((t) => t - e.t > 0.04 && t - e.t < 0.9)) continue;
    const k = ground.filter((q) => q.ground >= 0.5 && q.t - e.t > -0.03 && q.t - e.t < 0.16).sort((p, q) => q.ground - p.ground)[0];
    if (k) d.push(k.t - e.t);
  }
  return d.length >= min ? median(d) : null;
}

export function soundDelay(clicks: readonly HeardClick[], shots: readonly Shot[], ball: BallTrackResult | null = null, ground: readonly GroundClick[] = []): number {
  const g = ball ? groundDelay(ball.events, shots.filter((s) => s.ballConfirmed).map((s) => s.t), ground) : null;
  if (g !== null) return clamp(g - GROUND_LATER_S, MIN_DELAY, MAX_DELAY);
  const d: number[] = [];
  for (const s of shots) {
    if (!s.ballConfirmed) continue;
    const near = clicks.filter((c) => c.p > 0.6 && c.t - s.t > -0.05 && c.t - s.t < 0.2).sort((a, b) => b.p - a.p)[0];
    if (near) d.push(near.t - s.t);
  }
  return d.length >= 3 ? clamp(median(d), MIN_DELAY, MAX_DELAY) : DEFAULT_DELAY;
}

/**
 * Does the sound belong to the picture? (Music laid over the clip, sound out of step, another clip's sound.) One common delay must put a sure
 * hit beside at least 40% of the strokes seen, and well above what the same clicks do by luck at delays that cannot be right.
 * Measured on four clips: their own sound 53-100%, another clip's or late sound 0-33%.
 */
export function soundFits(clicks: readonly HeardClick[], shots: readonly Shot[]): boolean {
  const sure = clicks.filter((c) => c.p > 0.5).map((c) => c.t).sort((a, b) => a - b), seen = shots.filter((s) => s.ballConfirmed), use = (seen.length >= 3 ? seen : shots).map((s) => s.t);
  const hits = (d: number) => use.filter((t) => { let lo = 0, hi = sure.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sure[m] < t + d - 0.061) lo = m + 1; else hi = m; } for (; lo < sure.length && sure[lo] < t + d + 0.061; lo++) if (Math.abs(sure[lo] - d - t) <= 0.06) return true; return false; }).length;
  let best = 0, luck = 0, n = 0;
  for (let d = -0.02; d <= MAX_DELAY; d += 0.005) best = Math.max(best, hits(d));
  for (let d = 0.35; d < 3; d += 0.02) { luck += hits(d); n++; }
  return best >= 2 && best >= 0.4 * use.length && best >= 1 + (3 * luck) / n;
}

/** The combined proof (`pictureFits`): what one agreement between sound and picture counts, and how far above chance the sum must be. */
const PROOF = { arm: 1, peak: 1, stroke: 2, serve: 3, bounce: 2, over: 3 };
/** Never compared with more than this much of the recording on each side (s). */
const CHANCE_MAX_S = 30;
/**
 * The same question when the pictures show few finished strokes (a short section, a skeleton with holes). Everything that should happen together is
 * counted at the delays that can be right: a fast arm at the hits heard (a slow one counts against), the arm's top speeds, strokes, serves, and landings seen when
 * the ground is heard. The same sum at many delays that cannot be right shows what luck gives on this very clip: the true one must be `over` spreads above it.
 */
export function pictureFits(input: { clicks: readonly HeardClick[]; shots: readonly Shot[]; poses: readonly PoseSample[]; speeds: readonly (number | null)[]; ball: BallTrackResult | null; ground: readonly GroundClick[]; serves: readonly { up: number; t: number }[] }): boolean {
  const { serves } = input, times = (a: number[]) => a.sort((p, q) => p - q).map((t) => ({ t }));
  const sure = times(input.clicks.filter((c) => c.p > 0.5).map((c) => c.t)), low = times([...input.ground.filter((g) => g.ground >= 0.5).map((g) => g.t), ...sure.map((c) => c.t)]);
  const arm = input.poses.flatMap((p, i) => (input.speeds[i] === null ? [] : [{ t: p.t, v: input.speeds[i]! }]));
  if (sure.length < 4 || !arm.length) return false;
  const peaks = arm.filter((a) => a.v >= 7 && !within(arm, a.t, 0.5).some((b) => b.v > a.v || (b.v === a.v && b.t < a.t)));
  const strokes = input.shots.filter((x) => !x.serve && !serves.some((v) => x.t > v.up - 0.2 && x.t < v.t + 0.8)), bounces = (input.ball?.events ?? []).filter((e) => e.kind === 'bounce');
  const near = (a: readonly { t: number }[], t: number, d: number) => { const k = nearest(a, t); return k !== null && Math.abs(k.t - t) <= d ? 1 : 0; };
  const at = (d: number) => {
    let sum = 0;
    for (const c of sure) { let v: number | null = null; around(arm, c.t - d, 0.1, (q) => { if (v === null || q.v > v) v = q.v; }); if (v !== null) sum += PROOF.arm * clamp((v - 6) / 3, -1, 1); }
    for (const q of peaks) sum += PROOF.peak * near(sure, q.t + d, 0.09);
    for (const q of strokes) sum += PROOF.stroke * near(sure, q.t + d, 0.06);
    for (const q of serves) sum += PROOF.serve * near(sure, q.t + d, 0.1);
    for (const q of bounces) sum += PROOF.bounce * near(low, q.t + d, 0.035);
    return sum;
  };
  const best = (off: number) => { let m = -Infinity; for (let d = 0; d <= 0.106; d += 0.015) m = Math.max(m, at(d + off)); return m; };
  const chance: number[] = [], span = clamp(0.6 * (arm[arm.length - 1].t - arm[0].t), 3, CHANCE_MAX_S);
  for (let o = 0.35; o < span; o += 0.11) chance.push(best(o), best(-o));
  const mean = chance.reduce((a, b) => a + b, 0) / chance.length, spread = Math.sqrt(chance.reduce((a, b) => a + (b - mean) ** 2, 0) / chance.length);
  return best(0) - mean > PROOF.over * Math.max(0.5, spread);
}

/**
 * Quiet before a serve (s); how much earlier and later than the skeleton's moment the hit may be (s: with few pictures the hand's highest one comes up to 0.2 s
 * before the contact); how many hits in turn must follow.
 */
const QUIET_S = 1.9, SERVED_EARLY_S = 0.08, SERVED_LATE_S = 0.2, FOLLOW = 4;
/** One serve is enough when the sound does what only a rally after a serve does: quiet, a hit at the very moment of the serve, then hits in turn. */
export function serveOpens(serves: readonly { t: number }[], clicks: readonly HeardClick[]): boolean {
  const k = clicks.filter((c) => c.p > 0.5).map((c) => c.t).sort((a, b) => a - b);
  return serves.some((s) => k.some((t, i) => {
    const off = t - DEFAULT_DELAY - s.t;
    if (off < -SERVED_EARLY_S || off > SERVED_LATE_S || t - (i ? k[i - 1] : 0) < QUIET_S) return false;
    let n = 0, last = t;
    for (let j = i + 1; j < k.length && n < FOLLOW; j++) { const g = k[j] - last; if (g < ACROSS_MIN_S) continue; if (g > ACROSS_TO_S) break; n++; last = k[j]; }
    return n >= FOLLOW;
  }));
}

/** Hits joined into rallies. `newBall(a, b)`: between these two hits of the other side the followed player did not swing: a new ball. */
export function ralliesOf(contacts: readonly Pick<Contact, 't' | 'who'>[], newBall: (a: number, b: number) => boolean = () => false, gap = RALLY_GAP_S, serves: readonly number[] = []): Rally[] {
  const out: Rally[] = [];
  let last: Pick<Contact, 't' | 'who'> | null = null;
  for (const c of [...contacts].sort((a, b) => a.t - b.t)) {
    let r = out[out.length - 1];
    const fresh = !r || serves.includes(c.t) || c.t - r.end > gap || (last?.who === 'far' && c.who === 'far' && newBall(last.t, c.t));
    last = c;
    if (fresh) { r = { start: c.t, end: c.t, hits: 0, near: 0, far: 0 }; out.push(r); }
    r.end = c.t; r.hits++; r[c.who]++;
  }
  return out;
}

interface Cand { t: number; click: HeardClick | null; shot: number | null; who: 'near' | 'far'; score: number; arm: boolean; ball: boolean }

export function joinHits(input: { clicks: readonly HeardClick[] | null; shots: readonly Shot[]; poses: readonly PoseSample[]; ball: BallTrackResult | null; ground?: readonly GroundClick[]; /** The sound is known to fit (serves.ts). */ fits?: boolean; /** Serves seen in the skeleton (serves.ts): the ball hand went up at `up`, contact at `t`. */ serves?: readonly { up: number; t: number }[]; /** For tests: another model. */ source?: SourceModel }): JoinResult {
  const { shots } = input;
  const today = (why: JoinResult['why']): JoinResult => {
    const contacts = shots.flatMap((s, i): Contact[] => (s.ballConfirmed ? [{ t: s.t, who: 'near', kind: s.kind, sound: false, arm: true, ball: true, sure: 0.8, shot: i }] : []));
    return { contacts, rallies: ralliesOf(contacts, undefined, undefined, contacts.flatMap((c) => (shots[c.shot!].serve ? [c.t] : []))), delay: null, why };
  };
  const clicks = (input.clicks ?? []).filter((c) => c.p > 0.03);
  const poses = [...input.poses].sort((a, b) => a.t - b.t);
  const hand = guessHand(poses), speeds = wristSpeeds(poses, hand);
  const top = speeds.reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
  if (!input.clicks?.length) return today('no sound');
  if (!clicks.some((c) => c.p > 0.5)) return today('no hits heard');
  if (poses.length > 0 && top < REAL_TIME_PEAK && !input.fits) return today('slow motion');
  // Serves were already put on their click (serves.ts): they would agree with any sound.
  if (!input.fits && !soundFits(clicks, shots.filter((x) => !x.serve)) && !serveOpens(input.serves ?? [], clicks) && !pictureFits({ clicks, shots, poses, speeds, ball: input.ball, ground: input.ground ?? [], serves: input.serves ?? [] })) return today('not this video');

  const delay = soundDelay(clicks, shots, input.ball, input.ground);
  /** Every place the ball was really seen, in the order of time. */
  const flight = (input.ball?.segments ?? []).flatMap((s) => s.points).filter((p) => !p.interpolated).sort((a, b) => a.t - b.t);
  const body = poses.flatMap((p) => {
    const k = (n: string) => p.kps?.find((q) => q.name === n && q.score >= 0.3);
    const a = k('left_shoulder'), b = k('right_shoulder'), c = k('left_hip'), d = k('right_hip');
    if (!a || !b || !c || !d) return [];
    const sx = (a.x + b.x) / 2, sy = (a.y + b.y) / 2, hx = (c.x + d.x) / 2, hy = (c.y + d.y) / 2;
    const len = Math.max(1, Math.hypot(sx - hx, sy - hy));
    const wrists = [k('left_wrist'), k('right_wrist')].flatMap((w) => (w ? [(w.x - (sx + hx) / 2) / len] : [])).sort((p, q) => Math.abs(q) - Math.abs(p));
    return [{ t: p.t, x: (sx + hx) / 2, y: (sy + hy) / 2, len, open: (d.x - c.x) / len, wrist: wrists[0] ?? null }];
  });
  /**
   * The side at the contact moment itself, for a player seen from behind or from the front: where the hands are in the 0.15 s before it, and
   * where the ball is. Which way the body faces is the middle value of the hips over six seconds, as in shots.ts. Null = not clear.
   */
  const sideAt = (t: number): StrokeKind | null => {
    const open = median(within(body, t, 3).filter((b) => Math.abs(b.t - t) <= 3).map((b) => b.open));
    if (Math.abs(open) < OPEN_MIN) return null; // filmed from the side: today's reading stands
    const now = within(body, t, 0.2).filter((b) => b.t >= t - 0.15 && b.t <= t + 0.02), hands = now.flatMap((b) => (b.wrist === null ? [] : [b.wrist]));
    const near = nearest(body, t);
    const balls = !near || Math.abs(near.t - t) > 0.7 ? [] : within(flight, t, 0.1).filter((p) => Math.abs(p.t - t) < 0.1).map((p) => (p.x - near.x) / near.len).filter((d) => Math.abs(d) <= 3.5);
    const v = (hands.length ? median(hands) : 0) + (balls.length ? clamp(median(balls), -1, 1) : 0);
    if (Math.abs(v) < 0.3) return null;
    return (v * Math.sign(open) > 0) === (hand === 'right') ? 'forehand' : 'backhand';
  };
  const armAt = (t: number): number | null => { let m: number | null = null; around(poses, t, 0.12, (p, i) => { const v = speeds[i]; if (v !== null && Math.abs(p.t - t) <= 0.12 && (m === null || v > m)) m = v; }); return m; };
  /** Share of the pictures around t in which the arm's speed could be measured; 0 when the player is not in any of them. */
  const seen = (t: number): number => { let n = 0, k = 0; around(poses, t, 0.12, (p, i) => { if (p.kps && Math.abs(p.t - t) <= 0.12) { n++; if (speeds[i] !== null) k++; } }); return n ? Math.max(0.01, k / n) : 0; };
  /** How far the ball is from the followed player around t, in torso lengths: the closest of what the tracker saw (it also follows strays). */
  const ballAt = (t: number): number | null => {
    const b = nearest(body, t);
    if (!b || Math.abs(b.t - t) > 0.7) return null;
    let best: number | null = null;
    for (const p of within(flight, t, 0.07)) { if (Math.abs(p.t - t) > 0.07) continue; const d = Math.hypot(p.x - b.x, p.y - b.y) / b.len + (b.y - p.y > ABOVE * b.len ? 10 : 0); if (best === null || d < best) best = d; }
    return best;
  };
  const confirmed = shots.flatMap((s, i) => (s.ballConfirmed ? [{ s, i }] : []));
  const usual = median(clicks.filter((c) => c.p > 0.5).map((c) => c.loud));

  // At its own moment the click IS the stroke. Further off it may be the other player's: then it only counts for the stroke.
  const FORCED = 50, locked = (c: HeardClick, i: number) => Math.abs(c.t - delay - shots[i].t) <= LOCK_S;
  const rhythm = (t: number, beat: readonly number[]) => { const o = offBeat(t, beat); return o === null ? 0 : BEAT * clamp(1 - 0.5 * o * o, -2, 1); };
  const point = new Map(clicks.map((c) => [c, sourcePoint(c, input.source)]));
  /** Clicks that are one thing repeated. */
  const byTime = [...clicks].filter((c) => c.p > 0.2).sort((a, b) => a.t - b.t), twice = repeated(byTime, byTime.map((c) => point.get(c)!)), again = new Set(byTime.filter((_, i) => twice.has(i)));
  /** Before a serve the server stands and waits: from the last stroke on only the other player's answer to it can still be a hit. */
  const waits = (input.serves ?? []).map((s) => {
    let from = -Infinity;
    for (const x of shots) if (x.ballConfirmed && (x.serve || x.peakWristSpeed >= ARM_SWUNG) && x.t < s.t - TOSS_S && x.t < s.up - 0.3 && x.t > from) from = x.t;
    for (let i = placeOf(poses, s.up - 0.3) - 1; i >= 0 && poses[i].t > from; i--) if (poses[i].t < s.t - TOSS_S && (speeds[i] ?? 0) >= ARM_SWUNG) { from = poses[i].t; break; }
    return { from, up: s.up, to: s.t - 0.2, serve: s.t };
  });
  const inSeries = new Set(byTime.filter((c, i) => (i > 0 && c.t - byTime[i - 1].t <= SERIES_S) || (i + 1 < byTime.length && byTime[i + 1].t - c.t <= SERIES_S)));
  const waiting = (c: HeardClick, t: number, who: 'near' | 'far') => waits.some((w) => (inSeries.has(c) || t > w.up - LAST_S) && t < w.to && t > w.up - WAIT_S && t > w.from + (who === 'far' ? ACROSS_TO_S : SAME_MIN_S));
  /** Too close before a serve to be a stroke; or a stroke found by the pictures whose arm hardly moved while the server was waiting (the hand bounces the ball). */
  const tossing = (t: number) => waits.some((w) => t < w.to && t > w.serve - TOSS_S);
  const bouncing = (i: number) => !shots[i].serve && (tossing(shots[i].t) || (shots[i].peakWristSpeed < ARM_SWUNG && waits.some((w) => shots[i].t < w.to && shots[i].t > w.up - LAST_S && shots[i].t > w.from + SAME_MIN_S)));
  const chainWith = (ownAt: (t: number) => Pattern | null, otherAt: (t: number) => Pattern | null, beat: number[], twoCourts: boolean): Cand[] => {
  // Today's strokes take the click that belongs to them: the best one near their moment.
  const like = (c: HeardClick, q: Pattern | null) => (q ? clamp(likeness(point.get(c)!, q, input.source), LIKE_MIN, LIKE_MAX) : 0), fit = (c: HeardClick) => like(c, ownAt(c.t)), rank = (c: HeardClick, t: number) => c.p - 1.5 * Math.abs(c.t - delay - t) + 0.1 * fit(c);
  const taken = new Map<HeardClick, number>();
  const bare: number[] = [];
  for (const { s, i } of confirmed) {
    if (bouncing(i)) continue;
    const own = clicks.filter((c) => { const d = Math.abs(c.t - delay - s.t); return !taken.has(c) && fit(c) > LIKE_OWN && (d <= OWN_S ? c.p > 0.2 : d <= OWN_FAR_S && c.p > 0.8); }).sort((a, b) => rank(b, s.t) - rank(a, s.t))[0];
    if (own) taken.set(own, i); else bare.push(i);
  }
  const cands: Cand[] = bare.map((i) => ({ t: shots[i].t, click: null, shot: i, who: 'near', score: BARE, arm: true, ball: true }));
  for (const c of clicks) {
    const said = clamp(Math.log(c.p / (1 - c.p)), -4, 4), louder = clamp((c.loud - usual) / 8, -0.7, 0.7);
    const tn = c.t - delay, tf = tn - ACROSS_S;
    const arm = armAt(tn), dn = ballAt(tn), df = ballAt(tf), own = taken.get(c);
    // A swing found today without its ball (its top speed within 0.15 s of the sound) says more than a fast arm.
    const swung = shots.some((s) => !s.ballConfirmed && Math.abs(s.t - tn) <= 0.15) ? 1 : 0;
    const swing = swung + (arm === null ? 0 : clamp((arm - 5) / 2, -1.5, 1.5));
    const beside = dn === null ? 0 : dn <= 2.5 ? 1 : dn >= 4 ? -1.5 : 0;
    const away = df === null ? 0 : df >= 4 ? 1 : df <= 2 ? -1.5 : 0;
    // Two of the three: a new stroke needs more than its sound. With no ball beside the player: when the skeleton has a hole there, only a sure hit counts; and hardly when
    // the arm is seen all the time and stands still. (Seen from behind the body hides the wrist at many real hits: a hidden arm says nothing.)
    const idle = own === undefined && beside <= 0 && ((seen(tn) === 0 && c.p < SURE_ALONE) || (seen(tn) >= 0.8 && arm !== null && arm < ARM_STILL));
    const theirs = otherAt(c.t);
    const repeat = twoCourts && again.has(c) ? REPEAT : 0;
    if (own !== undefined || (!tossing(tn) && (swing > 0.5 || !waiting(c, tn, 'near')))) cands.push({ t: tn, click: c, shot: own ?? null, who: 'near', score: said + louder + swing + beside + 0.3 - (idle ? IDLE : 0) - (own === undefined && swing <= 0.5 ? repeat : 0) + LIKE * fit(c) + (own === undefined ? 0 : locked(c, own) ? FORCED : BARE), arm: swing > 0.5, ball: beside > 0 });
    if ((own === undefined || !locked(c, own)) && tf >= 0 && !tossing(tf) && !waiting(c, tf, 'far')) cands.push({ t: tf, click: c, shot: null, who: 'far', score: said - louder - swing + away + LIKE * like(c, theirs) + rhythm(tf, beat) - repeat, arm: false, ball: away > 0 });
  }
  cands.sort((a, b) => a.t - b.t);

  // The best chain.
  const best: number[] = [], from: number[] = [], /** The best end among the first ones. */ upTo: number[] = [];
  cands.forEach((c, i) => {
    best[i] = c.score; from[i] = -1;
    let j = i - 1;
    for (; j >= 0 && c.t - cands[j].t <= 2 * ACROSS_TO_S; j--) {
      const p = cands[j], g = c.t - p.t;
      if (p.click && p.click === c.click) continue;
      const both = c.shot !== null && p.shot !== null;
      let link: number;
      if (p.who === c.who) link = g < (both ? TWICE_S : SAME_MIN_S) ? -Infinity : g < 2 * ACROSS_FROM_S ? -3 : -1; // the other player's hit was not heard
      else link = g < ACROSS_MIN_S ? -Infinity : g < ACROSS_FROM_S ? -1.5 : g <= ACROSS_TO_S ? 1 : -2;
      const v = best[j] + link + c.score;
      if (v > best[i]) { best[i] = v; from[i] = j; }
    }
    // Another rally: either player starts it, after the best chain that ended before.
    if (j >= 0) { const v = best[upTo[j]] - 0.5 + c.score; if (v > best[i]) { best[i] = v; from[i] = upTo[j]; } }
    upTo[i] = i && best[upTo[i - 1]] > best[i] ? upTo[i - 1] : i;
  });
  let at = best.reduce((m, v, i) => (v > best[m] ? i : m), 0);
  const chain: Cand[] = [];
  while (at >= 0 && cands.length) { chain.push(cands[at]); at = from[at]; }
  return chain.reverse();
  };
  /** 0 = in the middle between two sure hits of the followed player, 1 = as far off as it usually gets; null: not between two. */
  const offBeat = (t: number, beat: readonly number[]): number | null => {
    let i = 0, hi = beat.length; while (i < hi) { const m = (i + hi) >> 1; if (beat[m] <= t) i = m + 1; else hi = m; } if (i < 1 || i >= beat.length) return null;
    const g = beat[i] - beat[i - 1]; return g < 2 * ACROSS_FROM_S || g > RALLY_GAP_S + 0.4 ? null : Math.abs((t - beat[i - 1]) / g - BEAT_AT) / BEAT_SD;
  };
  let chain = chainWith(() => null, () => null, [], false);
  const second = secondCourt(chain.map((c) => ({ t: c.click?.t ?? c.t + delay, p: c.click ? 1 : 0 })), clicks, input.ground ?? []);
  let ours: (c: Cand) => number | undefined = () => undefined;
  for (let round = 0; second.proof && round < 2; round++) {
    const beat = chain.filter((c) => c.who === 'near' && (c.arm || c.shot !== null)).map((c) => c.t), last = chain;
    // Players change ends: the pattern of a hit is made of the hits in the minutes around it.
    const pattern = (who: 'near' | 'far') => {
      const made = new Map<number, Pattern | null>();
      return (t: number) => {
        const k = Math.floor(t / PART_S), old = made.get(k);
        if (old !== undefined) return old;
        const sound = (ok: (c: Cand) => boolean) => patternOf(last.flatMap((c) => (c.who === who && c.click && c.click.p > 0.3 && c.t >= (k - 1) * PART_S && c.t < (k + 2) * PART_S && ok(c) ? [point.get(c.click)!] : [])));
        const p = who === 'near' ? sound((c) => c.arm || c.shot !== null) : sound((c) => (offBeat(c.t, beat) ?? 9) < 1.5) ?? sound(() => true);
        made.set(k, p);
        return p;
      };
    };
    const near = pattern('near'), far = pattern('far');
    chain = chainWith(near, far, beat, true);
    ours = (c) => { const q = c.click && (c.who === 'near' ? near : far)(c.click.t); return !q ? undefined : oursOf(clamp(likeness(point.get(c.click!)!, q, input.source), LIKE_MIN, LIKE_MAX), c.who === 'far' ? rhythm(c.t, beat) / BEAT : 0, c.arm, c.shot !== null, c.who === 'near'); };
  }

  const contacts: Contact[] = chain.map((c) => {
    const own = c.shot !== null ? shots[c.shot] : null;
    const swung = shots.find((s) => !s.ballConfirmed && Math.abs(s.t - c.t) < 0.3);
    const read = c.who === 'near' ? own?.kind ?? swung?.kind ?? strokeAt(within(poses, c.t, 0.7), c.t, undefined, hand)?.kind ?? 'unknown' : 'unknown';
    const kind: StrokeKind = c.who === 'far' || read === 'overhead' ? read : sideAt(c.t) ?? read;
    return { t: c.t, who: c.who, kind, sound: !!c.click, arm: c.arm, ball: c.ball, sure: 1 / (1 + Math.exp(-(c.shot !== null ? 3 : c.score) / 2)), ours: ours(c), shot: c.shot };
  });
  // The followed player hit twice, as far apart as there and back, and the other's hit was too soft to hear: the ball came back, so it was hit.
  for (let i = contacts.length - 1; i > 0; i--) {
    const a = contacts[i - 1], b = contacts[i], g = b.t - a.t;
    if (b.shot !== null && shots[b.shot].serve) continue; // a serve answers nothing
    if (a.who === 'near' && b.who === 'near' && g >= 2 * ACROSS_FROM_S && g <= RALLY_GAP_S + 0.3) contacts.splice(i, 0, { t: a.t + 0.47 * g, who: 'far', kind: 'unknown', sound: false, arm: false, ball: false, sure: 0.4, shot: null });
  }
  /** Seen by the skeleton all the time and no fast arm. */
  const still = (a: number, b: number) => { const v: number[] = []; for (let i = placeOf(poses, a + 0.4); i < poses.length && poses[i].t < b - 0.1; i++) if (poses[i].t > a + 0.4 && speeds[i] !== null) v.push(speeds[i]!); return v.length >= 10 && v.reduce((m, q) => Math.max(m, q), 0) < REAL_TIME_PEAK; };
  return { contacts, rallies: ralliesOf(contacts, still, RALLY_GAP_S, contacts.flatMap((c) => (c.shot !== null && shots[c.shot].serve ? [c.t] : []))), delay, second };
}

/**
 * The followed player's strokes with the sound joined in: today's strokes at their better moment and side, and the ones only the sound found
 * with it. Numbered again. Today's strokes that are not `ballConfirmed` (a swing without a ball) are kept as they were, unless one is now a hit.
 */
export function strokesWithSound(shots: readonly Shot[], joined: JoinResult, poses: readonly PoseSample[], ball: BallTrackResult | null): Shot[] {
  if (joined.delay === null) return [...shots];
  const sorted = [...poses].sort((a, b) => a.t - b.t);
  const hand = guessHand(sorted);
  const flight = (ball?.segments ?? []).flatMap((s) => s.points).filter((p) => !p.interpolated).sort((a, b) => a.t - b.t);
  const speeds = new Map<Shot['hand'], (number | null)[]>(), speedsOf = (h: Shot['hand']) => { let v = speeds.get(h); if (!v) speeds.set(h, (v = wristSpeeds(sorted, h))); return v; };
  const out: Shot[] = joined.contacts.filter((c) => c.who === 'near').map((c) => {
    const own = c.shot === null ? null : shots[c.shot];
    if (own && !c.sound) return { ...own };
    const now = strokeAt(within(sorted, c.t, 0.7), c.t, undefined, hand);
    let at: { x: number; y: number } | null = null, d = 0.05;
    if (now?.wrist || own) for (const p of within(flight, c.t, 0.05)) if (Math.abs(p.t - c.t) < d) { const w = now?.wrist ?? own!.wrist; if (own ? Math.hypot(p.x - own.contact.x, p.y - own.contact.y) < 0.15 * Math.hypot(w.x, w.y) : c.ball) { d = Math.abs(p.t - c.t); at = { x: p.x, y: p.y }; } }
    const wrist = now?.wrist ?? own?.wrist ?? at ?? { x: 0, y: 0 };
    let peak = own?.peakWristSpeed ?? 0;
    if (!own) { const v = speedsOf(now?.hand ?? 'right'); around(sorted, c.t, 0.35, (p, i) => { if (Math.abs(p.t - c.t) <= 0.35 && (v[i] ?? 0) > peak) peak = v[i]!; }); }
    return {
      n: 0, t: c.t, kind: c.kind, hand: own?.hand ?? now?.hand ?? 'right', wrist, contact: at ?? own?.contact ?? wrist,
      feet: now?.feet ?? own?.feet ?? null, ballConfirmed: true, peakWristSpeed: peak, contactHeight: now?.contactHeight ?? own?.contactHeight ?? null, ...(own?.serve ? { serve: true } : null),
    };
  });
  for (const s of shots) if (!s.ballConfirmed && !out.some((o) => Math.abs(o.t - s.t) < 0.9)) out.push({ ...s });
  out.sort((a, b) => a.t - b.t);
  let n = 0;
  return out.map((s) => ({ ...s, n: s.ballConfirmed ? ++n : 0 }));
}
