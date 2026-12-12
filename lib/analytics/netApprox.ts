/**
 * AI Analytics — an APPROXIMATE net clearance from two taps only: the top and the bottom of the net at its centre.
 * No court lines, no posts, no camera model.
 *
 * The idea: the two taps give how many picture pixels are 0.914 m AT THE NET'S DISTANCE (s px per metre) and the floor row at
 * the net. A ball that is at the net's distance has height z = (floorRow - ballRow) / s. The flight time gives the ball's real
 * height at every moment (lib/analytics/maxHeight.ts: contact, first bounce, contact height, gravity). At the moment the ball
 * is at the net's distance the two agree, so the crossing moment is where (height from physics) - (height from the picture)
 * changes sign: before the net the ball is nearer than the net (the picture reads it lower), after it, farther.
 * Clearance = that height minus the net's height (the centre strap, 0.914 m).
 *
 * Assumptions, stated plainly: the camera is not rolled; the ball's lateral position is ignored (the real tape rises toward
 * the posts, up to 15 cm); the flight time and the contact height are right. It is an estimate ("≈"). More marks (the full
 * court) replace it with the exact fit (lib/analytics/flight3d.ts). Measured on simulated flights: tests/netApprox.test.ts.
 */
import { G } from '@/lib/analytics/flight3d';
import { NET_CENTRE_HEIGHT } from '@/lib/analytics/calibration/camera';

export interface NetRef { topY: number; baseY: number }
export interface PixelPoint { t: number; y: number }
export interface NetApprox { t: number; heightM: number; clearanceM: number }

/** The net's centre from the two taps (top and bottom, in the picture); null when they are not usable. */
export function netRef(top: { x: number; y: number } | null | undefined, base: { x: number; y: number } | null | undefined): NetRef | null {
  if (!top || !base) return null;
  const px = base.y - top.y;
  return px > 8 ? { topY: top.y, baseY: base.y } : null; // the net's centre must be taller than a few pixels, top above bottom
}

/** The net's centre reference from a list of marks (the 'net_centre_top' and 'net_centre_base' marks), or null. */
export function netRefFromMarks(marks: ReadonlyArray<{ name: string; image: { x: number; y: number } }>): NetRef | null {
  return netRef(marks.find((m) => m.name === 'net_centre_top')?.image, marks.find((m) => m.name === 'net_centre_base')?.image);
}

/** Pixels per metre at the net's distance. */
export const netScale = (n: NetRef) => (n.baseY - n.topY) / NET_CENTRE_HEIGHT;

/** The estimate is not given for flights that go higher than this (lobs), or cross the net higher than this. */
export const MAX_APEX_M = 3.0;
export const MAX_NET_CROSSING_M = 3.0;
/** Highest point of the same arc. */
function arcApex(h0: number, flightS: number): number {
  const v = (G * flightS * flightS / 2 - h0) / flightS;
  return v > 0 ? h0 + (v * v) / (2 * G) : h0;
}

/** Height above the floor of the ball in real life at video time t, for a flight from contact at `h0` metres that lands `flightS` real seconds later. */
export function arcHeight(h0: number, flightS: number, tSinceContactS: number): number {
  const v = (G * flightS * flightS / 2 - h0) / flightS;
  return h0 + v * tSinceContactS - 0.5 * G * tSinceContactS * tSinceContactS;
}

/**
 * Where the ball crosses the net's distance, and how high above the net's centre height it is there.
 * `obs`: the ball's picture rows over time (video seconds), contact to bounce; `contactT`: video time of the contact;
 * `slow`: slow-motion factor; `h0` / `flightS`: contact height and real time to the bounce.
 */
export function approxNetClearance(net: NetRef, obs: readonly PixelPoint[], contactT: number, slow: number, h0: number, flightS: number): NetApprox | null {
  if (obs.length < 4 || !(flightS > 0)) return null;
  const s = netScale(net);
  const g = (o: PixelPoint) => arcHeight(h0, flightS, (o.t - contactT) / slow) - (net.baseY - o.y) / s;
  for (let i = 1; i < obs.length; i++) {
    const a = obs[i - 1], b = obs[i];
    const ga = g(a), gb = g(b);
    if (ga > 0 && gb <= 0) { // nearer than the net, then farther: this is the crossing
      const u = ga / (ga - gb);
      const t = a.t + u * (b.t - a.t);
      const z = arcHeight(h0, flightS, (t - contactT) / slow);
      // Only for flights that stay low (groundstrokes, not lobs): measured on simulated lobs the estimate is metres off.
      if (!Number.isFinite(z) || z < -0.2 || z > MAX_NET_CROSSING_M || arcApex(h0, flightS) > MAX_APEX_M) return null;
      return { t, heightM: z, clearanceM: z - NET_CENTRE_HEIGHT };
    }
  }
  return null;
}
