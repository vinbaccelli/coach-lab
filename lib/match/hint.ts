/**
 * Match page — who won a point? Usually: not known, and the page says so. What it does say is a fact that helps the user: who hit last.
 *
 * Measured on the owner's nine clips (2026-12-24): only ONE rally end can be judged in the pictures (a ball into the net); the others are cut
 * before the end, or the ball leaves the picture. One case backs no rule, so the earlier rules of thumb ("most points end with a miss") and
 * their percentages are gone. Only a last ball seen landing clearly OUT gives a proposal. Never counted before the user confirms it.
 * (guess.ts `guessWinner` is the earlier version. The page no longer uses it; it waits with its test for the architect's yes to be removed.)
 */
import { other, type Side } from '@/lib/match/score';
import type { Hit } from '@/lib/match/findPoints';
import { nearHitLast } from '@/lib/match/guess';
import { COURT_LENGTH, SINGLES_WIDTH, type Pt } from '@/lib/analytics/calibration/court';

export interface Hint { /** null = not known. */ side: Side | null; why: string }
export interface HintInput {
  hits: readonly Hit[]; faults: number;
  server: Side | null;
  /** Who plays at the camera's end during this point, if known. */
  near: Side | null;
  /** Where the near player's last ball landed (m), when it was the last hit of the point and the slow reading saw it. */
  landed?: Pt | null;
}
/** Far from the camera a place is only good to about a metre in depth, a few centimetres sideways: closer to the line than this = not known. */
const OUT_LONG_M = 1.5, OUT_WIDE_M = 0.6;
export const clearlyOut = (p: Pt): boolean => p.x < -OUT_WIDE_M || p.x > SINGLES_WIDTH + OUT_WIDE_M || p.y > COURT_LENGTH + OUT_LONG_M;

/** Null: nothing to say about this point at all. */
export function winnerHint(g: HintInput, names: { A: string; B: string } = { A: 'A', B: 'B' }): Hint | null {
  const n = g.hits.length;
  if (!n) return null;
  if (g.near && g.landed && clearlyOut(g.landed)) return { side: other(g.near), why: `${names[g.near]}’s last ball looked out.` };
  if (n === 1) return { side: null, why: g.faults ? 'Two serves heard, nothing after them.' : 'One serve heard, nothing after it.' };
  const near = g.near ? nearHitLast(g.hits, g.server ? g.near === g.server : null) : null;
  return near === null || !g.near ? null : { side: null, why: `${names[near ? g.near : other(g.near)]} hit the last ball heard.` };
}
