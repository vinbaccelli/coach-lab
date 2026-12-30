import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_PLATE_MOTION, addRacketToMask, closestPlate, measurePlateMotion, medianPlate, racketFromCourt, steadyHeight, type Pixels } from '../lib/stroMotionDraft/courtRacket';
import { courtRacketEnabled } from '../lib/stroMotionDraft/courtRacketSwitch';

// A drawn scene: blue court with a white line, a player (torso, arm) and a racket (dark ring with a see-through middle, and a handle).
const W = 260, H = 260;
type Paint = (x: number, y: number) => [number, number, number] | null;
const court = (x: number, y: number): [number, number, number] => (Math.abs(y - 190) < 2 ? [235, 235, 235] : [70 + ((x * 7 + y * 13) % 5), 130, 170]);
const scene = (paint: Paint[]): Pixels => {
  const data = new Uint8ClampedArray(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let c: [number, number, number] = court(x, y); for (const p of paint) c = p(x, y) ?? c; data.set(c, (y * W + x) * 3); }
  return { width: W, height: H, ch: 3, data };
};
const torso: Paint = (x, y) => (x >= 95 && x < 125 && y >= 50 && y < 220 ? [30, 60, 30] : null);
const arm: Paint = (x, y) => (x >= 125 && x < 160 && y >= 88 && y < 98 ? [170, 120, 90] : null);
const inHead = (x: number, y: number) => ((x - 205) / 20) ** 2 + ((y - 92) / 15) ** 2 <= 1;
const ring: Paint = (x, y) => (inHead(x, y) && ((x - 205) / 17) ** 2 + ((y - 92) / 12) ** 2 > 1 ? [15, 15, 20] : null);
const handle: Paint = (x, y) => (x >= 158 && x < 187 && y >= 90 && y < 95 ? [15, 15, 20] : null);
const ball: Paint = (x, y) => ((x - 170) ** 2 + (y - 130) ** 2 <= 16 ? [210, 240, 60] : null);
const person = () => { const m = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (torso(x, y) || arm(x, y)) m[y * W + x] = 1; return m; };
const kps = () => { const k = Array.from({ length: 17 }, () => ({ x: 110, y: 120, score: 0.9 })); k[7] = { x: 130, y: 93, score: 0.9 }; k[9] = { x: 156, y: 93, score: 0.9 }; k[8].score = k[10].score = 0; k[15] = { x: 100, y: 218, score: 0.9 }; k[16] = { x: 120, y: 218, score: 0.9 }; return k; };
const share = (m: Uint8Array | null, inside: (x: number, y: number) => boolean) => { let a = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) { n++; a += m ? m[y * W + x] : 0; } return a / n; };

test('the switch is off by default', () => {
  assert.equal(courtRacketEnabled(), false);
  const g = globalThis as unknown as { window?: unknown };
  g.window = { localStorage: { getItem: () => null } };
  try { assert.equal(courtRacketEnabled(), false); (g.window as Record<string, unknown>).__stroCourtRacket = true; assert.equal(courtRacketEnabled(), true); } finally { delete g.window; }
});

test('the median of several pictures removes a player who moves', () => {
  const at = (dx: number): Paint => (x, y) => torso(x - dx, y);
  const plate = medianPlate([-90, -50, 0, 50, 100].map((dx) => scene([at(dx)])));
  assert.deepEqual(plate?.data, scene([]).data);
});

test('frame, strings and handle are all found; the ball and the empty court are not', () => {
  const m = racketFromCourt(scene([torso, arm, ring, handle, ball]), scene([]), person(), kps(), 170);
  assert.ok(m);
  assert.ok(share(m, (x, y) => ring(x, y) !== null) > 0.95, 'frame');
  assert.ok(share(m, (x, y) => inHead(x, y) && ring(x, y) === null) > 0.98, 'strings');
  assert.ok(share(m, (x, y) => handle(x, y) !== null) > 0.9, 'handle');
  assert.equal(share(m, (x, y) => ball(x, y) !== null), 0, 'ball');
  assert.ok(share(m, (x, y) => x > 232 || y > 150) === 0, 'court');
});

test('no racket, no hand, or a wrong size: nothing is added', () => {
  assert.equal(share(racketFromCourt(scene([torso, arm]), scene([]), person(), kps(), 170), (x) => x > 165), 0);
  assert.equal(racketFromCourt(scene([ring]), scene([]), person(), kps().map((k) => ({ ...k, score: 0 })), 170), null);
  assert.equal(racketFromCourt(scene([ring]), { width: 2, height: 2, ch: 3, data: new Uint8ClampedArray(12) }, person(), kps(), 170), null);
});

test('a player who stood still in the plate leaves no ghost', () => {
  const ghost: Paint = (x, y) => (x >= 175 && x < 200 && y >= 100 && y < 170 ? [30, 60, 30] : null);
  assert.ok(share(racketFromCourt(scene([torso, arm]), scene([ghost]), person(), kps(), 170), (x, y) => ghost(x, y) !== null) < 0.02);
});

test('a moving camera is refused, a still one is accepted', () => {
  const noise = (s: number): Paint => (x, y) => { const v = ((Math.floor((x + s) / 9) * 71 + Math.floor((y + s) / 9) * 37) % 11) * 20; return [v, v, v]; };
  const moving = [0, 12, 25, 39, 54].map((s) => scene([noise(s)])), still = [0, 0, 0, 0, 0].map((s) => scene([noise(s), torso]));
  assert.ok(measurePlateMotion(moving, medianPlate(moving) as Pixels) > MAX_PLATE_MOTION);
  assert.ok(measurePlateMotion(still, medianPlate(still) as Pixels) < MAX_PLATE_MOTION);
});

test('adding the racket never lowers a pixel and lands in the right place at another scale', () => {
  const mask = { width: 40, height: 40, data: new Uint8ClampedArray(1600).fill(90) }, r = new Uint8Array(100); for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) r[y * 10 + x] = 1;
  const out = addRacketToMask(mask, r, 10, 10, { x: 10, y: 10 }, 2);
  assert.ok(out.data.every((v) => v >= 90));
  assert.equal(out.data[20 * 40 + 20], 255); assert.equal(out.data[5 * 40 + 5], 90);
  assert.equal(mask.data[20 * 40 + 20], 90, 'the input mask is not touched');
});

test('a crouch does not shrink the search, a wrong pose cannot blow it up', () => {
  assert.equal(steadyHeight(150, [180, 182, 181, 150]), 182);
  assert.equal(steadyHeight(100, [400, 400]), 140);
  assert.equal(steadyHeight(100, []), 100);
});

test('the pass runs only behind the switch', () => {
  const hook = readFileSync(new URL('../hooks/useStroMotion.ts', import.meta.url), 'utf8');
  assert.match(hook, /courtRacketEnabled\(\) && built\.length/);
  assert.doesNotMatch(hook, /from '@\/lib\/stroMotionDraft\/courtRacket(Pass)?'/);
});

test('several plates: a ghost that is in only one of them disappears', () => {
  const ghost: Paint = (x, y) => (x >= 175 && x < 200 && y >= 100 && y < 170 ? [30, 60, 30] : null), img = scene([torso, arm]);
  const plate = closestPlate(img, [scene([ghost]), scene([])], 170);
  const at = (135 * W + 188) * 3;
  assert.deepEqual([...plate.data.slice(at, at + 3)], [...scene([]).data.slice(at, at + 3)]);
  assert.equal(closestPlate(img, [plate], 170), plate);
});
