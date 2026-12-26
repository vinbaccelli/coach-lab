// The match page: no lost work, honest hints, and the quick reading of strokes (lib/match/undo.ts, matchStore.ts, hint.ts, pictures.ts). Made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPoints, type Hit } from '@/lib/match/findPoints';
import { clearlyOut, winnerHint } from '@/lib/match/hint';
import { add, decide, joinNext, newDoc, remove, scoreOf, setEnd, setShots, setStart, split, takeBack, withFound, type MatchDoc } from '@/lib/match/matchDoc';
import { forgetMatch, fromFile, loadMatch, loadUndo, savedAt, savedMatches, saveMatch, saveUndo, toFile } from '@/lib/match/matchStore';
import { strokesFromPoses, withLandings, type PointPictures } from '@/lib/match/pictures';
import { applyUndo, undoStep, type UndoStep } from '@/lib/match/undo';
import { setWords, type Side } from '@/lib/match/score';
import type { PoseSample } from '@/lib/analytics/shots';

const hit = (t: number, loud = 34): Hit => ({ t, p: 0.97, loud });
const rally = (t: number, n: number): Hit[] => Array.from({ length: n }, (_, i) => hit(t + i * 1.3, i % 2 ? 25 : 34));
const many = (n: number): MatchDoc => { const hits = Array.from({ length: n }, (_, i) => rally(10 + i * 25, 4)).flat(); return withFound(newDoc('IMG_0001.MOV', 10 + n * 25), hits, findPoints(hits)); };
const all = (d: MatchDoc, w: string) => [...w].reduce((x, s, i) => decide(x, d.points[i].id, s as Side), d);
const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
const again = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const seen: PointPictures = { strokes: [], court: false, sound: true, ms: 1 };

test('every change can be taken back, one after the other, also after a reload', () => {
  const states = [all(many(8), 'ABA')];
  const steps: UndoStep[] = [], go = (f: (d: MatchDoc) => MatchDoc) => { const d = states[states.length - 1], n = f(d); assert.notEqual(n, d); steps.push(undoStep(d, n, d.points[0].id)); states.push(n); };
  const id = (i: number) => (d: MatchDoc) => d.points[i].id;
  go((d) => decide(d, id(3)(d), 'B')); go((d) => decide(d, id(0)(d), 'B')); go((d) => joinNext(d, id(4)(d))); go((d) => split(d, id(4)(d), d.points[4].start + 10));
  go((d) => ({ ...d, pictures: { [id(2)(d)]: seen } })); go((d) => setStart(d, id(2)(d), d.points[2].start + 1)); go((d) => setEnd(d, id(1)(d), d.points[1].end - 1)); go((d) => remove(d, id(5)(d)));
  go((d) => takeBack(d, 0).doc); go((d) => add(d, 5).doc); go((d) => setShots(d, id(1)(d), 9)); go((d) => ({ ...d, names: { A: 'X', B: 'Y' } })); go((d) => ({ ...d, left: { A: true } }));
  // The page is loaded again: document and steps come from the browser's storage as text.
  let d = again(states[states.length - 1]); const kept = again(steps);
  for (let i = states.length - 2; i >= 0; i--) { d = applyUndo(d, kept.pop()!); assert.deepEqual({ ...d, nextId: 0 }, { ...again(states[i]), nextId: 0 }, `step ${i}`); }
});

test('undo keeps what was read from the pictures since, but not for other edges of the point', () => {
  const d = many(3), p = d.points[0].id, q = d.points[1].id, moved = setStart(d, p, d.points[0].start + 1), u = undoStep(d, moved, null);
  const read = { ...moved, pictures: { [p]: seen, [q]: seen } };
  assert.deepEqual(Object.keys(applyUndo(read, u).pictures), [String(q)]);
});

test('one step is small, so forty fit beside a long match', () => {
  const d = all(many(160), 'AB'.repeat(60)), step = undoStep(d, decide(d, d.points[130].id, 'A'), null);
  assert.ok(JSON.stringify(step).length < 1500);
  assert.ok(JSON.stringify(d).length < 150000);
});

test('a correction in a finished set: the set and everything after it are counted again', () => {
  // 6-0 for A, then 2-0: the last point of the sixth game is changed to B. 40-0 becomes 40-15, and the next point (A) ends that game.
  const w = 'A'.repeat(32), d = all(many(32), w), s = scoreOf(d).now;
  assert.deepEqual([s.sets.map(setWords), s.games], [['6-0'], [2, 0]]);
  const c = scoreOf(decide(d, d.points[23].id, 'B')).now;
  assert.deepEqual([c.sets.map(setWords), c.games, c.points], [['6-0'], [1, 0], [3, 0]]);
  // The whole sixth game to B: 5-1, then the set ends one game later.
  const g = scoreOf([20, 21, 22, 23].reduce((x, i) => decide(x, d.points[i].id, 'B'), d)).now;
  assert.deepEqual([g.sets.map(setWords), g.games], [['6-1'], [1, 0]]);
});

test('two videos with the same name are two matches; deleting one leaves the other', () => {
  const s = memory(), a = all(many(3), 'A'), b = all(many(4), 'BB');
  saveMatch('1000-aa', a, s, 1); saveMatch('2000-bb', b, s, 2); saveUndo('1000-aa', [undoStep(a, decide(a, a.points[1].id, 'B'), null)], s);
  assert.equal(a.file, b.file);
  assert.deepEqual(savedMatches(s).map((m) => [m.key, m.doc.points.length]), [['2000-bb', 4], ['1000-aa', 3]], 'undo steps are not listed as matches');
  assert.deepEqual([savedAt('1000-aa', s), savedAt('2000-bb', s), savedAt('x', s)], [1, 2, 0]);
  forgetMatch('1000-aa', s);
  assert.deepEqual([loadMatch('1000-aa', s), loadUndo('1000-aa', s), loadMatch('2000-bb', s)?.points.length], [null, [], 4]);
});

test('storage full, refused or broken: reported, never thrown; the last good save stays', () => {
  const s = memory(), d = all(many(3), 'A');
  saveMatch('k', d, s, 1);
  const full = { ...s, setItem: () => { throw new Error('QuotaExceededError'); } }, refused = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(saveMatch('k', decide(d, d.points[1].id, 'B'), full, 2), false);
  assert.deepEqual(loadMatch('k', s), again(d));
  saveUndo('k', [], full); saveUndo('k', [], refused);
  assert.deepEqual([saveMatch('k', d, refused), loadMatch('k', refused), loadUndo('k', refused), savedMatches(refused), savedAt('k', refused)], [false, null, [], [], 0]);
  s.m.set('am-match-undo-v1:k', '[{"nonsense":1}]');
  assert.deepEqual(loadUndo('k', s), []);
});

test('a copy as a file comes back the same; another file is refused', () => {
  const d = all(many(3), 'AB');
  assert.deepEqual(fromFile(toFile('1000-aa', d)), { key: '1000-aa', doc: again(d) });
  for (const t of ['', '{}', '[]', '{"key":"x","doc":{"v":2}}', JSON.stringify({ doc: d })]) assert.equal(fromFile(t), null);
});

test('looking for the points again: what the user removed or moved is not undone', () => {
  const hits = Array.from({ length: 5 }, (_, i) => rally(10 + i * 25, 4)).flat(), d0 = many(5);
  const d = setStart(remove(d0, d0.points[1].id), d0.points[3].id, d0.points[3].start + 1), n = withFound(d, hits, findPoints(hits));
  assert.equal(n.points.length, 4);
  assert.equal(n.points[2].start, d0.points[3].start + 1);
  assert.deepEqual(n.aside.map((a) => a.why), ['you removed it']);
});

test('the hint: who hit last is said, a winner only when the last ball was clearly out, never a number', () => {
  const g = { faults: 0, server: 'A' as Side, near: 'A' as Side }, n = { A: 'Ann', B: 'Ben' };
  assert.deepEqual(winnerHint({ ...g, hits: rally(1, 5) }, n), { side: null, why: 'Ann hit the last ball heard.' });
  assert.deepEqual(winnerHint({ ...g, hits: rally(1, 6) }, n), { side: null, why: 'Ben hit the last ball heard.' });
  assert.equal(winnerHint({ ...g, near: null, hits: rally(1, 5) }, n), null);
  assert.equal(winnerHint({ ...g, hits: [] }, n), null);
  assert.equal(winnerHint({ ...g, faults: 1, hits: [hit(1)] }, n)!.side, null);
  assert.equal(winnerHint({ ...g, hits: rally(1, 5), landed: { x: 4, y: 26 } }, n)!.side, 'B');
  assert.equal(winnerHint({ ...g, hits: rally(1, 5), landed: { x: 4, y: 24.5 } }, n)!.side, null, 'near the line is not known');
  assert.deepEqual([clearlyOut({ x: -1, y: 20 }), clearlyOut({ x: 8.5, y: 20 }), clearlyOut({ x: 4, y: 20 })], [true, false, false]);
  for (let k = 1; k < 20; k++) assert.doesNotMatch(winnerHint({ ...g, hits: rally(1, k) }, n)?.why ?? '', /\d|%/);
});

/** A player seen from behind (or the front) with both hands `side` torso lengths from the middle. */
const body = (t: number, side: number, front = false): PoseSample => {
  const m = front ? -1 : 1, k = (name: string, x: number, y: number) => ({ name, x, y, score: 0.9 });
  return { t, kps: [k('left_shoulder', 300 - 20 * m, 100), k('right_shoulder', 300 + 20 * m, 100), k('left_hip', 300 - 15 * m, 200), k('right_hip', 300 + 15 * m, 200), k('left_wrist', 300 + 60 * side, 150), k('right_wrist', 300 + 100 * side, 150), k('left_ankle', 290, 300), k('right_ankle', 310, 300)] };
};
test('forehand or backhand from the hands just before the hit: from behind, from the front, left-handed', () => {
  const near = [hit(10), hit(12.6), hit(15.2)], poses = (front: boolean) => [0.9, -0.6, 0.05].flatMap((s, i) => [-0.1, -0.068, -0.035].map((d) => body(near[i].t + d, s, front)));
  const kinds = (front: boolean, hand: 'right' | 'left', serves: number[] = []) => strokesFromPoses(poses(front), near, serves, [], hand, 5).strokes.map((s) => s.kind);
  assert.deepEqual(kinds(false, 'right'), ['forehand', 'backhand', 'unknown']);
  assert.deepEqual(kinds(true, 'right'), ['backhand', 'forehand', 'unknown']);
  assert.deepEqual(kinds(false, 'left', [15.2]), ['backhand', 'forehand', 'serve']);
  assert.deepEqual(strokesFromPoses([], near, [], [], 'right', 5).strokes, [], 'nobody seen: no stroke is made up');
});
test('landings of the slow reading are put beside the quick strokes', () => {
  const q: PointPictures = { ...seen, strokes: [{ t: 10, kind: 'forehand', feet: null, land: null, inside: null }, { t: 13, kind: 'backhand', feet: null, land: null, inside: null }] };
  const s: PointPictures = { ...seen, strokes: [{ t: 10.1, kind: 'backhand', feet: { x: 1, y: 1 }, land: { x: 2, y: 20 }, inside: true }] };
  const r = withLandings(q, s);
  assert.deepEqual(r.strokes, [{ t: 10, kind: 'forehand', feet: { x: 1, y: 1 }, land: { x: 2, y: 20 }, inside: true }, q.strokes[1]]);
  assert.equal(r.landings, true);
});

test('better a dash than a wrong stroke: from the side, one picture only, a squashed body, a hand above the head', () => {
  const near = [hit(10), hit(12.6)], at = (t: number, ds: number[], f: (p: PoseSample) => PoseSample = (p) => p) => ds.map((d) => f(body(t + d, 0.9)));
  const scale = (k: number) => (p: PoseSample): PoseSample => ({ ...p, kps: p.kps!.map((q) => ({ ...q, x: 300 + (q.x - 300) * k, y: 200 + (q.y - 200) * k })) });
  const narrow = (p: PoseSample): PoseSample => ({ ...p, kps: p.kps!.map((q) => (q.name.endsWith('hip') ? { ...q, x: 300 + (q.x - 300) * 0.3 } : q)) });
  const up = (p: PoseSample): PoseSample => ({ ...p, kps: p.kps!.map((q) => (q.name.endsWith('wrist') ? { ...q, y: 0 } : q)) });
  const three = [-0.1, -0.068, -0.035], read = (poses: PoseSample[]) => { const r = strokesFromPoses(poses, near, [], [], 'right', 5); return [r.view, ...r.strokes.map((s) => s.kind)]; };
  assert.deepEqual(read([...at(10, three), ...at(12.6, three)]), ['behind', 'forehand', 'forehand']);
  assert.deepEqual(read([...at(10, three, narrow), ...at(12.6, three, narrow)]), ['side', 'unknown', 'unknown']);
  assert.deepEqual(read([...at(10, [-0.1]), ...at(12.6, three)]), ['behind', 'unknown', 'forehand']);
  assert.deepEqual(read([...at(10, three, scale(0.4)), ...at(12.6, three), ...at(12.6, [-0.05])]), ['behind', 'forehand'], 'the squashed body is no stroke');
  assert.deepEqual(read([...at(10, three, up), ...at(12.6, three)]), ['behind', 'overhead', 'forehand']);
});
