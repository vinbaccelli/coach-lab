import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, applyAuto, deleteClick, dropClicksNear, markAbsent, nearestUserClick, placePoint } from '@/lib/analytics/manualBall';

const FR = 1 / 30;
const line = (t0: number, t1: number) => { const o = []; for (let t = t0; t <= t1 + 1e-9; t += FR) o.push({ t, x: 100 + 50 * t, y: 200 }); return o; };
const withClicks = () => {
  let m = placePoint(placePoint(placePoint(EMPTY_MANUAL, { t: 1, x: 150, y: 200 }), { t: 3, x: 999, y: 9 }), { t: 5, x: 350, y: 200 }); // the click at 3 s is the wrong one
  m = applyAuto(m, line(1.05, 2.95), FR / 2); m = applyAuto(m, line(3.05, 4.95), FR / 2); // what the app followed on each side
  return m;
};

test('delete click: the nearest click of the user\'s within reach goes, with the auto points between its neighbours', () => {
  const m = withClicks();
  const r = deleteClick(m, 3.1, 0.5)!;
  assert.ok(r, 'found');
  assert.equal(r.removed.x, 999);
  assert.ok(!r.manual.points.some((p) => !p.auto && Math.abs(p.t - 3) < 1e-6), 'the click is gone');
  assert.ok(!r.manual.points.some((p) => p.auto && p.t > 1 && p.t < 5), 'every auto point between the neighbouring clicks is gone');
  assert.deepEqual(r.manual.points.filter((p) => !p.auto).map((p) => p.t), [1, 5], 'the other clicks are untouched');
  assert.equal(r.lo?.t, 1); assert.equal(r.hi?.t, 5);
});

test('delete click: nothing is deleted when no click of the user\'s is near; an auto point is not a click', () => {
  const m = withClicks();
  assert.equal(deleteClick(m, 2.0, 0.3), null, 'the app\'s auto points are not clicks');
  assert.equal(deleteClick(EMPTY_MANUAL, 1, 5), null);
  assert.equal(nearestUserClick(m, 3.4, 0.3), null);
});

test('delete click: a "not in the frame" mark bounds the stretch and is not returned as a click to follow from', () => {
  let m = placePoint(placePoint(EMPTY_MANUAL, { t: 1, x: 1, y: 1 }), { t: 3, x: 9, y: 9 });
  m = markAbsent(m, 4);
  m = applyAuto(m, line(3.05, 3.95), FR / 2); m = applyAuto(m, line(0.2, 0.95), FR / 2);
  const r = deleteClick(m, 3, 0.2)!;
  assert.equal(r.lo?.t, 1); assert.equal(r.hi, null, 'the mark at 4 s is a bound but not a click');
  assert.ok(!r.manual.points.some((p) => p.auto && p.t > 1 && p.t < 4), 'auto points up to the mark are gone');
  assert.ok(r.manual.points.some((p) => p.auto && p.t < 0.95), 'auto points before the first click stay');
  assert.ok(r.manual.absent.some((a) => a.t === 4), 'the mark stays');
});

test('move click: a new click a few frames from an old click of the user\'s replaces it; farther clicks stay; auto points stay', () => {
  const m = withClicks();
  const moved = dropClicksNear(m, 3 + 2 * FR, 3 * FR);
  assert.ok(!moved.points.some((p) => !p.auto && Math.abs(p.t - 3) < 1e-6), 'the old click is dropped');
  assert.equal(moved.points.filter((p) => !p.auto).length, 2);
  assert.equal(moved.points.filter((p) => p.auto).length, m.points.filter((p) => p.auto).length, 'auto points untouched');
  assert.equal(dropClicksNear(m, 3 + 10 * FR, 3 * FR), m, 'a click ten frames away is a different click');
  assert.equal(dropClicksNear(m, 3, 3 * FR), m, 'the same frame is already handled by placing the click (it replaces it)');
});
