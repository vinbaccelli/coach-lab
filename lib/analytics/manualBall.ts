/**
 * AI Analytics — what the user tells the app about the ball (pure, unit-tested).
 *
 * The foundation: the user is always in control. The tracker finds the bounce by itself; when it cannot (or is wrong), the
 * user taps the frame where the ball touches the ground, or says it is not in the video. A tap is a real measurement (a time
 * and a place), so it unlocks the max height, the landing spot and the speed for that shot. What the user says wins over
 * what the tracker found. Kept per video in lib/analytics/store.ts.
 */

/** A bounce the user placed: video time and the place in the picture (video pixels). */
export interface ManualBounce { t: number; x: number; y: number }
/** The user says this shot's ball has no bounce in the video (left the frame, hit the net...). */
export interface NoBounce { shotT: number; none: true }
export interface ManualBall { bounces: ManualBounce[]; none: NoBounce[] }

export const EMPTY_MANUAL: ManualBall = { bounces: [], none: [] };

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
  return { bounces: [...cleared.bounces, { t: b.t, x: b.x, y: b.y }], none: cleared.none };
}

/** The user says the shot has no bounce in the video. */
export function markNoBounce(m: ManualBall, shotT: number, window: [number, number], slow: number): ManualBall {
  const cleared = clearShot(m, shotT, window, slow);
  return { bounces: cleared.bounces, none: [...cleared.none, { shotT, none: true }] };
}

/** Forget what the user said about this shot (go back to what the tracker found). */
export function clearShot(m: ManualBall, shotT: number, window: [number, number], slow: number): ManualBall {
  return {
    bounces: m.bounces.filter((b) => !(b.t > window[0] && b.t < window[1])),
    none: m.none.filter((n) => Math.abs(n.shotT - shotT) > SAME_SHOT_S * Math.max(1, slow)),
  };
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
  return { bounces, none };
}
