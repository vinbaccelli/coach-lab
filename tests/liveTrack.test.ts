import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DrawPace, LiveTrack, LIVE_RULES, pictureOnScreen, type LiveJoint } from '../lib/liveTrack';
import { bestPersonYoloxCoco } from '../lib/rtmpose/core';
import { tryNames } from '../lib/tryFeature';

const NAMES = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'];
const BASE: Array<[number, number]> = [[100, 20], [103, 17], [97, 17], [106, 20], [94, 20], [118, 50], [82, 50], [128, 80], [72, 80], [134, 108], [66, 108], [112, 110], [88, 110], [114, 155], [86, 155], [115, 200], [85, 200]];
const body = (dx = 0, dy = 0): LiveJoint[] => BASE.map(([x, y], i) => ({ x: x + dx, y: y + dy, score: 0.9, name: NAMES[i] }));
const H = 183; // body height of BASE
const F = 1 / 60;

test('a known picture is answered exactly, one between two known ones lies between them', () => {
  const l = new LiveTrack();
  l.push(1, body(0)); l.push(1.05, body(10));
  assert.ok(Math.abs(l.poseAt(1.05, 0)![5].x - 128) < 0.6);
  const mid = l.poseAt(1.025, 1000)![5].x;
  assert.ok(mid > 121 && mid < 125, String(mid));
});

test('the newest result is carried on to the picture on screen, by media time: the same at every speed', () => {
  const at = (rate: number) => {
    const l = new LiveTrack({ ...LIVE_RULES, easeMs: 0 });
    for (let i = 0; i <= 6; i++) { l.push(i * 3 * F, body(i * 9)); l.poseAt(i * 3 * F, (i * 50) / rate); }
    return l.poseAt(21 * F, 350 / rate)![11].x - BASE[11][0];
  };
  const x = at(1); // the hip is really at 63, the newest result says 54
  assert.ok(x > 58 && x < 66, String(x));
  assert.equal(at(0.25), x); assert.equal(at(0.1), x);
});

test('no overshoot: after a stop and after a turn the joint is not carried far past the body', () => {
  for (const back of [0, -9]) {
    const l = new LiveTrack({ ...LIVE_RULES, easeMs: 0 });
    let dx = 0, t = 0;
    for (let i = 0; i < 8; i++) { l.push(t, body(dx)); dx += 9; t += 3 * F; }
    const peak = dx - 9;
    for (let i = 0; i < 3; i++) { l.push(t, body(peak + back * (i + 1))); const x = l.poseAt(t + 3 * F, 0)![9].x - BASE[9][0]; assert.ok(x < peak + 0.03 * H, `${back} ${i} ${x} peak ${peak}`); t += 3 * F; }
  }
});

test('a prediction is limited however late the next result is, and ends after a second', () => {
  const l = new LiveTrack();
  l.push(0, body(0)); l.push(0.05, body(20));
  const x = l.poseAt(0.9, 0)![9].x - BASE[9][0];
  assert.ok(x < 20 + 400 * LIVE_RULES.tauBody + 1, String(x));
  assert.equal(l.poseAt(1.2, 10), null);
});

test('one lone wrong place is ignored, a place that is confirmed is taken', () => {
  const l = new LiveTrack();
  for (let i = 0; i < 4; i++) l.push(i * F, body(0));
  const wrong = body(0); wrong[9] = { ...wrong[9], x: 400, y: 300 };
  l.push(4 * F, wrong);
  assert.ok(Math.abs(l.poseAt(4 * F, 0)![9].x - 134) < 2);
  l.push(5 * F, wrong);
  assert.ok(Math.abs(l.poseAt(5 * F, 500)![9].x - 400) < 2);
  assert.equal(l.stats.lone, 1);
});

test('left and right do not trade places for a moment, but a detector that insists is followed', () => {
  const l = new LiveTrack();
  const swapped = () => { const b = body(0); for (const j of [5, 7, 9]) { const p = b[j], q = b[j + 1]; b[j] = { ...q, name: p.name }; b[j + 1] = { ...p, name: q.name }; } return b; };
  for (let i = 0; i < 5; i++) l.push(i * 0.05, body(0));
  l.push(0.25, swapped());
  const k = l.poseAt(0.25, 0)!;
  assert.ok(Math.abs(k[9].x - 134) < 2 && k[9].name === 'left_wrist');
  l.push(0.3, body(0));
  assert.ok(Math.abs(l.poseAt(0.3, 0)![9].x - 134) < 2);
  for (let i = 0; i < 14; i++) l.push(0.35 + i * 0.05, swapped());
  assert.ok(Math.abs(l.poseAt(1.0, 5000)![9].x - 66) < 3);
});

test('a joint that is missed once stays, a joint that is gone fades and does not blink', () => {
  const l = new LiveTrack();
  const without = () => { const b = body(0); b[9] = { ...b[9], score: 0.05 }; return b; };
  let wall = 0, toggles = 0, was = true;
  const draw = (t: number) => { const k = l.poseAt(t, wall)![9]; const on = k.score >= 0.2; if (on !== was) toggles++; was = on; return k; };
  for (let i = 0; i < 40; i++) { l.push(i * F, i % 3 === 1 ? without() : body(0)); draw(i * F); wall += 16.7; }
  assert.equal(toggles, 0);
  const seen: number[] = [];
  for (let i = 40; i < 75; i++) { l.push(i * F, without()); seen.push(draw(i * F).a!); wall += 16.7; }
  assert.equal(toggles, 1);
  assert.ok(seen.some((a) => a > 0.2 && a < 0.8), 'it fades');
  assert.ok(seen.every((a, i) => !i || a <= seen[i - 1]), 'without coming back');
});

test('a still player with a noisy detector shakes less than the detector', () => {
  let r = 3; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 3;
  const l = new LiveTrack(); let raw = 0, drawn = 0, pr = 0, pd = 0;
  for (let i = 0; i < 200; i++) {
    const b = body(0).map((k) => ({ ...k, x: k.x + rnd(), y: k.y + rnd() }));
    l.push(i * 0.05, b); const x = l.poseAt(i * 0.05 + 0.03, i * 50)![9].x;
    if (i > 5) { raw += Math.abs(b[9].x - pr); drawn += Math.abs(x - pd); }
    pr = b[9].x; pd = x;
  }
  assert.ok(drawn < 0.75 * raw, `${drawn} ${raw}`);
});

test('after a jump nothing old is carried on; pictures already seen stay known', () => {
  const l = new LiveTrack();
  for (let i = 0; i < 10; i++) l.push(i * 0.05, body(i * 5));
  l.jump();
  assert.equal(l.poseAt(0.9, 0), null, 'not continued across the jump');
  assert.ok(l.poseAt(0.2, 100), 'seen before');
  assert.equal(l.knows(0.2), true); assert.equal(l.knows(0.21), false);
  l.clear();
  assert.equal(l.poseAt(0.2, 200), null);
});

test('a result that arrives after a seek belongs to the picture it was made from', () => {
  const l = new LiveTrack();
  l.push(1, body(0)); const run = l.runId;
  l.jump(); l.push(1.05, body(5), run);
  assert.equal(l.poseAt(1.5, 0), null);
  assert.ok(l.poseAt(1.05, 0));
});

test('two pictures with a cut between them are not blended', () => {
  const l = new LiveTrack();
  l.push(1, body(0)); l.push(1.1, body(600));
  const x = l.poseAt(1.05, 0)![5].x;
  assert.ok(x < 160, String(x));
});

test('played again, a sparse first pass does not hide the results of this pass', () => {
  const l = new LiveTrack();
  for (let i = 0; i < 4; i++) l.push(i * 0.8, body(i));
  l.jump();
  l.push(0.3, body(0));
  for (let t = 0.3; t < 0.79; t += F) assert.ok(l.poseAt(t, t * 1000), String(t));
});

test('the media time of the picture on screen: what the browser reports, else currentTime', () => {
  assert.equal(pictureOnScreen(1.0, { currentTime: 1.05, seeking: false }), 1.0);
  assert.equal(pictureOnScreen(null, { currentTime: 1.05, seeking: false }), 1.05);
  assert.equal(pictureOnScreen(1.0, { currentTime: 3, seeking: false }), 3);
  assert.equal(pictureOnScreen(1.0, { currentTime: 3, seeking: true }), 1.0);
});

test('the list of known pictures is in time order and follows new results', () => {
  const l = new LiveTrack();
  l.push(2, body(0)); l.push(1, body(3));
  assert.deepEqual(l.frames().map((f) => f.timeSeconds), [1, 2]);
  l.push(1.5, body(1));
  assert.deepEqual(l.frames().map((f) => f.timeSeconds), [1, 1.5, 2]);
  l.clear(); assert.equal(l.frames().length, 0);
});

test('memory stays limited', () => {
  const l = new LiveTrack();
  for (let i = 0; i < 3300; i++) l.push(i * F, body(0));
  assert.equal(l.size, 3000);
  assert.ok(l.knows(3299 * F));
});

test('?try=live is one of the names', () => assert.deepEqual(tryNames('?try=live,sound'), ['live', 'sound']));

test('nobody followed yet: the tall person near the middle, not the surest one at the side or one cut off at the bottom', () => {
  const N = 52 * 52 + 26 * 26 + 13 * 13, out = new Float32Array(N * 85);
  const put = (cx: number, cy: number, w: number, h: number, s: number) => { const gx = Math.floor(cx / 8), gy = Math.floor(cy / 8), o = (gy * 52 + gx) * 85; out.set([cx / 8 - gx, cy / 8 - gy, Math.log(w / 8), Math.log(h / 8), s, 1], o); };
  put(380, 120, 20, 60, 0.95); // sure, at the side
  put(200, 170, 25, 70, 0.7); // the player
  put(210, 380, 60, 72, 0.8); // a head in front of the camera
  const x = (f?: { w: number; h: number }, prefer?: { x: number; y: number; w: number; h: number }) => { const b = bestPersonYoloxCoco(out, 1, 0.3, prefer, 416, f)!; return Math.round(b.x + b.w / 2); };
  assert.equal(x(), 380, 'as before without the size');
  assert.equal(x({ w: 416, h: 416 }), 200);
  assert.equal(x({ w: 416, h: 416 }, { x: 370, y: 90, w: 20, h: 60 }), 380, 'somebody followed stays followed');
});

test('covers: known pictures without a gap over 0.1 s', () => {
  const l = new LiveTrack();
  for (let i = 0; i < 10; i++) l.push(1 + i * 0.05, body(i));
  assert.equal(l.covers(1.01, 1.4), true); assert.equal(l.covers(1.01, 1.5), false); assert.equal(l.covers(0.9, 1.2), false);
  l.push(1.7, body(12));
  assert.equal(l.covers(1.3, 1.7), false);
});

test('the drawing slows down only while the video loses pictures, and says when the second video has to go', () => {
  const p = new DrawPace(); const q = (droppedVideoFrames: number, totalVideoFrames: number) => ({ droppedVideoFrames, totalVideoFrames });
  assert.equal(p.gapMs(q(0, 0), 0), 0); assert.equal(p.gapMs(q(0, 30), 500), 0);
  assert.equal(p.gapMs(q(2, 60), 1000), 30); assert.equal(p.heavy, false);
  assert.equal(p.gapMs(q(2, 90), 11_100), 0, 'and picks up again');
  p.gapMs(q(12, 120), 11_700); assert.equal(p.heavy, false); p.gapMs(q(22, 150), 12_300); assert.equal(p.heavy, true);
  p.restart(); assert.equal(p.heavy, false);
  assert.equal(new DrawPace().gapMs(undefined, 5), 0, 'a browser that reports nothing');
});
