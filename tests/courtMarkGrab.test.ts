import test from 'node:test';
import assert from 'node:assert/strict';
import { markToGrab } from '../lib/analytics/calibration/markGrab';

type M = { name: string; d: number };
const dist = (m: M) => m.d;

test('court marking: with Precision on, a new touch on the mark just placed does not grab it (the next mark can be placed)', () => {
  const six = { name: 'net_right_base', d: 0 };
  assert.equal(markToGrab<M>({ next: 'far_left_baseline', picked: null, precise: true, last: six, marks: [six], dist }), null);
});

test('court marking: without Precision the mark just placed can still be grabbed to fine-tune it', () => {
  const six = { name: 'net_right_base', d: 5 };
  assert.equal(markToGrab<M>({ next: 'far_left_baseline', picked: null, precise: false, last: six, marks: [six], dist }), six);
  assert.equal(markToGrab<M>({ next: 'far_left_baseline', picked: null, precise: false, last: { name: 'x', d: 40 }, marks: [six], dist }), null);
});

test('court marking: once every mark is placed, any nearby mark can be dragged, Precision or not', () => {
  const a = { name: 'a', d: 50 }, b = { name: 'b', d: 10 };
  assert.equal(markToGrab<M>({ next: null, picked: null, precise: true, last: b, marks: [a, b], dist }), b);
  assert.equal(markToGrab<M>({ next: null, picked: null, precise: false, last: b, marks: [a, b], dist }), b);
});
