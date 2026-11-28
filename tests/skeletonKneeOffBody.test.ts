// Regression: after a serve landing both knees were detected ~90 px off the body (on the umpire's
// chair) for about a second while the ankles were right: bones crossing the thighs, wrong knee
// angles in the data column. All neighbours carried the same error, so the local checks kept it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTrack } from '../lib/skeletonValidate';

type Pts = Record<string, [number, number]>;
const stand: Pts = { left_shoulder: [200, 100], right_shoulder: [240, 100], left_hip: [205, 185], right_hip: [235, 185], left_knee: [205, 243], right_knee: [235, 243], left_ankle: [205, 303], right_ankle: [235, 303] };
const sample = (t: number, p: Pts) => ({ t, kps: Object.entries(p).map(([name, [x, y]]) => ({ name, x, y, score: 0.9 })) });
const score = (s: ReturnType<typeof sample>, n: string) => s.kps.find((k) => k.name === n)!.score;
const run = (frames: Pts[]) => validateTrack(frames.map((p, i) => sample(i / 30, p))).samples;

test('knees far off the body for many frames are dropped, ankles and hips kept', () => {
  // Landing: trunk bent over (short), knees detected 90 px to the right, ankles under the hips.
  const bent: Pts = { ...stand, left_shoulder: [205, 140], right_shoulder: [235, 140], left_knee: [300, 215], right_knee: [320, 225] };
  const out = run([...Array.from({ length: 60 }, () => stand), ...Array.from({ length: 30 }, () => bent)]);
  for (const s of out.slice(60)) {
    assert.ok(score(s, 'left_knee') < 0.2 && score(s, 'right_knee') < 0.2, 'knees dropped');
    assert.ok(score(s, 'left_ankle') > 0.5 && score(s, 'left_hip') > 0.5, 'ankle and hip kept');
  }
  for (const s of out.slice(0, 60)) assert.ok(score(s, 'left_knee') > 0.5, 'normal frames untouched');
});

test('a deep bend with real bone lengths is left alone', () => {
  const squat: Pts = { ...stand, left_hip: [205, 215], right_hip: [235, 215], left_shoulder: [205, 150], right_shoulder: [235, 150], left_knee: [255, 245], right_knee: [285, 245], left_ankle: [205, 303], right_ankle: [235, 303] };
  const out = run([...Array.from({ length: 30 }, () => stand), ...Array.from({ length: 30 }, () => squat)]);
  for (const s of out) assert.ok(score(s, 'left_knee') > 0.5 && score(s, 'right_knee') > 0.5);
});

test('a zoom-in (everything 1.6x bigger) is left alone', () => {
  const zoom: Pts = Object.fromEntries(Object.entries(stand).map(([n, [x, y]]) => [n, [x * 1.6, y * 1.6]])) as Pts;
  const out = run([...Array.from({ length: 30 }, () => stand), ...Array.from({ length: 30 }, () => zoom)]);
  for (const s of out) assert.ok(score(s, 'left_knee') > 0.5 && score(s, 'right_knee') > 0.5);
});
