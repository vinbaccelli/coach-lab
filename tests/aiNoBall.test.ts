import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, applyAuto, placePoint, markAbsent, noBallFrom, withManualBall, sanitizeManual, manualPieces } from '@/lib/analytics/manualBall';

/** A tracker piece 'track' with one point per 1/30 s from t0 to t1 on a straight line. */
function piece(track: number, t0: number, t1: number, x0 = 100): any {
  const pts: any[] = [];
  for (let t = t0; t <= t1 + 1e-9; t += 1 / 30) pts.push({ t, x: x0 + 100 * (t - t0), y: 300, rawX: 0, rawY: 0, score: 1, interpolated: false });
  return { track, start: t0, end: t1, points: pts, fitX: [0], fitY: [0], rmsPx: 1, confidence: 0.5 };
}
const result = (segs: any[]): any => ({ start: 0, end: 30, w: 720, h: 1280, fps: 30, frames: [], poses: [], shots: [], ball: { segments: segs, events: [] } });
const times = (a: any) => a.ball.segments.filter((g: any) => g.track < 100000).flatMap((g: any) => g.points.map((p: any) => p.t));

test('noBallFrom: the last click before the frame is the last good frame; with none, the connected stretch, at most 1.5 s back', () => {
  // The user clicked at 10 s; the app followed to 14 s, which is wrong from 12 s on. "No ball here" at 13.
  let m = placePoint(EMPTY_MANUAL, { t: 10, x: 1, y: 1 });
  m = applyAuto(m, Array.from({ length: 121 }, (_, i) => ({ t: 10 + (i + 1) / 30, x: 1, y: 1 })), 1e-3);
  const tr = [10.1, 10.2];
  const fc = noBallFrom(m, tr, 13, 1)!;
  assert.ok(fc >= 10 && fc < 10.0333, `back to the click (${fc})`);
  // No click: tracker points 5.0-9.0 s continuous; at 9.0 only 1.5 s back is cleared.
  const trackerTimes = Array.from({ length: 121 }, (_, i) => 5 + i / 30);
  const f = noBallFrom(EMPTY_MANUAL, trackerTimes, 9, 1)!;
  assert.ok(Math.abs(f - 7.5) < 1e-6, `1.5 s back (${f})`);
  // A short stretch: 8.4-9.0 s: all of it.
  const f2 = noBallFrom(EMPTY_MANUAL, Array.from({ length: 19 }, (_, i) => 8.4 + i / 30), 9, 1)!;
  assert.ok(f2 < 8.4 && f2 > 8.39, `the start of the stretch (${f2})`);
  // A gap of 4 s before it: the older stretch is not touched.
  const f3 = noBallFrom(EMPTY_MANUAL, [2, 2.03, 2.06, ...Array.from({ length: 10 }, (_, i) => 8.7 + i / 30)], 9, 1)!;
  assert.ok(f3 > 8.6, `stops at the gap (${f3})`);
  // No track near the frame: only this frame.
  assert.equal(noBallFrom(EMPTY_MANUAL, [1, 2, 3], 9, 1), undefined);
  // Never before an earlier "No ball here".
  const m2 = markAbsent(EMPTY_MANUAL, 8.8);
  assert.ok(noBallFrom(m2, trackerTimes, 9, 1)! >= 8.8);
});

test('"No ball here" clears the app\'s followed points and the tracker\'s guesses from the last good frame to this frame, and nothing connects across it', () => {
  // The tracker has a piece 10-16 s; the user clicked at 10 s and the app followed on; the ball is gone from 12.5 s.
  const tracker = piece(7, 10, 16);
  let m = placePoint(EMPTY_MANUAL, { t: 10, x: 100, y: 300 });
  m = applyAuto(m, Array.from({ length: 120 }, (_, i) => ({ t: 10 + (i + 1) / 30, x: 100 + 100 * (i + 1) / 30, y: 300 })), 1e-3);
  const T = 13;
  const from = noBallFrom(m, times(result([tracker])), T, 1)!;
  assert.ok(from >= 10 && from < 10.0333, `back to the click (${from})`);
  m = markAbsent(m, T, from);
  const shown = withManualBall(result([tracker]), m, 1);
  const mineT = shown.ball.segments.filter((g: any) => g.track >= 100000).flatMap((g: any) => g.points.map((p: any) => p.t));
  const trT = times(shown);
  assert.ok(mineT.every((t: number) => t <= 10 + 1e-6 || t > T + 1e-3), 'none of the followed points between the click and the frame is drawn');
  assert.ok(mineT.some((t: number) => Math.abs(t - 10) < 1e-6), 'the last good frame itself stays');
  assert.ok(trT.every((t: number) => t <= 10 + 1e-6 || t > T + 0.05), 'none of the tracker\'s guesses in the span either');
  assert.ok(trT.some((t: number) => t > T + 0.2), 'the tracker\'s own track after the frame is back (a new ball is recognised)');
  assert.equal(m.points.filter((q) => q.auto && q.t > 10 && q.t <= T + 1e-3).length, 0);
  // Nothing connects across: a click after the frame is a new piece.
  const m3 = placePoint(m, { t: 14, x: 250, y: 300 });
  assert.equal(manualPieces(m3, 1, [T]).length >= 2, true);
});

test('a "No ball here" with a span survives a reload; one without behaves as before', () => {
  const m = markAbsent(placePoint(EMPTY_MANUAL, { t: 2, x: 1, y: 1 }), 5, 2);
  assert.deepEqual(sanitizeManual(JSON.parse(JSON.stringify(m))).absent, [{ t: 5, from: 2 }]);
  const plain = markAbsent(EMPTY_MANUAL, 5);
  assert.deepEqual(plain.absent, [{ t: 5 }]);
});

test('the app never adds followed points inside a cleared "No ball here" span, even when a late follow result arrives', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 10, x: 1, y: 1 });
  m = markAbsent(m, 13, 10);
  const late = applyAuto(m, Array.from({ length: 150 }, (_, i) => ({ t: 10 + (i + 1) / 30, x: 5, y: 5 })), 1e-3);
  assert.equal(late.points.filter((q) => q.auto && q.t > 10 && q.t <= 13 + 1e-3).length, 0);
  assert.ok(late.points.some((q) => q.auto && q.t > 13.1), 'after the frame they are fine');
});
