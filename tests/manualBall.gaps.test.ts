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

import { pathAt } from '@/lib/analytics/manualBall';

test('two clicks are connected: one point per frame between them; the tracker points that agree with the path stay, the ones off it go', () => {
  const a = base(); // fps 30, 1280 x 720, tracker points at t = 1, 1.2, ..., 2 on y = 50, x = 100 t
  let m = placePoint(EMPTY_MANUAL, { t: 1.0, x: 100, y: 50 });
  m = placePoint(m, { t: 2.0, x: 200, y: 50 });
  const out = withManualBall(a, m, 1);
  const mine = out.ball.segments.find((g) => g.track >= 100000)!;
  assert.equal(mine.points[0].t, 1.0); assert.equal(mine.points[mine.points.length - 1].t, 2.0);
  assert.ok(mine.points.length >= 30, 'about one point per frame over 1 s');
  assert.equal(mine.points.filter((p) => !p.interpolated).length, 2, 'only the two clicks are measurements');
  const mid = mine.points.find((p) => Math.abs(p.t - 1.5) < 0.02)!;
  assert.ok(Math.abs(mid.x - 150) < 1 && Math.abs(mid.y - 50) < 1, 'a straight line between two clicks on a straight path');
  // The tracker's points at 1.2-1.8 lie on the same path (x = 100 t, y = 50): they agree and are kept.
  const trackerLeft = out.ball.segments.filter((g) => g.track < 100000).flatMap((g) => g.points.map((p) => p.t));
  for (const t of [1.2, 1.4, 1.6, 1.8]) assert.ok(trackerLeft.includes(t), `tracker point at ${t} agrees with the clicks`);
  // A path that is far from the tracker's points: they are replaced.
  let far = placePoint(EMPTY_MANUAL, { t: 1.0, x: 100, y: 600 });
  far = placePoint(far, { t: 2.0, x: 200, y: 600 });
  const out2 = withManualBall(a, far, 1);
  assert.equal(out2.ball.segments.filter((g) => g.track < 100000).flatMap((g) => g.points).filter((p) => p.t > 1.05 && p.t < 1.95).length, 0, 'wrong tracker points between the clicks are removed');
  const p = pathAt([{ t: 0, x: 0, y: 0 }, { t: 1, x: 10, y: 20 }, { t: 2, x: 20, y: 0 }], 1);
  assert.deepEqual([p.x, p.y], [10, 20], 'the path passes through the clicks');
});

import { manualPieces } from '@/lib/analytics/manualBall';

test('clicks up to a second apart are one flight unless a shot lies between them; farther apart are two balls; a lone click is held half a second', () => {
  let m = placePoint(EMPTY_MANUAL, { t: 1, x: 10, y: 10 });
  m = placePoint(m, { t: 1.8, x: 50, y: 30 }); // 0.8 s apart
  assert.equal(manualPieces(m, 1).length, 1, 'connected');
  assert.equal(manualPieces(m, 1, [1.4]).length, 2, 'a shot at 1.4 s starts a new flight');
  assert.equal(manualPieces(placePoint(m, { t: 5, x: 60, y: 30 }), 1).length, 2, 'a 3 s gap is another ball, not one line');
  const far = placePoint(m, { t: 20, x: 90, y: 90 });
  assert.equal(manualPieces(far, 1).length, 2, 'a 15 s gap is not one flight');
  const lone = withManualBall(base(), placePoint(EMPTY_MANUAL, { t: 4, x: 33, y: 44 }), 1);
  const seg = lone.ball.segments.find((g) => g.track >= 100000)!;
  assert.equal(seg.points[0].t, 4);
  assert.ok(seg.end >= 4.45 && seg.end <= 4.55, 'held for about half a second');
  assert.ok(seg.points.every((p) => p.x === 33 && p.y === 44));
  assert.equal(seg.points.filter((p) => !p.interpolated).length, 1, 'only the click is a measurement');
});

import { placeBounce, markNoBounce, shotWindow } from '@/lib/analytics/manualBall';

test('the user\'s bounce is an event (so the video draws it); it replaces the tracker\'s bounce for that shot; "no bounce" removes it', () => {
  const a = base(); // shot at t = 2, tracker bounce at 1.5 (before the shot), none after
  const withTracker = { ...a, ball: { ...a.ball, events: [{ kind: 'bounce', t: 3.2, x: 1, y: 1, angleDeg: 20 }] } } as unknown as AnalyticsResult;
  const w = shotWindow(2, undefined, 1);
  const m = placeBounce(EMPTY_MANUAL, 2, w, { t: 3.0, x: 77, y: 88 }, 1);
  const out = withManualBall(withTracker, m, 1);
  const bounces = out.ball.events.filter((e) => e.kind === 'bounce');
  assert.equal(bounces.length, 1, 'the tracker\'s bounce in the same shot is replaced, not doubled');
  assert.deepEqual([bounces[0].t, bounces[0].x, bounces[0].y, bounces[0].manual], [3.0, 77, 88, true]);
  const none = withManualBall(withTracker, markNoBounce(EMPTY_MANUAL, 2, w, 1), 1);
  assert.equal(none.ball.events.filter((e) => e.kind === 'bounce').length, 0, '"no bounce" drops the tracker\'s bounce');
  assert.equal(withManualBall(withTracker, EMPTY_MANUAL, 1).ball.events.length, 1, 'nothing said: nothing changed');
  // A bounce with no shot yet is still an event (drawn in the video).
  const free = withManualBall({ ...a, shots: [] } as unknown as AnalyticsResult, { ...EMPTY_MANUAL, bounces: [{ t: 5, x: 9, y: 9 }] }, 1);
  assert.equal(free.ball.events.filter((e) => e.manual).length, 1);
});

import { ballTail } from '@/lib/analytics/effects';
import { rallyInsights } from '@/lib/analytics/rally';

test('the trail follows what the user clicked when a tracker piece overlaps it', () => {
  const seg = (track: number, conf: number, pts: Array<[number, number, number]>) => ({ track, start: pts[0][0], end: pts[pts.length - 1][0], points: pts.map(([t, x, y]) => ({ t, x, y, score: 1, interpolated: false })), fitX: { coef: [0], t0: 0, s: 1 }, fitY: { coef: [0], t0: 0, s: 1 }, rmsPx: 0, confidence: conf });
  const wrong = seg(1, 0.95, Array.from({ length: 40 }, (_, i) => [1 + i * 0.05, 500, 500] as [number, number, number])); // a long, confident, WRONG piece
  const mine = seg(100000, 1, [[1.5, 10, 10], [1.6, 12, 11], [1.7, 14, 12]]);
  const tail = ballTail([wrong, mine] as never, 1.7, 720);
  assert.equal(tail[tail.length - 1].x, 14, 'the tail head is on the user\'s ball, not the tracker\'s long piece');
  assert.equal(ballTail([wrong] as never, 1.7, 720)[0].x, 500, 'with no clicks the tracker piece is used as before');
});

test('max height: the label gets a place even when no ball was seen near the computed apex time', () => {
  const a = base();
  // One shot at t = 2 (contact), a bounce at 3.2 s: a 1.2 s flight. The tracked points are only at the very start of the flight.
  const seg0 = { ...a.ball.segments[0], points: [2.1, 2.2, 2.3].map((t, i) => ({ t, x: 100 + i * 5, y: 300 - i * 20, score: 1, interpolated: false })), start: 2.1, end: 2.3 };
  const aa = { ...a, ball: { segments: [seg0], events: [{ kind: 'bounce', t: 3.2, x: 1, y: 1, angleDeg: 30 }] } } as unknown as AnalyticsResult;
  const s = rallyInsights(aa, null, 1).shots[0];
  assert.ok(s.maxHeightM !== null, 'a height is known from the flight time');
  assert.ok(s.apex !== null, 'and the label has a place to be drawn');
});

import { racketLike, drawableSegments } from '@/lib/analytics/effects';

test('a tracker piece that stays at the racket hand is left out of the trail; a flight that leaves it and the user\'s clicks are kept', () => {
  const person = (t: number, wx: number, wy: number) => ({ t, kps: [
    { name: 'left_shoulder', x: 90, y: 100, score: 1 }, { name: 'right_shoulder', x: 110, y: 100, score: 1 },
    { name: 'left_hip', x: 92, y: 160, score: 1 }, { name: 'right_hip', x: 108, y: 160, score: 1 },
    { name: 'right_wrist', x: wx, y: wy, score: 1 }, { name: 'left_wrist', x: 80, y: 150, score: 1 },
  ] });
  const poses = Array.from({ length: 40 }, (_, i) => person(i * 0.05, 140 + i * 2, 140)); // the right wrist swings away to the right
  const piece = (track: number, pts: Array<[number, number, number]>) => ({ track, start: pts[0][0], end: pts[pts.length - 1][0], points: pts.map(([t, x, y]) => ({ t, x, y, score: 1, interpolated: false })), fitX: { coef: [0], t0: 0, s: 1 }, fitY: { coef: [0], t0: 0, s: 1 }, rmsPx: 0, confidence: 1 });
  const racket = piece(1, Array.from({ length: 12 }, (_, i) => [i * 0.05, 140 + i * 2 + 8, 135] as [number, number, number])); // rides 8 px from the wrist
  const flight = piece(2, Array.from({ length: 12 }, (_, i) => [i * 0.05, 150 + i * 40, 120 - i * 4] as [number, number, number])); // leaves the hand fast
  const mine = piece(100000, racket.points.map((p) => [p.t, p.x, p.y] as [number, number, number]));
  assert.equal(racketLike(racket as never, poses as never), true);
  assert.equal(racketLike(flight as never, poses as never), false);
  assert.equal(racketLike(mine as never, poses as never), false, 'what the user clicked is never judged');
  assert.deepEqual(drawableSegments([racket, flight, mine] as never, poses as never).map((s) => s.track), [2, 100000]);
  assert.equal(racketLike(racket as never, [] as never), false, 'no pose: nothing is dropped');
});

test('around a contact the racket filter keeps the tracker piece: the ball arriving at the racket is near the wrist too', () => {
  const person = (t: number) => ({ t, kps: [
    { name: 'left_shoulder', x: 90, y: 100, score: 1 }, { name: 'right_shoulder', x: 110, y: 100, score: 1 },
    { name: 'left_hip', x: 92, y: 160, score: 1 }, { name: 'right_hip', x: 108, y: 160, score: 1 },
    { name: 'right_wrist', x: 140, y: 140, score: 1 },
  ] });
  const poses = Array.from({ length: 80 }, (_, i) => person(i * 0.05));
  const piece = (track: number, t0: number) => ({ track, start: t0, end: t0 + 0.55, points: Array.from({ length: 12 }, (_, i) => ({ t: t0 + i * 0.05, x: 145, y: 138, score: 1, interpolated: false })), fitX: { coef: [0], t0: 0, s: 1 }, fitY: { coef: [0], t0: 0, s: 1 }, rmsPx: 0, confidence: 1 });
  const incoming = piece(1, 1.5); // 1.5-2.05 s, contact at 2.0 s
  const far = piece(2, 3.0); // 3.0-3.55 s, no contact near
  assert.equal(racketLike(incoming as never, poses as never), true, 'judged alone it looks like the racket');
  assert.deepEqual(drawableSegments([incoming, far] as never, poses as never, [2.0]).map((s) => s.track), [1], 'kept at the contact, dropped far from it');
  // Contact at 4.5 s: in real time (window 4.0-4.8 s) it reaches neither piece; at 4x slow motion (2.5-5.7 s) it reaches the far one only.
  assert.deepEqual(drawableSegments([incoming, far] as never, poses as never, [4.5], 1).map((s) => s.track), [], 'outside the window both are dropped');
  assert.deepEqual(drawableSegments([incoming, far] as never, poses as never, [4.5], 4).map((s) => s.track), [2], 'the window scales with slow motion');
});
