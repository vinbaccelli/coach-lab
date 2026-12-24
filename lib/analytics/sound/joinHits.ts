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

export interface Contact {
  /** Contact moment in video seconds, the sound's travel taken off. */
  t: number;
  who: 'near' | 'far';
  kind: StrokeKind;
  /** What showed it. All three false = not seen or heard: the ball came back between two hits of the followed player, so it was hit. */
  sound: boolean; arm: boolean; ball: boolean;
  /** 0-1. */
  sure: number;
  /** The stroke found today that this is, if any (index in the given list). */
  shot: number | null;
}
export interface Rally { /** Contact times of its first and last hit. */ start: number; end: number; hits: number; near: number; far: number }
export interface JoinResult { contacts: Contact[]; rallies: Rally[]; /** Sound delay of the followed player (s); null = no sound used. */ delay: number | null; /** Why the sound was not used, for the console. */ why?: 'no sound' | 'no hits heard' | 'slow motion' | 'not this video' }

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
/** Below this top wrist speed (torso lengths / s) the clip is slow motion (shots.ts). */
const REAL_TIME_PEAK = 6;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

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
  const sure = clicks.filter((c) => c.p > 0.5).map((c) => c.t), seen = shots.filter((s) => s.ballConfirmed), use = (seen.length >= 3 ? seen : shots).map((s) => s.t);
  const hits = (d: number) => use.filter((t) => sure.some((c) => Math.abs(c - d - t) <= 0.06)).length;
  let best = 0, luck = 0, n = 0;
  for (let d = -0.02; d <= MAX_DELAY; d += 0.005) best = Math.max(best, hits(d));
  for (let d = 0.35; d < 3; d += 0.02) { luck += hits(d); n++; }
  return best >= 2 && best >= 0.4 * use.length && best >= 1 + (3 * luck) / n;
}

/** Hits joined into rallies. `newBall(a, b)`: between these two hits of the other side the followed player did not swing: a new ball. */
export function ralliesOf(contacts: readonly Pick<Contact, 't' | 'who'>[], newBall: (a: number, b: number) => boolean = () => false, gap = RALLY_GAP_S): Rally[] {
  const out: Rally[] = [];
  let last: Pick<Contact, 't' | 'who'> | null = null;
  for (const c of [...contacts].sort((a, b) => a.t - b.t)) {
    let r = out[out.length - 1];
    const fresh = !r || c.t - r.end > gap || (last?.who === 'far' && c.who === 'far' && newBall(last.t, c.t));
    last = c;
    if (fresh) { r = { start: c.t, end: c.t, hits: 0, near: 0, far: 0 }; out.push(r); }
    r.end = c.t; r.hits++; r[c.who]++;
  }
  return out;
}

interface Cand { t: number; click: HeardClick | null; shot: number | null; who: 'near' | 'far'; score: number; arm: boolean; ball: boolean }

export function joinHits(input: { clicks: readonly HeardClick[] | null; shots: readonly Shot[]; poses: readonly PoseSample[]; ball: BallTrackResult | null; ground?: readonly GroundClick[]; /** The sound is known to fit (serves.ts). */ fits?: boolean }): JoinResult {
  const { shots } = input;
  const today = (why: JoinResult['why']): JoinResult => {
    const contacts = shots.flatMap((s, i): Contact[] => (s.ballConfirmed ? [{ t: s.t, who: 'near', kind: s.kind, sound: false, arm: true, ball: true, sure: 0.8, shot: i }] : []));
    return { contacts, rallies: ralliesOf(contacts), delay: null, why };
  };
  const clicks = (input.clicks ?? []).filter((c) => c.p > 0.03);
  const poses = [...input.poses].sort((a, b) => a.t - b.t);
  const hand = guessHand(poses), speeds = wristSpeeds(poses, hand);
  const top = speeds.reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
  if (!input.clicks?.length) return today('no sound');
  if (!clicks.some((c) => c.p > 0.5)) return today('no hits heard');
  if (poses.length > 0 && top < REAL_TIME_PEAK && !input.fits) return today('slow motion');
  if (!input.fits && !soundFits(clicks, shots)) return today('not this video');

  const delay = soundDelay(clicks, shots, input.ball, input.ground);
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
    const open = median(body.filter((b) => Math.abs(b.t - t) <= 3).map((b) => b.open));
    if (Math.abs(open) < OPEN_MIN) return null; // filmed from the side: today's reading stands
    const now = body.filter((b) => b.t >= t - 0.15 && b.t <= t + 0.02), hands = now.flatMap((b) => (b.wrist === null ? [] : [b.wrist]));
    const near = body.reduce<(typeof body)[number] | null>((q, v) => (!q || Math.abs(v.t - t) < Math.abs(q.t - t) ? v : q), null);
    const balls = !near || Math.abs(near.t - t) > 0.7 ? [] : (input.ball?.segments ?? []).flatMap((s) => s.points).filter((p) => !p.interpolated && Math.abs(p.t - t) < 0.1).map((p) => (p.x - near.x) / near.len).filter((d) => Math.abs(d) <= 3.5);
    const v = (hands.length ? median(hands) : 0) + (balls.length ? clamp(median(balls), -1, 1) : 0);
    if (Math.abs(v) < 0.3) return null;
    return (v * Math.sign(open) > 0) === (hand === 'right') ? 'forehand' : 'backhand';
  };
  const armAt = (t: number): number | null => { let m: number | null = null; poses.forEach((p, i) => { const v = speeds[i]; if (v !== null && Math.abs(p.t - t) <= 0.12 && (m === null || v > m)) m = v; }); return m; };
  /** Share of the pictures around t in which the arm's speed could be measured; 0 when the player is not in any of them. */
  const seen = (t: number): number => { let n = 0, k = 0; poses.forEach((p, i) => { if (p.kps && Math.abs(p.t - t) <= 0.12) { n++; if (speeds[i] !== null) k++; } }); return n ? Math.max(0.01, k / n) : 0; };
  /** How far the ball is from the followed player around t, in torso lengths: the closest of what the tracker saw (it also follows strays). */
  const ballAt = (t: number): number | null => {
    const b = body.reduce<(typeof body)[number] | null>((q, v) => (!q || Math.abs(v.t - t) < Math.abs(q.t - t) ? v : q), null);
    if (!b || Math.abs(b.t - t) > 0.7) return null;
    let best: number | null = null;
    for (const s of input.ball?.segments ?? []) for (const p of s.points) { if (p.interpolated || Math.abs(p.t - t) > 0.07) continue; const d = Math.hypot(p.x - b.x, p.y - b.y) / b.len + (b.y - p.y > ABOVE * b.len ? 10 : 0); if (best === null || d < best) best = d; }
    return best;
  };
  const confirmed = shots.flatMap((s, i) => (s.ballConfirmed ? [{ s, i }] : []));
  const usual = median(clicks.filter((c) => c.p > 0.5).map((c) => c.loud));

  // Today's strokes take the click that belongs to them: the best one near their moment.
  const taken = new Map<HeardClick, number>();
  const bare: number[] = [];
  for (const { s, i } of confirmed) {
    const own = clicks.filter((c) => { const d = Math.abs(c.t - delay - s.t); return !taken.has(c) && (d <= OWN_S ? c.p > 0.2 : d <= OWN_FAR_S && c.p > 0.8); }).sort((a, b) => (b.p - 1.5 * Math.abs(b.t - delay - s.t)) - (a.p - 1.5 * Math.abs(a.t - delay - s.t)))[0];
    if (own) taken.set(own, i); else bare.push(i);
  }
  // At its own moment the click IS the stroke. Further off it may be the other player's: then it only counts for the stroke.
  const FORCED = 50, locked = (c: HeardClick, i: number) => Math.abs(c.t - delay - shots[i].t) <= LOCK_S;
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
    cands.push({ t: tn, click: c, shot: own ?? null, who: 'near', score: said + louder + swing + beside + 0.3 - (idle ? IDLE : 0) + (own === undefined ? 0 : locked(c, own) ? FORCED : BARE), arm: swing > 0.5, ball: beside > 0 });
    if ((own === undefined || !locked(c, own)) && tf >= 0) cands.push({ t: tf, click: c, shot: null, who: 'far', score: said - louder - swing + away, arm: false, ball: away > 0 });
  }
  cands.sort((a, b) => a.t - b.t);

  // The best chain.
  const best: number[] = [], from: number[] = [];
  cands.forEach((c, i) => {
    best[i] = c.score; from[i] = -1;
    for (let j = i - 1; j >= 0; j--) {
      const p = cands[j], g = c.t - p.t;
      if (p.click && p.click === c.click) continue;
      const both = c.shot !== null && p.shot !== null;
      let link: number;
      if (g > 2 * ACROSS_TO_S) link = -0.5; // another rally: either player starts it
      else if (p.who === c.who) link = g < SAME_MIN_S && !both ? -Infinity : g < 2 * ACROSS_FROM_S ? -3 : -1; // the other player's hit was not heard
      else link = g < ACROSS_MIN_S ? -Infinity : g < ACROSS_FROM_S ? -1.5 : g <= ACROSS_TO_S ? 1 : -2;
      const v = best[j] + link + c.score;
      if (v > best[i]) { best[i] = v; from[i] = j; }
    }
  });
  let at = best.reduce((m, v, i) => (v > best[m] ? i : m), 0);
  const chain: Cand[] = [];
  while (at >= 0 && cands.length) { chain.unshift(cands[at]); at = from[at]; }

  const contacts: Contact[] = chain.map((c) => {
    const own = c.shot !== null ? shots[c.shot] : null;
    const swung = shots.find((s) => !s.ballConfirmed && Math.abs(s.t - c.t) < 0.3);
    const read = c.who === 'near' ? own?.kind ?? swung?.kind ?? strokeAt(poses, c.t)?.kind ?? 'unknown' : 'unknown';
    const kind: StrokeKind = c.who === 'far' || read === 'overhead' ? read : sideAt(c.t) ?? read;
    return { t: c.t, who: c.who, kind, sound: !!c.click, arm: c.arm, ball: c.ball, sure: 1 / (1 + Math.exp(-(c.shot !== null ? 3 : c.score) / 2)), shot: c.shot };
  });
  // The followed player hit twice, as far apart as there and back, and the other's hit was too soft to hear: the ball came back, so it was hit.
  for (let i = contacts.length - 1; i > 0; i--) {
    const a = contacts[i - 1], b = contacts[i], g = b.t - a.t;
    if (a.who === 'near' && b.who === 'near' && g >= 2 * ACROSS_FROM_S && g <= RALLY_GAP_S + 0.3) contacts.splice(i, 0, { t: a.t + 0.47 * g, who: 'far', kind: 'unknown', sound: false, arm: false, ball: false, sure: 0.4, shot: null });
  }
  /** Seen by the skeleton all the time and no fast arm. */
  const still = (a: number, b: number) => { const v = poses.flatMap((p, i) => (p.t > a + 0.4 && p.t < b - 0.1 && speeds[i] !== null ? [speeds[i]!] : [])); return v.length >= 10 && Math.max(...v) < REAL_TIME_PEAK; };
  return { contacts, rallies: ralliesOf(contacts, still), delay };
}

/**
 * The followed player's strokes with the sound joined in: today's strokes at their better moment and side, and the ones only the sound found
 * with it. Numbered again. Today's strokes that are not `ballConfirmed` (a swing without a ball) are kept as they were, unless one is now a hit.
 */
export function strokesWithSound(shots: readonly Shot[], joined: JoinResult, poses: readonly PoseSample[], ball: BallTrackResult | null): Shot[] {
  if (joined.delay === null) return [...shots];
  const sorted = [...poses].sort((a, b) => a.t - b.t);
  const out: Shot[] = joined.contacts.filter((c) => c.who === 'near').map((c) => {
    const own = c.shot === null ? null : shots[c.shot];
    if (own && !c.sound) return { ...own };
    const now = strokeAt(sorted, c.t);
    let at: { x: number; y: number } | null = null, d = 0.05;
    if (now?.wrist || own) for (const s of ball?.segments ?? []) for (const p of s.points) if (!p.interpolated && Math.abs(p.t - c.t) < d) { const w = now?.wrist ?? own!.wrist; if (own ? Math.hypot(p.x - own.contact.x, p.y - own.contact.y) < 0.15 * Math.hypot(w.x, w.y) : c.ball) { d = Math.abs(p.t - c.t); at = { x: p.x, y: p.y }; } }
    const wrist = now?.wrist ?? own?.wrist ?? at ?? { x: 0, y: 0 };
    let peak = own?.peakWristSpeed ?? 0;
    if (!own) { const v = wristSpeeds(sorted, now?.hand ?? 'right'); sorted.forEach((p, i) => { if (Math.abs(p.t - c.t) <= 0.35 && (v[i] ?? 0) > peak) peak = v[i]!; }); }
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
