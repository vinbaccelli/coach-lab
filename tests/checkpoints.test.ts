import test from 'node:test';
import assert from 'node:assert/strict';
import { carryOn, jobKey, joinPlayed, packAnswers, unpackAnswers } from '@/lib/analytics/checkpoints';
import { savedPoseAt, savedPoseBetween } from '@/lib/analytics/lastResult';
import { workersWanted } from '@/lib/modelWorkers/client';
import { packLandmarks, unpackLandmarks, type Landmark } from '@/lib/modelWorkers/landmarks';

/** 32-bit numbers, like the model's own. */
const person = (seed: number): Landmark[] => Array.from({ length: 33 }, (_, i) => ({ x: Math.fround(0.1 + seed / 7 + i / 101), y: Math.fround(seed / 3 + i / 77), visibility: i === 5 ? undefined : Math.fround(1 / (i + 1 + seed)) }));

test('landmarks: packed and unpacked, every number is exactly what the model gave', () => {
  const people = [person(1), person(2), person(3)];
  assert.deepEqual(unpackLandmarks(packLandmarks(people)), people);
  assert.deepEqual(unpackLandmarks(packLandmarks([])), []);
});

test('answers: a saved piece gives back each picture its own people, also "nobody"', () => {
  const list: Array<[string, Landmark[][]]> = [['a', [person(1)]], ['b', []], ['c', [person(2), person(3)]]];
  assert.deepEqual(unpackAnswers(packAnswers(list)), list);
});

test('jobKey: another file, section, speed or tapped player is another job', () => {
  const s = { fp: 'f', start: 1, end: 5, quality: 'max', tap: null }, k = jobKey(s);
  assert.equal(jobKey({ ...s }), k);
  for (const other of [{ ...s, fp: 'g' }, { ...s, start: 1.5 }, { ...s, end: 6 }, { ...s, quality: 'fast' }, { ...s, tap: { x: 3, y: 4 } }]) assert.notEqual(jobKey(other), k);
});

test('joinPlayed: pieces in order, a moment written twice counts once, the last list of cuts wins', () => {
  const r = joinPlayed([{ list: [{ t: 0 }, { t: 1 }], cuts: [] }, { list: [{ t: 1 }, { t: 2 }], cuts: [1.5] }]);
  assert.deepEqual(r, { list: [{ t: 0 }, { t: 1 }, { t: 2 }], cuts: [1.5] });
  assert.deepEqual(joinPlayed([]), { list: [], cuts: [] });
});

test('carryOn: what was read again before the cut-off is dropped', () => {
  assert.deepEqual(carryOn([{ t: 1 }, { t: 2 }], [{ t: 1.5 }, { t: 2 }, { t: 2.1 }]).map((q) => q.t), [1, 2, 2.1]);
  assert.deepEqual(carryOn([], [{ t: 1 }]).map((q) => q.t), [1]);
});

test('savedPoseBetween: blended between two close samples by joint name, never across a gap', () => {
  const at = (t: number, x: number) => ({ t, kps: [{ name: 'nose', x, y: 0, score: 1 }] });
  const poses = [at(0, 0), at(0.01, 10), at(1, 50)];
  assert.ok(Math.abs(savedPoseBetween(poses, 0.005)![0].x - 5) < 1e-9);
  assert.equal(savedPoseBetween(poses, 0.05)![0].x, 10);
  assert.equal(savedPoseBetween(poses, 0.5), null);
  assert.deepEqual(savedPoseBetween(poses, 2), savedPoseAt(poses, 2));
});

test('workers: the address wins, then what the tab remembers, then phones only', () => {
  assert.equal(workersWanted('', null, true), true);
  assert.equal(workersWanted('', null, false), false);
  assert.equal(workersWanted('?workers=off', 'on', true), false);
  assert.equal(workersWanted('?try=court', 'on', false), true);
});
