// AI Analytics, both players: the three mistakes left on the unseen court (KNOWN_ISSUES 135, second repeat). Numbers and bodies are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyThem, usualWidth, type Sight } from '@/lib/analytics/players/follow';
import { racketAt } from '@/lib/analytics/players/findHitter';
import { farHand, farStroke, reachAt } from '@/lib/analytics/players/strokeSide';
import { wornBySwingers, type FollowedPart } from '@/lib/analytics/players/readPlayers';
import type { Picture } from '@/lib/analytics/players/clothes';
import type { Kp, PoseSample } from '@/lib/analytics/shots';

// Brightness and two colour differences of shirt, shorts, legs.
const PLAYER = [35, 2, 0, 30, 1, 0, 125, -14, 22], JUDGE = [95, 50, -28, 220, -6, 4, 215, -6, 5];
const sight = (o: Partial<Sight> = {}): Sight => ({ clothes: PLAYER, halves: [PLAYER.slice(0, 6), PLAYER.slice(0, 6)], shoulders: 0.17, hips: 0.11, ...o });
const width = usualWidth(Array.from({ length: 40 }, (_, i) => sight({ shoulders: 0.12 + 0.002 * i })))!;

test('the last look: the clothes say no, so nothing is drawn, whatever moves', () => {
  assert.equal(onlyThem(sight(), PLAYER, width), true);
  assert.equal(onlyThem(sight({ clothes: JUDGE }), PLAYER, width), false, 'white trousers against black shorts');
  assert.equal(onlyThem(sight({ clothes: null }), PLAYER, width), false);
});

test('a body put together from two people: far too wide, or one half in another shirt', () => {
  assert.equal(onlyThem(sight({ shoulders: 0.36 }), PLAYER, width), false, 'twice as wide');
  assert.equal(onlyThem(sight({ halves: [PLAYER.slice(0, 6), JUDGE.slice(0, 6)] }), PLAYER, width), false, 'the middle of the whole hides it');
  const half = [...PLAYER.slice(0, 3), ...JUDGE.slice(3, 6)];
  assert.equal(onlyThem(sight({ halves: [PLAYER.slice(0, 6), half], shoulders: 0.25 }), PLAYER, width), false);
  assert.equal(onlyThem(sight({ halves: [PLAYER.slice(0, 6), half] }), PLAYER, width), true, 'a judge’s leg just behind the player’s is no reason');
  assert.equal(usualWidth([sight()]), null, 'too few to know');
});

/** Shoulder to hip 20 px, facing the camera: their right is the picture's left. Wrists from the middle of the body, in px. */
const pose = (r: [number, number], l: [number, number]): Kp[] => ([['nose', 0, -28], ['left_shoulder', 6, -10], ['right_shoulder', -6, -10], ['left_hip', 4, 10], ['right_hip', -4, 10], ['left_wrist', ...l], ['right_wrist', ...r]] as Array<[string, number, number]>).map(([name, x, y]) => ({ name, x: 100 + x, y: 100 + y, score: 0.9 }));
const still = (k: Kp[]): PoseSample[] => Array.from({ length: 30 }, (_, i) => ({ t: 0.5 + i / 30, kps: k }));

test('the racket says the side, not a free arm stretched out the other way', () => {
  const lunge = still(pose([-8, 0], [34, -4])); // the hand furthest out is the free one, on the backhand side
  assert.equal(farStroke(reachAt(lunge, 1, null, 1, { left: 2.4, right: 0.4, above: 0 }), 'right'), 'forehand');
  assert.equal(farStroke(reachAt(lunge, 1, null, 1, { left: 1, right: 1, above: 0 }), 'right'), 'unknown', 'both sides move: not said');
});

test('overhead needs the racket hand and the racket above the head', () => {
  const free = still(pose([-30, 5], [10, -45])), serve = still(pose([-6, -48], [8, 0]));
  assert.equal(farStroke(reachAt(free, 1, null, 1, { left: 2, right: 0.1, above: 0.6 }), 'right'), 'forehand', 'only the free arm is high');
  assert.equal(farStroke(reachAt(serve, 1, null, 1, { left: 0.8, right: 0.2, above: 3 }), 'right'), 'overhead');
  assert.equal(farStroke(reachAt(serve, 1, null, 1, { left: 2, right: 0.1, above: 0 }), 'right'), 'forehand', 'nothing moves above the head');
});

test('one side of a body and above it are measured apart', () => {
  const pic = (x: number, y: number): Picture => { const w = 160, h = 160, rgba = new Uint8ClampedArray(w * h * 4).fill(60); for (let j = y; j < y + 8; j++) for (let i = x; i < x + 14; i++) for (let c = 0; c < 3; c++) rgba[4 * (j * w + i) + c] = 220; return { t: 0, x: 0, y: 0, scale: 1, w, h, rgba }; };
  const at = (x: number, y: number) => racketAt(pic(0, 150), pic(x, y), pic(140, 150), { x: 80, y: 100 }, 60)!;
  const l = at(35, 80), r = at(105, 80), a = at(75, 40);
  assert.ok(l.left > 1 && l.right === 0 && l.above === 0); assert.ok(r.right > 1 && r.left === 0); assert.ok(a.above > 1 && a.left + a.right === 0);
});

test('hands half a body apart do not make a left-hander: that would turn every stroke round', () => {
  const q = (hands: number, apart: number) => ({ hands, apart, over: false, facing: -0.4 });
  assert.equal(farHand([q(-1, 0.4), q(-1, 0.4), q(-1, 0.4), q(1, 0.85), q(1, 0.85), q(1, 0.85)]), 'right');
});

test('what the player wears is learned from those who swung, not from a judge who only waves', () => {
  const swing = Array.from({ length: 30 }, (_, i) => ({ t: 0.5 + i / 30, kps: pose([-40 + 2.7 * i, 0], [8, 0]) })), wave = still(pose([-8, 0], [8, 0]));
  const part = (poses: PoseSample[], clothes: number[], racket: number) => ({ part: { hit: 1, start: 0.5, end: 1.5, dense: [0.6, 1.4] }, poses, follow: { mover: null, racket, clothes, poses: [], doubt: [], refused: {}, looks: 0 } }) as FollowedPart;
  const judge = [1, 2, 3].map(() => part(wave, JUDGE, 0.4));
  assert.deepEqual(wornBySwingers([...judge, part(swing, PLAYER, 2)]), PLAYER);
  assert.equal(wornBySwingers([]), null);
});
