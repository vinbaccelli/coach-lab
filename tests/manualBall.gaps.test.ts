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

import { addShot, removeShot, manualShotAt } from '@/lib/analytics/manualBall';

const person = (wristX: number) => ({ t: 0, kps: [
  { name: 'left_shoulder', x: 90, y: 100, score: 1 }, { name: 'right_shoulder', x: 110, y: 100, score: 1 },
  { name: 'left_hip', x: 92, y: 160, score: 1 }, { name: 'right_hip', x: 108, y: 160, score: 1 },
  { name: 'right_wrist', x: wristX, y: 140, score: 1 }, { name: 'left_wrist', x: 95, y: 150, score: 1 },
  { name: 'left_ankle', x: 90, y: 260, score: 1 }, { name: 'right_ankle', x: 110, y: 260, score: 1 }, { name: 'nose', x: 100, y: 80, score: 1 },
] });

test('the user adds a shot the detector missed: stroke read from the pose, numbered in time order, attached bounce window works', () => {
  const poses = [1.0, 1.02, 3.0].map((t, i) => ({ ...person(i < 2 ? 140 : 60), t }));
  const a = { ...base(), poses } as unknown as AnalyticsResult;
  let m = addShot(EMPTY_MANUAL, a, { t: 1.01, x: 120, y: 130 }, 1);
  assert.equal(manualShotAt(m, 1.0, 1)?.kind, 'forehand', 'wrist on the racket side of the body');
  m = addShot(m, a, { t: 3.0, x: 70, y: 130 }, 1);
  assert.equal(manualShotAt(m, 3.0, 1)?.kind, 'backhand', 'wrist on the other side');
  const shown = withManualBall(a, m, 1);
  assert.deepEqual(shown.shots.filter((s) => s.n).map((s) => [s.n, s.t]), [[1, 1.01], [2, 2], [3, 3]], 'the detector\'s shot at 2 s stays, numbered in time order');
  assert.deepEqual(sanitizeManual(JSON.parse(JSON.stringify(m))), m);
  assert.equal(removeShot(m, 3.0, 1).shots?.length, 1);
  assert.deepEqual(removeShot(removeShot(m, 3.0, 1), 1.0, 1), EMPTY_MANUAL);
  // No pose near: a forehand by default, nothing invented about the body.
  const none = addShot(EMPTY_MANUAL, { poses: [] } as unknown as AnalyticsResult, { t: 9, x: 1, y: 2 }, 1);
  assert.equal(none.shots?.[0].kind, 'forehand');
});

import { openProblems } from '@/lib/analytics/manualBall';

test('open problems: lost-ball stretches and a missing bounce per shot; with no shot at all, the untracked stretches of the section', () => {
  const a = base();
  const withShots = openProblems(a, EMPTY_MANUAL, 1);
  assert.ok(Array.isArray(withShots));
  const noShot = { ...a, shots: [], ball: { ...a.ball, segments: [a.ball.segments[0]], events: [] } } as unknown as AnalyticsResult;
  const p = openProblems(noShot, EMPTY_MANUAL, 1);
  assert.ok(p.length >= 1 && p.every((x) => x.what === 'ball lost'), 'the 2-10 s part has no ball');
  assert.ok(p[0].t >= 0 && p[p.length - 1].t < 10, 'stretches inside the section 0-10 s, the first second included');
  const answered = openProblems(noShot, markAbsent(EMPTY_MANUAL, p[0].t), 1);
  assert.equal(answered.length, p.length - 1, 'saying "not in the frame" answers that stretch');
});
