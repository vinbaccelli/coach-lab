/**
 * Match page — a PROPOSAL for who won a point, with its reason. Never counted before the user confirms it.
 *
 * From the sound alone nobody can say whether the last ball was in. What can be said: who hit last (from the server and the number of hits, and
 * from how loud the last hit was: the player near the camera is 5-12 dB louder on the owner's clips), and that most points end with a miss of
 * the player who hit last. The shares below are rules of thumb from general tennis knowledge, NOT measured on real matches: see docs.
 */
import { other, type Side } from '@/lib/match/score';
import type { Hit } from '@/lib/match/findPoints';
import { whoHit } from '@/lib/match/whoHit';

export interface Guess { side: Side; /** 0.5-0.9. */ sure: number; why: string }
export interface GuessInput {
  hits: readonly Hit[]; faults: number;
  server: Side | null;
  /** Who plays at the camera's end during this point, if known. */
  near: Side | null;
  /** A neighbouring court is heard: hits are missing. */
  otherCourt?: boolean;
  /** From the pictures: did the near player's last ball land in? null = not seen. */
  lastIn?: { side: Side; inside: boolean } | null;
}
/** A hit not heard, or one too many, happens about this often per hit (4 of 98 on the measured clips). */
const SLIP = 0.04;
const MISSED = { doubleFault: 0.68, serveAlone: 0.12, secondHit: 0.78, rally: 0.66 };

/** Did the player near the camera hit last? Null when loudness does not tell the two apart. */
export function nearHitLast(hits: readonly Hit[], serverNear: boolean | null = null): boolean | null {
  const last = whoHit(hits, serverNear)?.filter((w) => w !== 'none').pop();
  return last ? last === 'near' : null;
}
/** The hits of the player near the camera; when loudness does not tell: every second one from the server's on. */
export function nearHits(hits: readonly Hit[], serverNear: boolean | null): Hit[] {
  const who = whoHit(hits, serverNear);
  if (who) return hits.filter((_, i) => who[i] === 'near');
  return serverNear === null ? [] : hits.filter((_, i) => i % 2 === (serverNear ? 0 : 1));
}

export function guessWinner(g: GuessInput, names: { A: string; B: string } = { A: 'A', B: 'B' }): Guess | null {
  if (g.lastIn) {
    const s = g.lastIn.inside ? g.lastIn.side : other(g.lastIn.side);
    return { side: s, sure: g.lastIn.inside ? 0.7 : 0.8, why: `${names[g.lastIn.side]}'s last ball looked ${g.lastIn.inside ? 'in, and nothing came back' : 'out'}` };
  }
  const n = g.hits.length;
  if (!n || !g.server) return null;
  const right = (1 + (1 - 2 * (g.otherCourt ? 0.3 : SLIP)) ** n) / 2;
  let last = n % 2 === 1 ? g.server : other(g.server), sureLast = right;
  const loud = g.near ? nearHitLast(g.hits, g.near === g.server) : null;
  if (loud !== null && g.near) { const said = loud ? g.near : other(g.near); if (said === last) sureLast = Math.max(right, 0.95); else { last = said; sureLast = 0.75; } }
  const miss = n === 1 ? (g.faults ? MISSED.doubleFault : MISSED.serveAlone) : n === 2 ? MISSED.secondHit : MISSED.rally;
  const lastLoses = sureLast * miss + (1 - sureLast) * (1 - miss);
  const side = lastLoses >= 0.5 ? other(last) : last;
  const why = n === 1 ? (g.faults ? `second serve and nothing after it: double fault?` : `${names[g.server]}'s serve, nothing came back`)
    : n === 2 ? `${names[last]} hit the return, nothing after it` : `${names[last]} hit last; most points end with a miss`;
  return { side, sure: Math.max(lastLoses, 1 - lastLoses), why };
}
