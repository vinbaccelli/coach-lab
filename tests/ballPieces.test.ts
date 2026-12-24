import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseBallPieces, ballQuality, ridesOnBody, sureBall } from '../lib/analytics/ball/ballPieces';
import { ballTail } from '../lib/analytics/effects';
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

// ── the checker: a trail that is not surely the ball is not shown ──
const PW = 1280, PH = 720, FPS = 60;
/** A straight flight from (x0,y0) at (vx,vy) px/s; `lost` = times (s from its start) without a sighting, filled in by the tracker. */
const flight = (track: number, t0: number, dur: number, x0: number, y0: number, vx: number, vy: number, lost: [number, number] | null = null): BallSegment => {
  const points = Array.from({ length: Math.round(dur * FPS) + 1 }, (_, i) => { const u = i / FPS; return { t: t0 + u, x: x0 + vx * u, y: y0 + vy * u, score: 0.7, interpolated: !!lost && u > lost[0] && u < lost[1] }; });
  return { track, start: t0, end: points[points.length - 1].t, points, confidence: 0.8 } as unknown as BallSegment;
};
const checked = (segments: BallSegment[], events: unknown[] = []) => sureBall({ segments, events } as never, { fps: FPS, w: PW, h: PH });

test('checker: a rally stays, also its short piece between two others; a short piece on its own goes', () => {
  const a = flight(1, 1, 0.5, 300, 300, 600, 200), b = flight(2, 1.55, 0.1, 620, 400, 500, -200), c = flight(3, 1.7, 0.5, 680, 380, 500, -200);
  const junk = flight(4, 5, 0.1, 1100, 100, 300, 0);
  assert.deepEqual(checked([a, b, c, junk]).segments.map((s) => s.track), [1, 2, 3]);
});

test('checker: a piece that leads nowhere and hardly moves (a ball in a hand) goes, a long flight on its own stays', () => {
  assert.equal(checked([flight(1, 1, 1, 300, 300, 40, 0)]).segments.length, 0);
  assert.equal(checked([flight(1, 1, 1, 300, 300, 500, 0)]).segments.length, 1);
});

test('checker: places filled in across a long hole are not shown and the tail is not drawn across it; a hole of a picture or two is', () => {
  const long = checked([flight(1, 1, 1, 100, 300, 600, 0, [0.5, 0.7])]).segments;
  assert.equal(long[0].points.some((p) => p.interpolated), false);
  const tail = ballTail(long, 1.9, PW);
  assert.ok(tail.length > 5 && tail[0].t >= 1.69, `the tail starts after the hole: ${tail[0]?.t}`);
  const small = flight(1, 1, 1, 100, 300, 600, 0, [0.5, 0.54]);
  assert.equal(checked([small]).segments[0], small);
});

test('checker: a turn stays with the piece it lies on and goes with the piece that was dropped', () => {
  const a = flight(1, 1, 0.5, 300, 300, 600, 200), junk = flight(4, 5, 0.1, 1100, 100, 300, 0);
  const r = checked([a, junk], [{ t: 1.5, x: 600, y: 400, kind: 'bounce' }, { t: 5.05, x: 1115, y: 100, kind: 'bounce' }]);
  assert.deepEqual(r.events.map((e) => e.t), [1.5]);
});

test('checker: what the user placed is never dropped', () => {
  assert.equal(checked([flight(100001, 5, 0.1, 1100, 100, 30, 0)]).segments.length, 1);
});

// ── a thing that rides on the player is not the ball (2026-12-24: badge, yellow shorts, white shoe) ──
/** A player 400 px tall running right at 300 px/s, 60 pictures a second; every joint swings a little. */
const runner = Array.from({ length: 61 }, (_, i) => ({ t: i / FPS, kps: Array.from({ length: 17 }, (_, j) => ({ x: 300 + 5 * i + (j % 2) * 40 + 3 * Math.sin(i / 5 + j), y: 200 + 25 * j, score: 0.9 })) }));

test('body: a badge that moves with the shoulder goes, a ball that crosses the same player stays', () => {
  const badge = seg(1, 0.1, 0.5, 300 + 30 + 45, 340, 300 + 150 + 45, 341), ball = seg(2, 0.1, 0.5, 200, 330, 620, 380);
  assert.equal(ridesOnBody(badge, runner), true);
  assert.equal(ridesOnBody(ball, runner), false);
  const r = { segments: [badge], events: [] } as unknown as Parameters<typeof sureBall>[0];
  assert.deepEqual(sureBall(r, { fps: FPS, w: PW, h: PH, poses: runner }).segments, []);
});

test('body: too few pictures with a skeleton, no skeleton, or the user\'s own piece: never dropped for riding', () => {
  const badge = seg(1, 0.1, 0.5, 375, 340, 495, 341);
  assert.equal(ridesOnBody(badge, []), false);
  assert.equal(ridesOnBody(badge, runner.slice(6, 9)), false);
  assert.equal(ridesOnBody({ ...badge, track: 100001 }, runner), false);
});
