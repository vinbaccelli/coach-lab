// AI Analytics, both players: a second person with a racket on the far side (crossing, side by side, hiding). Numbers and pictures are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apartness, ratherSomebodyElse, type Picture } from '@/lib/analytics/players/clothes';
import { ballAtHand, swingShares, type Person } from '@/lib/analytics/players/findHitter';
import { company, moversIn, stillPicture } from '@/lib/analytics/players/standing';
import { followParts, readStrokes, voteWear } from '@/lib/analytics/players/readPlayers';
import { farStroke, reachAt } from '@/lib/analytics/players/strokeSide';
import { SOLE, standAt } from '@/lib/analytics/players/position';
import { bodyPx, farRect } from '@/lib/analytics/players/court';
import { planParts } from '@/lib/analytics/players/plan';
import { calibrateCourt, COURT_POINTS, type Calibration, type Pt, type Tap } from '@/lib/analytics/calibration/court';
import type { DetectPose } from '@/lib/analytics/players/follow';
import type { Kp, PoseSample } from '@/lib/analytics/shots';

const W = 240, H = 120;
type Box = [number, number, number, number, number]; // x, y, w, h, brightness
const pic = (t: number, boxes: Box[]): Picture => { const rgba = new Uint8ClampedArray(W * H * 4).fill(60); for (const [x, y, w, h, v] of boxes) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) for (let c = 0; c < 3; c++) rgba[4 * (j * W + i) + c] = v; return { t, x: 0, y: 0, scale: 1, w: W, h: H, rgba }; };
const man = (x: number): Box => [x - 7, 40, 14, 60, 200];
const person = (x: number, hand: number): Person => ({ x, y: 70, body: 60, hands: [{ x: hand, y: 62 }, { x: x + 5, y: 65 }] });

test('the racket’s movement belongs to the hand it goes on from, also when it swings towards the other one', () => {
  // The left one swings a racket to the right, in between both; the right one runs (the whole body moves a little).
  const at = (racket: number, run: number) => pic(0, [man(80), man(130 + run), [racket, 58, 10, 8, 240]]);
  const s = swingShares(at(10, -4), at(100, 0), at(200, 4), [person(80, 97), person(130, 136)]);
  assert.ok(s[0] > 2 * s[1], `${s}`);
  assert.deepEqual(swingShares(at(10, 0), at(100, 0), at(200, 0), []), []);
});

test('the ball at one hand says who hit and on which side; between two hands or far away it says nothing', () => {
  const two = [person(80, 62), person(130, 136)], ball = (x: number, y = 62, t = 1.01) => [{ t, x, y }];
  assert.deepEqual(ballAtHand(ball(55), 1, two), { who: 0, side: -1 });
  assert.deepEqual(ballAtHand(ball(150), 1, two), { who: 1, side: 1 });
  assert.equal(ballAtHand(ball(110), 1, two), null, 'between two');
  assert.equal(ballAtHand(ball(55, 62, 1.2), 1, two), null, 'another moment');
  assert.equal(ballAtHand(ball(220, 5), 1, two), null, 'far from everybody');
});

const A = [172, 13, -9, 45, 16, -12, 115, 30, -28], B = [190, 1, 0, 60, 6, -7, 132, 12, -12];
const near = (c: number[], d: number) => c.map((v, i) => v + (i % 3 ? d / 3 : d));

test('nearer to whom? Two white shirts are told apart by the comparison, not by a limit', () => {
  assert.ok(apartness(A, B) < 40);
  assert.equal(ratherSomebodyElse(near(B, 3), A, [B]), true);
  assert.equal(ratherSomebodyElse(near(A, 6), A, [B]), false);
  assert.equal(ratherSomebodyElse(near(A, 20), A, [near(A, 4)]), false, 'nobody can tell those two apart: the player’s');
});

test('who is the player: the one with most of the swinging over all hits, the ball at the hand before all else, nobody when it is even', () => {
  const hit = (a: number, b: number, ball?: 'a' | 'b') => ({ people: [{ clothes: near(A, a), swing: a, ball: ball === 'a' }, { clothes: near(B, b), swing: b, ball: ball === 'b' }] });
  const v = voteWear([hit(6, 1), hit(5, 2), hit(2, 3)])!;
  assert.ok(apartness(v.wear, A) < apartness(v.wear, B) && v.rivals.length === 1 && v.lead > 0.25);
  assert.deepEqual(v.mine, [true, true, true]);
  const b = voteWear([hit(6, 1), hit(5, 2, 'b'), hit(2, 3, 'b')])!;
  assert.ok(apartness(b.wear, B) < apartness(b.wear, A) && b.lead === Infinity);
  assert.ok(voteWear([hit(4, 4), hit(4, 4)])!.lead < 0.25, 'even: the caller shows nobody');
  assert.equal(voteWear([{ people: [{ clothes: A, swing: 5 }] }, { people: [] }]), null, 'never more than one: nothing to decide');
});

test('everybody who moves is found with their feet; somebody beside the player is noticed, a racket arm is not', () => {
  const still = stillPicture(Array.from({ length: 7 }, (_, i) => pic(i, [[(i * 31) % 200, 100, 14, 12, 90]])))!, view = { still, empty: still, people: [] };
  const m = moversIn(pic(9, [man(60), man(150)]), view, 60).sort((a, b) => a.x - b.x);
  assert.equal(m.length, 2); assert.ok(Math.abs(m[0].x - 60) < 8 && Math.abs(m[1].x - 150) < 8 && m.every((q) => Math.abs(q.feet - 100) < 5));
  assert.equal(company(pic(9, [man(100), man(134)]), view, { x: 100, y: 70 }, 60), true);
  assert.equal(company(pic(9, [man(100), [107, 58, 40, 4, 200]]), view, { x: 100, y: 70 }, 60), false);
});

const project = (x: number, y: number): Pt => { const d = 14 + y, f = 1380; return { x: 640 + (f * (x - 4.115)) / d, y: 300 + (f * 3.6) / d }; };
const cal: Calibration = calibrateCourt((['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service'] as const).map((name): Tap => ({ name, image: project(COURT_POINTS[name].x, COURT_POINTS[name].y) })))!;
type Rgb = [number, number, number];
type Man = { x: number; y: number; reach: number; shirt: Rgb };
const rect = farRect(cal, 1280, 720)!, RW = Math.round(rect.w), RH = Math.round(rect.h);
function body(m: Man, sole = 0): Kp[] {
  const f = project(m.x, m.y), h = bodyPx(cal, f)!, r = m.reach, k = (name: string, dx: number, up: number): Kp => ({ name, x: f.x + dx * h, y: f.y - (up + sole) * h, score: 0.9 });
  return [k('nose', 0, 0.93), k('left_shoulder', 0.1, 0.8), k('right_shoulder', -0.1, 0.8), k('left_wrist', r > 0 ? r : 0.08, 0.55), k('right_wrist', r < 0 ? r : -0.08, 0.55), k('left_hip', 0.07, 0.5), k('right_hip', -0.07, 0.5), k('left_knee', 0.08, 0.27), k('right_knee', -0.08, 0.27),
    k('left_ankle', 0.09, 0.04), k('right_ankle', -0.09, 0.04), k('left_heel', 0.09, 0.02), k('right_heel', -0.09, 0.02), k('left_foot_index', 0.1, 0), k('right_foot_index', -0.1, 0)];
}
function paint(t: number, men: Man[]): Picture {
  const rgba = new Uint8ClampedArray(RW * RH * 4); for (let i = 0; i < RW * RH; i++) { rgba[4 * i] = 40; rgba[4 * i + 1] = 100; rgba[4 * i + 2] = 160 + ((i * 7 + Math.round(t * 30)) % 5); rgba[4 * i + 3] = 255; }
  const fill = (x0: number, y0: number, x1: number, y1: number, c: Rgb) => { for (let y = Math.max(0, Math.round(y0 - rect.y)); y < Math.min(RH, y1 - rect.y); y++) for (let x = Math.max(0, Math.round(x0 - rect.x)); x < Math.min(RW, x1 - rect.x); x++) for (let q = 0; q < 3; q++) rgba[4 * (y * RW + x) + q] = c[q]; };
  for (const m of [...men].sort((a, b) => b.y - a.y)) { const f = project(m.x, m.y), b = bodyPx(cal, f)!; fill(f.x - 0.13 * b, f.y - 0.95 * b, f.x + 0.13 * b, f.y - 0.5 * b, m.shirt); fill(f.x - 0.13 * b, f.y - 0.5 * b, f.x + 0.13 * b, f.y - 0.27 * b, [25, 25, 25]); fill(f.x - 0.13 * b, f.y - 0.27 * b, f.x + 0.13 * b, f.y, [200, 150, 120]); if (m.reach) fill(f.x + (m.reach > 0 ? m.reach - 0.25 : m.reach) * b, f.y - 0.65 * b, f.x + (m.reach > 0 ? m.reach : m.reach + 0.25) * b, f.y - 0.5 * b, [250, 220, 90]); }
  return { t, x: rect.x, y: rect.y, scale: 1, w: RW, h: RH, rgba };
}
const HITS = [2, 5, 8, 11], WHITE: Rgb = [230, 230, 230], BLUE: Rgb = [30, 60, 150];
const swing = (t: number, at: readonly number[]) => at.reduce((s, h) => s || (Math.abs(t - h) < 0.2 ? -0.7 + 4 * (t - h) || 0.01 : 0), 0);
const player = (t: number): Man => ({ x: 4 + 1.5 * Math.sin(0.9 * t), y: 25, reach: swing(t, HITS), shirt: WHITE });
/** Walks through the player again and again, and swings a racket of their own at other moments. */
const other = (t: number): Man => ({ x: 4 - 4 * Math.sin(0.55 * t + 0.4), y: 24.3, reach: swing(t, [3.4, 6.6, 9.4]), shirt: BLUE });

test('two people with rackets who cross: the player keeps their skeleton, the other one never gets it', async () => {
  const men = (t: number) => [player(t), other(t)], times = (a: number, b: number) => Array.from({ length: Math.round((b - a) * 30) + 1 }, (_, i) => a + i / 30), x = (k: readonly Kp[]) => (k.find((q) => q.name === 'left_hip')!.x + k.find((q) => q.name === 'right_hip')!.x) / 2;
  const detect: DetectPose = async (p, box) => { const near = men(p.t).map((m) => { const f = project(m.x, m.y), b = bodyPx(cal, f)!; return { m, d: Math.hypot(f.x - box.cx, f.y - 0.5 * b - box.cy) / b }; }).filter((q) => q.d < 0.45).sort((a, b) => a.d - b.d); return near.length ? body(near[0].m) : null; };
  const r = await followParts({ cal, parts: planParts(HITS, 0, 13), near: [], detect, read: async (p) => times(Math.max(0, p.start), p.end).map((t) => paint(t, men(t))), still: async (ts) => ts.map((t) => paint(t, men(t))) });
  const all = r.done.flatMap((d) => d.poses), seen = all.filter((p) => p.kps), own = seen.filter((p) => Math.abs(x(p.kps!) - project(player(p.t).x, 25).x) < 4);
  const wrong = seen.filter((p) => !own.includes(p) && Math.abs(x(p.kps!) - project(other(p.t).x, 24.3).x) < 4);
  assert.equal(wrong.length, 0, wrong.map((p) => p.t.toFixed(2)).join(' '));
  assert.ok(own.length > 0.6 * all.length, `${own.length} of ${all.length}`);
  assert.ok(HITS.filter((h) => own.some((p) => Math.abs(p.t - h) < 0.05)).length >= 3);
});

const still = (f: (t: number) => Kp[]): PoseSample[] => Array.from({ length: 31 }, (_, i) => ({ t: 0.5 + i / 30, kps: f(0.5 + i / 30) }));

test('the ball is a second witness for the side: alone it is enough, against the racket nothing is said', () => {
  const p = still(() => body({ ...player(0), x: 4, reach: 0 })), side = (l: number, r: number) => ({ left: l, right: r, above: 0 });
  assert.equal(farStroke(reachAt(p, 1, null, 1, null, -1), 'right'), 'forehand');
  assert.equal(farStroke(reachAt(p, 1, null, 1, side(2, 0.1), -1), 'right'), 'forehand');
  assert.equal(farStroke(reachAt(p, 1, null, 1, side(0.1, 2), -1), 'right'), 'unknown');
  const s = readStrokes([{ t: 1, poses: p, follow: { mover: null, clothes: null, racket: 0, ballSide: 1 } }, { t: 1, poses: p, follow: { mover: null, clothes: null, racket: 0 } }], null);
  assert.deepEqual(s.map((q) => [q.theirs, q.kind]), [[true, 'backhand'], [false, 'unknown']], 'the ball at the hand is a hit, however small the swing');
});

test('feet: the floor is below the skeleton’s foot points; exact feet need no correction', () => {
  const real = still(() => body({ ...player(0), x: 6, reach: 0 }, SOLE));
  assert.ok(standAt(cal, real, 1, 'far')!.court.y > 25.3, 'too far back without it');
  assert.ok(Math.abs(standAt(cal, real, 1, 'far', 1, SOLE)!.court.y - 25) < 0.06);
});
