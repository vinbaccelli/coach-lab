// AI Analytics, both players: a line judge who stands still beside the player, and hits nobody hit (KNOWN_ISSUES 135). Everything here is made up: no clip, no person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrateCourt, COURT_POINTS, type Calibration, type Pt, type Tap } from '@/lib/analytics/calibration/court';
import { bodyPx, farRect } from '@/lib/analytics/players/court';
import { clothesOf, partsDiff, type Picture } from '@/lib/analytics/players/clothes';
import { followFarPlayer, isFarPlayer, sameParts, type DetectPose } from '@/lib/analytics/players/follow';
import { findStanding, moversNear, stillPicture, withoutStanding } from '@/lib/analytics/players/standing';
import { facingCamera, farStroke, reachAt, swingAt } from '@/lib/analytics/players/strokeSide';
import { followParts, readStrokes, wornByMost } from '@/lib/analytics/players/readPlayers';
import { planParts } from '@/lib/analytics/players/plan';
import { alike, planesToRgba } from '@/lib/analytics/players/framePixels';
import { besideBody } from '@/lib/analytics/players/findHitter';
import { twoPlayers } from '@/lib/analytics/players/match';
import type { Kp, PoseSample } from '@/lib/analytics/shots';

const VW = 1280, VH = 720;
const project = (x: number, y: number): Pt => { const d = 14 + y, f = 1380; return { x: 640 + (f * (x - 4.115)) / d, y: 300 + (f * 3.6) / d }; };
const cal: Calibration = calibrateCourt((['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service'] as const).map((name): Tap => ({ name, image: project(COURT_POINTS[name].x, COURT_POINTS[name].y) })))!;
type Rgb = [number, number, number];
type Man = { x: number; y: number; reach?: number; shirt: Rgb; shorts: Rgb; legs: Rgb };
const DARK: Rgb = [30, 32, 40], SKIN: Rgb = [200, 150, 120], BLUE: Rgb = [45, 95, 190], CREAM: Rgb = [225, 225, 218];
const JUDGE: Man = { x: 5.2, y: 27, shirt: BLUE, shorts: CREAM, legs: CREAM };
const rect = farRect(cal, VW, VH)!, W = Math.round(rect.w), H = Math.round(rect.h);

function body(m: Man): Kp[] {
  const f = project(m.x, m.y), h = bodyPx(cal, f)!, k = (name: string, dx: number, up: number): Kp => ({ name, x: f.x + dx * h, y: f.y - up * h, score: 0.9 }), r = m.reach ?? 0;
  return [k('nose', 0, 0.93), k('left_shoulder', 0.1, 0.8), k('right_shoulder', -0.1, 0.8), k('left_wrist', r > 0 ? r : 0.08, 0.55), k('right_wrist', r < 0 ? r : r > 0 ? r - 0.04 : -0.08, 0.55), k('left_hip', 0.07, 0.5), k('right_hip', -0.07, 0.5),
    k('left_knee', 0.08, 0.27), k('right_knee', -0.08, 0.27), k('left_ankle', 0.09, 0.04), k('right_ankle', -0.09, 0.04), k('left_heel', 0.09, 0.02), k('right_heel', -0.09, 0.02), k('left_foot_index', 0.1, 0), k('right_foot_index', -0.1, 0)];
}
/** Wall, floor and people (the first is furthest back), with the picture's own noise. */
function paint(t: number, men: Man[]): Picture {
  const rgba = new Uint8ClampedArray(W * H * 4), wall = project(4, 30).y - rect.y;
  let seed = Math.round(t * 1000) + 7;
  for (let i = 0; i < W * H; i++) { seed = (seed * 16807) % 2147483647; const n = (seed % 7) - 3, c = i / W < wall ? [25, 60, 60] : [60, 130, 80]; for (let q = 0; q < 3; q++) rgba[4 * i + q] = c[q] + n; rgba[4 * i + 3] = 255; }
  const fill = (x0: number, y0: number, x1: number, y1: number, c: Rgb) => { for (let y = Math.max(0, Math.round(y0 - rect.y)); y < Math.min(H, y1 - rect.y); y++) for (let x = Math.max(0, Math.round(x0 - rect.x)); x < Math.min(W, x1 - rect.x); x++) for (let q = 0; q < 3; q++) rgba[4 * (y * W + x) + q] = c[q]; };
  for (const m of men) {
    const f = project(m.x, m.y), b = bodyPx(cal, f)!;
    fill(f.x - 0.06 * b, f.y - 0.98 * b, f.x + 0.06 * b, f.y - 0.85 * b, SKIN); fill(f.x - 0.13 * b, f.y - 0.85 * b, f.x + 0.13 * b, f.y - 0.5 * b, m.shirt); fill(f.x - 0.13 * b, f.y - 0.5 * b, f.x + 0.13 * b, f.y - 0.27 * b, m.shorts); fill(f.x - 0.13 * b, f.y - 0.27 * b, f.x + 0.13 * b, f.y, m.legs);
    if (m.reach) fill(f.x + Math.min(0, m.reach) * b, f.y - 0.6 * b, f.x + Math.max(0, m.reach) * b, f.y - 0.5 * b, SKIN);
  }
  return { t, x: rect.x, y: rect.y, scale: 1, w: W, h: H, rgba };
}
/** A pretend engine that jumps to `judge` whenever the picture still shows them in the square, as the real one did; else to the nearest it can see. */
const jumpy = (men: (t: number) => Man[], judge: Man | null): DetectPose => async (pic, box) => {
  const seen = (m: Man) => { const f = project(m.x, m.y), b = bodyPx(cal, f)!; let n = 0; for (const [dx, up] of [[-0.08, 0.75], [0.08, 0.75], [-0.08, 0.6], [0.08, 0.6], [0, 0.4]]) { const i = 4 * (Math.round(f.y - up * b - rect.y) * W + Math.round(f.x + dx * b - rect.x)), c = up > 0.5 ? m.shirt : m.shorts; if (c.every((v, q) => Math.abs(pic.rgba[i + q] - v) < 30)) n++; } return n >= 3; };
  const near = men(pic.t < 0 ? 0 : pic.t).map((m) => { const f = project(m.x, m.y), b = bodyPx(cal, f)!; return { m, d: Math.hypot(f.x - box.cx, f.y - 0.5 * b - box.cy) / b }; }).filter((q) => q.d < 0.8 && seen(q.m)).sort((a, b) => a.d - b.d);
  const j = judge && near.find((q) => q.m === judge);
  return j ? body(judge) : near.length && near[0].d < 0.45 ? body(near[0].m) : null;
};
const times = (a: number, b: number, hz = 30) => Array.from({ length: Math.round((b - a) * hz) + 1 }, (_, i) => a + i / hz);
const hipX = (k: readonly Kp[]) => (k.find((q) => q.name === 'left_hip')!.x + k.find((q) => q.name === 'right_hip')!.x) / 2;
const at = (k: readonly Kp[] | null, m: Man) => !!k && Math.abs(hipX(k) - project(m.x, m.y).x) < 3;
const swing = (t: number, hit: number) => (Math.abs(t - hit) < 0.2 ? -0.6 + 3 * (t - hit) : 0);
const HITS = [2, 5, 8, 11];
/** Runs up and down the baseline, and hits each ball right beside the judge. */
const player = (t: number): Man => ({ x: 4.7 - 2.4 * Math.abs(Math.sin(((t - 2) * Math.PI) / 3)), y: 25, reach: HITS.reduce((s, h) => s || swing(t, h), 0), shirt: DARK, shorts: DARK, legs: SKIN });
const people = (t: number) => [JUDGE, player(t)];
const run = (men: (t: number) => Man[], judge: Man | null, signal?: AbortSignal) => followParts({ cal, parts: planParts(HITS, 0, 13), near: [], detect: jumpy(men, judge), read: async (p) => times(Math.max(0, p.start), p.end).map((t) => paint(t, men(t))), still: async (ts) => ts.map((t) => paint(t, men(t))), signal });

test('a line judge beside the player: the engine wants to jump to them, the player keeps their skeleton', async () => {
  const r = await run(people, JUDGE), all = r.done.flatMap((d) => d.poses);
  assert.equal(r.standing, 1);
  assert.equal(all.filter((p) => at(p.kps, JUDGE)).length, 0, 'never the judge');
  assert.ok(all.every((p) => !p.kps || at(p.kps, player(p.t))));
  assert.ok(all.filter((p) => p.kps).length > 0.9 * all.length, `${all.filter((p) => p.kps).length} of ${all.length}`);
  assert.ok(HITS.every((h) => all.some((p) => p.kps && Math.abs(p.t - h) < 0.02)), 'seen at every hit');
});

test('the judge is painted over, the player in front of them is not; somebody who waited there and left is not a judge', async () => {
  const judge = (pic: Picture, pose: readonly Kp[] | null) => isFarPlayer(cal, pic, pose, null, null), ts = Array.from({ length: 14 }, (_, i) => 0.4 + 0.93 * i);
  const v = (await findStanding(cal, ts.map((t) => paint(t, people(t))), jumpy(people, null), judge))!;
  assert.equal(v.people.length, 1);
  assert.ok(Math.abs(v.people[0].hip.x - project(JUDGE.x, JUDGE.y).x) < 3);
  const shirt = (p: Picture, m: Man) => clothesOf(p, body(m))!;
  assert.ok(!sameParts(shirt(withoutStanding(paint(20, [JUDGE]), v), JUDGE), shirt(paint(20, [JUDGE]), JUDGE)), 'gone');
  const front: Man = { ...player(2), x: JUDGE.x }, both = paint(20, [JUDGE, front]);
  assert.ok(sameParts(shirt(withoutStanding(both, v), front), shirt(both, front)), 'the player stays');
  const receiver = (t: number): Man[] => [{ ...player(0), x: t < 7 ? 3 : 3 + 0.5 * (t - 7), reach: 0 }], w = await findStanding(cal, ts.map((t) => paint(t, receiver(t))), jumpy(receiver, null), judge);
  assert.equal(w!.people.length, 0);
  assert.equal(stillPicture(ts.slice(0, 3).map((t) => paint(t, []))), null, 'too few pictures');
  assert.equal(stillPicture(ts.map(() => paint(1, people(1)))), null, 'one frozen picture');
  const near = moversNear(paint(3.5, people(3.5)), v, { x: project(4, 25).x, y: project(4, 25).y - 25 }, 200, 50);
  assert.ok(Math.abs(near[0] - project(player(3.5).x, 25).x) < 6, 'looked for where something moves');
});

test('a body put together from two people is thrown away: the judge’s shoulders on the player’s legs', () => {
  const p = player(2), pic = paint(2, [JUDGE, p]), wear = clothesOf(paint(2, [p]), body(p))!, mixed = body(p).map((k) => (/shoulder|nose|wrist/.test(k.name) ? body(JUDGE).find((q) => q.name === k.name)! : k));
  assert.equal(isFarPlayer(cal, pic, body(p), null, wear).ok, true);
  assert.equal(isFarPlayer(cal, pic, mixed, null, wear).ok, false);
  const trousers = clothesOf(paint(2, [{ ...p, shorts: CREAM, legs: CREAM }]), body(p))!;
  assert.ok(partsDiff(wear, trousers)[0] < 10 && !sameParts(wear, trousers), 'the same shirt over other trousers is somebody else');
  assert.equal(wornByMost([wear, wear]), null);
  assert.ok(sameParts(wornByMost([trousers, wear, wear, trousers, wear])!, wear), 'most parts decide');
});

test('lost for a moment: two pictures that look like them are not enough', async () => {
  const seen = (t: number) => t < 1.5 || (t > 1.95 && t < 2.02), men = (t: number): Man[] => (seen(t) ? [{ ...player(2), x: 4, reach: swing(t, 1) }] : []), ts = times(0, 2.6);
  const r = await followFarPlayer({ cal, pics: ts.map((t) => paint(t, men(t))), at: 30, detect: jumpy(men, null) });
  assert.ok(r.poses.every((p, i) => !p || ts[i] < 1.5));
  assert.ok(r.poses.filter(Boolean).length >= 40);
});

const poses = (f: (t: number) => Partial<Man>, from = 0, to = 2): PoseSample[] => times(from, to).map((t) => ({ t, kps: body({ ...player(2), x: 4, reach: 0, ...f(t) }) }));
const mover = (amount: number, lead = 20) => ({ x: project(4, 25).x, bottom: 400, amount, lead });

test('no stroke unless an arm swings: ready, trembling, not seen, and a real one', () => {
  const ready = poses((t) => ({ reach: -0.12 + 0.04 * Math.sin(20 * t) })), hit = poses((t) => ({ reach: swing(t, 1) })), tremble = poses((t) => ({ reach: Math.round(t * 30) % 6 < 3 ? -0.05 : -0.4 }));
  assert.equal(swingAt(ready, 1, 0.1), 'no');
  assert.equal(swingAt(hit, 1, 2), 'yes');
  assert.equal(swingAt(hit, 1, 0.05), 'no', 'arms go round in running too: nothing beside the body, no racket');
  assert.equal(swingAt(hit, 1, 0.3), 'unsure');
  assert.equal(swingAt(ready, 1, 3), 'unsure', 'somebody else’s racket beside them is not their swing');
  assert.equal(swingAt(hit.map((p) => ({ ...p, kps: Math.abs(p.t - 1) < 0.3 ? null : p.kps })), 1, 2), 'unseen');
  assert.notEqual(swingAt(tremble, 1, 0.1), 'yes', 'the skeleton trembles, the picture is still');
  const s = readStrokes([ready, hit, hit].map((p, i) => ({ t: 1, poses: p, follow: { mover: mover(5), clothes: null, racket: [0.1, 2, 0.3][i] } })), null);
  assert.deepEqual(s.map((q) => [q.theirs, q.kind]), [[false, 'unknown'], [true, 'forehand'], [true, 'unknown']], 'not clear: a hit without a side');
  const two = twoPlayers({ cal, near: [], bounces: [], contacts: [1, 4].map((t) => ({ t, who: 'far', kind: 'unknown', sound: true, arm: false, ball: false, sure: 0.8, shot: null })), far: { poses: hit, strokes: [s[1], { ...s[0], t: 4 }] } });
  assert.deepEqual([two.hits.map((h) => h.t), two.refused], [[1], [4]]);
});

test('what moves beside the body: a racket, not a man who runs', () => {
  const b = bodyPx(cal, project(4, 25))!, of = (f: (t: number) => Man) => besideBody(paint(0.9, [f(0.9)]), paint(1, [f(1)]), paint(1.1, [f(1.1)]), { x: project(f(1).x, 25).x, y: project(4, 25).y - 0.5 * b }, b);
  assert.ok(of((t) => ({ ...player(2), x: 4, reach: t < 0.95 ? 0.4 : t > 1.05 ? 0 : -0.6 }))! > 1); // drawn as a bar from the body: it has to be somewhere else in each picture
  assert.ok(of((t) => ({ ...player(2), x: 4 + 3 * (t - 1), reach: 0 }))! < 0.15);
});

test('a skeleton given back to front all through a part is turned round; the stroke is on the right side', () => {
  const hit = poses((t) => ({ reach: swing(t, 1) })), other = (n: string) => n.replace(/^(left|right)_/, (_, s) => (s === 'left' ? 'right_' : 'left_')), wrong = hit.map((p) => ({ ...p, kps: p.kps!.map((k) => ({ ...k, name: other(k.name) })) }));
  assert.deepEqual(facingCamera(wrong), hit); assert.deepEqual(facingCamera(hit), hit);
  assert.equal(farStroke(reachAt(facingCamera(wrong), 1), 'right'), 'forehand');
});

test('all parts can be cancelled', async () => {
  const ac = new AbortController(); let looks = 0;
  const base = jumpy(people, null);
  await assert.rejects(followParts({ cal, parts: planParts(HITS, 0, 13), near: [], detect: (p, b, f) => { if (++looks === 40) ac.abort(); return base(p, b, f); }, read: async (p) => times(Math.max(0, p.start), p.end).map((t) => paint(t, people(t))), still: async (ts) => ts.map((t) => paint(t, people(t))), signal: ac.signal }), { name: 'AbortError' });
  assert.ok(looks < 60);
});

test('a piece of a video picture from its planes: the right colours, whole and made smaller; another picture is noticed', () => {
  // Two halves, red and grey, 4:2:0, BT.709, studio range; each row 20 bytes long although only 16 are used.
  const w = 16, h = 8, stride = 20, red = [63, 102, 240], grey = [126, 128, 128], of = (x: number) => (x < 8 ? red : grey), i420 = new Uint8Array(stride * h + 2 * 10 * 4), nv12 = new Uint8Array(stride * h + stride * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = of(x); i420[y * stride + x] = c[0]; nv12[y * stride + x] = c[0]; const cy = y >> 1, cx = x >> 1; i420[stride * h + cy * 10 + cx] = c[1]; i420[stride * h + 40 + cy * 10 + cx] = c[2]; nv12[stride * h + cy * stride + 2 * cx] = c[1]; nv12[stride * h + cy * stride + 2 * cx + 1] = c[2]; }
  const base = { w, h, matrix: 'bt709', full: false }, a = planesToRgba({ ...base, data: i420, format: 'I420', layout: [{ offset: 0, stride }, { offset: stride * h, stride: 10 }, { offset: stride * h + 40, stride: 10 }], outW: w, outH: h });
  assert.ok(a[0] > 250 && a[1] < 8 && a[2] < 8, `${a.slice(0, 4)}`); assert.ok([0, 1, 2].every((c) => Math.abs(a[4 * 12 + c] - 128) < 3));
  assert.deepEqual(planesToRgba({ ...base, data: nv12, format: 'NV12', layout: [{ offset: 0, stride }, { offset: stride * h, stride }], outW: w, outH: h }), a);
  const half = planesToRgba({ ...base, data: nv12, format: 'NV12', layout: [{ offset: 0, stride }, { offset: stride * h, stride }], outW: 8, outH: 4 });
  assert.ok(half.length === 8 * 4 * 4 && half[0] > 250 && Math.abs(half[4 * 6] - 128) < 3);
  assert.equal(alike(a, a), true); assert.equal(alike(a, a.map((v) => 255 - v)), false); assert.equal(alike(a, half), false);
});
