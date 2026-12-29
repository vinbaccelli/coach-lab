/**
 * AI Analytics — shots: when the player hit, which stroke, where contact was (plan item D3).
 *
 * Fuses two independent signals (research report §8):
 *  - POSE: the racket wrist's speed, in torso-lengths per second (so it does not depend on how big the
 *    player is in the image), peaks once per swing.
 *  - BALL: around a real hit, a ball flight changes direction or a new flight starts near the wrist.
 * A swing peak with a ball confirmation is a shot; without one it is still reported (the ball is often
 * lost on the racket) but marked unconfirmed (a shadow swing looks the same to the pose alone).
 *
 * Stroke side is read in the body's own frame (left shoulder -> right shoulder), so it works filmed
 * from behind or from the front. Pure, unit-tested.
 */
import type { BallSegment, BallTrackResult } from '@/lib/analytics/ball/track';
import { chooseBallPieces } from '@/lib/analytics/ball/ballPieces';

export interface Kp { x: number; y: number; score: number; name: string }
export interface PoseSample { t: number; kps: Kp[] | null }
export interface Pt { x: number; y: number }

export type StrokeKind = 'forehand' | 'backhand' | 'overhead' | 'unknown';
export type Hand = 'right' | 'left';

export interface Shot {
  n: number;
  /** Contact time (s). */
  t: number;
  kind: StrokeKind;
  hand: Hand;
  /** Racket wrist at contact. */
  wrist: Pt;
  /** Best contact point: the ball where the ball confirms it, else the wrist. */
  contact: Pt;
  /** Midpoint of the ankles at contact (a ground point, for court maps). */
  feet: Pt | null;
  /** The ball tracker saw the ball change direction / start a new flight here. */
  ballConfirmed: boolean;
  /** Peak racket-wrist speed, torso lengths per second. */
  peakWristSpeed: number;
  /** Contact height in the body: 0 = hips, 1 = shoulders (can be <0 or >1). */
  contactHeight: number | null;
  /** A serve, read from the skeleton (lib/analytics/sound/serves.ts); its kind is 'overhead'. */
  serve?: boolean;
}

export interface ShotOptions {
  /** Minimum peak wrist speed for a swing, torso lengths per second. */
  minPeak?: number;
  /** Two swings closer than this are one. */
  minGapSec?: number;
  /** Override the racket hand (otherwise the faster wrist over the clip). */
  hand?: Hand;
  minScore?: number;
  /** The picture's width (px): flights are then read only from the pieces that are the ball (ballPieces.ts), not from a sock or the shorts. */
  videoW?: number;
}

const DEF = { minPeak: 6, minGapSec: 0.7, minScore: 0.3 };
/**
 * Faster than this (torso lengths per second) is a skeleton glitch, not a wrist: measured on a real clip,
 * real forehand peaks were 10-13 while a one-frame pose jump read 21-30.
 */
const MAX_PLAUSIBLE_WRIST = 20;
/** Ball within this many torso lengths of the racket wrist can be on the racket (arm end + racket). */
const RACKET_REACH = 1.6;

function kp(kps: Kp[] | null, name: string, minScore: number): Kp | null {
  const k = kps?.find((p) => p.name === name);
  return k && k.score >= minScore && Number.isFinite(k.x) && Number.isFinite(k.y) ? k : null;
}
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function torso(kps: Kp[] | null, s: number): { len: number; shL: Kp; shR: Kp; hpL: Kp; hpR: Kp; sh: Pt; hip: Pt } | null {
  const shL = kp(kps, 'left_shoulder', s), shR = kp(kps, 'right_shoulder', s);
  const hpL = kp(kps, 'left_hip', s), hpR = kp(kps, 'right_hip', s);
  if (!shL || !shR || !hpL || !hpR) return null;
  const sh = mid(shL, shR), hip = mid(hpL, hpR);
  const len = Math.hypot(sh.x - hip.x, sh.y - hip.y);
  return len > 1 ? { len, shL, shR, hpL, hpR, sh, hip } : null;
}

/** Normalised wrist speed per sample (torso lengths / s), null where it cannot be measured. */
export function wristSpeeds(poses: PoseSample[], hand: Hand, minScore = DEF.minScore): Array<number | null> {
  const name = `${hand}_wrist`;
  const out: Array<number | null> = poses.map(() => null);
  for (let i = 1; i < poses.length; i++) {
    const a = poses[i - 1], b = poses[i];
    const dt = b.t - a.t;
    if (!(dt > 0) || dt > 0.15) continue;
    const wa = kp(a.kps, name, minScore), wb = kp(b.kps, name, minScore);
    const tb = torso(b.kps, minScore) ?? torso(a.kps, minScore);
    if (!wa || !wb || !tb) continue;
    const v = Math.hypot(wb.x - wa.x, wb.y - wa.y) / dt / tb.len;
    out[i] = v <= MAX_PLAUSIBLE_WRIST ? v : null;
  }
  // 3-sample centred average: one noisy wrist jump is not a swing.
  return out.map((v, i) => {
    const w = [out[i - 1], v, out[i + 1]].filter((x): x is number => x !== null && x !== undefined);
    return v === null ? null : w.reduce((s, x) => s + x, 0) / w.length;
  });
}

function p90(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(0.9 * (s.length - 1))];
}

/** The racket hand: the wrist that moves faster over the clip. */
export function guessHand(poses: PoseSample[], minScore = DEF.minScore): Hand {
  const r = wristSpeeds(poses, 'right', minScore).filter((x): x is number => x !== null);
  const l = wristSpeeds(poses, 'left', minScore).filter((x): x is number => x !== null);
  return p90(l) > p90(r) ? 'left' : 'right';
}

function classify(kps: Kp[] | null, hand: Hand, s: number): { kind: StrokeKind; height: number | null } {
  const tr = torso(kps, s);
  const w = kp(kps, `${hand}_wrist`, s);
  if (!tr || !w) return { kind: 'unknown', height: null };
  const height = (tr.hip.y - w.y) / (tr.hip.y - tr.sh.y || 1);
  const nose = kp(kps, 'nose', s);
  if (nose && w.y < nose.y - 0.3 * tr.len) return { kind: 'overhead', height };
  // Which side of the body the racket wrist is on, in the body's own left->right axis.
  const ax = tr.shR.x - tr.shL.x, ay = tr.shR.y - tr.shL.y;
  const side = ((w.x - tr.sh.x) * ax + (w.y - tr.sh.y) * ay) / (Math.hypot(ax, ay) || 1);
  if (Math.abs(side) < 0.1 * tr.len) return { kind: 'unknown', height };
  const onRacketSide = hand === 'right' ? side > 0 : side < 0;
  return { kind: onRacketSide ? 'forehand' : 'backhand', height };
}

/**
 * The stroke the player is making at time `t`, read from the skeleton alone (for a contact the USER marked where the
 * detector found no shot). Looks at the pose nearest `t` (within 0.25 s) and, when the side of the body is not clear
 * there, at the poses in the 0.3 s before it. Null when there is no usable pose near `t`.
 */
/** `known`: the racket hand, when the caller has it (then `poses` may be only the pictures around t). */
export function strokeAt(poses: PoseSample[], t: number, minScore = DEF.minScore, known?: Hand): { kind: StrokeKind; hand: Hand; wrist: Pt | null; feet: Pt | null; contactHeight: number | null } | null {
  const near = poses.filter((p) => p.kps && Math.abs(p.t - t) <= 0.25).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  if (!near) return null;
  const hand = known ?? guessHand(poses, minScore);
  let cls = classify(near.kps, hand, minScore);
  if (cls.kind === 'unknown') {
    const before = poses.filter((p) => p.kps && p.t < near.t && p.t >= near.t - 0.3).sort((a, b) => b.t - a.t);
    for (const p of before) { const c = classify(p.kps, hand, minScore); if (c.kind !== 'unknown') { cls = { kind: c.kind, height: cls.height ?? c.height }; break; } }
  }
  const w = kp(near.kps, `${hand}_wrist`, minScore);
  const aL = kp(near.kps, 'left_ankle', minScore), aR = kp(near.kps, 'right_ankle', minScore);
  return { kind: cls.kind, hand, wrist: w ? { x: w.x, y: w.y } : null, feet: aL && aR ? mid(aL, aR) : null, contactHeight: cls.height };
}

/**
 * Ball evidence of a hit around swing peak `t`. Measured on a real clip: the incoming flight ENDS at the
 * racket and the outgoing flight STARTS there, both within ~0.1 s of the racket-wrist speed peak and
 * within RACKET_REACH torso lengths of the wrist. A bounce is never contact (it is on the ground).
 * Contact time is the incoming flight's end when it is seen, else the outgoing flight's start.
 */
function ballConfirm(ball: BallTrackResult | null, t: number, wristAt: (t: number) => Pt | null, torsoLen: number): { t: number; at: Pt } | null {
  if (!ball) return null;
  const reach = RACKET_REACH * torsoLen;
  const near = (time: number, p: Pt) => {
    const w = wristAt(time);
    return w ? Math.hypot(p.x - w.x, p.y - w.y) : Infinity;
  };
  let incoming: { t: number; at: Pt; d: number } | null = null;
  let outgoing: { t: number; at: Pt; d: number } | null = null;
  for (const s of ball.segments) {
    const end = s.points[s.points.length - 1];
    if (s.end >= t - 0.3 && s.end <= t + 0.1) {
      const d = near(s.end, end);
      if (d <= reach && (!incoming || d < incoming.d)) incoming = { t: s.end, at: { x: end.x, y: end.y }, d };
    }
    const first = s.points[0];
    if (s.start >= t - 0.15 && s.start <= t + 0.3) {
      const d = near(s.start, first);
      if (d <= reach && (!outgoing || d < outgoing.d)) outgoing = { t: s.start, at: { x: first.x, y: first.y }, d };
    }
  }
  for (const e of ball.events) {
    if (e.kind !== 'deflection' || e.t < t - 0.2 || e.t > t + 0.2) continue;
    const d = near(e.t, e);
    if (d <= reach && (!incoming || d < incoming.d)) incoming = { t: e.t, at: { x: e.x, y: e.y }, d };
  }
  // Contact is the last moment the incoming ball is seen at the racket: right after it, the swing is already
  // in its follow-through (measured: a midpoint 0.15 s later read a forehand follow-through as a backhand).
  return incoming ?? outgoing;
}

/** A hit seen on the ball alone: the ball within this many torso lengths of the middle of the followed player's torso (measured 1.2-2.2, the widest a forehand at full stretch)... */
const HIT_REACH = 2.5;
/** One player's strokes are at least this far apart in real time (s): two signs closer than this are the same stroke. */
const ONE_STROKE_S = 0.9;
/** ...leaving up the picture at least this fast (torso lengths per second; measured 5.2-15). A ball rising off the ground does up to 5.8: a flight that starts at a bounce never counts. */
const HIT_LEAVES = 5;

/**
 * Hits read from the ball (KNOWN_ISSUES 113): filmed from behind, the body hides the racket wrist at most hits, so no swing is seen, but
 * the ball leaves the racket beside the player. Either the ball's own turn (track.ts `racket`), or, where the ball was lost on the
 * racket, a flight that starts there and leaves fast. Real-time clips only: slow motion never reaches these speeds.
 */
function ballHits(ball: BallTrackResult, pieces: readonly BallSegment[], torsoAt: (t: number) => { c: Pt; len: number } | null): Array<{ t: number; at: Pt }> {
  const beside = (t: number, p: Pt) => { const b = torsoAt(t); return !!b && Math.hypot(p.x - b.c.x, p.y - b.c.y) <= HIT_REACH * b.len; };
  const hits = ball.events.filter((e) => e.racket && beside(e.t, e)).map((e) => ({ t: e.t, at: { x: e.x, y: e.y } }));
  for (const s of pieces) {
    const a = s.points[0], z = s.points[Math.min(4, s.points.length - 1)], b = torsoAt(s.start);
    if (!b || !(z.t > a.t) || !beside(a.t, a) || (a.y - z.y) / (z.t - a.t) < HIT_LEAVES * b.len) continue;
    if (ball.events.some((e) => e.kind === 'bounce' && Math.abs(e.t - a.t) < 0.08) || hits.some((h) => Math.abs(h.t - a.t) < 0.35)) continue;
    // The flight may be seen first when the ball has already crossed the body: the hit is where the ball was LAST seen coming in.
    const close = (p: Pt) => Math.hypot(p.x - a.x, p.y - a.y) <= HIT_REACH * b.len; // not the racket's own frame on the other side of the body
    const turn = ball.events.filter((e) => e.kind === 'deflection' && e.t <= a.t + 0.05 && e.t >= a.t - 0.4 && beside(e.t, e) && close(e)).pop();
    const last = pieces.filter((q) => q !== s && q.end <= a.t + 0.02 && q.end >= a.t - 0.25).map((q) => q.points[q.points.length - 1]).filter((p) => beside(p.t, p) && close(p)).pop();
    const from = turn ?? last ?? a;
    hits.push({ t: from.t, at: { x: from.x, y: from.y } });
  }
  return hits.sort((p, q) => p.t - q.t);
}

/** The ball may be out of sight around a hit at most this long (s). */
const LOST_AT_HIT = 0.75;

/**
 * How near (px) the line of a leaving flight, followed back for `gap` seconds, comes to the player, and which share of `gap` back that is.
 * Near the camera the ball crosses the picture faster than where it is seen again, so the line is followed up to twice as far.
 */
function ledBack(out: BallSegment, to: Pt, gap: number): { d: number; u: number } {
  const a = out.points[0], z = out.points[Math.min(4, out.points.length - 1)], vx = (z.x - a.x) / (z.t - a.t), vy = (z.y - a.y) / (z.t - a.t);
  let near = { d: Infinity, u: 0 };
  for (let u = 0; u <= 1.0001; u += 0.05) { const d = Math.hypot(a.x - vx * 2 * gap * u - to.x, a.y - vy * 2 * gap * u - to.y); if (d < near.d) near = { d, u }; }
  return near;
}

/**
 * Hits between two flights: the ball comes in to the player, is lost there, and the next flight leaves fast up the picture on a line that
 * leads back to the player. Films with few pictures a second show the ball again only when it is metres away, where `ballHits` does not
 * look. The two flights together are the sign; either one alone is not.
 */
function hitsBetween(ball: BallTrackResult, pieces: readonly BallSegment[], torsoAt: (t: number) => { c: Pt; len: number } | null): Array<{ t: number; at: Pt }> {
  const order = [...pieces].sort((p, q) => p.start - q.start), hits: Array<{ t: number; at: Pt }> = [];
  for (const out of order) {
    const a = out.points[0], z = out.points[Math.min(4, out.points.length - 1)], b = torsoAt(a.t);
    if (!b || !(z.t > a.t) || (a.y - z.y) / (z.t - a.t) < HIT_LEAVES * b.len) continue;
    if (ball.events.some((e) => e.kind === 'bounce' && Math.abs(e.t - a.t) < 0.08)) continue;
    const from = order.filter((p) => p !== out && p.end <= a.t + 0.02 && p.end >= a.t - LOST_AT_HIT).sort((p, q) => q.end - p.end)[0];
    if (!from) continue;
    const last = from.points[from.points.length - 1], early = from.points[Math.max(0, from.points.length - 6)], c = torsoAt(last.t);
    const far = (p: Pt, q: { c: Pt }) => Math.hypot(p.x - q.c.x, p.y - q.c.y);
    if (!c || far(last, c) > HIT_REACH * c.len || far(early, c) <= far(last, c)) continue; // it did not come in to the player
    const gap = a.t - last.t, near = ledBack(out, b.c, gap);
    if (near.d > HIT_REACH * b.len) continue;
    // Where the ball was going when it was lost: it may cross the body before the hit. Never farther out than an arm and a racket.
    const t = Math.max(last.t, a.t - gap * near.u), on = torsoAt(t) ?? c, vx = last.t > early.t ? (last.x - early.x) / (last.t - early.t) : 0, side = 1.5 * on.len;
    hits.push({ t, at: { x: Math.min(Math.max(last.x + vx * (t - last.t), Math.min(last.x, on.c.x - side)), Math.max(last.x, on.c.x + side)), y: last.y } });
  }
  return hits;
}

export function detectShots(poses: PoseSample[], ball: BallTrackResult | null, options: ShotOptions = {}): Shot[] {
  const o = { ...DEF, ...options };
  const ordered = [...poses].sort((a, b) => a.t - b.t);
  const hand = o.hand ?? guessHand(ordered, o.minScore);
  const sp = wristSpeeds(ordered, hand, o.minScore);

  // Peaks: the highest sample within ±minGap/2, above the swing threshold.
  const peaks: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const v = sp[i];
    if (v === null || v < o.minPeak) continue;
    let isMax = true;
    for (let j = 0; j < ordered.length && isMax; j++) {
      if (j === i || Math.abs(ordered[j].t - ordered[i].t) > o.minGapSec / 2) continue;
      const u = sp[j];
      if (u !== null && (u > v || (u === v && j < i))) isMax = false;
    }
    if (isMax) peaks.push(i);
  }

  // Slow motion: the swing thresholds and windows above are in real time. A clip whose fastest wrist never reaches the
  // swing threshold is slowed down (measured: the 8x slow-motion demo peaks at 1.7 torso lengths/s, real forehands at
  // 10-13), so windows are stretched by the factor that would bring its peak to a real swing (10).
  const clipMax = sp.reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
  const slow = clipMax >= 0.5 && clipMax < o.minPeak ? Math.min(10, 10 / clipMax) : 1;

  const wristAtFor = (time: number): Pt | null => {
    let best = -1, bd = Infinity;
    for (let j = 0; j < ordered.length; j++) { const d = Math.abs(ordered[j].t - time); if (d < bd) { bd = d; best = j; } }
    return best >= 0 && bd <= 0.1 ? kp(ordered[best].kps, `${hand}_wrist`, o.minScore) : null;
  };

  /** Build one shot at pose sample `i`. `voteSec`: how far back the stroke side is read; `peak`: the swing's top speed. */
  const makeShot = (i: number, conf: { t: number; at: Pt } | null, voteSec: number, peak: number): Shot | null => {
    const s = ordered[i];
    const tr = torso(s.kps, o.minScore);
    // The wrist may be hidden behind the body when the ball itself shows the hit: then the ball is the best place for the hand.
    const w = kp(s.kps, `${hand}_wrist`, o.minScore) ?? (conf ? conf.at : null);
    if (!w || !tr) return null;
    // Pose at the contact moment (the ball's time when confirmed), for classification.
    const at = conf ? ordered.reduce((b, p) => (Math.abs(p.t - conf.t) < Math.abs(b.t - conf.t) ? p : b), s) : s;
    const atContact = classify(at.kps ?? s.kps, hand, o.minScore);
    // Stroke side is read during the SWING into contact: the frames up to `voteSec` before contact where the racket
    // wrist moves at >= 40% of this swing's peak speed (a standing arm says nothing about the stroke). Measured on
    // a real clip: a contact detected 0.1-0.3 s late caught the follow-through, racket over the opposite
    // shoulder, and read a forehand as a backhand.
    const tc = conf ? conf.t : s.t;
    const fast = 0.4 * peak;
    const votes = { forehand: 0, backhand: 0, overhead: 0 };
    for (let j = 0; j < ordered.length; j++) {
      const p = ordered[j];
      if (p.t < tc - voteSec || p.t > tc - 0.02) continue;
      const v = sp[j];
      if (v === null || v < fast) continue;
      const k = classify(p.kps, hand, o.minScore).kind;
      if (k !== 'unknown') votes[k]++;
    }
    const best = (Object.keys(votes) as Array<keyof typeof votes>).sort((x, y) => votes[y] - votes[x])[0];
    const cls = { kind: votes[best] > 0 ? best : atContact.kind, height: atContact.height };
    const aL = kp(at.kps, 'left_ankle', o.minScore), aR = kp(at.kps, 'right_ankle', o.minScore);
    const wAt = kp(at.kps, `${hand}_wrist`, o.minScore) ?? w;
    return {
      n: 0,
      t: conf ? conf.t : s.t,
      kind: cls.kind,
      hand,
      wrist: { x: wAt.x, y: wAt.y },
      contact: conf ? conf.at : { x: wAt.x, y: wAt.y },
      feet: aL && aR ? mid(aL, aR) : null,
      ballConfirmed: !!conf,
      peakWristSpeed: peak,
      contactHeight: cls.height,
    };
  };

  /**
   * The side of the body the ball is hit on, for a player seen from behind or from the front: forehand on the racket hand's side. Which
   * way the body faces is the middle value of the HIPS over six seconds: the skeleton swapped the shoulders for 2.6 s on IMG_6768, never the hips. Null from the side, or in front of the body.
   */
  const sideOf = (t: number, at: Pt): StrokeKind | null => {
    const near = bodies.filter((b) => Math.abs(b.t - t) <= 3);
    const now = torsoAt(t);
    if (near.length < 3 || !now) return null;
    const open = near.map((b) => b.open).sort((p, q) => p - q)[near.length >> 1];
    const side = ((at.x - now.c.x) / now.len) * Math.sign(open);
    if (Math.abs(open) < 0.12 || Math.abs(side) < 0.4) return null;
    return (side > 0) === (hand === 'right') ? 'forehand' : 'backhand';
  };
  const bodies = ordered.flatMap((p) => { const q = torso(p.kps, o.minScore); return q ? [{ t: p.t, c: mid(q.sh, q.hip), len: q.len, open: (q.hpR.x - q.hpL.x) / q.len }] : []; });
  const torsoAt = (time: number): { c: Pt; len: number } | null => {
    // The skeleton can miss up to a second (a device that drops pictures): the body is then between where it was and where it is next.
    const next = bodies.findIndex((v) => v.t > time);
    const a = bodies[next < 0 ? bodies.length - 1 : next - 1], b = next < 0 ? undefined : bodies[next];
    if (a && time - a.t <= 0.05) return a;
    if (b && b.t - time <= 0.05) return b;
    if (a && b && b.t - a.t <= 1.3) { const k = (time - a.t) / (b.t - a.t); return { c: { x: a.c.x + (b.c.x - a.c.x) * k, y: a.c.y + (b.c.y - a.c.y) * k }, len: a.len + (b.len - a.len) * k }; }
    return a && time - a.t <= 0.15 ? a : b && b.t - time <= 0.15 ? b : null;
  };

  let shots: Shot[] = [];
  for (const i of peaks) {
    const tr = torso(ordered[i].kps, o.minScore);
    if (!tr) continue;
    const conf = ballConfirm(ball, ordered[i].t, wristAtFor, tr.len);
    const shot = makeShot(i, conf, 0.3, sp[i] ?? 0);
    if (shot) shots.push(shot);
  }

  // Ball first: a hit is the ball changing direction AT the racket wrist, at any speed. The wrist-peak pass needs a
  // swing at real-time speed with the ball found within 0.3 s of it; in slow motion the ball is hit up to a second
  // after the wrist's top speed. A direction change with the racket hand there, and the hand moving, is a shot.
  // Only in slow motion: in a real-time clip the wrist-peak pass already finds every swing, and this pass measured
  // false shots there (a ball passing the hand of a standing player).
  if (ball && slow > 1) {
    const keep = Math.min(2, 0.4 * slow);
    for (const e of ball.events) {
      if (e.kind !== 'deflection') continue;
      if (shots.some((x) => x.ballConfirmed && Math.abs(x.t - e.t) < keep)) continue;
      let ni = -1, nd = Infinity;
      for (let j = 0; j < ordered.length; j++) { const d = Math.abs(ordered[j].t - e.t); if (d < nd) { nd = d; ni = j; } }
      if (ni < 0 || nd > 0.1) continue;
      const tr = torso(ordered[ni].kps, o.minScore);
      const w = kp(ordered[ni].kps, `${hand}_wrist`, o.minScore);
      if (!tr || !w || Math.hypot(e.x - w.x, e.y - w.y) > RACKET_REACH * tr.len) continue;
      // The racket hand must be moving around the hit (a ball bouncing off a resting hand is not a shot).
      let local = 0;
      for (let j = 0; j < ordered.length; j++) {
        const v = sp[j];
        if (v !== null && ordered[j].t >= e.t - 0.5 * slow && ordered[j].t <= e.t + 0.1 && v > local) local = v;
      }
      if (local < 0.5 * clipMax) continue;
      const shot = makeShot(ni, { t: e.t, at: { x: e.x, y: e.y } }, 0.3 * slow, local);
      if (!shot) continue;
      // The ball now confirms this swing: drop an unconfirmed wrist-peak guess it replaces.
      shots = shots.filter((x) => x.ballConfirmed || Math.abs(x.t - e.t) > keep);
      shots.push(shot);
    }
  }

  const pieces = !ball ? [] : o.videoW ? chooseBallPieces(ball.segments, o.videoW) : ball.segments;
  // Real time: a swing seen in the skeleton, with the ball leaving fast right after it from near the player: the ball was only lost on the racket.
  if (ball && slow === 1) for (const x of shots) {
    if (x.ballConfirmed || shots.some((y) => y.ballConfirmed && Math.abs(y.t - x.t) < ONE_STROKE_S)) continue;
    const out = pieces.find((s) => {
      const a = s.points[0], z = s.points[Math.min(4, s.points.length - 1)], b = torsoAt(x.t);
      return !!b && z.t > a.t && a.t >= x.t - 0.05 && (a.y - z.y) / (z.t - a.t) >= HIT_LEAVES * b.len
        && ((a.t <= x.t + 0.25 && Math.hypot(a.x - b.c.x, a.y - b.c.y) <= 4 * b.len) || (a.t <= x.t + 0.5 && ledBack(s, b.c, a.t - x.t).d <= HIT_REACH * b.len))
        && !ball.events.some((e) => e.kind === 'bounce' && Math.abs(e.t - a.t) < 0.08);
    });
    if (out) x.ballConfirmed = true;
  }
  // Real time: every hit the ball shows beside the player is a stroke, whether or not the wrist was seen swinging.
  if (ball && slow === 1) {
    const hits = ballHits(ball, pieces, torsoAt);
    for (const h of hitsBetween(ball, pieces, torsoAt)) if (!hits.some((q) => Math.abs(q.t - h.t) < ONE_STROKE_S)) hits.push(h);
    hits.sort((p, q) => p.t - q.t);
    // A "contact" at the moment the ball bounces, with the real hit right beside it (IMG_3904, 6.57 s and 6.89 s): one stroke, the hit.
    const atBounce = (x: Shot) => ball.events.some((e) => e.kind === 'bounce' && Math.abs(e.t - x.t) < 0.08);
    const real = [...hits.map((h) => h.t), ...shots.filter((x) => x.ballConfirmed && !atBounce(x)).map((x) => x.t)];
    shots = shots.filter((x) => !(x.ballConfirmed && atBounce(x) && real.some((t) => Math.abs(t - x.t) < ONE_STROKE_S)));
    for (const h of hits) {
      const own = shots.filter((x) => x.ballConfirmed && Math.abs(x.t - h.t) < ONE_STROKE_S).sort((p, q) => Math.abs(p.t - h.t) - Math.abs(q.t - h.t))[0];
      const kind = sideOf(h.t, h.at);
      if (own) { if (kind && Math.abs(own.t - h.t) < 0.35 && own.kind !== 'overhead') own.kind = kind; continue; }
      let ni = -1, nd = 0.7;
      for (let j = 0; j < ordered.length; j++) { const d = Math.abs(ordered[j].t - h.t); if (d < nd && torso(ordered[j].kps, o.minScore)) { nd = d; ni = j; } }
      if (ni < 0) continue;
      let local = 0;
      for (let j = 0; j < ordered.length; j++) { const v = sp[j]; if (v !== null && Math.abs(ordered[j].t - h.t) <= 0.35 && v > local) local = v; }
      const shot = makeShot(ni, h, 0.3, local);
      if (!shot) continue;
      if (nd > 0.15) { shot.kind = kind ?? 'unknown'; shot.wrist = h.at; shot.feet = null; shot.contactHeight = null; } // no skeleton at the hit itself
      else if (kind && shot.kind !== 'overhead') shot.kind = kind;
      shots = shots.filter((x) => x.ballConfirmed || Math.abs(x.t - h.t) > 0.5);
      shots.push(shot);
    }
  }
  shots.sort((x, y) => x.t - y.t);
  shots.forEach((x, k) => { x.n = k + 1; });
  return shots;
}
