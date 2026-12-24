// The match page's scoring (lib/match/score.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORMATS, isBreakPoint, pointWords, replay, setWords, startOf, type Format, type Side } from '@/lib/match/score';

const F = (id: string, more: Partial<Format> = {}): Format => ({ ...FORMATS.find((f) => f.id === id)!.format, ...more });
const pts = (s: string) => [...s.replace(/\s/g, '')] as Side[];
const games = (s: string) => pts([...s.replace(/\s/g, '')].map((c) => c.repeat(4)).join(''));
const at = (f: Format, w: Side[], first: Side = 'A') => replay(f, first, w).now;

test('a game: 15, 30, 40, deuce, advantage, back to deuce, game', () => {
  const f = F('bo3'), say = (s: string) => pointWords(at(f, pts(s))).join('-');
  assert.deepEqual(['', 'A', 'AB', 'AAB', 'AAAB', 'AAABB', 'AAABBB', 'AAABBBA', 'AAABBBB', 'AAABBBBA'].map(say), ['0-0', '15-0', '15-15', '30-15', '40-15', '40-30', '40-40', 'Ad-40', '40-Ad', '40-40']);
  assert.deepEqual(at(f, pts('AAABBBAA')).games, [1, 0]);
  assert.deepEqual(at(f, pts('AAAA')).games, [1, 0]);
});

test('no advantage: the point at 40-40 decides and the receiver chooses the side', () => {
  const f = F('bo3', { noAd: true }), d = at(f, pts('AAABBB'));
  assert.equal(d.from, null);
  assert.ok(isBreakPoint(d, f));
  assert.deepEqual(at(f, pts('AAABBBB')).games, [0, 1]);
});

test('sets: 6-4, 7-5, never 6-5; best of 3 ends at two sets', () => {
  const f = F('bo3');
  assert.deepEqual(at(f, games('ABABABABAA')).sets.map(setWords), ['6-4']);
  const s = at(f, games('ABABABABABA'));
  assert.deepEqual([s.sets.length, s.games], [0, [6, 5]]);
  assert.deepEqual(at(f, games('ABABABABABAA')).sets.map(setWords), ['7-5']);
  const m = replay(f, 'A', games('AAAAAA BBBBBB AAAAAA A'));
  assert.equal(m.now.winner, 'A');
  assert.deepEqual(m.now.sets.map(setWords), ['6-0', '0-6', '6-0']);
  assert.deepEqual([m.now.server, m.points.filter((p) => p.late).length], [null, 4], 'points after the match count for nothing');
});

test('tie-break at 6-6: to 7, two ahead, one serve then two each, ends change every six points', () => {
  const f = F('bo3'), six = games('ABABABABABAB'), r = replay(f, 'A', [...six, ...pts('ABABABABABABAA')]);
  const tb = r.points.slice(48);
  assert.deepEqual(tb[0].before.tiebreak, { to: 7, match: false });
  assert.equal(tb.map((p) => p.before.server).join(''), 'ABBAABBAABBAAB');
  assert.equal(tb.map((p) => (p.before.from === 'right' ? 'r' : 'l')).join(''), 'rlrlrlrlrlrlrl');
  assert.deepEqual(tb.map((p, i) => (p.changeEnds ? i + 1 : 0)).filter(Boolean), [6, 12, 14]);
  assert.deepEqual(r.now.sets.map(setWords), ['7-6 (6)']);
  assert.equal(r.now.server, 'B', 'who received first in the tie-break serves first in the next set');
});

test('a match tie-break in place of the last set', () => {
  const f = F('bo3mtb'), one = [...games('AAAAAA BBBBBB')], r = replay(f, 'A', [...one, ...pts('AAAAAAAAA BBBBBBBBB AA')]);
  assert.deepEqual(r.points[48].before.tiebreak, { to: 10, match: true });
  assert.equal(r.now.winner, 'A');
  assert.equal(setWords(r.now.sets[2]), '11-9');
  assert.equal(at(F('tb10'), pts('AAAAAAAAAA')).winner, 'A');
});

test('a last set without tie-break goes on; short and pro sets have theirs at 4-4 and 8-8', () => {
  const long = at(F('bo3', { last: 'long' }), [...games('AAAAAA BBBBBB'), ...games('ABABABABABABAB')]);
  assert.deepEqual([long.games, long.tiebreak, long.winner], [[7, 7], null, null]);
  assert.ok(at(F('short'), games('ABABABAB')).tiebreak);
  assert.equal(at(F('short'), games('AAAA')).sets.length, 1);
  assert.ok(at(F('pro'), games('ABABABABABABABAB')).tiebreak);
});

test('service changes every game, ends after every odd game, also across sets', () => {
  const r = replay(F('bo3'), 'B', games('AAAAAA ABA'));
  const ends = r.points.filter((p) => p.wonGame);
  assert.equal(ends.map((p) => p.before.server).join(''), 'BABABABAB');
  // 6-0 is an even number of games: no change at the end of the set, but after the first game of the next.
  assert.deepEqual(ends.map((p) => p.changeEnds), [true, false, true, false, true, false, true, false, true]);
  assert.equal(r.now.endChanges, 5);
});

test('correcting the first point replays everything after it', () => {
  const f = F('bo3'), w = pts('ABBBAAAA AAAA');
  assert.deepEqual(at(f, w).games, [1, 0]);
  assert.deepEqual(at(f, w).points, [4 - 0, 0].map((v, i) => at(f, w).points[i]));
  const fixed: Side[] = ['B', ...w.slice(1)];
  assert.deepEqual(at(f, fixed).games, [2, 1]);
});

test('a video that starts inside a match', () => {
  const start = { sets: [[6, 4]] as [number, number][], games: [5, 3] as [number, number], points: [2, 0] as [number, number] };
  assert.deepEqual(pointWords(startOf(F('bo3'), 'A', start)), ['30', '0']);
  const r = replay(F('bo3'), 'A', pts('AA'), start);
  assert.equal(r.now.winner, 'A');
  assert.equal(startOf(F('bo3mtb'), 'A', { sets: [[6, 4], [3, 6]] }).tiebreak?.to, 10);
});

test('random matches: always end, the winner has the sets, points and games never go backwards', () => {
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const { format } of FORMATS) for (const noAd of [false, true]) for (let k = 0; k < 40; k++) {
    const p = 0.35 + 0.3 * rnd(), w = Array.from({ length: 2500 }, (): Side => (rnd() < p ? 'A' : 'B')), r = replay({ ...format, noAd }, 'A', w);
    assert.ok(r.now.winner);
    const last = r.points.filter((q) => !q.late).pop()!;
    assert.equal(last.winner, r.now.winner, 'the last point is won by the winner');
    assert.ok(last.wonSet);
    for (const s of r.now.sets) assert.notEqual(s.games[0], s.games[1]);
  }
});

test('correcting one earlier point: 2-0 becomes 2-1', () => {
  const f = F('bo3'), w = pts('ABBBAAAA AAAA'); // 15-40, deuce, game; then a game to love
  assert.deepEqual(at(f, w).games, [2, 0]);
  assert.deepEqual(at(f, ['B', ...w.slice(1)]).games, [2, 1]); // now BBBB, AAAA, AAAA
});
