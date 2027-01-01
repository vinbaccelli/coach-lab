// "Auto swing path" with our own racket model (?try=racket): what the coach may see, and what must stay a hole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSwingPieces } from '@/lib/swingPath/buildPath';
import { loadRacketHeadSource, type RacketHeadTrack } from '@/lib/swingPath/source';
import { fitsLock, playerOf, playerTrack } from '@/lib/racket/player';
import { pictureTime } from '@/lib/racket/reader';
import { aboutTime } from '@/lib/swingPath/range';
import { racketTime } from '@/lib/racket/source';
import { courtScale } from '@/lib/racket/courtScale';
import { MARK_ORDER, markWorld, projectPoint } from '@/lib/analytics/calibration/camera';
import { makeRacketDraw, racketAt, racketRuler, racketRun, speedText, topSpeed } from '@/lib/racket/show';

const PIC = { width: 1280, height: 720 }, MIN = 0.45, F = 1 / 60;
/** A swing of 60 pictures around a hand; the certainty per picture as asked. */
const swing = (score: (i: number) => number): RacketHeadTrack => Array.from({ length: 61 }, (_, i) => {
  const a = -2.6 + 0.08 * i, x = 600 + 2 * i, y = 400;
  return { t: 5 + i * F, x: x + 120 * Math.cos(a), y: y + 120 * Math.sin(a), score: score(i), handle: { x, y, score: score(i) }, foot: { x, y: 520 } };
});
const range = { start: 5, end: 6 };

test('racket path: seen everywhere is one piece; a hole splits it and no point lies in the hole', () => {
  const whole = buildSwingPieces(swing(() => 0.9), range, PIC, MIN);
  assert.ok(whole.ok); assert.deepEqual(whole.breaks, []);
  const holed = buildSwingPieces(swing((i) => (i >= 30 && i < 34 ? 0.44 : 0.9)), range, PIC, MIN);
  assert.ok(holed.ok); assert.equal(holed.breaks.length, 1);
  const b = holed.breaks[0];
  assert.ok(holed.times[b - 1] <= 5 + 29 * F + 1e-6 && holed.times[b] >= 5 + 34 * F - 1e-6);
  assert.ok(!holed.times.some((t) => t > 5 + 29.01 * F && t < 5 + 33.99 * F));
});

test('racket path: one uncertain picture is a hole too, and an uncertain swing gives no path', () => {
  const one = buildSwingPieces(swing((i) => (i === 20 ? 0.1 : 0.9)), range, PIC, MIN);
  assert.ok(one.ok); assert.equal(one.breaks.length, 1);
  assert.deepEqual(buildSwingPieces(swing(() => 0.44), range, PIC, MIN), { ok: false, reason: 'not-seen' });
  assert.deepEqual(buildSwingPieces(swing((i) => (i < 25 ? 0.9 : 0)), range, PIC, MIN), { ok: false, reason: 'not-seen' });
});

test('racket on the picture: only in its own picture, never below the limit, no speed across a hole', () => {
  const run = racketRun(swing((i) => (i >= 30 && i < 34 ? 0.3 : 0.9)), MIN);
  assert.ok(racketAt([run], 5 + 10.5 * F)?.tip); assert.equal(racketAt([run], 5 + 10.5 * F)!.t, 5 + 10 * F);
  assert.equal(racketAt([run], 5 + 31 * F)!.tip, null);
  assert.equal(racketAt([run], 4.9), null); assert.equal(racketAt([run], 6.1), null);
  assert.equal(run.list[29].speed, null); assert.equal(run.list[34].speed, null); assert.ok(run.list[28].speed! > 0);
});

test('racket speed: a share of the fastest; km/h only with a marked court, rounded down', () => {
  const run = racketRun(swing(() => 0.9), MIN), top = topSpeed([run])!;
  assert.equal(speedText(top, top, null), '100%'); assert.equal(speedText(top / 2, top, null), '50%');
  assert.equal(speedText(null, top, null), null);
  assert.equal(speedText(1000, 1000, 0.0214), '100% · at least 75 km/h');
  const wild = racketRun(swing(() => 0.9).map((p, i) => (i === 40 ? { ...p, x: p.x + 300 } : p)), MIN);
  assert.ok(topSpeed([wild])! < 40 * top);
});

test('racket speed: metres per pixel at the feet, only with a court marked', () => {
  assert.equal(courtScale([], null), undefined);
  // A camera 6 m up and 12 m behind the near baseline, looking level at the court (focal length 1100 px).
  const P = [[1100, 640, 0, 640 * 24], [0, 200, -1100, 1100 * 6 + 200 * 24], [0, 1, 0, 24]];
  const marks = MARK_ORDER.slice(0, 8).map((name) => ({ name, image: projectPoint(P, markWorld(name))! }));
  const scale = courtScale(marks, null);
  assert.ok(scale);
  const y = -11.885, foot = projectPoint(P, { x: 0, y, z: 0 })!, true_ = (24 + y) / 1100;
  assert.ok(Math.abs(scale(foot)! / true_ - 1) < 0.02, `${scale(foot)} instead of ${true_}`);
});

test('racket speed without a court: the racket itself is the ruler', () => {
  // A racket of 120 px turning 0.08 rad per picture, seen shorter in half of the pictures, twice with a tip far too long: 0.685 m / 120 px.
  const track = swing(() => 0.9).map((p, i) => { const k = i % 2 ? 0.6 : i === 10 || i === 40 ? 2 : 1; return { ...p, x: p.handle!.x + (p.x - p.handle!.x) * k, y: p.handle!.y + (p.y - p.handle!.y) * k }; });
  assert.ok(Math.abs(racketRuler(racketRun(track, MIN))! / (0.685 / 120) - 1) < 0.02);
  assert.equal(racketRuler(racketRun(track.slice(0, 15), MIN)), null, 'seen too rarely');
  const said = (o: object) => { const t: string[] = [], ctx = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 1 }) : k === 'fillText' ? (x: string) => t.push(x) : () => undefined), set: () => true }) as CanvasRenderingContext2D; makeRacketDraw([racketRun(swing(() => 0.9), MIN)], { racket: true, speed: true, ...o })(ctx, 5.5, { dx: 0, dy: 0, sx: 1, sy: 1 }); return t[0]; };
  assert.match(said({}), /% · about 10 km\/h$/); assert.match(said({ metresPerPx: () => 0.02 }), /% · at least 40 km\/h$/); assert.match(said({ slowFactor: 4 }), /% · about 50 km\/h$/);
});

test('player: height and middle from the skeleton, a stranger for one moment is ignored', () => {
  const kps = (x: number) => [['nose', 100], ['left_shoulder', 135], ['right_shoulder', 135], ['left_hip', 190], ['right_hip', 190], ['left_ankle', 276], ['right_ankle', 270]].map(([name, y]) => ({ name: name as string, x, y: y as number, score: 0.9 }));
  const p = playerOf(0, kps(300))!;
  assert.ok(Math.abs(p.h - 200) < 1); assert.equal(p.x, 300); assert.ok(Math.abs(p.y - 186) < 1);
  assert.equal(playerOf(0, kps(300).filter((k) => !k.name.includes('ankle'))), null);
  const track = playerTrack(Array.from({ length: 9 }, (_, i) => playerOf(i, kps(i === 4 ? 900 : 300 + i))))!;
  assert.ok(Math.abs(track.at(4).x - 304) < 3); assert.ok(Math.abs(track.at(2.5).x - 302.5) < 1e-6);
  assert.equal(playerTrack([null, null, p]), null);
});

test('time between pictures: skipped ones and rounded times do not matter', () => {
  const t = [0, 1, 2, 4, 5, 6, 8, 9, 10, 11].map((n) => Math.round(n * 1000 / 60) / 1000);
  assert.ok(Math.abs(pictureTime(t)! - 1 / 60) < 3e-4);
  assert.equal(pictureTime([0, 0.1]), null);
});

test('without ?try=racket: no detector, and the page loads nothing of it', async () => {
  assert.equal(await loadRacketHeadSource({ src: 'x', width: 1, height: 1 }), null);
  const page = readFileSync('app/analysis/page.tsx', 'utf8');
  assert.match(page, /const AutoSwingPathHost = dynamic\(\(\) => import\('@\/components\/AutoSwingPathHost'\), \{ ssr: false \}\);/);
  assert.match(page, /\{autoSwingOn && \(\s*<AutoSwingPathHost/);
  for (const f of ['app/analysis/page.tsx', 'components/Canvas.tsx', 'components/ToolPalette.tsx']) assert.doesNotMatch(readFileSync(f, 'utf8'), /^import (?!type).*(lib\/racket|lib\/swingPath|useAutoSwingPath|AutoSwingPathCard)/m, f);
});

test('slow device: told before it starts, every second picture saves the networks half of their time', () => {
  const fast = racketTime(1.5, 1 / 60, 40), slow = racketTime(1.5, 1 / 60, 700);
  assert.equal(fast.slow, false); assert.equal(slow.slow, true);
  assert.ok(slow.everySecond < 0.6 * slow.seconds && slow.everySecond > 0.5 * slow.seconds);
  assert.ok(Math.abs(racketTime(1.5, 1 / 240, 700).seconds - slow.seconds) < 1, 'a 240 a second file is looked at 60 times a second');
  assert.equal(aboutTime(43), 'about 40 seconds'); assert.equal(aboutTime(100), 'about 2 minutes'); assert.equal(aboutTime(290), 'about 5 minutes');
});

test('the generated video draws the racket with the drawings', () => {
  const src = readFileSync('components/Canvas.tsx', 'utf8'), body = /drawExportOverlay: \(ctx, mediaTime[\s\S]*?\n {6}\},\n/.exec(src)![0];
  assert.match(body, /if \(opts\.drawings\) \{[\s\S]*frozen\.racket\(ctx, mediaTime/);
});

test('a locked player: somebody of another size is never taken for them', () => {
  assert.equal(fitsLock(230, null), true);
  assert.equal(fitsLock(230, { y0: 400, y1: 605 }), true, 'the near player');
  assert.equal(fitsLock(230, { y0: 440, y1: 590 }), true, 'the near player, crouching');
  assert.equal(fitsLock(230, { y0: 330, y1: 385 }), false, 'the far player');
  assert.equal(fitsLock(65, { y0: 400, y1: 605 }), false, 'the near player locked, the far one found');
});
