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

import { followBall } from '@/lib/analytics/ball/follow';
import { withManualBall, placeContact, manualContactFor, clearContact } from '@/lib/analytics/manualBall';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

test('follow: continues the motion, ignores a decoy that jumps, gives up when the ball is gone, works backward', () => {
  const frames = (ts: number[], f: (t: number) => { x: number; y: number }, decoy = true) =>
    ts.map((t) => ({ t, candidates: [{ ...f(t), score: 0.5 }, ...(decoy ? [{ x: f(t).x + 300, y: f(t).y - 200, score: 0.9 }] : [])] }));
  const path = (t: number) => ({ x: 100 + 400 * t, y: 300 - 200 * t });
  const fw = followBall({ t: 0, ...path(0) }, frames([0.05, 0.1, 0.15, 0.2, 0.25], path), { frameDiagPx: 1500 });
  assert.equal(fw.length, 5);
  fw.forEach((p) => assert.ok(Math.hypot(p.x - path(p.t).x, p.y - path(p.t).y) < 1e-9, 'never the decoy'));
  // The ball disappears after 0.15 s: it stops after 3 missed frames.
  const gone = followBall({ t: 0, ...path(0) }, [...frames([0.05, 0.1, 0.15], path), ...[0.2, 0.25, 0.3, 0.35].map((t) => ({ t, candidates: [] }))], { frameDiagPx: 1500 });
  assert.equal(gone.length, 3);
  // Backward in time.
  const bw = followBall({ t: 0.25, ...path(0.25) }, frames([0.2, 0.15, 0.1], path), { frameDiagPx: 1500 });
  assert.deepEqual(bw.map((p) => p.t), [0.2, 0.15, 0.1]);
});

const base = (): AnalyticsResult => ({
  start: 0, end: 10, frames: [], poses: [], fps: 30, w: 1280, h: 720, ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false,
  shots: [{ n: 1, t: 2, kind: 'forehand', contact: { x: 1, y: 1 } }],
  ball: {
    segments: [{ track: 1, start: 1, end: 2, fitX: { coef: [0], t0: 1, s: 1 }, fitY: { coef: [0], t0: 1, s: 1 }, rmsPx: 1, confidence: 1,
      points: [1, 1.2, 1.4, 1.6, 1.8, 2].map((t) => ({ t, x: t * 100, y: 50, score: 1, interpolated: false })) }],
    events: [{ kind: 'bounce', t: 1.5, x: 1, y: 1, angleDeg: 30 }],
  },
}) as unknown as AnalyticsResult;

test('the user overrules a WRONG tracker stretch: the tracker points there go, the user\'s stay, the rest is kept', () => {
  let m = EMPTY_MANUAL;
  m = placePoint(m, { t: 1.4, x: 900, y: 10 }); m = placePoint(m, { t: 1.6, x: 910, y: 20 });
  const a = withManualBall(base(), m, 1);
  const all = a.ball.segments.flatMap((g) => g.points.map((p) => [p.t, p.x]));
  assert.ok(!all.some(([t, x]) => (t === 1.4 || t === 1.6) && x < 500), 'the wrong tracker points at 1.4 and 1.6 are gone');
  assert.ok(all.some(([t, x]) => t === 1.4 && x === 900) && all.some(([t, x]) => t === 1.6 && x === 910));
  assert.ok(all.some(([t]) => t === 1) && all.some(([t]) => t === 2), 'the tracker\'s points outside stay');
  assert.equal(a.ball.events.length, 0, 'a tracker bounce inside the replaced stretch is not trusted');
  // "Not in the frame" removes the tracker's ball at that moment.
  const b = withManualBall(base(), markAbsent(EMPTY_MANUAL, 1.2), 1);
  assert.ok(!b.ball.segments.flatMap((g) => g.points).some((p) => p.t === 1.2));
  assert.equal(withManualBall(base(), EMPTY_MANUAL, 1).ball.segments.length, 1, 'nothing said: nothing changed');
});

test('a contact the user marks moves the shot\'s contact time and place; clearing puts it back', () => {
  const m = placeContact(EMPTY_MANUAL, 2, { t: 1.8, x: 40, y: 50 }, 1);
  assert.deepEqual(manualContactFor(m, 2.1, 1), { shotT: 2, t: 1.8, x: 40, y: 50 });
  const a = withManualBall(base(), m, 1);
  assert.equal(a.shots[0].t, 1.8); assert.deepEqual(a.shots[0].contact, { x: 40, y: 50 });
  assert.deepEqual(clearContact(m, 2, 1), EMPTY_MANUAL);
  assert.deepEqual(sanitizeManual(JSON.parse(JSON.stringify(m))), m);
});
