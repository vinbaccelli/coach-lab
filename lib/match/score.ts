/**
 * Match page — tennis scoring. Pure. The list of points won is the only thing kept: the score, who serves, from which side and at which end
 * is worked out again from the first point every time, so correcting an earlier point corrects everything after it.
 * (lib/tennis/matchFormat.ts serves the manual recorder and stays as it is: it has no service order inside a tie-break, no change of ends and
 * no match tie-break in place of a set.)
 */
export type Side = 'A' | 'B';
export const other = (s: Side): Side => (s === 'A' ? 'B' : 'A');

export interface Format {
  /** Best of. */
  sets: 1 | 3 | 5;
  /** Games to win a set (two ahead). 0 = the match is one tie-break. */
  games: number;
  /** The tie-break is played at this many games each; null = the set goes on until two games ahead. */
  tiebreakAt: number | null;
  tiebreakTo: number;
  /** At deuce the next point decides. */
  noAd: boolean;
  /** The deciding set: a normal one, one without tie-break, or a match tie-break in its place. */
  last: 'set' | 'long' | 'tiebreak';
  lastTo: number;
}
const STANDARD: Format = { sets: 3, games: 6, tiebreakAt: 6, tiebreakTo: 7, noAd: false, last: 'set', lastTo: 10 };
export const FORMATS: ReadonlyArray<{ id: string; name: string; format: Format }> = [
  { id: 'bo3', name: 'Best of 3 sets', format: STANDARD },
  { id: 'bo3mtb', name: '2 sets, then a tie-break to 10', format: { ...STANDARD, last: 'tiebreak' } },
  { id: 'one', name: '1 set', format: { ...STANDARD, sets: 1 } },
  { id: 'bo5', name: 'Best of 5 sets', format: { ...STANDARD, sets: 5 } },
  { id: 'short', name: 'Short sets (to 4), then a tie-break to 10', format: { ...STANDARD, games: 4, tiebreakAt: 4, last: 'tiebreak' } },
  { id: 'pro', name: '1 set to 8', format: { ...STANDARD, sets: 1, games: 8, tiebreakAt: 8 } },
  { id: 'tb10', name: 'One tie-break to 10', format: { ...STANDARD, sets: 1, games: 0, last: 'tiebreak' } },
];

export type Pair = [number, number];
/** Where the video starts inside a match already under way. */
export interface StartScore { sets?: Pair[]; games?: Pair; points?: Pair }
export interface SetScore { games: Pair; /** Points of its tie-break, if one was played. */ tiebreak: Pair | null; /** A match tie-break: `games` is 1-0. */ matchTiebreak: boolean }

/** The score with a point about to be played. */
export interface Score {
  sets: SetScore[];
  games: Pair;
  points: Pair;
  /** Points are counted 1, 2, 3 up to `to`. */
  tiebreak: { to: number; match: boolean } | null;
  /** Null when the match is over. */
  server: Side | null;
  /** The side the serve is played from; null = the receiver chooses (deciding point without advantage) or the match is over. */
  from: 'right' | 'left' | null;
  /** How often the players have changed ends. Even: as at the start. */
  endChanges: number;
  winner: Side | null;
}
/** What a point did, besides the score itself. */
export interface Played { before: Score; after: Score; winner: Side; /** Not counted: the match was already over. */ late: boolean; wonGame: boolean; wonSet: boolean; changeEnds: boolean }

const idx = (s: Side) => (s === 'A' ? 0 : 1);
const plus = (p: Pair, i: 0 | 1): Pair => (i === 0 ? [p[0] + 1, p[1]] : [p[0], p[1] + 1]);
const setsWon = (sets: readonly SetScore[], i: 0 | 1) => sets.filter((s) => s.games[i] > s.games[1 - i]).length;

interface Raw { sets: SetScore[]; games: Pair; points: Pair; /** Games finished since the start (a tie-break is one). */ turns: number; endChanges: number; winner: Side | null }

function tiebreakNow(r: Raw, f: Format): Score['tiebreak'] {
  const need = Math.ceil(f.sets / 2), deciding = setsWon(r.sets, 0) === need - 1 && setsWon(r.sets, 1) === need - 1;
  if (f.games === 0 || (deciding && f.last === 'tiebreak' && f.sets > 1)) return { to: f.lastTo, match: true };
  if (deciding && f.last === 'long') return null;
  return f.tiebreakAt !== null && r.games[0] === f.tiebreakAt && r.games[1] === f.tiebreakAt ? { to: f.tiebreakTo, match: false } : null;
}

function view(r: Raw, f: Format, first: Side): Score {
  const tiebreak = r.winner ? null : tiebreakNow(r, f), n = r.points[0] + r.points[1];
  let server: Side | null = r.turns % 2 === 0 ? first : other(first);
  // In a tie-break: one serve, then two each.
  if (tiebreak && Math.floor((n + 1) / 2) % 2 === 1) server = other(server);
  const decides = !tiebreak && f.noAd && r.points[0] === 3 && r.points[1] === 3;
  if (r.winner) server = null;
  return { sets: r.sets, games: r.games, points: r.points, tiebreak, server, from: r.winner || decides ? null : n % 2 === 0 ? 'right' : 'left', endChanges: r.endChanges, winner: r.winner };
}

function step(r: Raw, w: Side, f: Format): { next: Raw; wonGame: boolean; wonSet: boolean; changeEnds: boolean } {
  const i = idx(w) as 0 | 1, tb = tiebreakNow(r, f), points = plus(r.points, i), mine = points[i], his = points[1 - i];
  const won = tb ? mine >= tb.to && mine - his >= 2 : mine >= 4 && (mine - his >= 2 || f.noAd);
  if (!won) {
    const change = !!tb && (points[0] + points[1]) % 6 === 0;
    return { next: { ...r, points, endChanges: r.endChanges + (change ? 1 : 0) }, wonGame: false, wonSet: false, changeEnds: change };
  }
  const games = plus(r.games, i), g = games[i], h = games[1 - i];
  const wonSet = !!tb || (g >= f.games && g - h >= 2);
  const change = (games[0] + games[1]) % 2 === 1;
  const next: Raw = { ...r, points: [0, 0], games, turns: r.turns + 1, endChanges: r.endChanges + (change ? 1 : 0) };
  if (wonSet) {
    next.sets = [...r.sets, { games, tiebreak: tb ? points : null, matchTiebreak: !!tb?.match }];
    next.games = [0, 0];
    if (setsWon(next.sets, i) >= Math.ceil(f.sets / 2)) next.winner = w;
  }
  return { next, wonGame: true, wonSet, changeEnds: change && !next.winner };
}

export function startOf(f: Format, first: Side, start: StartScore = {}): Score { return view(raw(start), f, first); }
/** `first` = who serves the first point of the VIDEO, whatever the score was then (inside a tie-break: who served its first point). */
function raw(start: StartScore): Raw {
  const sets = (start.sets ?? []).map((games): SetScore => ({ games, tiebreak: null, matchTiebreak: false }));
  return { sets, games: start.games ?? [0, 0], points: start.points ?? [0, 0], turns: 0, endChanges: 0, winner: null };
}

/** Every point replayed from the start. Points after the end of the match are kept, marked `late`, and count for nothing. */
export function replay(f: Format, first: Side, winners: readonly Side[], start: StartScore = {}): { points: Played[]; now: Score } {
  let r = raw(start), now = view(r, f, first);
  const points: Played[] = [];
  for (const w of winners) {
    if (r.winner) { points.push({ before: now, after: now, winner: w, late: true, wonGame: false, wonSet: false, changeEnds: false }); continue; }
    const s = step(r, w, f), before = now;
    r = s.next; now = view(r, f, first);
    points.push({ before, after: now, winner: w, late: false, wonGame: s.wonGame, wonSet: s.wonSet, changeEnds: s.changeEnds });
  }
  return { points, now };
}

/** The points of the game as said on court: ['30', '40'], ['A', '40'] , or tie-break numbers. */
export function pointWords(s: Pick<Score, 'points' | 'tiebreak'>): [string, string] {
  const [a, b] = s.points;
  if (s.tiebreak) return [String(a), String(b)];
  if (a >= 3 && b >= 3) return a === b ? ['40', '40'] : a > b ? ['Ad', '40'] : ['40', 'Ad'];
  const say = (n: number) => ['0', '15', '30', '40'][Math.min(3, n)];
  return [say(a), say(b)];
}
/** "6-4", "7-6 (5)", "10-8" for a match tie-break. */
export function setWords(s: SetScore): string {
  if (s.matchTiebreak && s.tiebreak) return `${s.tiebreak[0]}-${s.tiebreak[1]}`;
  return `${s.games[0]}-${s.games[1]}${s.tiebreak ? ` (${Math.min(...s.tiebreak)})` : ''}`;
}
/** Is this a point that could end the game against the server? */
export function isBreakPoint(s: Score, f: Format): boolean {
  if (s.tiebreak || !s.server) return false;
  const r = s.points[1 - idx(s.server)], v = s.points[idx(s.server)];
  return r >= 3 && (r > v || f.noAd);
}
