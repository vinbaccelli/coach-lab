// AI Analytics, both players (lib/analytics/players). Everything here is made up: no clip, no person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyH, calibrateCourt, COURT_LENGTH, COURT_POINTS, type Calibration, type Pt, type Tap } from '@/lib/analytics/calibration/court';
import { bodyPx, farRect, floorPoint, sideOf } from '@/lib/analytics/players/court';
import { clothesDiff, clothesOf, OTHER_CLOTHES, SAME_CLOTHES, type Picture } from '@/lib/analytics/players/clothes';
import { findHitter } from '@/lib/analytics/players/findHitter';
import { followFarPlayer, isFarPlayer, type DetectPose } from '@/lib/analytics/players/follow';
import { standAt } from '@/lib/analytics/players/position';
import { farHand, farStroke, reachAt } from '@/lib/analytics/players/strokeSide';
import { playerAt, twoPlayers } from '@/lib/analytics/players/match';
import { DENSE_HZ, planParts, REST_HZ, restRate, wantPicture } from '@/lib/analytics/players/plan';
import { cleanPoses, readStrokes, seedMoments } from '@/lib/analytics/players/readPlayers';
import { farPoseAt, layoutRects, panelLayout, playersLayout, rowsAt } from '@/lib/analytics/players/drawPlayers';
import { placeColumn } from '@/lib/exportOverlay';
import { tryNames } from '@/lib/tryFeature';
import type { Kp, PoseSample } from '@/lib/analytics/shots';
import type { Contact } from '@/lib/analytics/sound/joinHits';

// A camera behind the near baseline: 1280 x 720, the far baseline 300 px wide.
const VW = 1280, VH = 720;
const project = (x: number, y: number): Pt => { const d = 14 + y, f = 1380; return { x: 640 + (f * (x - 4.115)) / d, y: 300 + (f * 3.6) / d }; };
const cal: Calibration = calibrateCourt((['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service'] as const).map((name): Tap => ({ name, image: project(COURT_POINTS[name].x, COURT_POINTS[name].y) })))!;

/** A body standing at a place on the court. `reach`: the racket hand this far out, in body heights (+ = the picture's right). */
function body(x: number, y: number, o: { reach?: number; lift?: number; score?: number } = {}): Kp[] {
  const f = project(x, y), h = bodyPx(cal, f)!, s = o.score ?? 0.9, b = f.y - (o.lift ?? 0) * h, k = (name: string, dx: number, up: number): Kp => ({ name, x: f.x + dx * h, y: b - up * h, score: s });
  // Facing the camera: their right side is on the picture's left.
  const r = o.reach ?? 0;
  return [k('nose', 0, 0.93), k('left_shoulder', 0.1, 0.8), k('right_shoulder', -0.1, 0.8), k('left_elbow', 0.12, 0.65), k('right_elbow', -0.12, 0.65), k('left_wrist', r > 0 ? r : 0.08, 0.55), k('right_wrist', r < 0 ? r : r > 0 ? r - 0.04 : -0.08, 0.55),
    k('left_hip', 0.07, 0.5), k('right_hip', -0.07, 0.5), k('left_knee', 0.08, 0.27), k('right_knee', -0.08, 0.27), k('left_ankle', 0.09, 0.04), k('right_ankle', -0.09, 0.04), k('left_heel', 0.09, 0.02), k('right_heel', -0.09, 0.02), k('left_foot_index', 0.1, 0), k('right_foot_index', -0.1, 0)];
}
type Man = { x: number; y: number; reach?: number; shirt: [number, number, number]; shorts: [number, number, number] };
const WHITE: Man['shirt'] = [230, 230, 230], BLACK: Man['shirt'] = [25, 25, 25], RED: Man['shirt'] = [200, 40, 40];
const rect = farRect(cal, VW, VH)!;
/** The far part of a picture with people in it, painted as a shirt, shorts, legs and a racket. */
function paint(t: number, men: Man[]): Picture {
  const w = Math.round(rect.w), h = Math.round(rect.h), rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[4 * i] = 40; rgba[4 * i + 1] = 100; rgba[4 * i + 2] = 160; rgba[4 * i + 3] = 255; }
  const fill = (x0: number, y0: number, x1: number, y1: number, c: readonly number[]) => { for (let y = Math.max(0, Math.round(y0 - rect.y)); y < Math.min(h, y1 - rect.y); y++) for (let x = Math.max(0, Math.round(x0 - rect.x)); x < Math.min(w, x1 - rect.x); x++) { const i = 4 * (y * w + x); rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; } };
  for (const m of men) { const f = project(m.x, m.y), b = bodyPx(cal, f)!; fill(f.x - 0.14 * b, f.y - 0.85 * b, f.x + 0.14 * b, f.y - 0.5 * b, m.shirt); fill(f.x - 0.14 * b, f.y - 0.5 * b, f.x + 0.14 * b, f.y - 0.27 * b, m.shorts); if (m.reach) fill(f.x + Math.min(0, m.reach) * b, f.y - 0.6 * b, f.x + Math.max(0, m.reach) * b, f.y - 0.5 * b, [250, 220, 180]); }
  return { t, x: rect.x, y: rect.y, scale: 1, w, h, rgba };
}
/** A pretend engine: gives the body nearest to the middle of the square, like the real one (it does not know who is who). */
const engine = (men: (t: number) => Man[]): DetectPose => async (pic, box) => {
  const all = men(pic.t).map((m) => { const f = project(m.x, m.y), b = bodyPx(cal, f)!; return { m, d: Math.hypot(f.x - box.cx, f.y - 0.5 * b - box.cy) / b }; }).filter((q) => q.d < 0.45).sort((a, b) => a.d - b.d);
  return all.length ? body(all[0].m.x, all[0].m.y, { reach: all[0].m.reach }) : null;
};
const times = (a: number, b: number, hz = 30) => Array.from({ length: Math.round((b - a) * hz) + 1 }, (_, i) => a + i / hz);
const hipX = (k: Kp[]) => (k.find((q) => q.name === 'left_hip')!.x + k.find((q) => q.name === 'right_hip')!.x) / 2;
/** Is this pose the man at (x, y)? */
const at = (k: Kp[] | null, x: number, y: number) => !!k && Math.abs(hipX(k) - project(x, y).x) < 3;

test('?try=players is a name of its own; without it nothing is asked for', () => {
  assert.deepEqual(tryNames('?try=players'), ['players']);
  assert.equal(tryNames(''), null);
});

test('a player is a side of the net, wherever the court is marked', () => {
  assert.equal(sideOf({ x: 4, y: -1 }), 'near');
  assert.equal(sideOf({ x: 4, y: 25 }), 'far');
  assert.equal(sideOf({ x: 4, y: COURT_LENGTH / 2 }), null);
  assert.equal(sideOf({ x: 30, y: 25 }), null);
  assert.equal(sideOf(null), null);
  assert.ok(Math.abs(bodyPx(cal, project(4, 24))! - 1.75 * 1380 / 38) < 1);
  for (const [x, y] of [[0, 28], [8, 24], [4, 14]]) { const f = project(x, y), b = bodyPx(cal, f)!; assert.ok(f.x > rect.x && f.x < rect.x + rect.w && f.y - b > rect.y && f.y <= rect.y + rect.h, `${x},${y}`); }
});

test('a pose is taken only if it is a body of the right size, on the far side, in reach and in the same clothes', () => {
  const man: Man = { x: 4, y: 24.5, shirt: WHITE, shorts: BLACK }, pic = paint(0, [man]), pose = body(4, 24.5), wear = clothesOf(pic, pose)!;
  assert.ok(wear);
  assert.equal(isFarPlayer(cal, pic, pose, null, wear).ok, true);
  assert.equal(isFarPlayer(cal, pic, null, null, wear).why, 'no body');
  assert.equal(isFarPlayer(cal, pic, body(4, -1), null, null).why, 'wrong side');
  assert.equal(isFarPlayer(cal, pic, pose.map((k) => ({ ...k, y: project(4, 24.5).y - 1.6 * (project(4, 24.5).y - k.y) })), null, null).why, 'wrong size');
  assert.equal(isFarPlayer(cal, pic, pose, { hip: { x: hipX(pose) + 300, y: pose[7].y }, dt: 0.03 }, wear).why, 'too far');
  assert.equal(isFarPlayer(cal, paint(0, [{ ...man, shirt: RED }]), pose, null, wear).why, 'other clothes');
  const near = { x: hipX(pose) - 40, y: pose[0].y - 20, w: 80, h: 200 };
  assert.equal(isFarPlayer(cal, pic, pose, null, null, near).why, 'the near player', 'in front of the near player only known clothes count');
  assert.equal(isFarPlayer(cal, pic, pose, null, wear, near).ok, true);
});

test('clothes: the same man in shade is the same, another shirt is another man', () => {
  const pose = body(4, 24.5), of = (shirt: Man['shirt'], shorts: Man['shorts']) => clothesOf(paint(0, [{ x: 4, y: 24.5, shirt, shorts }]), pose)!;
  assert.ok(clothesDiff(of(WHITE, BLACK), of([200, 200, 200], BLACK)) < SAME_CLOTHES);
  assert.ok(clothesDiff(of(WHITE, BLACK), of(BLACK, BLACK)) > OTHER_CLOTHES);
  assert.ok(clothesDiff(of(WHITE, BLACK), of(RED, BLACK)) > OTHER_CLOTHES);
});

test('the hitter is the one whose racket moves, not somebody standing nearer the middle', () => {
  const still: Man = { x: 4, y: 28, shirt: BLACK, shorts: BLACK }, hit = (reach: number): Man => ({ x: 7.5, y: 25, reach, shirt: WHITE, shorts: BLACK });
  const m = findHitter(paint(0, [still, hit(-0.05)]), paint(0.1, [still, hit(-0.6)]), paint(0.2, [still, hit(0.4)]), bodyPx(cal, project(4, COURT_LENGTH))!)!;
  assert.ok(Math.abs(m.x - project(7.5, 25).x) < 40, `${m.x}`);
  assert.ok(m.lead > 5);
  assert.equal(findHitter(paint(0, [still]), paint(0.1, [still]), paint(0.2, [still]), 60), null, 'nobody moved');
});

const follow = (men: (t: number) => Man[], o: { from?: number; to?: number; hit?: number; hz?: number } = {}) => {
  const ts = times(o.from ?? 0, o.to ?? 2, o.hz ?? 30), hit = o.hit ?? 1, pics = ts.map((t) => paint(t, men(t)));
  let i = 0; ts.forEach((t, j) => { if (Math.abs(t - hit) < Math.abs(ts[i] - hit)) i = j; });
  return followFarPlayer({ cal, pics, at: i, detect: engine(men) }).then((r) => ({ ...r, ts }));
};
/** The racket comes through at t = 1. */
const swing = (t: number) => (Math.abs(t - 1) < 0.2 ? -0.6 + 3 * (t - 1) : 0);

test('two people cross: the player is followed through it, in every picture, and nobody else ever is', async () => {
  const player = (t: number): Man => ({ x: 2 + 2 * t, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }), kid = (t: number): Man => ({ x: 8 - 3 * t, y: 26.5, shirt: RED, shorts: BLACK });
  const r = await follow((t) => [player(t), kid(t)]);
  const got = r.poses.filter((p, i) => at(p, player(r.ts[i]).x, player(r.ts[i]).y)).length, wrong = r.poses.filter((p, i) => p && !at(p, player(r.ts[i]).x, player(r.ts[i]).y)).length;
  assert.equal(wrong, 0);
  assert.ok(got >= 0.9 * r.poses.length, `${got} of ${r.poses.length}`);
});

test('hidden for half a second: a hole, never the other person; found again after it', async () => {
  const player = (t: number): Man => ({ x: 3 + t, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }), kid: Man = { x: 5.2, y: 26, shirt: RED, shorts: BLACK };
  const hidden = (t: number) => t > 1.35 && t < 1.8;
  const r = await follow((t) => (hidden(t) ? [kid] : [player(t), kid]), { to: 2.6 });
  r.poses.forEach((p, i) => { if (hidden(r.ts[i])) assert.equal(p, null, `${r.ts[i]}`); else if (p) assert.ok(at(p, player(r.ts[i]).x, 24.5), `${r.ts[i]}`); });
  assert.ok(r.poses.filter((p, i) => r.ts[i] >= 2.1 && p).length >= 12, 'found again');
});

test('the player walks out of the picture: nothing is shown for them, not the ball kid', async () => {
  const kid: Man = { x: 7, y: 27, shirt: RED, shorts: BLACK };
  const r = await follow((t) => (t < 1.3 ? [{ x: 4 + 2 * t, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }, kid] : [kid]));
  assert.ok(r.poses.every((p, i) => r.ts[i] < 1.3 || p === null));
  assert.ok(r.poses.filter(Boolean).length > 30);
});

test('a clip that starts in a rally, at 30 and at 8 pictures a second', async () => {
  for (const hz of [30, 8]) {
    const player = (t: number): Man => ({ x: 4 + 1.5 * Math.sin(2 * t), y: 24.5, reach: Math.abs(t - 0.25) < 0.2 ? -0.6 + 3 * (t - 0.25) : 0, shirt: BLACK, shorts: BLACK });
    const r = await follow((t) => [player(t)], { hit: 0.25, hz, to: 1.5 });
    assert.ok(r.poses.filter((p, i) => at(p, player(r.ts[i]).x, 24.5)).length >= 0.9 * r.poses.length, `${hz} a second`);
  }
});

test('nobody there: no poses, no error; a cancelled run stops', async () => {
  assert.ok((await follow(() => [])).poses.every((p) => p === null));
  const ac = new AbortController(); ac.abort();
  const men = (t: number): Man[] => [{ x: 4, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }], pics = times(0, 2).map((t) => paint(t, men(t)));
  const r = await followFarPlayer({ cal, pics, at: 30, detect: engine(men), signal: ac.signal });
  assert.ok(r.poses.filter(Boolean).length <= 1);
});

const still = (x: number, y: number, from = 0, to = 2, o: (t: number) => { reach?: number; lift?: number } = () => ({})): PoseSample[] => times(from, to).map((t) => ({ t, kps: body(x, y, o(t)) }));

test('where they stood: both sides of the net, and a jump at the hit does not move them a metre', () => {
  const far = standAt(cal, still(6, 25), 1, 'far')!, near = standAt(cal, still(2, -1), 1, 'near')!;
  assert.ok(Math.hypot(far.court.x - 6, far.court.y - 25) < 0.1, JSON.stringify(far));
  assert.ok(Math.hypot(near.court.x - 2, near.court.y + 1) < 0.1, JSON.stringify(near));
  assert.ok(near.depthErrM < 0.2 && far.depthErrM > 0.4, 'the far side is said to be less exact');
  const jump = (t: number) => ({ lift: Math.abs(t - 1) < 0.1 ? 0.15 : 0 }), j = standAt(cal, still(6, 25, 0, 2, jump), 1, 'far')!;
  assert.ok(Math.abs(j.court.y - 25) < 0.3, `${j.court.y}`);
  assert.equal(j.unsure, true);
  assert.equal(standAt(cal, still(6, 25), 1, 'near'), null, 'a body on the far side is never the near player');
  assert.equal(standAt(cal, still(6, 25), 3, 'far'), null, 'not seen at that moment');
  assert.equal(standAt(cal, times(0, 2).map((t) => ({ t, kps: body(6, 25).filter((k) => !/ankle|heel|foot/.test(k.name)) })), 1, 'far'), null, 'hidden feet: no place, not a guess');
  assert.equal(floorPoint(null), null);
});

test('forehand or backhand of a player who faces the camera; a left-hander is found from many strokes; not clear is said', () => {
  const s = (reach: number) => reachAt(still(4, 24.5, 0, 2, () => ({ reach })), 1);
  assert.equal(farStroke(s(-0.45), 'right'), 'forehand');
  assert.equal(farStroke(s(0.45), 'right'), 'backhand');
  assert.equal(farStroke(s(-0.45), 'left'), 'backhand');
  assert.equal(farStroke(null, 'right'), 'unknown');
  assert.equal(farStroke({ hands: 0.05, apart: 1, over: false, facing: -0.4 }, 'right'), 'unknown');
  assert.equal(farStroke({ hands: 1, apart: 1, over: true, facing: -0.4 }, 'right'), 'overhead');
  const one = { hands: -1, apart: 0.2, over: false, facing: -0.4 }, other = { hands: 1, apart: 1.2, over: false, facing: -0.4 };
  assert.equal(farHand([one, one, one, other, other, other]), 'left');
  assert.equal(farHand([other, null]), 'right');
  // Hands not clear: the racket's movement decides when nobody else was near, else nothing is said.
  const mid = still(4, 24.5), x = project(4, 24.5).x;
  assert.equal(farStroke(reachAt(mid, 1, { x: x + 15, lead: 100 }), 'right'), 'backhand');
});

test('a coach feeds while the player waits: not a hit of theirs', () => {
  const swinging = still(4, 24.5, 0, 2, (t) => ({ reach: swing(t) || -0.05 })), waiting = still(4, 24.5, 4, 6), mover = { x: 640, bottom: 500, amount: 4, lead: 9 };
  const s = readStrokes([{ t: 1, poses: swinging, follow: { mover, clothes: null } }, { t: 5, poses: waiting, follow: { mover, clothes: null } }, { t: 8, poses: [], follow: { mover: null, clothes: null } }], null);
  assert.deepEqual(s.map((q) => q.theirs), [true, false, false]);
});

const hit = (t: number, who: 'near' | 'far', kind: Contact['kind'] = 'unknown'): Contact => ({ t, who, kind, sound: true, arm: true, ball: true, sure: 0.9, shot: null });
const CONTACTS = [hit(1, 'near', 'forehand'), hit(2.2, 'far'), hit(3.4, 'near', 'backhand'), hit(4.6, 'far'), hit(6, 'far')];
const FAR = { poses: still(6, 25, 0, 7), strokes: [{ t: 2.2, kind: 'backhand' as const, theirs: true }, { t: 4.6, kind: 'forehand' as const, theirs: true }, { t: 6, kind: 'unknown' as const, theirs: false }] };
const bounce = (t: number, x: number, y: number) => ({ t, ...project(x, y) });
const BOUNCES = [bounce(1.8, 2, 20), bounce(2.9, 5, 4), bounce(3.9, 3, 5), bounce(4.2, 9.5, 21), bounce(5.3, 4, -0.8)];

test('two datasets, joined by the hit: places and landings of each player, and one does not need the other', () => {
  const two = twoPlayers({ cal, contacts: CONTACTS, near: still(2, -1, 0, 7), far: FAR, bounces: BOUNCES });
  assert.deepEqual(two.hits.map((h) => `${h.player}${h.kind[0]}`), ['Af', 'Bb', 'Ab', 'Bf'], 'the feed is not a hit');
  assert.deepEqual(two.landings.map((l) => [l.hit, l.player, l.inside]), [[0, 'A', true], [1, 'B', true], [2, 'A', false], [3, 'B', false]], 'a bounce on the hitter’s own side is not their landing');
  assert.ok(two.hits.every((h) => h.stand && h.other), 'where both stood, at every hit');
  assert.ok(two.hits.every((h) => (h.side === 'near') === (h.stand!.court.y < 12) && (h.side === 'near') === (h.other!.court.y > 12)), 'never each other’s place');
  assert.deepEqual(two.rows.map((r) => [r.hits, r.forehands, r.backhands, r.landed, r.landedIn]), [[2, 1, 1, 2, 1], [2, 1, 1, 2, 1]]);
  assert.ok(Math.abs(two.rows[0].behindM! - 1) < 0.1 && Math.abs(two.rows[1].behindM! - 1.23) < 0.15);
  assert.equal(twoPlayers({ cal, contacts: CONTACTS, near: [], far: FAR, bounces: BOUNCES }).landings.length, 4, 'no places: landings stay');
  assert.equal(twoPlayers({ cal, contacts: CONTACTS, near: still(2, -1, 0, 7), far: FAR, bounces: [] }).hits.filter((h) => h.stand).length, 4, 'no ball: places stay');
  assert.deepEqual(rowsAt(two, 2.5).map((r) => r.hits), [1, 1], 'the card fills in as the rally plays');
});

test('a change of ends is the user’s word: from there on the rows follow the person, not the side', () => {
  assert.equal(playerAt('near', 10), 'A'); assert.equal(playerAt('near', 10, [5]), 'B'); assert.equal(playerAt('near', 10, [5, 8]), 'A'); assert.equal(playerAt('far', 3, [5]), 'B');
  const two = twoPlayers({ cal, contacts: CONTACTS, near: still(2, -1, 0, 7), far: FAR, bounces: BOUNCES, ends: [3] });
  assert.deepEqual(two.hits.map((h) => h.player), ['A', 'B', 'B', 'A']);
});

test('which pictures are read: all of them near a hit, fewer between when the device is slow, none far from any hit', () => {
  const p = planParts([2, 5, 30], 0, 40);
  assert.deepEqual(p.map((q) => [q.start, q.end]), [[0.19999999999999996, 3.5], [3.5, 6.8], [28.2, 31.8]]);
  assert.equal(planParts([2], 0, 40, 1, [0.1, 4.2])[0].start, 0, 'the near player’s hit before it is inside');
  let last = -Infinity, dense = 0, rest = 0;
  for (const t of times(0, 4, 60)) if (wantPicture(p[0], t, last, REST_HZ)) { last = t; if (Math.abs(t - 2) <= 0.4) dense++; else rest++; }
  assert.ok(dense >= 23 && dense <= 26, `${dense}`); assert.ok(rest >= 17 && rest <= 22, `${rest}`);
  assert.equal(restRate(p, 50, 90_000), DENSE_HZ); assert.equal(restRate(p, 400, 90_000), REST_HZ);
});

test('the skeleton between two pictures, and a hole stays a hole', () => {
  const a = [{ t: 0, kps: body(4, 24) }, { t: 0.1, kps: body(5, 24) }, { t: 1, kps: body(6, 24) }];
  assert.ok(Math.abs(hipX(farPoseAt(a, 0.05)!) - (hipX(a[0].kps) + hipX(a[1].kps)) / 2) < 0.01);
  assert.equal(farPoseAt(a, 0.5), null); assert.equal(farPoseAt([], 1), null);
  assert.equal(cleanPoses([{ t: 0, kps: null }]).length, 0);
});

test('the engine is started on a picture in which the near player is whole', () => {
  const m = seedMoments(still(3, -1, 0, 3), VW, 760);
  assert.ok(m.length >= 1 && m.every((q) => q.side > 100));
  assert.deepEqual(seedMoments(still(3, -1).map((p) => ({ ...p, kps: p.kps!.filter((k) => k.name !== 'left_ankle') })), VW, 760), []);
});

test('the card and the maps never touch each other, stay in the picture and leave the data column a free place', () => {
  for (const [w, h] of [[1280, 720], [1920, 1080], [720, 1280], [1080, 1920], [884, 1280]]) {
    const r = layoutRects(playersLayout(w, h));
    for (const q of r) assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.w <= w && q.y + q.h <= h, `${w}x${h}`);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(r[i].x + r[i].w <= r[j].x || r[j].x + r[j].w <= r[i].x || r[i].y + r[i].h <= r[j].y || r[j].y + r[j].h <= r[i].y, `${w}x${h} ${i}${j}`);
    const size = { w: 0.3 * Math.min(w, h), h: 0.3 * h };
    for (const at0 of [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w / 2, y: h / 3 }]) { const c = placeColumn(at0, size, { dx: 0, dy: 0, dw: w, dh: h }, r); assert.ok(r.every((q) => c.x + size.w <= q.x + 1 || c.x >= q.x + q.w - 1 || c.y + size.h <= q.y + 1 || c.y >= q.y + q.h - 1), `${w}x${h} column`); }
  }
  const p = panelLayout(260); assert.ok(layoutRects(p).every((q) => q.x >= 0 && q.x + q.w <= 260.5 && q.y + q.h <= p.h + 0.5));
});

// The test 'hidden for half a second' above paints the person who stands further back over the player, so from 2.0 to 2.4 s the player is covered as well. This
// is the same walk with the people painted in the right order: whoever is nearer the camera covers the other.
test('hidden for half a second behind somebody, people painted in the right order: found again at once', async () => {
  const player = (t: number): Man => ({ x: 3 + t, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }), kid: Man = { x: 5.2, y: 26, shirt: RED, shorts: BLACK };
  const hidden = (t: number) => t > 1.35 && t < 1.8;
  const r = await follow((t) => (hidden(t) ? [kid] : [kid, player(t)]), { to: 2.6 });
  r.poses.forEach((p, i) => { if (hidden(r.ts[i])) assert.equal(p, null, `${r.ts[i]}`); else assert.ok(at(p, player(r.ts[i]).x, 24.5), `${r.ts[i]}`); });
});

test('the maps go where the players are not', () => {
  const over = (r: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, w: number, h: number) => b.x * w < r.x + r.w && (b.x + b.w) * w > r.x && b.y * h < r.y + r.h && (b.y + b.h) * h > r.y;
  const far = { x: 0.78, y: 0.37, w: 0.12, h: 0.08 }, near = { x: 0.35, y: 0.5, w: 0.2, h: 0.32 };
  for (const [w, h] of [[720, 1280], [1280, 720]]) {
    const l = playersLayout(w, h, [far, near]), r = layoutRects(l);
    assert.ok([l.landings, l.stands].every((m) => !over(m, far, w, h) && !over(m, near, w, h)), `${w}x${h}`);
    for (const q of r) assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.w <= w && q.y + q.h <= h);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(r[i].x + r[i].w <= r[j].x || r[j].x + r[j].w <= r[i].x || r[i].y + r[i].h <= r[j].y || r[j].y + r[j].h <= r[i].y);
  }
  assert.deepEqual(playersLayout(1280, 720, []), playersLayout(1280, 720));
});

test('a ball that looks long but was played back was in, and is drawn on the line', () => {
  const two = twoPlayers({ cal, contacts: CONTACTS, near: [], far: FAR, bounces: [bounce(1.8, 2, 24.6)] });
  assert.equal(two.landings[0].inside, true); assert.equal(two.landings[0].court.y, COURT_LENGTH);
});

test('an engine that answers askew beside the middle: the man who swings in the middle is taken as he is', async () => {
  // Seen on real clips: looked for a step beside him, the same man came back with every joint shifted, and that copy was followed (5 of 45 strokes read on the wrong side).
  const player = (t: number): Man => ({ x: 4, y: 24.5, reach: swing(t), shirt: WHITE, shorts: BLACK }), pics = times(0, 2).map((t) => paint(t, [player(t)])), real = engine((t) => [player(t)]);
  let shifted = 0;
  const detect: DetectPose = async (pic, box, fresh) => { const mid = project(4, 24.5).x, p = await real(pic, { ...box, cx: mid }, fresh), off = box.cx - mid, b = bodyPx(cal, project(4, 24.5))!; if (Math.abs(off) < 0.3 * b) return p; shifted++; return p!.map((k) => ({ ...k, x: k.x + off })); };
  const r = await followFarPlayer({ cal, pics, at: 30, detect });
  assert.ok(r.poses.filter((p) => at(p, 4, 24.5)).length === pics.length, `${r.poses.filter((p) => at(p, 4, 24.5)).length} of ${pics.length}, ${shifted} askew looks`);
});
