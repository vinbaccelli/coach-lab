/**
 * AI Analytics, both players (2026-12-24; docs/BOTH_PLAYERS_2026-12-24.md): what the marked court says about where a person can be.
 * In singles a player IS a side of the net: `near` stands on the camera's side, `far` on the other. Never "the bigger one" and never
 * "the nearest to where they were" (KNOWN_ISSUES 086). Pure, unit-tested. All picture positions are video pixels.
 */
import { applyH, COURT_LENGTH, groundScaleAt, SINGLES_WIDTH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { Kp } from '@/lib/analytics/shots';

export type Side = 'near' | 'far';
export const NET_Y = COURT_LENGTH / 2;
/** How far from the singles court somebody is still looked for (m): sideways, and behind the baseline. */
const ASIDE_M = 4, BEHIND_M = 7;
/** A player on court is about this tall in the picture (m): a little bent, racket not counted. */
const BODY_M = 1.75;

/** Which side of the net a point on the floor is; null = on the net line (within 0.3 m) or not on this court at all. */
export function sideOf(court: Pt | null): Side | null {
  if (!court || !Number.isFinite(court.x) || !Number.isFinite(court.y)) return null;
  if (court.x < -ASIDE_M || court.x > SINGLES_WIDTH + ASIDE_M || court.y < -BEHIND_M || court.y > COURT_LENGTH + BEHIND_M) return null;
  return court.y < NET_Y - 0.3 ? 'near' : court.y > NET_Y + 0.3 ? 'far' : null;
}

/** Height of a body in the picture (px) whose feet are at `feet` (px). */
export function bodyPx(cal: Calibration, feet: Pt): number | null {
  const m = groundScaleAt(cal, feet, { x: 1, y: 0 });
  return m && m > 0 && Number.isFinite(m) ? BODY_M / m : null;
}

export interface Rect { x: number; y: number; w: number; h: number }
/** The part of the picture in which the far player can be, head to feet; null when the marks do not show it. */
export function farRect(cal: Calibration, vw: number, vh: number): Rect | null {
  const at = (x: number, y: number) => applyH(cal.toImage, { x, y });
  const back = at(SINGLES_WIDTH / 2, COURT_LENGTH + 5), base = [at(-ASIDE_M, COURT_LENGTH), at(SINGLES_WIDTH + ASIDE_M, COURT_LENGTH)], net = at(SINGLES_WIDTH / 2, NET_Y + 0.5), line = at(SINGLES_WIDTH / 2, COURT_LENGTH);
  if (!back || !base[0] || !base[1] || !net || !line || !(net.y > line.y) || !(line.y > back.y)) return null; // not filmed from behind
  const tall = bodyPx(cal, line);
  if (!tall) return null;
  const x0 = Math.max(0, Math.floor(Math.min(base[0].x, base[1].x))), x1 = Math.min(vw, Math.ceil(Math.max(base[0].x, base[1].x)));
  const y0 = Math.max(0, Math.floor(back.y - 1.15 * tall)), y1 = Math.min(vh, Math.ceil(net.y));
  return x1 - x0 >= 40 && y1 - y0 >= 30 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

const FEET = ['left_heel', 'right_heel', 'left_foot_index', 'right_foot_index', 'left_ankle', 'right_ankle'];
/** The point on the floor a body stands on: the middle of the feet sideways, the lowest foot in depth. Null when no foot was found. */
export function floorPoint(kps: readonly Kp[] | null, minScore = 0.3): Pt | null {
  const f = (kps ?? []).filter((k) => FEET.includes(k.name) && k.score >= minScore && Number.isFinite(k.x) && Number.isFinite(k.y));
  if (!f.length) return null;
  const side = (s: string) => { const q = f.filter((k) => k.name.startsWith(s)); return q.length ? q.reduce((a, k) => a + k.x, 0) / q.length : null; };
  const l = side('left'), r = side('right');
  return { x: l !== null && r !== null ? (l + r) / 2 : (l ?? r)!, y: Math.max(...f.map((k) => k.y)) };
}
