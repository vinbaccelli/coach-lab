// AI Analytics A2 + A3: court calibration from taps, and ball speed with confidence tiers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyH, calibrateCourt, COURT_POINTS, courtToImage, groundScaleAt, imageToCourt, type CourtPointName, type Mat3, type Tap } from '@/lib/analytics/calibration/court';
import { estimateSpeed, GRAVITY, SPEED_TIERS_VALIDATED_AGAINST_RADAR } from '@/lib/analytics/speed';
import { trackBall, type BallFrame } from '@/lib/analytics/ball/track';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; };
}

/** A made-up camera behind the near baseline, slightly to the side: court metres -> image px. */
const CAMERA: Mat3 = [62, 14, 330, 5, -20, 1010, 0, -0.0007, 1];
const NAMES: CourtPointName[] = ['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service'];

function taps(names: CourtPointName[], noisePx = 0, seed = 1): Tap[] {
  const r = rng(seed);
  return names.map((name) => {
    const p = applyH(CAMERA, COURT_POINTS[name])!;
    return { name, image: { x: p.x + noisePx * r(), y: p.y + noisePx * r() } };
  });
}

test('calibration: exact taps recover the court to the millimetre in both directions', () => {
  const c = calibrateCourt(taps(NAMES))!;
  assert.ok(c.rmsPx < 1e-6, `rms ${c.rmsPx}`);
  // A point that was never tapped: the net post line at mid-court.
  const truthImg = applyH(CAMERA, { x: 3, y: 11.885 })!;
  const back = imageToCourt(c, truthImg)!;
  assert.ok(Math.hypot(back.x - 3, back.y - 11.885) < 0.001);
  const fwd = courtToImage(c, { x: 3, y: 11.885 })!;
  assert.ok(Math.hypot(fwd.x - truthImg.x, fwd.y - truthImg.y) < 0.01);
});

test('calibration: 2 px tap error gives a court position good to a few centimetres, and flags the worst tap', () => {
  const t = taps(NAMES, 2, 5);
  t[3].image.x += 25; // one badly placed tap
  const c = calibrateCourt(t)!;
  assert.equal(c.worst.name, 'far_right_baseline');
  assert.ok(c.worst.px > 5);
  const good = calibrateCourt(taps(NAMES, 2, 5))!;
  const truth = applyH(CAMERA, { x: 4, y: 6 })!;
  const p = imageToCourt(good, truth)!;
  assert.ok(Math.hypot(p.x - 4, p.y - 6) < 0.15, `${Math.hypot(p.x - 4, p.y - 6)} m off`);
});

test('calibration: fewer than 4 taps, or collinear taps, are refused', () => {
  assert.equal(calibrateCourt(taps(NAMES.slice(0, 3))), null);
  const line = taps(['near_left_baseline', 'near_center_baseline', 'near_right_baseline', 'near_left_baseline']);
  assert.equal(calibrateCourt(line), null);
});

/** Frames of a free-flying ball: image-space path with vertical acceleration `ay` px/s². */
function flight(ay: number, vx: number, vy: number, fps: number, noise = 1, x0 = 900, y0 = 700, dur = 0.6, seed = 3): BallFrame[] {
  const r = rng(seed);
  const n = Math.round(dur * fps);
  const out: BallFrame[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / fps;
    out.push({ t, candidates: [{ x: x0 + vx * t + noise * r(), y: y0 + vy * t + 0.5 * ay * t * t + noise * r(), score: 0.9 }] });
  }
  return out;
}
const TRACK = (fps: number) => ({ fps, frameDiagPx: Math.hypot(1920, 1080) });

test('speed: gravity alone recovers the speed (0.01 m/px, 20 m/s sideways) within 4%', () => {
  const s = 0.01;
  const fps = 60;
  const seg = trackBall(flight(GRAVITY / s, 2000, -300, fps), TRACK(fps)).segments[0];
  const r = estimateSpeed(seg, { fps });
  const t = r.t - seg.start; // the time the speed was read, since contact
  const vy = -300 + (GRAVITY / s) * t;
  const truthKmh = Math.hypot(2000, vy) * s * 3.6;
  assert.ok(r.kmh !== null && Math.abs(r.kmh - truthKmh) / truthKmh < 0.04, `${r.kmh} vs ${truthKmh}`);
  assert.equal(r.tier, 'estimate', 'no court calibration: never better than an estimate');
  assert.equal(r.scaleSource, 'gravity');
});

test('speed: 30 fps is an estimate even with a good court cross-check', () => {
  const cal = calibrateCourt(taps(NAMES))!;
  const p0 = { x: 900, y: 700 };
  const scale = groundScaleAt(cal, p0, { x: 1, y: 0 })!;
  const seg = trackBall(flight(GRAVITY / scale, 1500 / 1, -200, 30, 1, p0.x, p0.y, 0.8), TRACK(30)).segments[0];
  const r = estimateSpeed(seg, { fps: 30, calibration: cal });
  assert.equal(r.tier, 'estimate');
  assert.match(r.why, /30 fps/);
});

test('speed: 60 fps, clean flight, court scale agreeing with gravity scale -> measured', () => {
  const cal = calibrateCourt(taps(NAMES))!;
  const p0 = { x: 900, y: 700 };
  const scale = groundScaleAt(cal, p0, { x: 1, y: 0 })!;
  const seg = trackBall(flight(GRAVITY / scale, 1800, -150, 60, 0.7, p0.x, p0.y, 0.7), TRACK(60)).segments[0];
  const r = estimateSpeed(seg, { fps: 60, calibration: cal });
  assert.ok(r.scaleDisagreement !== null && r.scaleDisagreement < 0.15, `disagreement ${r.scaleDisagreement}`);
  assert.equal(r.tier, 'measured');
});

test('speed: court scale 2x off the gravity scale (high ball / not side-on) -> estimate, with the reason', () => {
  const cal = calibrateCourt(taps(NAMES))!;
  const p0 = { x: 900, y: 700 };
  const scale = groundScaleAt(cal, p0, { x: 1, y: 0 })!;
  const seg = trackBall(flight(GRAVITY / (scale * 2), 1800, -150, 60, 0.7, p0.x, p0.y, 0.7), TRACK(60)).segments[0];
  const r = estimateSpeed(seg, { fps: 60, calibration: cal });
  assert.equal(r.tier, 'estimate');
  assert.match(r.why, /disagree/);
});

test('speed: a flight with no downward arc cannot be measured (unavailable, not a made-up number)', () => {
  const seg = trackBall(flight(0, 2000, 0, 60), TRACK(60)).segments[0];
  const r = estimateSpeed(seg, { fps: 60 });
  assert.equal(r.tier, 'unavailable');
  assert.equal(r.kmh, null);
});

test('speed: an implausible result is refused', () => {
  const seg = trackBall(flight(GRAVITY / 0.05, 3000, -100, 60), TRACK(60)).segments[0]; // 0.05 m/px -> hundreds of m/s
  const r = estimateSpeed(seg, { fps: 60 });
  assert.equal(r.tier, 'unavailable');
  assert.match(r.why, /plausible/);
});

test('the tiers are flagged as not yet validated against a radar', () => {
  assert.equal(SPEED_TIERS_VALIDATED_AGAINST_RADAR, false);
});

test('speed: a "60 fps" phone clip (59.94, or 58.8 as measured from frame timing) still counts as 60 fps', () => {
  const cal = calibrateCourt(taps(NAMES))!;
  const p0 = { x: 900, y: 700 };
  const scale = groundScaleAt(cal, p0, { x: 1, y: 0 })!;
  for (const fps of [59.94, 58.8]) {
    const seg = trackBall(flight(GRAVITY / scale, 1800, -150, fps, 0.7, p0.x, p0.y, 0.7), TRACK(fps)).segments[0];
    assert.equal(estimateSpeed(seg, { fps, calibration: cal }).tier, 'measured', `${fps} fps`);
  }
  const seg30 = trackBall(flight(GRAVITY / scale, 1800, -150, 30, 0.7, p0.x, p0.y, 0.8), TRACK(30)).segments[0];
  assert.equal(estimateSpeed(seg30, { fps: 30, calibration: cal }).tier, 'estimate');
});
