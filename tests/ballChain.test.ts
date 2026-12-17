import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainFromClick } from '@/lib/analytics/ball/chain';

const FPS = 30;
/** A straight piece: from (x0,y0) moving (vx,vy) px/s, frames from t0 to t1. */
const piece = (track: number, t0: number, t1: number, x0: number, y0: number, vx: number, vy: number) => {
  const points = [];
  for (let t = t0; t <= t1 + 1e-9; t += 1 / FPS) points.push({ t, x: x0 + vx * (t - t0), y: y0 + vy * (t - t0), score: 1, interpolated: false });
  return { track, start: t0, end: t1, points, fitX: { coef: [0], t0: 0, s: 1 }, fitY: { coef: [0], t0: 0, s: 1 }, rmsPx: 0, confidence: 1 };
};
const opts = { frameDiagPx: 1000, slow: 1 };

test('chain: one click on the ball links the pieces that continue it, forward and backward, across a short gap', () => {
  const a = piece(1, 0, 1, 100, 500, 200, -50);              // 0-1 s
  const b = piece(2, 1.3, 2.5, 100 + 200 * 1.3, 500 - 50 * 1.3, 200, -50); // continues after a 0.3 s gap (ball hidden)
  const c = piece(3, 3.0, 4.0, 700, 100, 200, -50);          // starts 0.5 s after b but at the wrong place
  const click = { t: 0.5, x: 200, y: 475 };
  const pts = chainFromClick([a, b, c] as never, click, opts);
  assert.ok(pts.length > 0);
  assert.ok(pts[0].t < 0.5 && pts[pts.length - 1].t > 2.4, 'goes back before the click and forward through the gap into b');
  assert.ok(pts.every((p, i) => i === 0 || p.t > pts[i - 1].t), 'time order');
  assert.ok(!pts.some((p) => p.t >= 3.0), 'a piece at the wrong place is not linked');
  assert.ok(!pts.some((p) => Math.abs(p.t - 0.5) < 1e-9), 'the click itself is not in the result');
});

test('chain: nothing near the click means nothing is chained', () => {
  const a = piece(1, 0, 1, 100, 500, 200, -50);
  assert.deepEqual(chainFromClick([a] as never, { t: 0.5, x: 900, y: 50 }, opts), []);
  assert.deepEqual(chainFromClick([a] as never, { t: 5, x: 200, y: 475 }, opts), [], 'no piece in time');
  assert.deepEqual(chainFromClick([] as never, { t: 0.5, x: 200, y: 475 }, opts), []);
});

test('chain: slow motion widens the gap that may be bridged', () => {
  const a = piece(1, 0, 1, 100, 500, 20, 0);
  const b = piece(2, 3.0, 4.0, 100 + 20 * 3.0, 500, 20, 0); // 2 s of video later
  const click = { t: 0.5, x: 110, y: 500 };
  assert.ok(chainFromClick([a, b] as never, click, opts).every((p) => p.t <= 1.0 + 1e-6), 'real time: 2 s is too long');
  assert.ok(chainFromClick([a, b] as never, click, { ...opts, slow: 8 }).some((p) => p.t >= 3.0), '8x slow motion: 2 s of video is 0.25 s real');
});

test('chain: of two pieces that could follow, the one that continues the motion wins', () => {
  const a = piece(1, 0, 1, 100, 500, 200, 0);
  const good = piece(2, 1.1, 2, 100 + 200 * 1.1, 500, 200, 0);
  const near = piece(3, 1.1, 2, 100 + 200 * 1.1, 500 + 60, 0, 300); // close by, but wrong direction
  const pts = chainFromClick([a, near, good] as never, { t: 0.5, x: 200, y: 500 }, opts);
  assert.ok(pts.some((p) => p.t > 1.5 && Math.abs(p.y - 500) < 1), 'followed the straight piece');
  assert.ok(!pts.some((p) => p.t > 1.5 && p.y > 520), 'not the other');
});
