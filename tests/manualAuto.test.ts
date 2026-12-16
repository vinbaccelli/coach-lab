import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, applyAuto, markAbsent, placePoint, sanitizeManual, userBounds } from '@/lib/analytics/manualBall';

const FR = 1 / 30;
const line = (t0: number, t1: number, dx = 0) => { const o = []; for (let t = t0; t <= t1 + 1e-9; t += FR) o.push({ t, x: 100 + 100 * t + dx, y: 200 }); return o; };

test('auto points: saved flagged, never over a click or a "not in the frame", and they replace earlier auto points inside their span', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 1, x: 200, y: 200 });
  m = markAbsent(m, 2);
  m = applyAuto(m, line(0.5, 3), FR / 2);
  assert.ok(m.points.find((p) => Math.abs(p.t - 1) < 1e-6 && !p.auto && p.x === 200), 'the click is untouched');
  assert.ok(!m.points.some((p) => Math.abs(p.t - 2) < FR / 2 && p.auto), 'no auto point where the user said "not in the frame"');
  assert.ok(m.points.filter((p) => p.auto).length > 60, 'the rest is saved as auto');
  // A correction: a new run over part of the stretch replaces the old auto points there, and leaves the rest.
  const before = m.points.filter((p) => p.auto && (p.t < 1.2 - 1e-6 || p.t > 1.8 + 1e-6)).length;
  m = applyAuto(m, line(1.2, 1.8, 50), FR / 2);
  assert.equal(m.points.filter((p) => p.auto && (p.t < 1.2 - 1e-6 || p.t > 1.8 + 1e-6)).length, before, 'outside the new span nothing changed');
  assert.ok(m.points.filter((p) => p.auto && p.t >= 1.2 && p.t <= 1.8).every((p) => Math.abs(p.x - (100 + 100 * p.t + 50)) < 1e-6), 'inside it the new points replaced the old');
});

test('auto points: a click replaces the auto point at its frame and then counts as the user\'s', () => {
  let m = applyAuto(EMPTY_MANUAL, line(0, 1), FR / 2);
  m = placePoint(m, { t: 0.5, x: 999, y: 1 });
  const at = m.points.filter((p) => Math.abs(p.t - 0.5) < 1e-3);
  assert.equal(at.length, 1);
  assert.ok(!at[0].auto && at[0].x === 999);
});

test('bounds: the nearest answers of the USER (clicks, "not in the frame") on each side; auto points do not count', () => {
  let m = placePoint(placePoint(EMPTY_MANUAL, { t: 1, x: 1, y: 1 }), { t: 5, x: 1, y: 1 });
  m = markAbsent(m, 3.5);
  m = applyAuto(m, line(1.1, 4.9), FR / 2);
  assert.deepEqual(userBounds(m, 2), { lo: 1, hi: 3.5 });
  assert.deepEqual(userBounds(m, 4), { lo: 3.5, hi: 5 });
  assert.deepEqual(userBounds(m, 0.2), { lo: -Infinity, hi: 1 });
  assert.deepEqual(userBounds(m, 6), { lo: 5, hi: Infinity });
  assert.deepEqual(userBounds(applyAuto(EMPTY_MANUAL, line(0, 1), FR / 2), 0.5), { lo: -Infinity, hi: Infinity }, 'auto only: unbounded');
});

test('auto points survive saving and loading (sanitize keeps the flag, and only the flag)', () => {
  const m = applyAuto(placePoint(EMPTY_MANUAL, { t: 1, x: 5, y: 6 }), line(2, 2.2), FR / 2);
  const back = sanitizeManual(JSON.parse(JSON.stringify(m)));
  assert.deepEqual(back.points, m.points);
  assert.ok(back.points.some((p) => p.auto === true) && back.points.some((p) => p.auto === undefined));
  assert.equal(sanitizeManual({ points: [{ t: 1, x: 2, y: 3, auto: 'yes' }] }).points[0].auto, undefined, 'only a real true counts');
});
