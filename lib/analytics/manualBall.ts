/**
 * AI Analytics — what the user tells the app about the ball (pure, unit-tested).
 *
 * The foundation: the user is always in control. The tracker finds the bounce by itself; when it cannot (or is wrong), the
 * user taps the frame where the ball touches the ground, or says it is not in the video. A tap is a real measurement (a time
 * and a place), so it unlocks the max height, the landing spot and the speed for that shot. What the user says wins over
 * what the tracker found. Kept per video in lib/analytics/store.ts.
 */

import type { BallSegment } from '@/lib/analytics/ball/track';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

/** A ball position the user placed on a frame where the tracker had lost it (video time, video pixels). */
export interface ManualPoint { t: number; x: number; y: number }
/** The user says the ball is NOT in the frame at this time (so the gap there is answered). */
export interface AbsentAt { t: number }
/** A bounce the user placed: video time and the place in the picture (video pixels). */
export interface ManualBounce { t: number; x: number; y: number }
/** The user says this shot's ball has no bounce in the video (left the frame, hit the net...). */
export interface NoBounce { shotT: number; none: true }
export interface ManualBall { bounces: ManualBounce[]; none: NoBounce[]; points: ManualPoint[]; absent: AbsentAt[] }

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
export function markAbsent(m: ManualBall, t: number): ManualBall {
  return { ...m, absent: [...m.absent.filter((a) => Math.abs(a.t - t) > 1e-3), { t }], points: m.points.filter((q) => Math.abs(q.t - t) > 1e-3) };
}
/** Forget what the user said inside a gap. */
export function clearGap(m: ManualBall, g: TrackGap): ManualBall {
  return { ...m, points: m.points.filter((p) => !(p.t >= g.t0 && p.t <= g.t1)), absent: m.absent.filter((a) => !(a.t >= g.t0 && a.t <= g.t1)) };
}

/**
 * The analysis with the user's ball positions added to the ball track (as short pieces: points the tail and the other effects
 * can use). Nothing is changed when the user placed nothing. Positions closer than `joinS` (video seconds per slow-motion factor)
 * are one piece; pieces keep the tracker's data type, with a constant fit.
 */
export function withManualBall(a: AnalyticsResult, m: ManualBall, slow: number): AnalyticsResult {
  if (!m.points.length) return a;
  const joinS = 0.5 * Math.max(1, slow);
  const pieces: ManualPoint[][] = [];
  for (const p of [...m.points].sort((x, y) => x.t - y.t)) {
    const last = pieces[pieces.length - 1];
    if (last && p.t - last[last.length - 1].t <= joinS) last.push(p); else pieces.push([p]);
  }
  const segs: BallSegment[] = pieces.map((pc, i) => ({
    track: 100000 + i, start: pc[0].t, end: pc[pc.length - 1].t,
    points: pc.map((p) => ({ t: p.t, x: p.x, y: p.y, rawX: p.x, rawY: p.y, score: 1, interpolated: false })),
    fitX: { coef: [pc[0].x], t0: pc[0].t, s: 1 }, fitY: { coef: [pc[0].y], t0: pc[0].t, s: 1 }, rmsPx: 0, confidence: 1,
  }));
  return { ...a, ball: { ...a.ball, segments: [...a.ball.segments, ...segs] } };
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

/** Clean what comes back from a stored copy (never trust it blindly). */
export function sanitizeManual(raw: unknown): ManualBall {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { bounces?: unknown; none?: unknown };
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const bounces = (Array.isArray(o.bounces) ? o.bounces : []).filter((b): b is ManualBounce => !!b && num((b as ManualBounce).t) && num((b as ManualBounce).x) && num((b as ManualBounce).y)).map((b) => ({ t: b.t, x: b.x, y: b.y }));
  const none = (Array.isArray(o.none) ? o.none : []).filter((n): n is NoBounce => !!n && num((n as NoBounce).shotT)).map((n) => ({ shotT: n.shotT, none: true as const }));
  const pts = (Array.isArray((raw as { points?: unknown })?.points) ? (raw as { points: unknown[] }).points : []).filter((b): b is ManualPoint => !!b && num((b as ManualPoint).t) && num((b as ManualPoint).x) && num((b as ManualPoint).y)).map((b) => ({ t: b.t, x: b.x, y: b.y }));
  const abs = (Array.isArray((raw as { absent?: unknown })?.absent) ? (raw as { absent: unknown[] }).absent : []).filter((b): b is AbsentAt => !!b && num((b as AbsentAt).t)).map((b) => ({ t: b.t }));
  return { bounces, none, points: pts, absent: abs };
}
