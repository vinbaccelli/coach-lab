/**
 * AI Analytics, both players: where on the court somebody stood when the ball was hit, with how far off that can be. Pure, unit-tested.
 *
 * Sideways it is good to a few centimetres. In DEPTH the far side is seen at a very flat angle: one picture line there is 0.25-0.45 m. And
 * a foot in the air looks further from the camera than it is: 10 cm of air is about a metre at the far baseline. So the depth
 * comes from the lowest foot over a third of a second around the hit (somebody hitting a ball has a foot on the ground just before or after), the
 * sideways place from the hit itself.
 */
import { applyH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { PoseSample } from '@/lib/analytics/shots';
import { bodyPx, floorPoint, sideOf, type Side } from '@/lib/analytics/players/court';

export interface Stand {
  /** Court metres (court.ts): x across, y from the near baseline. */
  court: Pt;
  /** The place on the floor in the picture (video px). */
  image: Pt;
  /** Could be this far off in depth (m): a picture line, 2.5% of the body for the skeleton's feet, and a foot that never touched the ground. */
  depthErrM: number;
  /** The place is less sure: a jump whose landing was not seen, or a hole in the skeleton at the hit. */
  unsure: boolean;
}

/** Feet are looked at this long before and after the hit (s, real time). */
const AROUND_S = 0.17;
/** A hole in the skeleton at the hit is bridged when they were seen this close before AND after it (s). */
const BRIDGE_S = 0.25;

/**
 * The skeleton's foot points lie above the sole, by this share of a body's height. Read by eye at 21 hits of both players: without it every one came out too far back
 * (middle 0.38 m far, 0.15 m near). Set on two clips; on the other two the far players' middle error went from 0.36 to 0.10 m.
 */
export const SOLE = 0.019;

/** `sole`: how far below the lowest foot point the floor is (body heights): SOLE for real skeletons, 0 when the feet are given exactly. */
export function standAt(cal: Calibration, poses: readonly PoseSample[], t: number, side: Side, slow = 1, sole = 0): Stand | null {
  const win = AROUND_S * Math.max(1, slow);
  const seen = poses.filter((p) => p.kps && Math.abs(p.t - t) <= BRIDGE_S * Math.max(1, slow)).map((p) => ({ t: p.t, f: floorPoint(p.kps) })).filter((p): p is { t: number; f: Pt } => !!p.f && sideOf(applyH(cal.toCourt, p.f)) === side).sort((a, b) => a.t - b.t);
  const before = seen.filter((p) => p.t <= t).pop(), after = seen.find((p) => p.t > t), nearest = Math.min(before ? t - before.t : Infinity, after ? after.t - t : Infinity);
  const hole = nearest > 0.05 * Math.max(1, slow);
  if (hole && !(before && after) && nearest > 0.1 * Math.max(1, slow)) return null;
  const near = hole ? seen : seen.filter((p) => Math.abs(p.t - t) <= win);
  const u = before && after ? (t - before.t) / (after.t - before.t) : 0, x = before && after ? before.f.x + u * (after.f.x - before.f.x) : (before ?? after)!.f.x;
  // The lowest row the feet reach: the second lowest of them, so that one bad picture does not decide.
  const rows = near.map((p) => p.f.y).sort((a, b) => b - a), low = rows[Math.min(1, rows.length - 1)];
  const image = { x, y: low + sole * (bodyPx(cal, { x, y: low }) ?? 0) }, court = applyH(cal.toCourt, image), above = applyH(cal.toCourt, { x: image.x, y: image.y - 1 });
  if (!court || !above) return null;
  const line = Math.abs(above.y - court.y), tall = bodyPx(cal, image) ?? 1;
  // Feet that move up and down by more than 6% of the body: some of it may be a jump whose landing was not seen.
  const spread = rows[0] - rows[rows.length - 1], unsure = hole || near.length < 3 || spread > 0.12 * tall;
  return { court, image, depthErrM: line * (1 + 0.025 * tall + (unsure ? 0.5 * spread : 0)), unsure };
}
