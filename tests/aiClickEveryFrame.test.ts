import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, applyAuto, placePoint, clearAutoAround, markAbsent, manualPieces, withManualBall } from '@/lib/analytics/manualBall';

const real = (t: number) => ({ x: 100 + 200 * t, y: 300 });
const result = (): any => ({ start: 0, end: 5, w: 720, h: 1280, fps: 30, frames: [], poses: [], shots: [], ball: { segments: [], events: [] } });

test('clicking the ball on every frame keeps every click; the wrong points the app followed there are gone', () => {
  // A follow went wrong: 31 auto points 80 px beside the ball between 1 s and 2 s.
  let m = applyAuto(EMPTY_MANUAL, Array.from({ length: 31 }, (_, i) => { const t = 1 + i / 30; return { t, x: real(t).x + 80, y: 300 }; }), 0.5 / 30);
  const frame = 1 / 60;
  for (let i = 0; i <= 60; i++) { const t = 1 + i * frame; m = placePoint(clearAutoAround(m, t), { t, ...real(t) }); }
  assert.equal(m.points.filter((q) => !q.auto).length, 61, 'all 61 clicks kept');
  assert.equal(m.points.filter((q) => q.auto).length, 0, 'no wrong followed point left between them');
  const pts = withManualBall(result(), m, 1).ball.segments.filter((g: any) => g.track >= 100000).flatMap((g: any) => g.points);
  assert.ok(pts.every((p: any) => Math.abs(p.x - real(p.t).x) < 5), 'every drawn point is on the ball');
});

test('clearAutoAround removes only the app\'s points between the neighbouring answers; clicks and marks stay', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 1, x: 1, y: 1 });
  m = placePoint(m, { t: 5, x: 5, y: 5 });
  m = markAbsent(m, 8);
  m = applyAuto(m, [2, 3, 4, 6, 7].map((t) => ({ t, x: t, y: t })), 1e-3);
  const out = clearAutoAround(m, 3.5);
  assert.deepEqual(out.points.filter((q) => q.auto).map((q) => q.t), [6, 7], 'only 2-4 (between the clicks at 1 and 5) went');
  assert.equal(out.points.filter((q) => !q.auto).length, 2);
  assert.equal(out.absent.length, 1);
  assert.equal(clearAutoAround(out, 3.5), out, 'nothing to clear: the same object');
});

test('a ball gone for over a second ends the trajectory; the next ball starts a new piece; "No ball here" also ends it', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 1, x: 10, y: 10 });
  m = placePoint(m, { t: 1.5, x: 20, y: 10 });
  m = placePoint(m, { t: 4, x: 90, y: 40 });
  m = placePoint(m, { t: 4.5, x: 100, y: 40 });
  assert.equal(manualPieces(m, 1).length, 2, 'a 2.5 s gap: two balls, not one line');
  const close = placePoint(placePoint(EMPTY_MANUAL, { t: 1, x: 10, y: 10 }), { t: 1.8, x: 30, y: 10 });
  assert.equal(manualPieces(close, 1).length, 1, 'a short gap stays one piece');
});

import { insidePicture } from '@/lib/analytics/manualBall';
test('a tap outside the picture is not a ball click', () => {
  assert.equal(insidePicture({ x: 10, y: 10 }, 720, 1280), true);
  assert.equal(insidePicture({ x: 0, y: 1280 }, 720, 1280), true, 'the edge itself is inside');
  for (const p of [{ x: -3, y: 100 }, { x: 100, y: -1 }, { x: 721, y: 5 }, { x: 5, y: 1281 }, { x: NaN, y: 5 }]) assert.equal(insidePicture(p, 720, 1280), false);
});

import { clearAutoNear } from '@/lib/analytics/manualBall';
test('Auto-follow OFF: a click clears only the app\'s points right beside it; the rest of the followed track and your marks stay', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 1, x: 1, y: 1 });
  m = placePoint(m, { t: 9, x: 9, y: 9 });
  m = markAbsent(m, 10);
  m = applyAuto(m, Array.from({ length: 7 }, (_, i) => ({ t: 2 + i, x: 2 + i, y: 2 + i })), 1e-3);
  const out = clearAutoNear(m, 5, 1.2);
  assert.deepEqual(out.points.filter((q) => q.auto).map((q) => q.t), [2, 3, 7, 8], 'only 4, 5 and 6 (within 1.2 s of 5) went');
  assert.equal(out.points.filter((q) => !q.auto).length, 2);
  assert.equal(out.absent.length, 1);
  assert.equal(clearAutoNear(out, 5, 1.2), out, 'nothing near: the same object');
});
