/**
 * Match page — which player hit, from how loud the hits are (the player near the camera is 5-12 dB louder on the owner's clips; whoHit.ts).
 * Who WON a point is never guessed (hint.ts): nothing measured backs such a guess.
 */
import type { Hit } from '@/lib/match/findPoints';
import { whoHit } from '@/lib/match/whoHit';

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
