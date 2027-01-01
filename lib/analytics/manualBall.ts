/**
 * AI Analytics — what the user tells the app about the ball (pure, unit-tested).
 *
 * The foundation: the user is always in control. The tracker finds the bounce by itself; when it cannot (or is wrong), the
 * user taps the frame where the ball touches the ground, or says it is not in the video. A tap is a real measurement (a time
 * and a place), so it unlocks the max height, the landing spot and the speed for that shot. What the user says wins over
 * what the tracker found. Kept per video in lib/analytics/store.ts.
 */

import type { BallSegment } from '@/lib/analytics/ball/track';
import { trackerBallPieces } from '@/lib/analytics/ball/ballPieces';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { strokeAt, type Hand, type Pt, type StrokeKind } from '@/lib/analytics/shots';

/** A ball position the user placed on a frame where the tracker had lost it (video time, video pixels). */
/** `auto`: the app followed the ball here after a click (chain, video follow); absent = the user clicked it. A later click replaces the auto points around it, never another click. */
export interface ManualPoint { t: number; x: number; y: number; auto?: boolean }
/** The user says the ball is NOT in the frame at this time (so the gap there is answered). */
/** "No ball here" at `t`. With `from`, it also clears the ball track after `from` (the last good frame) up to `t`. */
export interface AbsentAt { t: number; from?: number }
/** A bounce the user placed: video time and the place in the picture (video pixels). */
export interface ManualBounce { t: number; x: number; y: number }
/** The user says this shot's ball has no bounce in the video (left the frame, hit the net...). */
export interface NoBounce { shotT: number; none: true }
/** The user says: the racket met the ball HERE (video time and place). `shotT` = the shot's tracker time it corrects. */
export interface ManualContact { shotT: number; t: number; x: number; y: number }
/** A shot the user ADDED (the detector found none there): where the racket met the ball, and the stroke read from the pose. */
export interface ManualShot { t: number; x: number; y: number; kind: StrokeKind; hand: Hand; feet: Pt | null; contactHeight: number | null }
/** A tracker piece the user said is NOT the ball. A piece is identified by its track and its first time. */
export interface RejectedPiece { track: number; start: number }
export interface ManualBall {
  bounces: ManualBounce[]; none: NoBounce[]; points: ManualPoint[]; absent: AbsentAt[]; contacts?: ManualContact[]; shots?: ManualShot[];
  /** Tracker pieces the user said are not the ball (hidden everywhere: the editor, the trail, the numbers). */
  rejected?: RejectedPiece[];
  /** "Start over": every tracker piece is ignored, only the user's own path counts. */
  ignoreTracker?: boolean;
  /** The user said which stroke a shot is (2026-12-16: an added backhand was read as a forehand). `t` = the shot's time. */
  strokes?: StrokeSay[];
  /** "No contact here": the user said there is no hit at these times (a detected shot there is dropped). */
  noShots?: Array<{ t: number }>;
}
export interface StrokeSay { t: number; kind: 'forehand' | 'backhand' }

/** The user says the shot at `shotT` is a forehand or a backhand (replaces an earlier say for that shot). */
export function setStroke(m: ManualBall, shotT: number, kind: 'forehand' | 'backhand', slow: number): ManualBall {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  return { ...m, strokes: [...(m.strokes ?? []).filter((q) => Math.abs(q.t - shotT) > lim), { t: shotT, kind }] };
}

/** The racket hand was read wrong: every forehand becomes a backhand and the other way round (KNOWN_ISSUES 148). Serves and unknown strokes stay. */
export function swapStrokes(m: ManualBall, shots: readonly { t: number; kind: StrokeKind; n?: number | null }[], slow: number): ManualBall {
  return shots.filter((s) => s.n && (s.kind === 'forehand' || s.kind === 'backhand')).reduce((q, s) => setStroke(q, s.t, s.kind === 'forehand' ? 'backhand' : 'forehand', slow), m);
}

export const EMPTY_MANUAL: ManualBall = { bounces: [], none: [], points: [], absent: [] };

/** Shots closer than this (video seconds, per slow-motion factor) count as the same shot when the analysis is run again. */
const SAME_SHOT_S = 0.3;

/** Where one shot's flight ends and the next begins: bounces by the user are matched to the shot before them. */
export function shotWindow(shotT: number, nextShotT: number | undefined, slow: number, maxFlightS = 2.6): [number, number] {
  return [shotT + 0.08 * slow, Math.min((nextShotT ?? Infinity) - 0.02, shotT + maxFlightS * slow)];
}

/** The bounce the user placed for the shot at `shotT`, inside its flight window (the earliest one), or null. */
export function manualBounceFor(m: ManualBall, window: [number, number]): ManualBounce | null {
  const hit = m.bounces.filter((b) => b.t > window[0] && b.t < window[1]).sort((p, q) => p.t - q.t);
  return hit[0] ?? null;
}

/** Did the user say this shot has no bounce? */
export function saidNoBounce(m: ManualBall, shotT: number, slow: number): boolean {
  return m.none.some((n) => Math.abs(n.shotT - shotT) <= SAME_SHOT_S * Math.max(1, slow));
}

/** The user tapped a bounce for the shot at `shotT`: it replaces any earlier tap or "no bounce" for that shot. */
export function placeBounce(m: ManualBall, shotT: number, window: [number, number], b: ManualBounce, slow: number): ManualBall {
  const cleared = clearShot(m, shotT, window, slow);
  return { ...cleared, bounces: [...cleared.bounces, { t: b.t, x: b.x, y: b.y }] };
}

/** The user says the shot has no bounce in the video. */
export function markNoBounce(m: ManualBall, shotT: number, window: [number, number], slow: number): ManualBall {
  const cleared = clearShot(m, shotT, window, slow);
  return { ...cleared, none: [...cleared.none, { shotT, none: true }] };
}

/** Forget what the user said about this shot (go back to what the tracker found). */
export function clearShot(m: ManualBall, shotT: number, window: [number, number], slow: number): ManualBall {
  return {
    ...m,
    bounces: m.bounces.filter((b) => !(b.t > window[0] && b.t < window[1])),
    none: m.none.filter((n) => Math.abs(n.shotT - shotT) > SAME_SHOT_S * Math.max(1, slow)),
  };
}

// ── Gaps in the ball track: ask the user wherever the tracker lost the ball ───────────────────────────────────────

/** A stretch of a shot's flight where no ball was tracked (video seconds). */
export interface TrackGap { shotT: number; t0: number; t1: number }
/** A gap shorter than this (real seconds) is not worth asking about. */
export const MIN_GAP_REAL_S = 0.12;
/** At most this many gaps are asked per shot (the longest ones). */
export const MAX_GAPS_PER_SHOT = 3;

/**
 * Where the ball is not tracked inside one shot's flight. `covered`: the tracked time spans (video seconds), `from`..`to`: the part
 * of the flight to look at (contact to the bounce, or the end of the window). Spans the user already filled with a tap are covered.
 */
export function trackingGaps(shotT: number, from: number, to: number, covered: ReadonlyArray<[number, number]>, slow: number): TrackGap[] {
  const minGap = MIN_GAP_REAL_S * Math.max(1, slow);
  const spans = covered.filter(([a, b]) => b >= from && a <= to).map(([a, b]) => [Math.max(from, a), Math.min(to, b)] as [number, number]).sort((p, q) => p[0] - q[0]);
  const gaps: TrackGap[] = [];
  let cursor = from;
  for (const [a, b] of spans) { if (a - cursor >= minGap) gaps.push({ shotT, t0: cursor, t1: a }); cursor = Math.max(cursor, b); }
  if (to - cursor >= minGap) gaps.push({ shotT, t0: cursor, t1: to });
  return gaps.sort((p, q) => (q.t1 - q.t0) - (p.t1 - p.t0)).slice(0, MAX_GAPS_PER_SHOT).sort((p, q) => p.t0 - q.t0);
}

/** Is this gap answered: the user placed the ball in it, or said it is not in the frame? */
export function gapAnswered(m: ManualBall, g: TrackGap): boolean {
  return m.points.some((p) => p.t >= g.t0 && p.t <= g.t1) || m.absent.some((a) => a.t >= g.t0 && a.t <= g.t1);
}

export function placePoint(m: ManualBall, p: ManualPoint): ManualBall {
  // One point per frame: placing again at (almost) the same time replaces it.
  return { ...m, points: [...m.points.filter((q) => Math.abs(q.t - p.t) > 1e-3), { t: p.t, x: p.x, y: p.y }].sort((a, b) => a.t - b.t), absent: m.absent.filter((a) => Math.abs(a.t - p.t) > 1e-3) };
}
/**
 * The nearest times before and after `t` that the USER answered (a click that is not `auto`, or a "not in the frame"), or
 * -Infinity / Infinity. A follow started by a click stops there: it never runs over what the user already told the app.
 */
export function userBounds(m: ManualBall, t: number): { lo: number; hi: number } {
  let lo = -Infinity, hi = Infinity;
  const see = (q: number) => { if (q < t - 1e-3) lo = Math.max(lo, q); else if (q > t + 1e-3) hi = Math.min(hi, q); };
  for (const q of m.points) if (!q.auto) see(q.t);
  for (const a of m.absent) see(a.t);
  return { lo, hi };
}

/**
 * Save points the app followed (chain / video follow). A point where the user clicked, or said "not in the frame", is never
 * replaced (`tolS` = half a frame). Earlier auto points inside the new span are replaced, so a correction click re-anchors the
 * stretch around it; auto points outside the span stay. Calling it again with a longer run (progress) is fine.
 */
export function applyAuto(m: ManualBall, pts: ReadonlyArray<{ t: number; x: number; y: number }>, tolS: number): ManualBall {
  const said = (t: number) => m.points.some((q) => !q.auto && Math.abs(q.t - t) < tolS) || m.absent.some((a) => Math.abs(a.t - t) < tolS || (a.from !== undefined && t > a.from + 1e-6 && t <= a.t + 1e-3));
  const add: ManualPoint[] = pts.filter((p) => !said(p.t)).map((p) => ({ t: p.t, x: p.x, y: p.y, auto: true }));
  if (!add.length) return m;
  const lo = Math.min(...add.map((p) => p.t)), hi = Math.max(...add.map((p) => p.t));
  const keep = m.points.filter((q) => !(q.auto && q.t >= lo - 1e-6 && q.t <= hi + 1e-6) && !add.some((a) => Math.abs(a.t - q.t) < 1e-3));
  return { ...m, points: [...keep, ...add].sort((a, b) => a.t - b.t) };
}
/** Is a tap inside the video picture (video pixels)? A tap on the black bars or beside the picture is not the ball. */
export function insidePicture(p: { x: number; y: number }, w: number, h: number): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h;
}
/**
 * Forget the points the APP followed (auto) between the user's neighbouring answers around `t` (exclusive), so a new click there
 * is followed afresh and no old wrong point is left between two clicks (2026-12-16: clicking on every frame left the wrong
 * followed points in place and the line jumped between them). The user's own clicks and "No ball here" marks are never touched.
 */
export function clearAutoAround(m: ManualBall, t: number): ManualBall {
  const { lo, hi } = userBounds(m, t);
  if (!m.points.some((q) => q.auto && q.t > lo && q.t < hi)) return m;
  return { ...m, points: m.points.filter((q) => !(q.auto && q.t > lo && q.t < hi)) };
}
/**
 * The user's own click (not one the app followed) nearest to time `t`, within `reachS`, or null. Used to delete or move a click
 * made by mistake: a click is never overwritten by the app's points, so it needs its own way out.
 */
export function nearestUserClick(m: ManualBall, t: number, reachS: number): ManualPoint | null {
  let best: ManualPoint | null = null;
  for (const q of m.points) if (!q.auto && Math.abs(q.t - t) <= reachS && (!best || Math.abs(q.t - t) < Math.abs(best.t - t))) best = q;
  return best;
}

/**
 * A new click close in time to an older click of the user's moves it (the old one goes), instead of leaving both:
 * the usual case is the same click made again a few frames off. Clicks farther apart stay separate.
 */
export function dropClicksNear(m: ManualBall, t: number, tolS: number): ManualBall {
  if (!m.points.some((q) => !q.auto && Math.abs(q.t - t) <= tolS && Math.abs(q.t - t) > 1e-3)) return m;
  return { ...m, points: m.points.filter((q) => q.auto || Math.abs(q.t - t) > tolS || Math.abs(q.t - t) <= 1e-3) };
}

/**
 * Delete the user's click nearest to `t` (within `reachS`) together with what the app followed from it: every auto point
 * between the click's neighbours (the user's other clicks or "not in the frame" marks). Returns the new state, the click that
 * went, and the neighbouring CLICKS (not the marks) so the caller can follow again from them across the gap; null when there is
 * no click of the user's that close.
 */
export function deleteClick(m: ManualBall, t: number, reachS: number): { manual: ManualBall; removed: ManualPoint; lo: ManualPoint | null; hi: ManualPoint | null } | null {
  const removed = nearestUserClick(m, t, reachS);
  if (!removed) return null;
  const rest: ManualBall = { ...m, points: m.points.filter((q) => q !== removed) };
  const { lo, hi } = userBounds(rest, removed.t);
  const manual: ManualBall = { ...rest, points: rest.points.filter((q) => !(q.auto && q.t > lo && q.t < hi)) };
  const clickAt = (x: number) => (Number.isFinite(x) ? manual.points.find((q) => !q.auto && Math.abs(q.t - x) < 1e-6) ?? null : null);
  return { manual, removed, lo: clickAt(lo), hi: clickAt(hi) };
}

/** The tracker piece the user says is not the ball: it disappears from the editor and from the result. */
export function rejectPiece(m: ManualBall, seg: { track: number; start: number }): ManualBall {
  if ((m.rejected ?? []).some((r) => r.track === seg.track && Math.abs(r.start - seg.start) < 1e-6)) return m;
  return { ...m, rejected: [...(m.rejected ?? []), { track: seg.track, start: seg.start }] };
}
/** Start over: forget the user's ball path and every rejection, and ignore all of the tracker's pieces. Contacts, shots and bounces are kept. */
export function startOver(m: ManualBall): ManualBall {
  return { ...m, points: [], absent: [], rejected: [], ignoreTracker: true };
}
/** The tracker's pieces that still count: none after "start over", and not the rejected ones. */
export function pruneTracker(a: AnalyticsResult, m: ManualBall): AnalyticsResult {
  const rej = m.rejected ?? [];
  if (!m.ignoreTracker && !rej.length) return a;
  const segments = a.ball.segments.filter((g) => g.track >= 100000 || (!m.ignoreTracker && !rej.some((r) => r.track === g.track && Math.abs(r.start - g.start) < 1e-6)));
  return segments.length === a.ball.segments.length ? a : { ...a, ball: { ...a.ball, segments } };
}
/**
 * The ONE tracker piece the editor shows at time `t`: the most trustworthy piece (confidence x points) alive within
 * `windowS` before `t`, or null. Same rule the generated trail uses (lib/analytics/effects.ts ballTail), so what the coach
 * checks is what the video will show. The user's own pieces are never judged.
 */
export function bestPieceAt<T extends BallSegment>(segments: readonly T[], t: number, windowS: number, videoW?: number): T | null {
  // With the picture width: the piece the ball-chain picked (lib/analytics/ball/ballPieces.ts), the latest one alive near t.
  if (videoW) {
    let pick: T | null = null;
    for (const g of trackerBallPieces(segments, videoW)) {
      if (g.start > t + 1e-6 || g.end < t - windowS) continue;
      if (!pick || g.end > pick.end) pick = g;
    }
    if (pick) return pick;
  }
  let best: T | null = null;
  for (const g of segments) {
    if (g.track >= 100000 || g.start > t + 1e-6 || g.end < t - windowS) continue;
    if (!best || g.confidence * g.points.length > best.confidence * best.points.length) best = g;
  }
  return best;
}

export function markAbsent(m: ManualBall, t: number, from?: number): ManualBall {
  // With `from` (see noBallFrom): everything between the last good frame and this one goes, the app's followed points and the
  // tracker's guesses alike (withManualBall overrules the tracker inside the span); nothing connects across it.
  const inSpan = (q: number) => from !== undefined && q > from + 1e-6 && q <= t + 1e-3;
  return {
    ...m,
    absent: [...m.absent.filter((a) => Math.abs(a.t - t) > 1e-3), from === undefined ? { t } : { t, from }],
    points: m.points.filter((q) => Math.abs(q.t - t) > 1e-3 && !inSpan(q.t)),
  };
}

/**
 * "No ball here" at `t`: where the wrong ball track STARTS, i.e. the last frame with a ball that is right. The user's last click
 * before `t` is right by definition; with none, the connected stretch of the app's track (tracker and followed points, gaps up to
 * a second) ending at `t` is taken, at most 1.5 s back (press again on an earlier frame to clear more). Never before an earlier
 * "No ball here". undefined = no track near `t`: only this frame is marked.
 */
export function noBallFrom(m: ManualBall, trackerTimes: readonly number[], t: number, slow: number): number | undefined {
  const k = Math.max(1, slow);
  const joinGap = JOIN_REAL_S * k;
  const prevAbsent = m.absent.filter((a) => a.t < t - 1e-3).reduce((b, a) => Math.max(b, a.t), -Infinity);
  const anchor = m.points.filter((q) => !q.auto && q.t < t - 1e-3 && q.t > prevAbsent).reduce((b, q) => Math.max(b, q.t), -Infinity);
  const times = [...trackerTimes, ...m.points.filter((q) => q.auto).map((q) => q.t)].filter((x) => x <= t + 1e-3).sort((a, b) => a - b);
  if (!times.length || t - times[times.length - 1] > joinGap) return Number.isFinite(anchor) && t - anchor <= joinGap ? anchor : undefined;
  let start = times[times.length - 1];
  for (let i = times.length - 2; i >= 0; i--) { if (start - times[i] > joinGap) break; start = times[i]; }
  let from = start - 1e-3;
  if (Number.isFinite(anchor)) from = Math.max(from, anchor);
  else from = Math.max(from, t - 1.5 * k);
  return Math.max(from, prevAbsent);
}
/** Forget what the user said inside a gap. */
export function clearGap(m: ManualBall, g: TrackGap): ManualBall {
  return { ...m, points: m.points.filter((p) => !(p.t >= g.t0 && p.t <= g.t1)), absent: m.absent.filter((a) => !(a.t >= g.t0 && a.t <= g.t1)) };
}

/** How far (video seconds per slow factor) around a point the user placed or an "not in the frame" the tracker is overruled. */
const OVERRULE_FRAMES_S = 0.04;
/** Placed points closer than this (real seconds) are one piece of the user's track. */
// 2026-12-16: was 2.6 s real (and at least 6 s of video): clicks on one ball and the next ball were joined into one line. The app
// follows the ball frame by frame now, so a gap of more than a second means the ball was gone: a new piece starts there.
const JOIN_REAL_S = 1;
/** A single click with no neighbour is shown for this long (video seconds), so it is seen in the video. */
const HOLD_VIDEO_S = 0.5;

/** A contact the user marked for this shot (within one shot's reach of the tracker's time), or null. */
export function manualContactFor(m: ManualBall, shotT: number, slow: number): ManualContact | null {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  return (m.contacts ?? []).find((c) => Math.abs(c.shotT - shotT) <= lim) ?? null;
}
export function placeContact(m: ManualBall, shotT: number, c: { t: number; x: number; y: number }, slow: number): ManualBall {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  return { ...m, contacts: [...(m.contacts ?? []).filter((q) => Math.abs(q.shotT - shotT) > lim), { shotT, t: c.t, x: c.x, y: c.y }] };
}
export function clearContact(m: ManualBall, shotT: number, slow: number): ManualBall {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  const left = (m.contacts ?? []).filter((q) => Math.abs(q.shotT - shotT) > lim);
  const { contacts: _drop, ...rest } = m; void _drop;
  return left.length ? { ...rest, contacts: left } : rest;
}

/** Contact clicks closer than this (real seconds) to a shot correct that shot; farther away they add a new one. */
export const SHOT_REACH_S = 0.35;

/** The user adds a shot where the racket met the ball (the stroke is read from the skeleton; unknown reads as a forehand). */
export function addShot(m: ManualBall, a: Pick<AnalyticsResult, 'poses'>, c: { t: number; x: number; y: number }, slow: number): ManualBall {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  const st = strokeAt(a.poses, c.t);
  const shot: ManualShot = {
    t: c.t, x: c.x, y: c.y,
    kind: st && st.kind !== 'unknown' ? st.kind : 'forehand', hand: st?.hand ?? 'right', feet: st?.feet ?? null, contactHeight: st?.contactHeight ?? null,
  };
  return { ...m, shots: [...(m.shots ?? []).filter((q) => Math.abs(q.t - c.t) > lim), shot] };
}
/**
 * "No contact here" at `t`: the detected shot within SHOT_REACH_S (real) of `t` is dropped, and a shot or contact the user put
 * there is removed too. Undo brings it back.
 */
export function markNoShot(m: ManualBall, t: number, slow: number): ManualBall {
  const reach = SHOT_REACH_S * Math.max(1, slow);
  const shots = (m.shots ?? []).filter((q) => Math.abs(q.t - t) > reach);
  const contacts = (m.contacts ?? []).filter((q) => Math.abs(q.t - t) > reach);
  const { shots: _s, contacts: _c, ...rest } = m; void _s; void _c;
  return {
    ...rest, ...(shots.length ? { shots } : {}), ...(contacts.length ? { contacts } : {}),
    noShots: [...(m.noShots ?? []).filter((q) => Math.abs(q.t - t) > 1e-3), { t }],
  };
}
export function removeShot(m: ManualBall, t: number, slow: number): ManualBall {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  const left = (m.shots ?? []).filter((q) => Math.abs(q.t - t) > lim);
  const { shots: _drop, ...rest } = m; void _drop;
  return left.length ? { ...rest, shots: left } : rest;
}
export function manualShotAt(m: ManualBall, t: number, slow: number): ManualShot | null {
  const lim = SAME_SHOT_S * Math.max(1, slow);
  return (m.shots ?? []).find((q) => Math.abs(q.t - t) <= lim) ?? null;
}

type XY = { t: number; x: number; y: number };
/**
 * The ball's position at time `t` along the user's points (a smooth Catmull-Rom curve through them, time-parameterised, so the
 * path bends the way a flight does). Outside the points it returns the nearest end.
 */
export function pathAt(pts: readonly XY[], t: number): { x: number; y: number } {
  const n = pts.length;
  if (n === 1 || t <= pts[0].t) return { x: pts[0].x, y: pts[0].y };
  if (t >= pts[n - 1].t) return { x: pts[n - 1].x, y: pts[n - 1].y };
  let i = 0;
  while (i < n - 2 && pts[i + 1].t < t) i++;
  const p1 = pts[i], p2 = pts[i + 1];
  const p0 = pts[Math.max(0, i - 1)], p3 = pts[Math.min(n - 1, i + 2)];
  const dt = p2.t - p1.t;
  const u = dt > 0 ? (t - p1.t) / dt : 0;
  const vel = (a: XY, b: XY, k: 'x' | 'y') => (b.t > a.t ? (b[k] - a[k]) / (b.t - a.t) : 0);
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
  const at = (k: 'x' | 'y') => h00 * p1[k] + h10 * dt * vel(p0, p2, k) + h01 * p2[k] + h11 * dt * vel(p1, p3, k);
  return { x: at('x'), y: at('y') };
}

/** The user's track: the placed points in time order, in pieces (a new piece when two points are far apart in time). */
export function manualPieces(m: ManualBall, slow: number, splitAt: readonly number[] = []): ManualPoint[][] {
  const joinS = JOIN_REAL_S * Math.max(1, slow);
  const pieces: ManualPoint[][] = [];
  for (const p of [...m.points].sort((x, y) => x.t - y.t)) {
    const last = pieces[pieces.length - 1];
    const prev = last ? last[last.length - 1] : null;
    // Two clicks are one flight unless a shot (a contact) lies between them: a hit starts a new flight.
    if (last && prev && p.t - prev.t <= joinS && !splitAt.some((st) => st > prev.t + 1e-6 && st < p.t - 1e-6)) last.push(p); else pieces.push([p]);
  }
  return pieces;
}

/**
 * The analysis with the user's say applied (the user is always in control):
 *  - where the user placed the ball (a piece of points), the tracker's own points in that stretch of time are REMOVED, so a
 *    wrong ball track is replaced, not just added to; the stretch is first point to last point of the piece;
 *  - where the user said "not in the frame", the tracker's points at that moment are removed;
 *  - the user's points become ball track pieces the tail and the other effects use;
 *  - a contact the user marked moves that shot's contact time and place.
 * Nothing changes when the user said nothing. `slow` = how many times slower than real life the clip plays.
 */
export function withManualBall(a0: AnalyticsResult, m: ManualBall, slow: number): AnalyticsResult {
  const a = pruneTracker(a0, m);
  const contacts = m.contacts ?? [];
  const added = m.shots ?? [];
  if (!m.points.length && !m.absent.length && !contacts.length && !added.length && !m.bounces.length && !m.none.length && !m.strokes?.length && !m.noShots?.length) return a;
  const k = Math.max(1, slow);
  // Shots first (contacts moved, shots added): a shot between two clicks ends the user's flight.
  let shots = contacts.length
    ? a.shots.map((s) => {
        const c = s.n ? manualContactFor(m, s.t, slow) : null;
        return c ? { ...s, t: c.t, contact: { x: c.x, y: c.y } } : s;
      })
    : a.shots;
  if (added.length) {
    // Shots the user added replace any shot the detector left unconfirmed (n = 0) nearby; then everything is numbered again in time order.
    const lim = SAME_SHOT_S * k;
    const base = shots.filter((s) => s.n || !added.some((q) => Math.abs(q.t - s.t) <= lim));
    const mineShots = added.map((q) => ({
      n: 1, t: q.t, kind: q.kind, hand: q.hand, wrist: { x: q.x, y: q.y }, contact: { x: q.x, y: q.y }, feet: q.feet,
      ballConfirmed: true, peakWristSpeed: 0, contactHeight: q.contactHeight,
    }));
    let n = 0;
    shots = [...base, ...mineShots].sort((p, q) => p.t - q.t).map((s) => (s.n ? { ...s, n: ++n } : s));
  }
  // "No contact here": a shot the user said is not one is dropped; the rest are numbered again.
  if (m.noShots?.length) {
    const reach = SHOT_REACH_S * k;
    let n = 0;
    shots = shots.filter((s) => !(s.n && m.noShots!.some((q) => Math.abs(q.t - s.t) <= reach))).map((s) => (s.n ? { ...s, n: ++n } : s));
  }
  // What the user said a stroke is wins over the skeleton's reading (forehand when it could not tell).
  if (m.strokes?.length) {
    const lim = SAME_SHOT_S * k;
    shots = shots.map((s) => { const say = m.strokes!.find((q) => Math.abs(q.t - s.t) <= lim); return say ? { ...s, kind: say.kind } : s; });
  }
  // A flight of the user's ends at a shot, at a change of take (a cut: lib/analytics/cuts.ts) and where the user said
  // "No ball here" (2026-12-16: clicks on two strokes were joined into one line across the gap).
  const pieces = manualPieces(m, slow, [...shots.filter((s) => s.n).map((s) => s.t), ...(a.cuts ?? []), ...m.absent.map((x) => x.t)]);
  const pad = OVERRULE_FRAMES_S * k;
  const frame = 1 / Math.max(1, a.fps);
  // How far a tracker point may be from the user's connecting path and still be kept (it agrees with the user).
  const agree = 0.04 * Math.hypot(a.w, a.h);
  const absentSpans: Array<[number, number]> = m.absent.map((x) => [x.from !== undefined ? x.from + 1e-6 : x.t - pad, x.t + pad]);
  const clickTimes = m.points.map((p) => p.t);
  /** Is this tracker point overruled? Next to a click or a "not in the frame"; or between two of the user's clicks and off their path. */
  const overruled = (p: { t: number; x: number; y: number }) => {
    if (absentSpans.some(([lo, hi]) => p.t >= lo && p.t <= hi)) return true;
    if (clickTimes.some((ct) => Math.abs(ct - p.t) <= pad)) return true;
    const pc = pieces.find((q) => q.length > 1 && p.t >= q[0].t && p.t <= q[q.length - 1].t);
    if (!pc) return false;
    const on = pathAt(pc, p.t);
    return Math.hypot(on.x - p.x, on.y - p.y) > agree;
  };
  const touched = (g: BallSegment) =>
    absentSpans.some(([lo, hi]) => g.end >= lo && g.start <= hi) || pieces.some((pc) => g.end >= pc[0].t - pad && g.start <= pc[pc.length - 1].t + pad);
  const kept: BallSegment[] = [];
  for (const g of a.ball.segments) {
    if (!touched(g)) { kept.push(g); continue; }
    // Split the segment where the user's say starts and ends: the pieces left keep the tracker's own fit.
    let run: BallSegment['points'] = [];
    const flush = () => {
      if (run.length >= 2) kept.push({ ...g, start: run[0].t, end: run[run.length - 1].t, points: run });
      run = [];
    };
    for (const p of g.points) { if (overruled(p)) flush(); else run.push(p); }
    flush();
  }
  // The user's own track: their clicks, joined by a smooth path with one point per video frame in between (the ball is
  // "connected" between clicks, so the user does not have to click every frame). Only the clicks count as measurements.
  const mine: BallSegment[] = pieces.map((pc, i) => {
    const pts: BallSegment['points'] = [];
    pc.forEach((p, j) => {
      pts.push({ t: p.t, x: p.x, y: p.y, rawX: p.x, rawY: p.y, score: 1, interpolated: false });
      const next = pc[j + 1];
      if (!next) {
        // The last click of a piece: a lone click is held for half a second so the video shows it.
        // Never into a "No ball here" (its cleared span starts at `from`): nothing is drawn there.
        const stopAt = m.absent.filter((x) => x.t > p.t + 1e-6).reduce((b, x) => Math.min(b, x.from !== undefined ? Math.max(x.from, p.t) : x.t - 1e-6), Infinity);
        if (pc.length === 1) for (let q = 1; q * frame <= HOLD_VIDEO_S && p.t + q * frame <= stopAt; q++) pts.push({ t: p.t + q * frame, x: p.x, y: p.y, score: 0, interpolated: true });
        return;
      }
      const steps = Math.min(240, Math.floor((next.t - p.t) / frame - 0.5));
      for (let q = 1; q <= steps; q++) {
        const t = p.t + q * frame;
        if (t >= next.t - 1e-6) break;
        const at = pathAt(pc, t);
        pts.push({ t, x: at.x, y: at.y, score: 0, interpolated: true });
      }
    });
    return {
      track: 100000 + i, start: pc[0].t, end: pts[pts.length - 1].t, points: pts,
      fitX: { coef: [pc[0].x], t0: pc[0].t, s: 1 }, fitY: { coef: [pc[0].y], t0: pc[0].t, s: 1 }, rmsPx: 0, confidence: 1,
    };
  });
  // A tracker bounce / deflection inside a stretch the user replaced is not trusted any more.
  const confirmed = shots.filter((s) => s.n);
  /** The user decided this shot's bounce (placed it, or said there is none): the tracker's bounce in its window goes. */
  const userDecided = (t: number) => confirmed.some((s, i) => {
    const w = shotWindow(s.t, confirmed[i + 1]?.t, slow);
    return t > w[0] && t < w[1] && (!!manualBounceFor(m, w) || saidNoBounce(m, s.t, slow));
  });
  // The user's bounces are events too, so the video and every effect draw them like the tracker's own (flagged `manual`).
  const events = [
    ...a.ball.events.filter((e) => !pieces.some((pc) => e.t >= pc[0].t - pad && e.t <= pc[pc.length - 1].t + pad) && !(e.kind === 'bounce' && userDecided(e.t))),
    ...m.bounces.map((b) => ({ kind: 'bounce' as const, t: b.t, x: b.x, y: b.y, angleDeg: 0, manual: true })),
  ].sort((p, q) => p.t - q.t);
  return { ...a, shots, ball: { ...a.ball, segments: [...kept, ...mine].sort((p, q) => p.start - q.start), events } };
}

export type BounceState = 'tracker' | 'you' | 'none' | 'missing';

/** For the "Check the ball" list: who decided this shot's bounce. 'missing' = nobody yet (the tracker found none). */
export function bounceState(m: ManualBall, shotT: number, window: [number, number], slow: number, trackerFound: boolean): BounceState {
  if (manualBounceFor(m, window)) return 'you';
  if (saidNoBounce(m, shotT, slow)) return 'none';
  return trackerFound ? 'tracker' : 'missing';
}

/** A good first frame to show for a shot: the tracker's bounce, else a typical groundstroke flight (0.9 s real) after contact. */
export function suggestedTime(shotT: number, trackerBounceT: number | null, slow: number): number {
  return trackerBounceT ?? shotT + 0.9 * slow;
}

/** One thing still open for the user to look at: video time to jump to, and what it is. */
export interface OpenProblem { t: number; what: 'ball lost' | 'no bounce' }

/**
 * Everything still open, in time order. `shown` = the analysis with the user's say applied (withManualBall). A shot's flight
 * is checked contact -> bounce for stretches where the ball is not tracked and for a missing bounce; where no shot was found
 * at all, every stretch of at least 0.3 s (real) without a tracked ball in the section is listed (the first 12 of them).
 */
export function openProblems(shown: AnalyticsResult, m: ManualBall, slow: number): OpenProblem[] {
  const k = Math.max(1, slow);
  const covered = shown.ball.segments.map((g) => [g.start, g.end] as [number, number]);
  const shots = shown.shots.filter((s) => s.n);
  const out: OpenProblem[] = [];
  shots.forEach((s, i) => {
    const w = shotWindow(s.t, shots[i + 1]?.t, slow);
    const tb = shown.ball.events.filter((e) => e.kind === 'bounce' && e.t > w[0] && e.t < w[1]).sort((a, b) => a.t - b.t)[0];
    const end = Math.min(w[1], manualBounceFor(m, w)?.t ?? tb?.t ?? w[1]);
    for (const g of trackingGaps(s.t, Math.max(w[0], s.t), end, covered, slow)) if (!gapAnswered(m, g)) out.push({ t: (g.t0 + g.t1) / 2, what: 'ball lost' });
    if (bounceState(m, s.t, w, slow, !!tb) === 'missing') out.push({ t: suggestedTime(s.t, null, slow), what: 'no bounce' });
  });
  if (!shots.length) {
    const spans = [...covered].sort((a, b) => a[0] - b[0]);
    let cursor = shown.start;
    const gaps: Array<[number, number]> = [];
    for (const [a, b] of spans) { if (a - cursor >= 0.3 * k) gaps.push([cursor, a]); cursor = Math.max(cursor, b); }
    if (shown.end - cursor >= 0.3 * k) gaps.push([cursor, shown.end]);
    for (const g of gaps.slice(0, 12)) if (!gapAnswered(m, { shotT: 0, t0: g[0], t1: g[1] })) out.push({ t: (g[0] + g[1]) / 2, what: 'ball lost' });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Clean what comes back from a stored copy (never trust it blindly). */
export function sanitizeManual(raw: unknown): ManualBall {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { bounces?: unknown; none?: unknown };
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const bounces = (Array.isArray(o.bounces) ? o.bounces : []).filter((b): b is ManualBounce => !!b && num((b as ManualBounce).t) && num((b as ManualBounce).x) && num((b as ManualBounce).y)).map((b) => ({ t: b.t, x: b.x, y: b.y }));
  const none = (Array.isArray(o.none) ? o.none : []).filter((n): n is NoBounce => !!n && num((n as NoBounce).shotT)).map((n) => ({ shotT: n.shotT, none: true as const }));
  const pts = (Array.isArray((raw as { points?: unknown })?.points) ? (raw as { points: unknown[] }).points : []).filter((b): b is ManualPoint => !!b && num((b as ManualPoint).t) && num((b as ManualPoint).x) && num((b as ManualPoint).y)).map((b) => (b.auto === true ? { t: b.t, x: b.x, y: b.y, auto: true } : { t: b.t, x: b.x, y: b.y }));
  const abs = (Array.isArray((raw as { absent?: unknown })?.absent) ? (raw as { absent: unknown[] }).absent : []).filter((b): b is AbsentAt => !!b && num((b as AbsentAt).t)).map((b) => (Number.isFinite((b as AbsentAt).from) ? { t: b.t, from: (b as AbsentAt).from } : { t: b.t }));
  const contacts = (Array.isArray((raw as { contacts?: unknown })?.contacts) ? (raw as { contacts: unknown[] }).contacts : []).filter((c): c is ManualContact => !!c && num((c as ManualContact).shotT) && num((c as ManualContact).t) && num((c as ManualContact).x) && num((c as ManualContact).y)).map((c) => ({ shotT: c.shotT, t: c.t, x: c.x, y: c.y }));
  const kinds: StrokeKind[] = ['forehand', 'backhand', 'overhead', 'unknown'];
  const addedShots = (Array.isArray((raw as { shots?: unknown })?.shots) ? (raw as { shots: unknown[] }).shots : []).filter((c): c is ManualShot => !!c && num((c as ManualShot).t) && num((c as ManualShot).x) && num((c as ManualShot).y) && kinds.includes((c as ManualShot).kind))
    .map((c) => {
      const f = (c as ManualShot).feet; const ok = !!f && num(f.x) && num(f.y);
      return { t: c.t, x: c.x, y: c.y, kind: c.kind, hand: (c.hand === 'left' ? 'left' : 'right') as Hand, feet: ok ? { x: f!.x, y: f!.y } as Pt : null, contactHeight: num(c.contactHeight) ? c.contactHeight : null };
    });
  const out: ManualBall = { bounces, none, points: pts, absent: abs };
  const rej = (Array.isArray((raw as { rejected?: unknown })?.rejected) ? (raw as { rejected: unknown[] }).rejected : []).filter((r): r is RejectedPiece => !!r && num((r as RejectedPiece).track) && num((r as RejectedPiece).start)).map((r) => ({ track: r.track, start: r.start }));
  if (rej.length) out.rejected = rej;
  if ((raw as { ignoreTracker?: unknown })?.ignoreTracker === true) out.ignoreTracker = true;
  if (contacts.length) out.contacts = contacts;
  if (addedShots.length) out.shots = addedShots;
  const strokes = (Array.isArray((raw as { strokes?: unknown })?.strokes) ? (raw as { strokes: unknown[] }).strokes : [])
    .filter((q): q is StrokeSay => !!q && num((q as StrokeSay).t) && ((q as StrokeSay).kind === 'forehand' || (q as StrokeSay).kind === 'backhand'))
    .map((q) => ({ t: q.t, kind: q.kind }));
  if (strokes.length) out.strokes = strokes;
  return out;
}
