// The court finder (?try=court, lib/analytics/calibration/findCourt.ts) on drawn courts with a known camera (tests/helpers/drawCourt.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bendPoint, findCourt, medianPicture, type FoundCourt } from '@/lib/analytics/calibration/findCourt';
import { agreedCourt, isPlaced, isStale, marksInVideo, rememberPlaced } from '@/lib/analytics/calibration/clipCourt';
import { calibrateCamera, markWorld } from '@/lib/analytics/calibration/camera';
import { drawCourt, random, scene, trueSpot, type Scene } from './helpers/drawCourt';

/** The farthest floor mark from its true place (px). The court turned round (named from its other end) is the same court. */
function floorError(s: Scene, r: FoundCourt): number {
  const cal = calibrateCamera(r.marks), off = cal?.postOffset ?? 0.914;
  return Math.min(...[false, true].map((turn) => Math.max(...r.marks.filter((m) => markWorld(m.name).z === 0).map((m) => {
    const q = markWorld(m.name), x = m.name.startsWith('net_left') ? -off : m.name.startsWith('net_right') ? 8.23 + off : q.x;
    const p = trueSpot(s, turn ? 8.23 - x : x, turn ? 23.77 - q.y : q.y, 0);
    return p ? Math.hypot(p.x - m.image.x, p.y - m.image.y) : 999;
  }))));
}

for (const [kind, seed] of [['back', 0], ['low', 1], ['side', 2], ['corner', 3], ['near', 4], ['hard', 5], ['corner', 9], ['crop', 2065]] as const) {
  test(`court finder: a drawn court is found to 2 px and the net with it (${kind} ${seed})`, () => {
    const s = scene(kind, seed), r = findCourt(drawCourt(s));
    assert.ok(r.sure, `not sure: ${r.info.why}`);
    assert.ok(floorError(s, r) < 2, `${floorError(s, r).toFixed(1)} px off`);
    assert.ok(r.P, 'the net gives the height');
    const c = calibrateCamera(r.marks)!;
    assert.ok(c.P && c.rmsPx < 3, 'the marks are good enough to save as they are');
  });
}

// Scenes on which an earlier version was sure of a wrong court.
for (const [kind, seed] of [['side', 68], ['side', 122], ['near', 172], ['side', 188], ['low', 337], ['crop', 1023], ['crop', 1081], ['crop', 3082]] as const) {
  test(`court finder: rather "not sure" than a wrong court (${kind} ${seed})`, () => {
    const s = scene(kind, seed), r = findCourt(drawCourt(s));
    assert.ok(!r.sure || floorError(s, r) < 8, `sure, and ${floorError(s, r).toFixed(1)} px off`);
  });
}

test('court finder: no court in the picture gives "not sure", never a crash', () => {
  const w = 640, h = 360, r = random(5), grain = new Uint8ClampedArray(w * h * 4).map(() => r() * 255), plain = new Uint8ClampedArray(w * h * 4).fill(90);
  const boxes = plain.slice(); // white squares: straight lines that are no court
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x % 80 < 3 || y % 60 < 3) boxes.fill(235, (y * w + x) * 4, (y * w + x) * 4 + 4);
  for (const data of [grain, plain, boxes]) assert.equal(findCourt({ data, width: w, height: h }).sure, false);
  assert.equal(findCourt({ data: new Uint8ClampedArray(400), width: 10, height: 10 }).sure, false);
});

test('court finder: the middle value of several pictures takes out who walks by', () => {
  const pics = [0, 1, 2, 3, 4].map((k) => { const data = new Uint8ClampedArray(20 * 4).fill(100); data.fill(250, k * 16, k * 16 + 16); return { data, width: 20, height: 1 }; });
  assert.deepEqual(Array.from(medianPicture(pics).data).filter((v, i) => i % 4 !== 3 && v !== 100), []);
});

test('court finder: marks are given in video pixels, and the lens bends away from the middle only', () => {
  const found = { marks: [{ name: 'near_left_service', image: { x: 48, y: 27 } }] } as unknown as FoundCourt;
  assert.deepEqual(marksInVideo(found, { width: 960, height: 540 }, 1920, 1080)[0].image, { x: 96, y: 54 });
  assert.deepEqual(bendPoint({ x: 480, y: 270 }, 0.1, 960, 540), { x: 480, y: 270 });
  assert.ok(bendPoint({ x: 900, y: 270 }, 0.1, 960, 540).x > 900);
});

test('court finder: at the start of an analysis only a court that several pictures of a still camera agree on is taken', () => {
  const names = ['near_left_service', 'near_right_service', 'near_center_service', 'far_center_service', 'net_centre_base'];
  const f = (dx: number, sure = true, score = 5) => ({ sure, info: { score }, marks: names.map((name, i) => ({ name, image: { x: 100 + 40 * i + dx, y: 200 } })) }) as unknown as FoundCourt;
  const best = f(1, true, 7);
  assert.equal(agreedCourt([f(0), best, f(-1), f(50, false)]), best, 'a picture that is not sure does not count');
  assert.equal(agreedCourt([f(0), f(1), f(9), f(0)]), null, 'the camera moved');
  assert.equal(agreedCourt([f(0), f(0), f(0, false)]), null, 'too few sure pictures');
});

test('court finder: marks the app placed itself go with their clip, a coach\'s marks do not', () => {
  const mine: never[] = [], own: never[] = [];
  rememberPlaced(mine, 'clip-a');
  assert.ok(isPlaced(mine) && !isStale(mine, 'clip-a') && isStale(mine, 'clip-b'));
  assert.ok(!isPlaced(own) && !isStale(own, 'clip-b'));
});
