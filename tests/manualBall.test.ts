// What the user tells the app about the ball (lib/analytics/manualBall.ts) and how it wins over the tracker (lib/analytics/rally.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_MANUAL, bounceState, clearShot, manualBounceFor, markNoBounce, placeBounce, sanitizeManual, saidNoBounce, shotWindow, suggestedTime,
} from '@/lib/analytics/manualBall';
import { rallyInsights } from '@/lib/analytics/rally';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

const w1 = shotWindow(1, 5, 1);

test('shot window: from just after contact to the next shot, never longer than a flight', () => {
  assert.deepEqual(w1.map((x) => Math.round(x * 100) / 100), [1.08, 3.6]);
  assert.ok(shotWindow(1, undefined, 1)[1] <= 1 + 2.6 + 1e-9);
  assert.ok(Math.abs(shotWindow(1, 99, 8)[1] - (1 + 2.6 * 8)) < 1e-9, 'a slow-motion flight is longer in video seconds');
});

test('a tapped bounce is kept for its own shot only; tapping again replaces it; "no bounce" replaces a tap and vice versa', () => {
  let m = placeBounce(EMPTY_MANUAL, 1, w1, { t: 1.9, x: 100, y: 200 }, 1);
  assert.deepEqual(manualBounceFor(m, w1), { t: 1.9, x: 100, y: 200 });
  assert.equal(manualBounceFor(m, shotWindow(5, undefined, 1)), null, 'the next shot is untouched');
  m = placeBounce(m, 1, w1, { t: 2.0, x: 110, y: 210 }, 1);
  assert.equal(m.bounces.length, 1);
  assert.equal(manualBounceFor(m, w1)!.t, 2.0);
  m = markNoBounce(m, 1, w1, 1);
  assert.equal(manualBounceFor(m, w1), null);
  assert.ok(saidNoBounce(m, 1.1, 1), 'the same shot after a re-analysis (time moved a little)');
  m = placeBounce(m, 1, w1, { t: 1.9, x: 1, y: 2 }, 1);
  assert.equal(saidNoBounce(m, 1, 1), false);
  assert.deepEqual(clearShot(m, 1, w1, 1), EMPTY_MANUAL);
});

test('who decided a shot\'s bounce: you, "no bounce", the tracker, or nobody yet', () => {
  assert.equal(bounceState(EMPTY_MANUAL, 1, w1, 1, true), 'tracker');
  assert.equal(bounceState(EMPTY_MANUAL, 1, w1, 1, false), 'missing');
  assert.equal(bounceState(placeBounce(EMPTY_MANUAL, 1, w1, { t: 2, x: 0, y: 0 }, 1), 1, w1, 1, false), 'you');
  assert.equal(bounceState(markNoBounce(EMPTY_MANUAL, 1, w1, 1), 1, w1, 1, true), 'none', 'the user said none, even if the tracker found one');
  assert.equal(suggestedTime(1, null, 1), 1.9);
  assert.equal(suggestedTime(1, 1.7, 1), 1.7);
  assert.equal(suggestedTime(1, null, 8), 8.2);
});

test('a stored copy is cleaned', () => {
  const m = sanitizeManual({ bounces: [{ t: 1, x: 2, y: 3, extra: 'x' }, { t: 'a', x: 1, y: 1 }, null], none: [{ shotT: 4 }, { shotT: NaN }] });
  assert.deepEqual(m, { bounces: [{ t: 1, x: 2, y: 3 }], none: [{ shotT: 4, none: true }], points: [], absent: [] });
  assert.deepEqual(sanitizeManual(undefined), EMPTY_MANUAL);
});

// A rally with two shots and NO tracker bounce at all, and one with a WRONG tracker bounce.
const shot = (n: number, t: number) => ({ n, t, kind: 'forehand', hand: 'right', wrist: { x: 0, y: 0 }, contact: { x: 0, y: 0 }, feet: null, ballConfirmed: true, peakWristSpeed: 10, contactHeight: 0.1 });
const result = (events: Array<{ kind: 'bounce'; t: number; x: number; y: number; angleDeg: number }>, slow = 1) =>
  ({ start: 0, end: 20 * slow, frames: [], poses: [], fps: 30, w: 1280, h: 720, ball: { segments: [], events }, shots: [shot(1, 1), shot(2, 1 + 4 * slow)], ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false }) as unknown as AnalyticsResult;
const peak = (T: number) => { const h0 = 1.0; const v = (9.81 * T * T / 2 - h0) / T; return h0 + v * v / (2 * 9.81); };

test('rally: with no bounce found there is no max height; the user\'s tap unlocks it, with the right number', () => {
  const a = result([]);
  assert.equal(rallyInsights(a, null, 1).shots[0].maxHeightM, null);
  const m = placeBounce(EMPTY_MANUAL, 1, shotWindow(1, 5, 1), { t: 1.9, x: 300, y: 500 }, 1);
  const s = rallyInsights(a, null, 1, m).shots[0];
  assert.equal(s.bounceSource, 'you');
  assert.ok(Math.abs(s.maxHeightM! - peak(0.9)) < 1e-6, `${s.maxHeightM} vs ${peak(0.9)}`);
  assert.deepEqual(s.landing?.image, { x: 300, y: 500 });
  assert.equal(rallyInsights(a, null, 1, m).shots[1].maxHeightM, null, 'the other shot is not changed');
});

test('rally: the user wins over a WRONG tracker bounce, and "no bounce" removes it; slow motion is respected', () => {
  const wrong = [{ kind: 'bounce' as const, t: 3.0, x: 1, y: 1, angleDeg: 30 }];
  const a = result(wrong);
  const byTracker = rallyInsights(a, null, 1).shots[0];
  assert.equal(byTracker.bounceSource, 'tracker');
  assert.ok(Math.abs(byTracker.maxHeightM! - peak(2.0)) < 1e-6);
  const mine = placeBounce(EMPTY_MANUAL, 1, shotWindow(1, 5, 1), { t: 1.9, x: 5, y: 6 }, 1);
  assert.ok(Math.abs(rallyInsights(a, null, 1, mine).shots[0].maxHeightM! - peak(0.9)) < 1e-6);
  const none = markNoBounce(EMPTY_MANUAL, 1, shotWindow(1, 5, 1), 1);
  assert.equal(rallyInsights(a, null, 1, none).shots[0].maxHeightM, null);
  const slowA = result([], 8);
  const slowM = placeBounce(EMPTY_MANUAL, 1, shotWindow(1, 33, 8), { t: 1 + 0.9 * 8, x: 5, y: 6 }, 8);
  assert.ok(Math.abs(rallyInsights(slowA, null, 8, slowM).shots[0].maxHeightM! - peak(0.9)) < 1e-6, 'a 0.9 s real flight in an 8x slow clip');
});
