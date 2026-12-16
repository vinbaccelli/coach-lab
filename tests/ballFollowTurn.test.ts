import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followBall } from '@/lib/analytics/ball/follow';

// A ball flies right and down, bounces at t = 0.5 and goes right and UP. Candidates are only the ball (no decoy).
const DT = 1 / 30;
// Fast: 40 px per frame straight down, then 40 px per frame straight up: the straight-line guess after the bounce is 80 px off.
const ball = (t: number) => (t <= 0.5 ? { x: 100 + 600 * t, y: 100 + 1200 * t } : { x: 100 + 600 * t, y: 700 - 1200 * (t - 0.5) });
const frames = Array.from({ length: 24 }, (_, i) => { const t = (i + 1) * DT; return { t, candidates: [{ ...ball(t), score: 0.6 }] }; });
const opts = { frameDiagPx: 1500 };

test('follow: keeps the ball through a bounce (it turns, nothing is where the straight line put it)', () => {
  const found = followBall({ t: 0, ...ball(0) }, frames, opts);
  assert.equal(found.length, frames.length, 'every frame found, before and after the turn');
  assert.ok(found.every((p) => Math.hypot(p.x - ball(p.t).x, p.y - ball(p.t).y) < 1e-6));
});

test('follow: a bounce with a decoy far away still follows the ball, not the decoy', () => {
  const withDecoy = frames.map((f) => ({ ...f, candidates: [...f.candidates, { x: f.candidates[0].x + 400, y: f.candidates[0].y - 300, score: 0.9 }] }));
  const found = followBall({ t: 0, ...ball(0) }, withDecoy, opts);
  assert.equal(found.length, frames.length);
  assert.ok(found.every((p) => Math.hypot(p.x - ball(p.t).x, p.y - ball(p.t).y) < 1e-6));
});

test('follow: after a short disappearance it picks the ball up again where the path puts it', () => {
  const hidden = frames.filter((f) => f.t < 0.2 || f.t > 0.3).concat([{ t: 0.2, candidates: [] }, { t: 0.2333, candidates: [] }, { t: 0.2667, candidates: [] }, { t: 0.3, candidates: [] }]).sort((a, b) => a.t - b.t);
  const found = followBall({ t: 0, ...ball(0) }, hidden, { ...opts, maxMissed: 12 });
  assert.ok(found.some((p) => p.t > 0.31), 'found again after the 0.1 s gap');
});
