/**
 * AI Analytics — the highest point of each shot, from TIME alone (no court marks, no camera, any view).
 *
 * A ball in flight obeys gravity. If it leaves the racket at height h0 and lands T seconds later, its whole arc follows:
 *   z(t) = h0 + v t - g t^2 / 2,  z(T) = 0   =>   v = (g T^2 / 2 - h0) / T,   apex = h0 + v^2 / (2 g),  at t = v / g.
 * What it needs: the contact time, the first bounce, the slow-motion factor (video seconds -> real seconds) and a rough
 * contact height (from the player's own body: hips + the wrist's place between hips and shoulders).
 *
 * Air drag was measured on simulated flights (tests/maxHeight.test.ts): it does not bias this estimate (DRAG_CORRECTION = 1).
 * The error left is mostly the contact height guess. Pure and unit-tested.
 */
import { G } from '@/lib/analytics/flight3d';

/** Typical hip height and torso length (m): the contact height in metres from the body (0 = hips, 1 = shoulders). */
export const HIP_HEIGHT_M = 0.95;
export const TORSO_M = 0.5;
export const MIN_CONTACT_M = 0.3;
export const MAX_CONTACT_M = 2.8;
/** Flights shorter or longer than this (real seconds) are not a shot's flight to the first bounce. */
export const MIN_FLIGHT_S = 0.25;
export const MAX_FLIGHT_S = 2.6;
/** A peak above this is not trusted: on a real clip a 6.1 m "peak" came from a bounce that was missed (the next one was used). */
export const MAX_PLAUSIBLE_APEX_M = 5.5;
/**
 * Multiply the ideal apex height gain by this. Measured on 300 simulated flights with air drag: the ideal gain is 1.003 times the
 * true gain (drag shortens the way up and the way down alike, so the time-only estimate is nearly unbiased). 1 = no correction.
 */
export const DRAG_CORRECTION = 1;

/** Contact height in metres from the shot's contact height in body units (null = unknown: a typical 1.0 m). */
export function contactHeightM(bodyUnits: number | null | undefined): number {
  if (typeof bodyUnits !== 'number' || !Number.isFinite(bodyUnits)) return 1.0;
  return Math.min(MAX_CONTACT_M, Math.max(MIN_CONTACT_M, HIP_HEIGHT_M + bodyUnits * TORSO_M));
}

export interface MaxHeight {
  /** Highest point above the floor, metres. */
  apexM: number;
  /** Real seconds from contact to the highest point. */
  apexAfterS: number;
  /** Real seconds from contact to the bounce that was used. */
  flightS: number;
}

/**
 * The highest point of a flight that starts at height `h0` (m) and reaches the floor `flightS` real seconds later,
 * or null when that cannot be a ball flight (too short or too long, or it would have to start going down from below the floor).
 */
export function maxHeightFromFlightTime(flightS: number, h0: number, drag = true): MaxHeight | null {
  if (!(flightS >= MIN_FLIGHT_S && flightS <= MAX_FLIGHT_S) || !(h0 > 0)) return null;
  const v = (G * flightS * flightS / 2 - h0) / flightS; // vertical speed off the racket (up is positive)
  if (v <= 0) return { apexM: h0, apexAfterS: 0, flightS }; // it only falls: the contact itself is the highest point
  const gain = (v * v) / (2 * G) * (drag ? DRAG_CORRECTION : 1);
  const apexM = h0 + gain;
  if (apexM > MAX_PLAUSIBLE_APEX_M) return null;
  return { apexM, apexAfterS: v / G, flightS };
}

/**
 * The highest point of ANY flight between two known ends (2026-12-19: the user wants the height of every flight, bounce to bounce
 * too, not only a hit's flight to its first bounce). The ball leaves height `h0` (m) and reaches `h1` (m) `flightS` real seconds
 * later: a bounce is 0, a hit is the contact height. z(t) = h0 + v t - g t^2 / 2 with z(T) = h1. Null when it cannot be a flight.
 */
export function apexBetween(flightS: number, h0: number, h1: number): { apexM: number; apexAfterS: number } | null {
  if (!(flightS >= MIN_FLIGHT_S && flightS <= MAX_FLIGHT_S) || !(h0 >= 0) || !(h1 >= 0)) return null;
  const v = (h1 - h0 + G * flightS * flightS / 2) / flightS;
  const tTop = v / G;
  const apexM = v > 0 && tTop < flightS ? h0 + (v * v) / (2 * G) * DRAG_CORRECTION : Math.max(h0, h1);
  if (apexM > MAX_PLAUSIBLE_APEX_M) return null;
  return { apexM, apexAfterS: Math.max(0, Math.min(flightS, tTop)) };
}
