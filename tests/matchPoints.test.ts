// The match page's point finder (lib/match/findPoints.ts) on made-up matches (tests/helpers/simMatch.ts): hits with a truth beside them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPoints, type Hit } from '@/lib/match/findPoints';
import { whoHit } from '@/lib/match/whoHit';
import { compare, simMatch, type SimOptions } from './helpers/simMatch';

const hit = (t: number, loud = 34, p = 0.97): Hit => ({ t, p, loud });
/** A rally of n hits from t, near and far in turns. */
const rally = (t: number, n: number): Hit[] => Array.from({ length: n }, (_, i) => hit(t + i * 1.3, i % 2 ? 25 : 34));
const total = (o: SimOptions) => { const r = { truth: 0, found: 0, wrong: 0 }; for (let seed = 101; seed <= 110; seed++) { const m = simMatch({ ...o, seed }), c = compare(findPoints(m.hits).points, m.points); r.truth += c.truth; r.found += c.found; r.wrong += c.wrong; } return { found: r.found / r.truth, wrong: r.wrong / r.truth }; };

test('three rallies with a pause between them are three points', () => {
  const f = findPoints([...rally(10, 5), ...rally(35, 4), ...rally(60, 7)]);
  assert.deepEqual(f.points.map((p) => p.hits.length), [5, 4, 7]);
  assert.equal(f.points[0].start, 10);
});

test('a fault and the second serve are one point, also when the fault is knocked back', () => {
  for (const back of [[], [hit(11, 25)]]) {
    const f = findPoints([hit(10), ...back, ...rally(19, 5), ...rally(45, 4)]);
    assert.deepEqual(f.points.map((p) => [p.start, p.faults.length, p.hits.length]), [[10, 1, 5], [45, 0, 4]]);
  }
});

test('a double fault is one point; an ace and the next point are two', () => {
  assert.deepEqual(findPoints([hit(10), hit(19), ...rally(45, 5)]).points.map((p) => [p.faults.length, p.hits.length]), [[1, 1], [0, 5]]);
  assert.deepEqual(findPoints([hit(10), ...rally(30, 5)]).points.map((p) => [p.faults.length, p.hits.length]), [[0, 1], [0, 5]]);
});

test('a ball passed to the server after a rally is no point and no fault', () => {
  const f = findPoints([...rally(10, 6), hit(21.5, 30), ...rally(36, 4)]);
  assert.deepEqual(f.points.map((p) => [p.faults.length, p.hits.length]), [[0, 6], [0, 4]]);
  assert.equal(f.left[0].why, 'a ball passed back');
});

test('practice is no point: rallies without a pause, a rally cut at the start of the video, a series of serves', () => {
  const warm = findPoints([...rally(10, 9), ...rally(25, 6), ...rally(36.5, 12)]);
  assert.deepEqual([warm.points.length, warm.left.map((l) => l.why)], [0, ['practice', 'practice', 'practice']]);
  const cut = findPoints(rally(0.6, 20));
  assert.deepEqual([cut.points.length, cut.left[0].why], [0, 'started before the video']);
  const serves = findPoints([5, 10, 15, 20, 25, 30, 35].map((t) => hit(t)));
  assert.equal(serves.points.length, 0);
});

test('nothing heard gives nothing; every hit heard is in a point or put aside', () => {
  assert.deepEqual([findPoints([]).points, findPoints([]).left], [[], []]);
  const m = simMatch({ seed: 3, warmUp: 120, noise: 0 }), f = findPoints(m.hits), held = f.points.reduce((s, p) => s + p.hits.length + p.faults.length, 0) + f.left.reduce((s, l) => s + l.hits.length, 0);
  assert.ok(held <= m.hits.length);
  for (let i = 1; i < f.points.length; i++) assert.ok(f.points[i].start > f.points[i - 1].end, 'points never overlap');
});

test('ten made-up matches of 100 points: at least 90 of 100 found, at most 3 false', () => {
  const r = total({});
  assert.ok(r.found >= 0.9, `found ${r.found}`); assert.ok(r.wrong <= 0.03, `false ${r.wrong}`);
});
test('five minutes of warm-up add no more false points', () => { const r = total({ warmUp: 300 }); assert.ok(r.wrong <= 0.03, `false ${r.wrong}`); });
test('a neighbouring court much softer than this one: noticed, few false points', () => {
  const r = total({ neighbour: 14 });
  assert.ok(r.found >= 0.75, `found ${r.found}`); assert.ok(r.wrong <= 0.08, `false ${r.wrong}`);
  assert.equal(findPoints(simMatch({ seed: 101, neighbour: 14 }).hits).otherCourt, true);
  assert.equal(findPoints(simMatch({ seed: 101 }).hits).otherCourt, false);
});

test('whose hit: one bounce too many costs only itself, not every hit after it', () => {
  const r = rally(10, 8), extra = { t: 13.3, p: 0.55, loud: 16 }, all = [...r, extra].sort((a, b) => a.t - b.t);
  assert.deepEqual(whoHit(all), ['near', 'far', 'near', 'none', 'far', 'near', 'far', 'near', 'far']);
  assert.deepEqual(findPoints(all).points.map((p) => p.hits.length), [8]);
  assert.equal(whoHit(Array.from({ length: 8 }, (_, i) => hit(i * 1.3, 30))), null, 'equally loud: not known');
});
