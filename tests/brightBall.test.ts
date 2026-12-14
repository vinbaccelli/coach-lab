import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrightBallFinder } from '@/lib/analytics/ball/brightBlob';

const W = 320, H = 200;
/** A dark blue-grey frame with light noise. */
function frame(seed: number): Uint8ClampedArray {
  const f = new Uint8ClampedArray(W * H * 4);
  let s = seed * 9301 + 49297;
  for (let p = 0; p < W * H; p++) { s = (s * 9301 + 49297) % 233280; const n = (s / 233280) * 30; f[p * 4] = 70 + n; f[p * 4 + 1] = 80 + n; f[p * 4 + 2] = 120 + n; f[p * 4 + 3] = 255; }
  return f;
}
function disc(f: Uint8ClampedArray, cx: number, cy: number, r: number, v = 255): void {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
    if (x < 0 || y < 0 || x >= W || y >= H || Math.hypot(x - cx, y - cy) > r) continue;
    const i = (y * W + x) * 4; f[i] = f[i + 1] = f[i + 2] = v;
  }
}
function rect(f: Uint8ClampedArray, x0: number, y0: number, w: number, h: number, v = 255): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * W + x) * 4; f[i] = f[i + 1] = f[i + 2] = v; }
}

test('bright ball finder: finds a small white ball that moves slowly; drops static glints, lines and big white areas', () => {
  const finder = new BrightBallFinder(W, H);
  let last: ReturnType<BrightBallFinder['step']> = { candidates: [] };
  let early: ReturnType<BrightBallFinder['step']> = { candidates: [] };
  for (let i = 0; i < 40; i++) {
    const f = frame(i);
    disc(f, 60 + i * 1.5, 100 + i * 0.5, 3.2);            // the ball: 1.5 px per frame
    disc(f, 250, 40, 3.2);                                 // a static glint of the same size (a net knot, a sign)
    rect(f, 20, 170, 200, 3);                              // a white line: long and thin
    rect(f, 230, 120, 60, 60);                             // a big white area (a shirt, the sky)
    last = finder.step(f);
    if (i === 3) early = last;
  }
  const ballAt = { x: 60 + 39 * 1.5, y: 100 + 39 * 0.5 };
  assert.ok(last.candidates.some((c) => Math.hypot(c.x - ballAt.x, c.y - ballAt.y) < 2), 'the moving ball is a candidate');
  assert.ok(!last.candidates.some((c) => Math.hypot(c.x - 250, c.y - 40) < 4), 'the static glint is dropped after it stayed in place');
  assert.ok(early.candidates.some((c) => Math.hypot(c.x - 250, c.y - 40) < 4), '...but it was a candidate at the start (a ball could be there too)');
  assert.ok(!last.candidates.some((c) => c.y > 165 && c.y < 176), 'a long thin white line is never a ball');
  assert.ok(!last.candidates.some((c) => c.x > 225 && c.y > 115), 'a big white area is never a ball');
});

test('bright ball finder: a ball-sized blob with no darker surround (a bright patch) is not a candidate', () => {
  const finder = new BrightBallFinder(W, H);
  const f = frame(1);
  rect(f, 100, 60, 60, 60, 240);       // a large light area
  disc(f, 130, 90, 3.2, 255);          // a "ball" inside it: no darker ring
  const c = finder.step(f).candidates;
  assert.ok(!c.some((q) => Math.hypot(q.x - 130, q.y - 90) < 4));
});
