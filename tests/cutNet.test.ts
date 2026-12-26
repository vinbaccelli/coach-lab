// Our own player + racket cut-out network in the browser code (lib/stroMotionDraft/cutNet.ts): same scores as the trained PyTorch
// model (cut_export.py writes the weights and this fixture), the right square, and loose racket pieces kept only near the player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import { CutNet, agreement, cutSquare, f16, keepPlayer } from '@/lib/stroMotionDraft/cutNet';
import { CUT_NET_MODEL } from '@/lib/stroMotionDraft/cutNetWeights';
import { cutNetEnabled } from '@/lib/stroMotionDraft/cutNetSwitch';

test('cut-out network: TensorFlow.js = PyTorch on the parity fixture (within 0.05 of scores up to 16)', async () => {
  await tf.setBackend('cpu');
  const fx = JSON.parse(readFileSync('tests/fixtures/cutNetParity.json', 'utf8')), P = Buffer.from(fx.bgr, 'base64'), N = fx.size * fx.size, x = new Float32Array(N * 9);
  for (let f = 0; f < 3; f++) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) x[i * 9 + f * 3 + c] = P[(f * N + i) * 3 + c] / 127.5 - 1;
  const net = new CutNet(tf, CUT_NET_MODEL), z = await net.logits(tf.tensor4d(x, [1, fx.size, fx.size, 9])).data();
  net.dispose();
  assert.equal(z.length, fx.logits.length);
  let worst = 0; for (let i = 0; i < z.length; i++) worst = Math.max(worst, Math.abs(z[i] - fx.logits[i]));
  assert.ok(worst < 0.05, `largest difference ${worst}`);
});

test('f16: one, minus two, a half, the smallest step, zero', () => {
  const b = Buffer.from(new Uint16Array([0x3c00, 0xc000, 0x3800, 0x0001, 0]).buffer).toString('base64');
  assert.deepEqual([...f16(b)], [1, -2, 0.5, 2 ** -24, 0]);
});

test('cutSquare: 1.6 x the longer side, a little higher than the middle; unsure joints do not count; too few give null', () => {
  const k = [[10, 0], [30, 0], [20, 50], [10, 100], [30, 100]].map(([x, y]) => ({ x, y, score: 0.9 }));
  const q = cutSquare([...k, { x: 900, y: 900, score: 0.1 }])!;
  assert.deepEqual([q.size, q.height, q.x, +q.y.toFixed(6)], [160, 100, -60, -36.4]);
  assert.equal(cutSquare(k.slice(1)), null);
});

const draw = (w: number, h: number, boxes: number[][]) => { const a = new Uint8Array(w * h); for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) a.fill(1, y * w + x0, y * w + x1); return a; };
const at = (a: Uint8Array, w: number, x: number, y: number) => a[y * w + x];

test('keepPlayer: a loose racket near the player stays, also through another piece; someone far away and specks go', () => {
  const w = 100, a = draw(w, 60, [[10, 10, 30, 50], [34, 20, 42, 26], [46, 20, 52, 26], [80, 10, 90, 40], [33, 45, 34, 46]]), r = keepPlayer(a, w, 60, 6);
  assert.deepEqual([at(r, w, 15, 15), at(r, w, 36, 22), at(r, w, 48, 22), at(r, w, 85, 20), at(r, w, 33, 45)], [1, 1, 1, 0, 0]);
});

test('keepPlayer: an empty picture stays empty', () => { assert.equal(keepPlayer(new Uint8Array(100), 10, 10, 3).some(Boolean), false); });

test('the switch is off without a browser, and only the exact value turns it on', () => {
  assert.equal(cutNetEnabled(), false);
  const g = globalThis as unknown as Record<string, unknown>, old = g.window, set = (v: string | null) => { g.window = { localStorage: { getItem: () => v } }; };
  try { set(null); assert.equal(cutNetEnabled(), false); set('0'); assert.equal(cutNetEnabled(), false); set('1'); assert.equal(cutNetEnabled(), true); } finally { if (old === undefined) delete g.window; else g.window = old; }
});

test('agreement: shared over joint; two empty masks agree on nothing', () => {
  assert.equal(agreement([255, 255, 0, 0], [255, 128, 200, 0]), 2 / 3);
  assert.equal(agreement([0, 0], [0, 0]), 0);
});
