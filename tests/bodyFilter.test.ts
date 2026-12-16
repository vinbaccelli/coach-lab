import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyAttached } from '@/lib/analytics/bodyFilter';
import type { BallSegment } from '@/lib/analytics/ball/track';

/** A standing player 400 px tall, feet at y = 700, drifting right by `vx` px per second. */
function pose(t: number, vx = 40) {
  const x = 300 + vx * t;
  const P = (name: string, dx: number, y: number) => ({ name, x: x + dx, y, score: 0.9 });
  return [P('nose', 0, 300), P('left_shoulder', -40, 360), P('right_shoulder', 40, 360), P('left_elbow', -60, 430), P('right_elbow', 60, 430),
    P('left_wrist', -70, 490), P('right_wrist', 70, 490), P('left_hip', -30, 510), P('right_hip', 30, 510),
    P('left_knee', -35, 600), P('right_knee', 35, 600), P('left_ankle', -40, 695), P('right_ankle', 40, 695)];
}
const poses = Array.from({ length: 60 }, (_, i) => ({ t: i / 30, kps: pose(i / 30) }));
function seg(pts: Array<{ t: number; x: number; y: number }>, track = 1): BallSegment {
  return { track, start: pts[0].t, end: pts[pts.length - 1].t, points: pts.map((p) => ({ ...p, score: 1, interpolated: false })) as never, fitX: [0] as never, fitY: [0] as never, rmsPx: 1, confidence: 0.5 };
}

test('a bright spot on the sock (moves with the ankle) is part of the player, not the ball', () => {
  const s = seg(Array.from({ length: 30 }, (_, i) => { const t = i / 30; return { t, x: 300 + 40 * t + 42, y: 680 + (i % 3) }; }));
  assert.equal(bodyAttached(s, poses), true);
});

test('the ball flying past the player (near a joint only for a moment) is kept', () => {
  // From far up-left, down across the body, away to the right: 30 frames.
  const s = seg(Array.from({ length: 30 }, (_, i) => { const t = i / 30; return { t, x: 100 + 20 * i, y: 200 + 14 * i }; }));
  assert.equal(bodyAttached(s, poses), false);
});

test('a slow ball near the wrist but moving away from it is kept; the user\'s own piece is never judged', () => {
  const away = seg(Array.from({ length: 20 }, (_, i) => { const t = i / 30; return { t, x: 300 + 40 * t + 75 + 4 * i, y: 490 - 5 * i }; }));
  assert.equal(bodyAttached(away, poses), false);
  const mine = seg(Array.from({ length: 30 }, (_, i) => { const t = i / 30; return { t, x: 300 + 40 * t + 42, y: 680 }; }), 100001);
  assert.equal(bodyAttached(mine, poses), false);
});
