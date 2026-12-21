// Our own far-ball model in TypeScript (lib/analytics/ball/farBall.ts) gives the same probabilities as the trained PyTorch model
// (ml/ball/far_export.py writes the weights and this fixture).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { farBallLogit, FAR_PATCH } from '@/lib/analytics/ball/farBall';

test('far-ball model: TypeScript = PyTorch on the parity fixture (within 1e-4)', () => {
  const fx = JSON.parse(readFileSync('tests/fixtures/farBallParity.json', 'utf8'));
  const P = Buffer.from(fx.patches, 'base64'); // n x 3 frames x 20 x 20 x RGB, uint8
  const N = FAR_PATCH * FAR_PATCH, per = 3 * N * 3;
  fx.p.forEach((expected: number, k: number) => {
    const x = new Float32Array(9 * N);
    for (let f = 0; f < 3; f++) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) x[(f * 3 + c) * N + i] = P[k * per + (f * N + i) * 3 + c] / 255;
    const p = 1 / (1 + Math.exp(-farBallLogit(x)));
    assert.ok(Math.abs(p - expected) < 1e-4, `patch ${k}: ${p} vs ${expected}`);
  });
});

import { ClutterCells } from '@/lib/analytics/ball/farBall';

test('clutter cells: a speck that keeps firing in one place is clutter; a ball passing through is not', () => {
  const cc = new ClutterCells();
  for (let i = 0; i < 40; i++) cc.add([{ x: 500, y: 300 }, { x: 100 + i * 25, y: 200 }]); // a logo flickering + a moving ball
  assert.equal(cc.isClutter({ x: 505, y: 310 }), true, 'the same 32 px cell every picture');
  assert.equal(cc.isClutter({ x: 100 + 41 * 25, y: 200 }), false, 'where the ball goes next was never busy');
  assert.equal(cc.isClutter({ x: 100 + 20 * 25, y: 200 }), false, 'where the ball was once: 1 picture in 40');
  const fresh = new ClutterCells();
  for (let i = 0; i < 5; i++) fresh.add([{ x: 500, y: 300 }]);
  assert.equal(fresh.isClutter({ x: 500, y: 300 }), false, 'nothing is called clutter before 10 pictures');
});
