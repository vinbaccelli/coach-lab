import test from 'node:test';
import assert from 'node:assert/strict';
import { lockFor, pickPerson } from '../lib/analytics/playerCheck';
import { savedPoseAt, skeletonFits, usableFor } from '../lib/analytics/lastResult';

const frame = { w: 1280, h: 720 };
const person = (x: number, y: number, h: number) => [[-0.1, 0], [0.1, 0], [-0.08, 0.5], [0.08, 0.5], [-0.08, 1], [0.08, 1]]
  .map(([dx, dy], i) => ({ x: x + dx * h, y: y + dy * h, score: 0.9, name: `k${i}` }));
const far = person(600, 150, 60), near = person(300, 350, 250);

test('without a tap the biggest person is the player', () => {
  assert.equal(pickPerson([far, near], null, frame), 1);
  assert.equal(pickPerson([], null, frame), -1);
});

test('a tap chooses that person, and nobody when it lands on nobody', () => {
  assert.equal(pickPerson([far, near], { x: 600, y: 180 }, frame), 0);
  assert.equal(pickPerson([far, near], { x: 1100, y: 600 }, frame), -1);
});

test('the lock carries the box, the time and the tap in picture shares', () => {
  const l = lockFor(near, 2, { x: 320, y: 360 }, frame);
  assert.equal(l.t, 2);
  assert.deepEqual(l.point, { x: 0.25, y: 0.5 });
  assert.ok(l.box && l.box.y1 - l.box.y0 === 250);
  assert.equal(lockFor(near, 2, null, frame).point, null);
});

test('a saved analysis is offered only for the same file and only when whole', () => {
  const s = { fp: 'a', marks: [], slowFactor: 1, savedAt: 1, result: { frames: [{}], poses: [], shots: [], ball: { segments: [] } } };
  assert.equal(usableFor(s, 'a'), true);
  assert.equal(usableFor(s, 'b'), false);
  assert.equal(usableFor({ ...s, result: { ...s.result, frames: [] } }, 'a'), false);
  assert.equal(usableFor(null, 'a'), false);
});

test('a saved skeleton continues only the same file and speed, over a selection it covers', () => {
  const s = { fp: 'a', start: 0, end: 30, quality: 'fast', savedAt: 1, poses: [{ t: 0, kps: [] }, { t: 1, kps: [] }] };
  assert.equal(skeletonFits(s, 'a', 0, 30, 'fast'), true);
  assert.equal(skeletonFits(s, 'a', 5, 11, 'fast'), true);
  assert.equal(skeletonFits(s, 'b', 0, 30, 'fast'), false);
  assert.equal(skeletonFits(s, 'a', 0, 30, 'max'), false);
  assert.equal(skeletonFits(s, 'a', 0, 32, 'fast'), false);
});

test('the saved pose nearest to a time is read, and none across a gap', () => {
  const a = [{ x: 1, y: 1, score: 1, name: 'a' }], b = [{ x: 2, y: 2, score: 1, name: 'b' }];
  const poses = [{ t: 0, kps: a }, { t: 1, kps: b }];
  assert.equal(savedPoseAt(poses, 0.05), a);
  assert.equal(savedPoseAt(poses, 0.95), b);
  assert.equal(savedPoseAt(poses, 0.5), null);
  assert.equal(savedPoseAt([], 0), null);
});
