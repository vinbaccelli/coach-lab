import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseBallPieces, ballQuality } from '../lib/analytics/ball/ballPieces';
import { isBallColour } from '../lib/analytics/ball/colorBlob';
import type { BallSegment } from '../lib/analytics/ball/track';

const W = 640;
function seg(track: number, t0: number, t1: number, x0: number, y0: number, x1: number, y1: number, score = 0.6, confidence = 0.8): BallSegment {
  const n = 12;
  const points = Array.from({ length: n }, (_, i) => ({ t: t0 + ((t1 - t0) * i) / (n - 1), x: x0 + ((x1 - x0) * i) / (n - 1), y: y0 + ((y1 - y0) * i) / (n - 1), score, interpolated: false }));
  return { track, start: t0, end: t1, points, confidence, rmsPx: 1 } as unknown as BallSegment;
}

test('ballPieces: a long piece that sits still (a yellow sign) loses to the shorter flight overlapping it', () => {
  const sign = seg(1, 0, 3, 300, 400, 302, 401, 0.6, 0.9);
  const flight = seg(2, 1, 2, 100, 400, 400, 300, 0.7, 0.8);
  const out = chooseBallPieces([sign, flight], W);
  assert.deepEqual(out.map((g) => g.track), [2]);
});

test('ballPieces: consecutive flights are both kept, overlapping junk is dropped', () => {
  const a = seg(1, 0, 1, 100, 400, 300, 300), b = seg(2, 1.02, 2, 300, 300, 500, 400), junk = seg(3, 0.2, 1.8, 50, 50, 52, 52, 0.4, 0.5);
  assert.deepEqual(chooseBallPieces([junk, b, a], W).map((g) => g.track), [1, 2]);
});

test('ballPieces: quality is 0 for a single point and higher for a coloured, moving piece', () => {
  assert.equal(ballQuality({ ...seg(1, 0, 1, 0, 0, 100, 0), points: [] } as unknown as BallSegment, W), 0);
  assert.ok(ballQuality(seg(1, 0, 1, 0, 0, 300, 0, 0.8), W) > ballQuality(seg(2, 0, 1, 0, 0, 300, 0, 0.2), W));
});

test('colorBlob: optic-yellow is the ball colour, court blue, white and grey are not', () => {
  assert.equal(isBallColour(200, 220, 60), true);
  assert.equal(isBallColour(40, 90, 180), false);
  assert.equal(isBallColour(240, 240, 240), false);
  assert.equal(isBallColour(120, 120, 120), false);
});
