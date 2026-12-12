import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, trackingGaps, gapAnswered, placePoint, markAbsent, clearGap, sanitizeManual } from '@/lib/analytics/manualBall';

test('gaps: where the ball is not tracked, longest first, short ones ignored, answered by a tap or "not in the frame"', () => {
  const gaps = trackingGaps(1, 1, 3, [[1.0, 1.4], [2.0, 2.05], [2.6, 3]], 1);
  assert.deepEqual(gaps.map((g) => [g.t0, g.t1]), [[1.4, 2.0], [2.05, 2.6]]);
  assert.equal(trackingGaps(1, 1, 3, [[1, 3]], 1).length, 0);
  assert.equal(trackingGaps(1, 1, 1.1, [], 1).length, 0, 'a gap under 0.12 s is not asked');
  assert.equal(trackingGaps(1, 1, 1.5, [], 8).length, 0, 'slow motion: 0.12 s real = 0.96 s of video');
  let m = EMPTY_MANUAL;
  assert.equal(gapAnswered(m, gaps[0]), false);
  m = placePoint(m, { t: 1.7, x: 5, y: 6 });
  assert.equal(gapAnswered(m, gaps[0]), true);
  m = clearGap(m, gaps[0]);
  assert.equal(gapAnswered(m, gaps[0]), false);
  m = markAbsent(m, 2.3);
  assert.equal(gapAnswered(m, gaps[1]), true);
  assert.deepEqual(sanitizeManual(JSON.parse(JSON.stringify(m))), m);
});
