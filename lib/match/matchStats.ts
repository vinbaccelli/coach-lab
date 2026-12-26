/**
 * Match page — the statistics of the confirmed points. Same rule as lib/matchAnalysis/types.ts: a number that is not known is shown as missing,
 * with the reason, never as zero. Each one says where it comes from: `score` (the user's own decisions), `sound`, or `pictures`.
 */
import { metric, omitted, type Metric } from '@/lib/matchAnalysis/types';
import { isBreakPoint, other, type Side } from '@/lib/match/score';
import { nearNow, scoreOf, shotsOf, type MatchDoc, type MatchPoint } from '@/lib/match/matchDoc';
import type { Pt } from '@/lib/analytics/calibration/court';

export type From = 'score' | 'sound' | 'pictures';
export interface Row { id: string; label: string; A: Metric; B: Metric; unit?: '%'; /** "5 of 8" beside a percentage. */ of?: { A: string; B: string }; from: From }
export interface RallyBucket { label: string; A: number; B: number }
export interface Placed { side: Side; at: Pt; inside: boolean | null; kind: string }
export interface MatchStats {
  points: number;
  rows: Row[];
  /** Hits per point, in the order played; null = nothing heard. */
  lengths: Array<{ id: number; shots: number | null; winner: Side }>;
  average: Metric; longest: Metric; totalShots: Metric;
  buckets: RallyBucket[];
  /** Of the player near the camera only. Turned so that the hitter is always at the bottom. */
  landings: Placed[]; contacts: Placed[];
  /** Confirmed points whose pictures were read. */
  seen: number;
  /** How sure the sound is, for the note under the numbers. */
  soundNote: string;
}

const HEARD_NOTE = 'From the sound. On the clips measured nearly every hit was heard; a soft slice or drop shot can be missed.';
const NEIGHBOUR_NOTE = 'Another court is heard in this video, so hits are missing or too many. Take the shot counts as a rough idea.';

export function matchStats(d: MatchDoc): MatchStats {
  const s = scoreOf(d), done = d.points.filter((p) => p.winner && s.played.has(p.id) && !s.played.get(p.id)!.late);
  const none = 'no points confirmed yet';
  const pair = (f: (x: Side) => Metric) => ({ A: f('A'), B: f('B') });
  const rows: Row[] = [];
  const count = (id: string, label: string, from: From, f: (x: Side) => number, missing: string | null = null) => rows.push({ id, label, from, ...pair((x) => (!done.length ? omitted(none) : missing ? omitted(missing) : metric(f(x)))) });
  const share = (id: string, label: string, from: From, f: (x: Side) => [number, number], why: string) => {
    const v = { A: f('A'), B: f('B') };
    rows.push({ id, label, from, unit: '%', ...pair((x) => (v[x][1] ? metric(Math.round((100 * v[x][0]) / v[x][1])) : omitted(done.length ? why : none))), of: { A: `${v.A[0]} of ${v.A[1]}`, B: `${v.B[0]} of ${v.B[1]}` } });
  };
  const server = (p: MatchPoint) => s.before.get(p.id)!.server;
  const won = (p: MatchPoint, x: Side) => p.winner === x;
  const num = (list: readonly MatchPoint[], x: Side): [number, number] => [list.filter((p) => won(p, x)).length, list.length];

  count('points', 'Points won', 'score', (x) => done.filter((p) => won(p, x)).length);
  count('games', 'Games won', 'score', (x) => done.filter((p) => won(p, x) && s.played.get(p.id)!.wonGame).length);
  share('serve', 'Points won on serve', 'score', (x) => num(done.filter((p) => server(p) === x), x), 'has not served yet');
  share('return', 'Points won on return', 'score', (x) => num(done.filter((p) => server(p) === other(x)), x), 'has not returned yet');
  share('break', 'Break points won', 'score', (x) => num(done.filter((p) => server(p) === other(x) && isBreakPoint(s.before.get(p.id)!, d.format)), x), 'no break point yet');

  // Heard only where there are hits in the point.
  const heard = done.filter((p) => p.hits.length > 0), deaf = d.heard ? 'no hits heard in these points' : 'the sound was not read';
  share('first', 'First serves in', 'sound', (x) => { const m = heard.filter((p) => server(p) === x); return [m.filter((p) => !p.faults.length).length, m.length]; }, heard.length ? 'has not served yet' : deaf);
  const alone = (x: Side, second: boolean, winner: Side) => heard.filter((p) => server(p) === x && shotsOf(p) === 1 && p.faults.length > 0 === second && p.winner === winner).length;
  count('aces', 'Serves with nothing back', 'sound', (x) => alone(x, false, x) + alone(x, true, x), heard.length ? null : deaf);
  count('double', 'Double faults', 'sound', (x) => alone(x, true, other(x)), heard.length ? null : deaf);
  // The two take turns, the server first.
  const counted = done.filter((p) => shotsOf(p) !== null);
  const own = (p: MatchPoint, x: Side) => { const n = shotsOf(p)!; return server(p) === x ? Math.ceil(n / 2) : Math.floor(n / 2); };
  count('shots', 'Shots (faults not counted)', 'sound', (x) => counted.reduce((t, p) => t + own(p, x), 0), counted.length ? null : deaf);

  // The pictures: only the player near the camera, so whose they are must be known.
  const read = done.filter((p) => d.pictures[p.id]);
  const strokes = read.flatMap((p) => { const side = nearNow(d, s.before.get(p.id)); return side ? d.pictures[p.id].strokes.map((q) => ({ ...q, side, clear: d.pictures[p.id].view === 'behind' })) : []; });
  const blind = !read.length ? 'read the pictures of some points first' : !d.near ? 'say who starts near the camera' : null;
  const sideWhy = (x: Side) => blind ?? (strokes.some((q) => q.side === x) ? null : 'not near the camera in the points read');
  const kindWhy = (x: Side) => sideWhy(x) ?? (strokes.some((q) => q.side === x && q.clear) ? null : 'only told when filmed from behind');
  for (const [id, label, kind] of [['fh', 'Forehands', 'forehand'], ['bh', 'Backhands', 'backhand']] as const) rows.push({ id, label, from: 'pictures', ...pair((x) => { const w = kindWhy(x); return w ? omitted(w) : metric(strokes.filter((q) => q.side === x && q.clear && q.kind === kind).length); }) });

  const lengths = done.map((p) => ({ id: p.id, shots: shotsOf(p), winner: p.winner! })), known = lengths.flatMap((l) => (l.shots === null ? [] : [l.shots]));
  const total = known.reduce((a, b) => a + b, 0), about = (v: () => number) => (known.length ? metric(v()) : omitted(done.length ? deaf : none));
  const bucket = (label: string, from: number, to: number): RallyBucket => { const m = lengths.filter((l) => l.shots !== null && l.shots >= from && l.shots <= to); return { label, A: m.filter((l) => l.winner === 'A').length, B: m.filter((l) => l.winner === 'B').length }; };
  return {
    points: done.length, rows, lengths,
    average: about(() => Math.round((10 * total) / known.length) / 10), longest: about(() => Math.max(...known)), totalShots: about(() => total),
    buckets: [bucket('1-4 shots', 1, 4), bucket('5-8 shots', 5, 8), bucket('9 or more', 9, Infinity)],
    landings: strokes.flatMap((q) => (q.land ? [{ side: q.side, at: q.land, inside: q.inside, kind: q.kind }] : [])),
    contacts: strokes.flatMap((q) => (q.feet ? [{ side: q.side, at: q.feet, inside: null, kind: q.kind }] : [])),
    seen: read.length, soundNote: d.heard?.otherCourt ? NEIGHBOUR_NOTE : HEARD_NOTE,
  };
}
/** Short words for the screen. */
export const show = (m: Metric, unit = ''): string => (m.present ? `${m.value}${unit}` : '–');
