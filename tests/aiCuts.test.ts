import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CutDetector, takeBounds } from '@/lib/analytics/cuts';

/** A 64×64 frame: a flat background `bg` with a small square at x (a moving player). */
function frame(bg: number, x: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let i = 0; i < 64; i++) {
    const v = i >= x && i < x + 8 && y >= 20 && y < 40 ? 230 : bg + ((i * 7 + y * 3) % 23);
    const k = (y * 64 + i) * 4; a[k] = a[k + 1] = a[k + 2] = v; a[k + 3] = 255;
  }
  return a;
}

test('a cross-fade to another take is found once; a player running across the picture is not a cut', () => {
  const det = new CutDetector();
  const found: number[] = [];
  for (let f = 0; f < 300; f++) {
    const t = f / 30;
    // Take A (bg 60) until 4.0 s, a 0.6 s cross-fade, then take B (bg 150). The square runs across the picture all along.
    const w = t < 4 ? 0 : t > 4.6 ? 1 : (t - 4) / 0.6;
    const A = frame(60, (f * 2) % 56), B = frame(150, 56 - ((f * 2) % 56));
    const mix = new Uint8ClampedArray(A.length);
    for (let i = 0; i < A.length; i++) mix[i] = A[i] * (1 - w) + B[i] * w;
    if (det.step(mix, 64, 64, t)) found.push(t);
  }
  assert.equal(found.length, 1, `one cut, found at ${found.join(', ')}`);
  assert.ok(found[0] > 3.9 && found[0] < 4.8, `at the cross-fade (${found[0]})`);
});

test('takeBounds: the stretch between cuts that holds a time', () => {
  assert.deepEqual(takeBounds([10, 30], 20), { lo: 10, hi: 30 });
  assert.deepEqual(takeBounds([10, 30], 5), { lo: -Infinity, hi: 10 });
  assert.deepEqual(takeBounds(undefined, 5), { lo: -Infinity, hi: Infinity });
});

import { EMPTY_MANUAL, placePoint, markAbsent, withManualBall } from '@/lib/analytics/manualBall';

const result = (cuts?: number[]): any => ({ start: 0, end: 20, w: 720, h: 1280, fps: 30, frames: [], poses: [], shots: [], ball: { segments: [], events: [] }, ...(cuts ? { cuts } : {}) });
const mine = (a: any) => a.ball.segments.filter((g: any) => g.track >= 100000);

test('clicks on two sides of a change of take are two pieces, never one line across the cut', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 8, x: 100, y: 100 });
  m = placePoint(m, { t: 9, x: 120, y: 110 });
  m = placePoint(m, { t: 9.8, x: 500, y: 600 });
  m = placePoint(m, { t: 10.6, x: 520, y: 610 });
  assert.equal(mine(withManualBall(result(), m, 1)).length, 1, 'no cut: under a second apart, one flight');
  const two = mine(withManualBall(result([9.4]), m, 1));
  assert.equal(two.length, 2, 'a cut at 10 s splits them');
  assert.ok(two[0].end <= 9.4 && two[1].start >= 9.4);
});

test('"No ball here" between two clicks also starts a new piece', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 8, x: 100, y: 100 });
  m = placePoint(m, { t: 11, x: 500, y: 600 });
  m = markAbsent(m, 9.5);
  assert.equal(mine(withManualBall(result(), m, 1)).length, 2);
});
