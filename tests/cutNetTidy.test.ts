// Geometry after our own cut-out network (lib/stroMotionDraft/cutNetTidy.ts): what goes, what is filled, what is tied, and what stays as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropSpecks, fillHoles, tidyPlayer, tieRacket } from '@/lib/stroMotionDraft/cutNetTidy';

const W = 200, H = 160, TALL = 120;
const paint = (a: Uint8Array, v: number, ...boxes: number[][]) => { for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) a.fill(v, y * W + x0, y * W + x1); return a; };
const player = () => paint(new Uint8Array(W * H), 1, [60, 20, 100, 140]);
/** court orange everywhere, the player's box dark blue */
const picture = (...court: number[][]) => {
  const c = new Uint8ClampedArray(W * H * 4), dark = paint(player(), 0, ...court);
  for (let p = 0; p < W * H; p++) c.set(dark[p] ? [20, 25, 60, 255] : [190, 90, 50, 255], p * 4);
  return c;
};
const at = (a: Uint8Array, x: number, y: number) => a[y * W + x];

test('dropSpecks: a ball beside the player goes, a racket head and the player stay', () => {
  const a = paint(player(), 1, [110, 30, 114, 34], [110, 60, 130, 80]), r = dropSpecks(a, W, H, TALL);
  assert.deepEqual([at(r, 111, 31), at(r, 120, 70), at(r, 80, 80)], [0, 1, 1]);
  assert.equal(at(a, 111, 31), 1, 'the given mask is not changed');
});

test('fillHoles: a hole in a dark shirt is filled, court seen through the arm stays open, a bay at the edge stays', () => {
  const holes = [[75, 40, 85, 50], [65, 90, 75, 100], [95, 60, 100, 70]], a = paint(player(), 0, ...holes), r = fillHoles(a, W, H, picture(holes[1], holes[2]), TALL);
  assert.deepEqual([at(r, 80, 45), at(r, 70, 95), at(r, 97, 65)], [1, 0, 0]);
});

test('fillHoles: a hole bigger than a shirt panel stays open', () => {
  const a = paint(player(), 0, [65, 40, 95, 60]);
  assert.equal(at(fillHoles(a, W, H, picture(), TALL), 80, 50), 0);
});

test('tieRacket: a loose head near the hand gets a thin bridge; far or small pieces get none', () => {
  const a = paint(player(), 1, [106, 30, 126, 50], [106, 80, 109, 83], [130, 110, 150, 130]), r = tieRacket(a, W, H, TALL);
  assert.equal(Array.from({ length: 6 }, (_, i) => [...Array(20).keys()].some((y) => at(r, 100 + i, 30 + y))).every(Boolean), true);
  assert.ok([...Array(20).keys()].filter((y) => at(r, 103, 30 + y)).length <= 3, 'thin');
  assert.equal([...Array(9).keys()].some((y) => at(r, 103, 77 + y)), false);
  assert.equal([...Array(20).keys()].some((y) => at(r, 115, 110 + y)), false);
});

test('tidyPlayer: a clean mask and an empty one come back as they were', () => {
  assert.deepEqual(tidyPlayer(player(), W, H, picture(), TALL), player());
  assert.equal(tidyPlayer(new Uint8Array(W * H), W, H, picture(), TALL).some(Boolean), false);
});
