// The match page's decisions, guesses, statistics and saving (lib/match). Everything here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPoints, type Hit } from '@/lib/match/findPoints';
import { guessWinner, nearHitLast, nearHits } from '@/lib/match/guess';
import { add, decide, joinNext, matchStartsAt, nearNow, newDoc, oddBreaks, remove, scoreOf, setEnd, setShots, setStart, split, takeBack, withFound, type MatchDoc } from '@/lib/match/matchDoc';
import { listenToMatch, readAhead } from '@/lib/match/listen';
import { matchStats } from '@/lib/match/matchStats';
import { loadMatch, saveMatch, savedMatches } from '@/lib/match/matchStore';
import type { Side } from '@/lib/match/score';

const hit = (t: number, loud = 34): Hit => ({ t, p: 0.97, loud });
const rally = (t: number, n: number): Hit[] => Array.from({ length: n }, (_, i) => hit(t + i * 1.3, i % 2 ? 25 : 34));
/** Points of 5, 4, 3, 6 and 1 shots, 25 s apart; the second after a fault. */
const HITS = [...rally(10, 5), hit(35), ...rally(43, 4), ...rally(70, 3), ...rally(95, 6), hit(125), ...rally(150, 5)];
const doc = (): MatchDoc => withFound(newDoc('a.mp4', 200), HITS, findPoints(HITS));
const all = (d: MatchDoc, w: string) => [...w].reduce((x, s, i) => (d.points[i] ? decide(x, d.points[i].id, s as Side) : x), d);

test('nothing counts before the user says who won', () => {
  const d = doc();
  assert.equal(d.points.length, 6);
  assert.deepEqual([scoreOf(d).now.points, scoreOf(d).open], [[0, 0], 6]);
  assert.ok(matchStats(d).rows.every((r) => !r.A.present && !r.B.present), 'no numbers, only reasons');
});

test('an open point before a decided one is reported as a gap', () => {
  const d = doc(), s = scoreOf(decide(d, d.points[2].id, 'A'));
  assert.deepEqual([s.gaps, s.now.points], [2, [1, 0]]);
});

test('join, split, move the edges, remove and take back: what is inside is read again', () => {
  const d = all(doc(), 'AAAAAA'), [p, q] = d.points;
  const j = joinNext(d, p.id);
  assert.deepEqual([j.points.length, j.points[0].start, j.points[0].end], [5, p.start, q.end]);
  const s = split(d, p.id, 12);
  assert.deepEqual([s.points.length, s.points[0].winner, s.points[1].winner], [7, null, null], 'both halves are open again');
  assert.equal(s.points[0].hits.length + s.points[1].hits.length, 5);
  assert.equal(setEnd(d, p.id, 13).points[0].hits.length, 3);
  assert.equal(setStart(d, p.id, 12.5).points[0].hits.length, 3);
  const r = remove(d, p.id);
  assert.deepEqual([r.points.length, r.aside.at(0)?.why], [5, 'you removed it']);
  const b = takeBack(r, 0);
  assert.deepEqual([b.doc.points.length, b.doc.points[0].hits.length, b.doc.points[0].winner, b.doc.aside.length], [6, 5, null, 0]);
  assert.deepEqual(d.points.length, 6, 'the old document is untouched: undo');
});

test('add a point by hand, with and without sound; the match starts later', () => {
  const a = add(newDoc('b.mp4', 60), 20);
  assert.deepEqual([a.doc.points[0].start, a.doc.points[0].end, a.doc.points[0].hits.length], [20, 25, 0]);
  const d = doc(), m = matchStartsAt(decide(d, d.points[0].id, 'B'), 80);
  assert.equal(m.points.length, 4, 'the decided point stays, the two open ones before go');
});

test('listening again keeps what the user decided', () => {
  const d = decide(doc(), doc().points[1].id, 'B'), again = withFound(d, HITS, findPoints(HITS));
  assert.equal(again.points.length, 6);
  assert.equal(again.points[1].winner, 'B');
  assert.equal(new Set(again.points.map((p) => p.id)).size, 6);
});

test('statistics: serve, faults, shots per player from taking turns', () => {
  const s = matchStats(all(doc(), 'AABABA')), row = (id: string) => { const r = s.rows.find((q) => q.id === id)!; return [r.A, r.B].map((m) => (m.present ? m.value : null)); };
  assert.equal(s.points, 6);
  assert.deepEqual(row('points'), [4, 2]);
  // Games: A A B A B A = one game to player 1 (served by player 1).
  assert.deepEqual(row('games'), [1, 0]);
  assert.deepEqual(row('first'), [83, null], 'one fault in six; the other has not served');
  // 5, 4, 3, 6, 1, 5 shots: the server hit 3+2+2+3+1+3.
  assert.deepEqual(row('shots'), [14, 10]);
  assert.deepEqual(row('fh'), [null, null], 'no pictures read: no number');
  assert.deepEqual(s.longest, { present: true, value: 6 });
  assert.deepEqual(s.buckets.map((b) => [b.A, b.B]), [[1, 2], [3, 0], [0, 0]]);
});

test('the user can correct the shots of a point', () => {
  const d = all(doc(), 'AABABA'), before = matchStats(d).totalShots, after = matchStats(setShots(d, d.points[0].id, 7)).totalShots;
  assert.ok(before.present && after.present && after.value === before.value + 2);
});

test('guesses: always with a reason, never certain, none without a server', () => {
  const base = { faults: 0, server: 'A' as Side, near: null };
  assert.equal(guessWinner({ ...base, hits: [hit(1)] })!.side, 'A');
  assert.equal(guessWinner({ ...base, hits: [hit(1)], faults: 1 })!.side, 'B');
  assert.equal(guessWinner({ ...base, hits: rally(1, 2) })!.side, 'A');
  assert.equal(guessWinner({ ...base, hits: rally(1, 5) })!.side, 'B');
  assert.equal(guessWinner({ ...base, server: null, hits: rally(1, 5) }), null);
  assert.equal(guessWinner({ ...base, hits: [] }), null);
  for (let n = 1; n < 30; n++) { const g = guessWinner({ ...base, hits: rally(1, n) })!; assert.ok(g.sure >= 0.5 && g.sure < 0.9 && g.why.length > 5); }
  assert.deepEqual([nearHitLast(rally(1, 5)), nearHitLast(rally(1, 6)), nearHitLast(rally(1, 3))], [true, false, null]);
});

test('ends: who is near the camera follows the score; a long break inside a game is pointed out', () => {
  const d: MatchDoc = { ...all(doc(), 'AAAA'), near: 'A' }, s = scoreOf(d);
  assert.deepEqual(d.points.slice(0, 5).map((p) => nearNow(d, s.before.get(p.id))), ['A', 'A', 'A', 'A', 'B']);
  const far = { ...d, points: d.points.map((p, i) => (i >= 2 ? { ...p, start: p.start + 100, end: p.end + 100 } : p)) };
  assert.deepEqual(oddBreaks(far, scoreOf(far)), [far.points[2].id]);
});

test('saved after every change and found again; a full storage is reported, broken data ignored', () => {
  const m = new Map<string, string>(), store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const d = all(doc(), 'AB');
  assert.equal(saveMatch('x', d, store, 1), true);
  assert.deepEqual(loadMatch('x', store), d);
  m.set('am-match-v1:bad', '{oops'); m.set('other', '1');
  assert.deepEqual(savedMatches(store).map((s) => s.key), ['x']);
  assert.equal(saveMatch('x', d, { ...store, setItem: () => { throw new Error('full'); } }), false);
});

test('whose hits: by loudness when clear, else in turns from the server; none when neither is known', () => {
  assert.deepEqual(nearHits(rally(1, 6), null).map((h) => h.loud), [34, 34, 34]);
  const same = [1, 2.3, 3.6].map((t) => hit(t));
  assert.deepEqual(nearHits(same, false).map((h) => h.t), [2.3]);
  assert.deepEqual(nearHits(same, null), []);
});

test('listening: a stretch that cannot be read is reported, never passed over in silence', async () => {
  const file = { size: 1000, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(16) }) };
  let calls = 0;
  const decode = async () => { calls++; if (calls <= 2) throw new Error('no memory'); return { numberOfChannels: 1, sampleRate: 16000, length: 16000 * 2000, getChannelData: () => new Float32Array(16000 * 2000) }; };
  const got = await listenToMatch(file, 2000, false, { decode });
  assert.deepEqual(got, { hits: [], unread: [[0, 1800]] });
  assert.equal(await listenToMatch(file, 2000, false, { decode: async () => { throw new Error('never'); } }), null);
});

test('reading ahead gives the same bytes, with far fewer reads when the pieces are close together', async () => {
  const data = Uint8Array.from({ length: 50000 }, (_, i) => (i * 7) % 251);
  let reads = 0;
  const file = { size: data.length, slice: (a: number, b: number) => ({ arrayBuffer: async () => { reads++; return data.slice(a, b).buffer as ArrayBuffer; } }) };
  const quick = readAhead(file, 10000, 500);
  for (let a = 0; a + 60 <= data.length; a += 200) assert.deepEqual(new Uint8Array(await quick.slice(a, a + 60).arrayBuffer()), data.slice(a, a + 60));
  assert.ok(reads < 15, `${reads} reads`);
  assert.deepEqual(new Uint8Array(await quick.slice(3, 9).arrayBuffer()), data.slice(3, 9), 'back to the start');
});
