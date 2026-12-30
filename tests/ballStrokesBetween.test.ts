// AI Analytics: a hit seen only as two flights, the ball coming in to the player and the next one leaving from metres away (lib/analytics/shots.ts hitsBetween). TV films, 24-30 pictures a second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectShots, type PoseSample } from '@/lib/analytics/shots';
import type { BallEvent, BallSegment, BallTrackResult } from '@/lib/analytics/ball/track';

const FPS = 25;
/** A right-handed player seen from behind at x = 640, torso 50 px (middle at y = 465); the wrist is seen swinging only at 0.5 s and at `swing`. */
const player = (swing?: number): PoseSample[] => Array.from({ length: 6 * FPS }, (_, i) => {
  const t = i / FPS, k = (name: string, x: number, y: number, score = 0.9) => ({ name, x, y, score });
  const at = [0.5, ...(swing === undefined ? [] : [swing])].find((s) => Math.abs(t - s) < 0.13), go = at === undefined ? 0 : (t - at) * 500;
  return { t, kps: [k('nose', 640, 420), k('left_shoulder', 625, 440), k('right_shoulder', 655, 440), k('left_hip', 630, 490), k('right_hip', 650, 490), k('right_wrist', 680 + go, 470, at === undefined ? 0.05 : 0.9), k('left_wrist', 600, 470, 0.9)] };
});
/** A straight flight from (x0, y0) at t0 to (x1, y1) at t1. */
const flight = (t0: number, x0: number, y0: number, t1: number, x1: number, y1: number): BallSegment => {
  const n = Math.round((t1 - t0) * FPS);
  return { track: 1, start: t0, end: t1, rmsPx: 1, confidence: 0.9, fitX: { coef: [x0], t0, s: 1 }, fitY: { coef: [y0], t0, s: 1 },
    points: Array.from({ length: n + 1 }, (_, i) => ({ t: t0 + ((t1 - t0) * i) / n, x: x0 + ((x1 - x0) * i) / n, y: y0 + ((y1 - y0) * i) / n, score: 0.9, interpolated: false })) };
};
const strokes = (p: PoseSample[], segments: BallSegment[], events: BallEvent[] = []) => detectShots(p, { events, segments } as BallTrackResult).filter((s) => s.ballConfirmed);
const incoming = flight(2, 800, 220, 2.6, 700, 440), away = flight(3, 610, 290, 3.6, 560, 80);

test('the ball comes in, is lost, and leaves again from metres away: one hit, between the two', () => {
  const s = strokes(player(), [incoming, away]);
  assert.equal(s.length, 1);
  assert.ok(s[0].t >= 2.6 && s[0].t <= 3, `at ${s[0].t}`);
});

test('either flight alone, a slow one, or a gap of a second is not a hit', () => {
  assert.equal(strokes(player(), [incoming]).length, 0);
  assert.equal(strokes(player(), [away]).length, 0);
  assert.equal(strokes(player(), [incoming, flight(3, 610, 290, 3.6, 590, 200)]).length, 0, 'slow');
  assert.equal(strokes(player(), [incoming, flight(3.6, 610, 290, 4.2, 560, 80)]).length, 0, 'a second later');
});

test('the leaving flight must lead back to the player, not start at a bounce, and the first one must come in', () => {
  assert.equal(strokes(player(), [incoming, flight(3, 1000, 290, 3.6, 1000, 80)]).length, 0, 'from somewhere else');
  assert.equal(strokes(player(), [incoming, away], [{ kind: 'bounce', t: 3, x: 610, y: 290, angleDeg: 120 }]).length, 0, 'a bounce');
  assert.equal(strokes(player(), [flight(2, 660, 450, 2.6, 750, 480), away]).length, 0, 'the first one goes away from the player');
});

test('the side is where the ball was going: seen last on the right, across the body, hit on the left', () => {
  const s = strokes(player(), [flight(2, 960, 300, 2.6, 670, 455), flight(3.04, 520, 290, 3.6, 500, 80)]);
  assert.deepEqual(s.map((q) => q.kind), ['backhand']);
});

test('a swing that is seen, and the ball again up to half a second later on a line from the player: a hit', () => {
  assert.equal(strokes(player(2.7), [flight(3.08, 610, 240, 3.6, 580, 60)]).length, 1);
  assert.equal(strokes(player(2.7), [flight(3.08, 1000, 240, 3.6, 1010, 60)]).length, 0, 'not from the player');
});
