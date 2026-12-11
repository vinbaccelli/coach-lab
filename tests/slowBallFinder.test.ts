// AI Analytics C3: the slow-ball finder (lib/analytics/ball/motionDetect.ts BackgroundBallFinder). Synthetic frames: a
// textured court, a ball drifting 0.3 px per frame (the hovering ball measured in a real slow-motion clip), a ball lying
// still on the court, and a player (big grey blob) walking across.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackgroundBallFinder, detectMovingBalls, mergeCandidates } from '@/lib/analytics/ball/motionDetect';

const W = 320, H = 180;
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff); }; }

function frame(i: number, ballX: number, ballY: number, seed = 1): Uint8ClampedArray {
  const r = rng(seed * 7919 + i);
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    // Blue hard court with a little texture and sensor noise, a white line.
    const tex = ((x * 13 + y * 7) % 11) - 5;
    const line = Math.abs(y - 120) < 1 ? 150 : 0;
    px[k] = 40 + tex + line + 6 * r(); px[k + 1] = 80 + tex + line + 6 * r(); px[k + 2] = 140 + tex + line + 6 * r(); px[k + 3] = 255;
  }
  const disc = (cx: number, cy: number, rad: number, c: [number, number, number]) => {
    for (let y = Math.floor(cy - rad - 1); y <= cy + rad + 1; y++) for (let x = Math.floor(cx - rad - 1); x <= cx + rad + 1; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const cover = Math.max(0, Math.min(1, rad + 0.5 - Math.hypot(x - cx, y - cy))); // anti-aliased edge
      const k = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) px[k + ch] = px[k + ch] * (1 - cover) + c[ch] * cover;
    }
  };
  disc(250, 150, 2.5, [215, 235, 70]); // a ball lying still on the court
  disc(40 + i * 1.5, 90, 18, [120, 110, 100]); // the player walking
  disc(ballX, ballY, 2.5, [220, 240, 60]); // the hovering ball
  return px;
}

test('slow ball: drifting 0.3 px per frame, the frame difference misses it and the background finder finds it', () => {
  const finder = new BackgroundBallFinder(W, H);
  const frames: Uint8ClampedArray[] = [];
  let diffHits = 0, bgHits = 0, bgFalse = 0, n = 0;
  for (let i = 0; i < 90; i++) {
    const bx = 150 + 0.3 * i, by = 60 + 0.1 * i;
    const cur = frame(i, bx, by);
    const bg = finder.step(cur);
    frames.push(cur);
    if (i < 20) continue; // the background is forming
    n++;
    const lag = 3;
    const d = detectMovingBalls(cur, frames[i - lag], frames[i - 2 * lag], W, H);
    if (d.candidates.some((c) => Math.hypot(c.x - bx, c.y - by) < 3)) diffHits++;
    if (bg.candidates.some((c) => Math.hypot(c.x - bx, c.y - by) < 3)) bgHits++;
    // Anything found far from the moving ball is a false find (the still ball, the player, the line).
    bgFalse += bg.candidates.filter((c) => Math.hypot(c.x - bx, c.y - by) >= 3).length;
  }
  console.log(`[slow ball] frames ${n}: frame difference found it in ${diffHits}, background finder in ${bgHits}, false finds ${bgFalse}`);
  assert.ok(diffHits <= n * 0.1, `the frame difference should miss a 0.3 px/frame ball (found ${diffHits}/${n})`);
  assert.ok(bgHits >= n * 0.8, `the background finder should find it (found ${bgHits}/${n})`);
  assert.ok(bgFalse <= n * 0.1, `false finds ${bgFalse}`);
});

test('slow ball: a ball lying still from the first frame is never found', () => {
  const finder = new BackgroundBallFinder(W, H);
  let found = 0;
  for (let i = 0; i < 60; i++) {
    const r = finder.step(frame(i, -50, -50)); // no moving ball at all
    found += r.candidates.filter((c) => Math.hypot(c.x - 250, c.y - 150) < 4).length;
  }
  assert.equal(found, 0);
});

test('slow ball: a camera move resets the background instead of flooding candidates', () => {
  const finder = new BackgroundBallFinder(W, H);
  for (let i = 0; i < 20; i++) finder.step(frame(i, 100, 50));
  const moved = frame(20, 100, 50, 99).map((v, k) => (k % 4 === 3 ? v : 255 - v)) as Uint8ClampedArray;
  const r = finder.step(moved);
  assert.equal(r.cameraMoved, true);
  assert.equal(r.candidates.length, 0);
});

test('merge: the extra finder only adds candidates where the first has none nearby', () => {
  const a = [{ x: 10, y: 10, score: 0.9, area: 9 }];
  const b = [{ x: 11, y: 10, score: 0.95, area: 9 }, { x: 100, y: 50, score: 0.6, area: 9 }];
  const m = mergeCandidates(a, b, 4);
  assert.equal(m.length, 2);
  assert.ok(m.some((c) => c.x === 10) && m.some((c) => c.x === 100));
});
