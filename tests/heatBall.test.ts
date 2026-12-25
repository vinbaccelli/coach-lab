// Our own whole-picture ball detector in the browser code (lib/analytics/ball/heatBall.ts) gives the same scores as the trained
// PyTorch model (ml/ball/heat_export.py writes the weights and this fixture), and its places are picked correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import { giveHeat, HeatNet, heatPeaks, heatRates, heatScale, withHeat } from '@/lib/analytics/ball/heatBall';
import { HEAT_BALL_MODEL } from '@/lib/analytics/ball/heatBallWeights';

test('heatmap detector: TensorFlow.js = PyTorch on the parity fixture (within 1e-3)', async () => {
  await tf.setBackend('cpu');
  const fx = JSON.parse(readFileSync('tests/fixtures/heatBallParity.json', 'utf8')), P = Buffer.from(fx.rgb, 'base64'), N = fx.w * fx.h;
  const x = new Float32Array(N * 9);
  for (let f = 0; f < 3; f++) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) x[i * 9 + f * 3 + c] = P[(f * N + i) * 3 + c] / 255;
  const z = await new HeatNet(tf, HEAT_BALL_MODEL).logits(tf.tensor4d(x, [1, fx.h, fx.w, 9])).data();
  assert.equal(z.length, fx.logits.length);
  let worst = 0; for (let i = 0; i < z.length; i++) worst = Math.max(worst, Math.abs(z[i] - fx.logits[i]));
  assert.ok(worst < 1e-3, `largest difference ${worst}`);
});

test('heatPeaks: the strongest separate places, best first, in full-picture pixels', () => {
  const w = 40, h = 30, z = new Float32Array(w * h).fill(-8);
  z[10 * w + 12] = 2; z[10 * w + 13] = 1.5; z[20 * w + 30] = 3; z[5 * w + 35] = -1.5; // a ball with its shoulder, a stronger one, one below the threshold
  assert.deepEqual(heatPeaks(z, w, h, 0.3).map((q) => [q.x, q.y]), [[61, 41], [25, 21]]);
  assert.equal(heatPeaks(z, w, h, 0.3, 1).length, 1);
});

test('heatPeaks: a flat top counts once', () => {
  const w = 20, h = 20, z = new Float32Array(w * h).fill(-8); z[5 * w + 5] = z[5 * w + 6] = 1;
  assert.equal(heatPeaks(z, w, h, 0.3).length, 1);
});

test('withHeat: the detector leads, an older find next to one of its places is dropped, the rest counts less', () => {
  const r = withHeat([{ x: 100, y: 100, p: 0.6 }], [{ x: 104, y: 103, score: 1 }, { x: 300, y: 50, score: 1 }]);
  assert.deepEqual(r.map((q) => [q.x, q.y, +q.score.toFixed(2)]), [[100, 100, 0.9], [300, 50, 0.7]]);
});

test('heatRates: only reading speeds that leave the detector time for every picture; the slowest when none does', () => {
  const rates = [0.5, 0.25, 0.15, 0.1];
  assert.deepEqual(heatRates(rates, 20), rates);
  assert.deepEqual(heatRates(rates, 50), [0.25, 0.15, 0.1]);
  assert.deepEqual(heatRates(rates, 120), [0.1]);
  assert.deepEqual(heatRates(rates, 240), [0.1]);
});

test('heatScale: small videos are enlarged for the detector, at most twice; normal ones are as before', () => {
  assert.equal(heatScale(640, 360), 2); assert.equal(heatScale(360, 640), 2); assert.equal(heatScale(320, 180), 2);
  assert.equal(heatScale(848, 480), 1280 / 848);
  for (const [w, h] of [[1920, 1080], [1280, 720], [1080, 1920], [720, 1280], [960, 540], [3840, 2160]]) assert.equal(heatScale(w, h), Math.min(1, 1280 / w), `${w}x${h}`);
});

test('giveHeat: the answer goes to the picture it was made for, the older finders of the other pictures stay as they were', () => {
  const frames = [0, 1, 2, 3, 4].map((t) => ({ t, candidates: [{ x: 10 * t, y: 5, score: 0.5 }] }));
  giveHeat(frames, [{ x: 400, y: 100, p: 0.6 }], 2, 2); // found in the 2x enlarged picture, belongs to two pictures before the newest
  assert.deepEqual(frames[2].candidates.map((q) => [q.x, q.y, +q.score.toFixed(2)]), [[200, 50, 0.9], [20, 5, 0.35]]);
  for (const i of [0, 1, 3, 4]) assert.deepEqual(frames[i].candidates, [{ x: 10 * i, y: 5, score: 0.5 }]);
  giveHeat(frames, [], 0, 1); // it looked and saw nothing: the older finders count less there
  assert.equal(+frames[4].candidates[0].score.toFixed(2), 0.35);
  giveHeat(frames.slice(0, 1), [{ x: 1, y: 1, p: 1 }], 3, 1); // the first pictures of a section: nobody to give it to, no error
});
