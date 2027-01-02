/**
 * FEATURE A — who is serving.
 *
 * The server is DERIVED, never logged per point. The coach picks who serves at
 * the moment the match starts (which may be mid-match — see startingScore.ts),
 * and standard alternation does the rest: the serve changes hands after every
 * completed game.
 *
 * Deriving rather than storing is what keeps this honest when a point is added:
 * there is no second source of truth to drift out of sync with the score.
 *
 * A tiebreak counts as one game, so the server of the NEXT game comes out right;
 * inside it the serve changes after the first point and then every two points.
 */

import type { Side } from '@/lib/tennis/gameScore';
import type { FormattedBoard } from '@/lib/tennis/matchFormat';

export function otherSide(s: Side): Side {
  return s === 'player' ? 'opponent' : 'player';
}

/** Total games finished across completed sets plus the set in progress. */
export function gamesCompleted(board: FormattedBoard): number {
  const inSets = board.sets.reduce((acc, [a, b]) => acc + a + b, 0);
  return inSets + board.games[0] + board.games[1];
}

/**
 * The origin the alternation counts from.
 *
 * `server` is who serves at `gamesAtStart` games completed. For a normal match
 * that is simply the first server at 0 games; for a match seeded from an
 * existing score it is whoever the coach says is serving right now, which is why
 * the baseline is a pair and not just a side.
 */
export type ServeOrigin = {
  server: Side;
  gamesAtStart: number;
};

export function serveOrigin(server: Side, gamesAtStart = 0): ServeOrigin {
  return { server, gamesAtStart };
}

/** Who is serving the next point. */
export function currentServer(origin: ServeOrigin, board: FormattedBoard): Side {
  const elapsed = gamesCompleted(board) - origin.gamesAtStart;
  // Guard against a negative delta (a board rebuilt behind the origin); parity
  // of a negative number is still well-defined but the intent is clearer here.
  const even = ((elapsed % 2) + 2) % 2 === 0;
  const gameServer = even ? origin.server : otherSide(origin.server);
  const swapped = board.phase !== 'regular' && Math.floor((board.tbIp + board.tbIo + 1) / 2) % 2 === 1;
  return swapped ? otherSide(gameServer) : gameServer;
}
