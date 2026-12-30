// The court of a clip filmed by hand (?try=court): followed from picture to picture (findCourt.ts followCourt) and used per moment (steadyCourt.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraPlace, findCourt, followCourt, type FoundCourt } from '@/lib/analytics/calibration/findCourt';
import { agreedCourt, cameraMoved, sameCamera } from '@/lib/analytics/calibration/clipCourt';
import { movingInsights, placeAt, type CourtTrack } from '@/lib/analytics/calibration/steadyCourt';
import { rallyInsights } from '@/lib/analytics/rally';
import { EMPTY_MANUAL } from '@/lib/analytics/manualBall';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { drawCourt, scene, trueSpot, type Scene } from './helpers/drawCourt';

// A phone behind the court that turns a little between pictures: the picture moves by up to about 20 px at a time.
const base = scene('back', 0), at = (i: number): Scene => ({ ...base, look: [base.look[0] + 0.45 * i, base.look[1], base.look[2] + 0.12 * i], roll: base.roll + 0.004 * i });
const pics = [0, 1, 2, 3].map((i) => drawCourt(at(i)));
const found: FoundCourt[] = [findCourt(pics[0])];
for (let i = 1; i < 4; i++) { const f = followCourt(pics[i], found[i - 1]); assert.ok(f, `picture ${i} followed`); found.push(f); }
const track: CourtTrack = { w: base.w, h: base.h, at: found.map((f, i) => ({ t: 1 + i * 0.4, H: f.toImage, bend: f.bend })) };

test('moving camera: the court is followed, and a floor point gets its true place in every picture and between two', () => {
  const spots = [[2, 5], [6, 9], [4, 18], [1, 21]];
  found.forEach((_, i) => { for (const [x, y] of spots) {
    const seen = trueSpot(at(i), x, y, 0)!, p = placeAt(track, 1 + i * 0.4, seen)!;
    assert.ok(Math.hypot(p.x - x, p.y - y) < 0.15, `picture ${i}: (${x}, ${y}) read as (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`);
  } });
  const mid = trueSpot(at(1.5), 4, 18, 0)!, p = placeAt(track, 1.6, mid)!;
  assert.ok(Math.hypot(p.x - 4, p.y - 18) < 0.4, `between two pictures (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`);
});

test('moving camera: a picture with another court or none at all is not followed', () => {
  const other = drawCourt(scene('side', 2)), plain = { ...pics[0], data: new Uint8ClampedArray(pics[0].data.length).fill(120) };
  assert.equal(followCourt(plain, found[0]), null);
  const wrong = followCourt({ ...other }, found[0]);
  assert.ok(!wrong || !sameCamera([...found, wrong].map((f) => ({ found: f, w: base.w, h: base.h })))[4]);
  assert.deepEqual(sameCamera(found.map((f) => ({ found: f, w: base.w, h: base.h }))), [true, true, true, true]);
  assert.ok(cameraPlace(found[0], base.w, base.h));
});

test('moving camera: told from a still one, and a small doubt is neither', () => {
  assert.equal(agreedCourt(found), null); assert.equal(cameraMoved(found), true);
  assert.equal(cameraMoved([found[0], found[0], found[0]]), false); assert.equal(agreedCourt([found[0], found[0], found[0]]), found[0]);
  assert.equal(cameraMoved(found.slice(0, 2)), false, 'two pictures are not enough');
});

/** One shot at 1.0 s from (4, 0.5), its bounce at `t` on (6, 19), as the moving camera saw them. */
function played(t: number, i: number): AnalyticsResult {
  const feet = trueSpot(at(0), 4, 0.5, 0)!, b = trueSpot(at(i), 6, 19, 0)!;
  return { start: 0, end: 4, frames: [], poses: [], fps: 30, w: base.w, h: base.h, ms: 1, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false,
    ball: { segments: [], events: [{ t, x: b.x, y: b.y, kind: 'bounce', angleDeg: 90 }] },
    shots: [{ n: 1, t: 1, kind: 'forehand', hand: 'right', wrist: feet, contact: feet, feet, ballConfirmed: true, peakWristSpeed: 9, contactHeight: 0.5 }] } as unknown as AnalyticsResult;
}

test('moving camera: a landing gets its true place and stays where it was seen in the picture', () => {
  const a = played(2.2, 3), s = movingInsights(a, track, 1, EMPTY_MANUAL), l = s.shots[0].landing!;
  assert.ok(l.court && Math.hypot(l.court.x - 6, l.court.y - 19) < 0.3, JSON.stringify(l.court)); assert.equal(l.inside, true);
  assert.deepEqual(l.image, { x: a.ball.events[0].x, y: a.ball.events[0].y });
});

test('moving camera: no place where the court was not sure, and a clip without any court is as without marks', () => {
  const lost: CourtTrack = { ...track, at: track.at.map((c, i) => (i === 3 ? { ...c, H: null } : c)) }, a = played(2.2, 3), l = movingInsights(a, lost, 1, EMPTY_MANUAL).shots[0].landing!;
  assert.equal(l.court, null); assert.equal(l.inside, null); assert.equal(l.t, 2.2); assert.ok(Number.isFinite(l.image.x));
  const none: CourtTrack = { ...track, at: track.at.map((c) => ({ ...c, H: null })) };
  assert.deepEqual(movingInsights(a, none, 1, EMPTY_MANUAL), rallyInsights(a, null, 1, EMPTY_MANUAL));
});
