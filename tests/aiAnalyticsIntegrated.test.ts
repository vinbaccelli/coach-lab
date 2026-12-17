// AI Analytics D1 (motion ball finder), D3 (shots) and D4 (contact -> bounce speed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectMovingBalls, ballColourScore } from '@/lib/analytics/ball/motionDetect';
import { detectShots, guessHand, type Kp, type PoseSample } from '@/lib/analytics/shots';
import { hitToBounceSpeed } from '@/lib/analytics/speed';
import { calibrateCourt, COURT_POINTS, applyH, type CourtPointName, type Mat3 } from '@/lib/analytics/calibration/court';
import type { BallTrackResult } from '@/lib/analytics/ball/track';

// ── D1 ──────────────────────────────────────────────────────────────────────────────────────────────
const W = 320, H = 180;
const COURT: [number, number, number] = [60, 110, 80];
const BALL: [number, number, number] = [215, 235, 50];

function frame(draw: Array<{ x: number; y: number; r: number; c: [number, number, number] }>, bg = COURT): Uint8ClampedArray {
  const f = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { f[i * 4] = bg[0]; f[i * 4 + 1] = bg[1]; f[i * 4 + 2] = bg[2]; f[i * 4 + 3] = 255; }
  for (const d of draw) {
    for (let y = Math.max(0, Math.floor(d.y - d.r)); y <= Math.min(H - 1, Math.ceil(d.y + d.r)); y++) {
      for (let x = Math.max(0, Math.floor(d.x - d.r)); x <= Math.min(W - 1, Math.ceil(d.x + d.r)); x++) {
        if ((x - d.x) ** 2 + (y - d.y) ** 2 > d.r * d.r) continue;
        const i = (y * W + x) * 4;
        f[i] = d.c[0]; f[i + 1] = d.c[1]; f[i + 2] = d.c[2];
      }
    }
  }
  return f;
}
/** Balls lying on the court: present, identical, in every frame. */
const LYING = [{ x: 40, y: 150, r: 3, c: BALL }, { x: 260, y: 140, r: 3, c: BALL }, { x: 150, y: 160, r: 3, c: BALL }];

test('D1: a flying ball is found; balls lying on the court are ignored', () => {
  const f = (x: number) => frame([...LYING, { x, y: 60, r: 3, c: BALL }]);
  const r = detectMovingBalls(f(120), f(110), f(100), W, H);
  assert.equal(r.cameraMoved, false);
  assert.equal(r.candidates.length, 1, JSON.stringify(r.candidates));
  assert.ok(Math.hypot(r.candidates[0].x - 120, r.candidates[0].y - 60) < 1.5);
});

test('D1: a moving dark shape (player, shoes) is not a ball; a big moving yellow racket head is not a ball', () => {
  const dark = (x: number) => frame([{ x, y: 100, r: 6, c: [30, 30, 35] }]);
  assert.equal(detectMovingBalls(dark(120), dark(105), dark(90), W, H).candidates.length, 0);
  const racket = (x: number) => frame([{ x, y: 90, r: 16, c: [200, 220, 40] }]);
  assert.equal(detectMovingBalls(racket(150), racket(130), racket(110), W, H).candidates.length, 0);
});

test('D1: a camera move (most pixels change) gives no candidates instead of hundreds', () => {
  const a = frame([], [60, 110, 80]), b = frame([], [90, 140, 110]), c = frame([], [120, 170, 140]);
  const r = detectMovingBalls(c, b, a, W, H);
  assert.equal(r.cameraMoved, true);
  assert.equal(r.candidates.length, 0);
});

test('D1: a blurred ball (a streak, colour mixed with the court) is still found', () => {
  const streak = (x: number) => frame([0, 1, 2, 3, 4, 5].map((k) => ({ x: x + k * 2, y: 70 + k, r: 2, c: [150, 190, 60] as [number, number, number] })));
  const r = detectMovingBalls(streak(150), streak(130), streak(110), W, H);
  assert.equal(r.candidates.length, 1);
  assert.ok(ballColourScore(150, 190, 60) > 0.3);
});

// ── D3 ──────────────────────────────────────────────────────────────────────────────────────────────
/**
 * A right-handed player seen from BEHIND (their right = image right), torso 100 px.
 * The right wrist swings fast around `swings` times; forehand swings end on the right side, backhand on the left.
 */
function player(t: number, swings: Array<{ t: number; side: 1 | -1; high?: boolean }>): Kp[] {
  const cx = 500, shY = 300, hipY = 400;
  let wx = cx + 60, wy = 360;
  for (const s of swings) {
    const u = (t - s.t) / 0.12; // the swing takes about ±0.12 s around contact
    if (Math.abs(u) <= 1) {
      wx = cx + s.side * (40 + 120 * (u + 1)); // sweeps 240 px across on the stroke side
      wy = s.high ? 180 : 340;
    }
  }
  const k = (name: string, x: number, y: number): Kp => ({ name, x, y, score: 0.9 });
  return [
    k('nose', cx, 250), k('left_shoulder', cx - 50, shY), k('right_shoulder', cx + 50, shY),
    k('left_hip', cx - 35, hipY), k('right_hip', cx + 35, hipY),
    k('left_wrist', cx - 70, 380), k('right_wrist', wx, wy),
    k('left_ankle', cx - 30, 560), k('right_ankle', cx + 30, 560),
  ];
}
function poses(swings: Array<{ t: number; side: 1 | -1; high?: boolean }>, dur = 6, fps = 30): PoseSample[] {
  return Array.from({ length: Math.round(dur * fps) }, (_, i) => ({ t: i / fps, kps: player(i / fps, swings) }));
}

test('D3: two forehands and a backhand are found at the right times and classified', () => {
  const swings = [{ t: 1, side: 1 as const }, { t: 2.5, side: -1 as const }, { t: 4, side: 1 as const }];
  const shots = detectShots(poses(swings), null);
  assert.equal(shots.length, 3, JSON.stringify(shots.map((s) => [s.t, s.kind])));
  assert.deepEqual(shots.map((s) => s.kind), ['forehand', 'backhand', 'forehand']);
  shots.forEach((s, i) => assert.ok(Math.abs(s.t - swings[i].t) <= 0.1, `shot ${i + 1} at ${s.t}`));
  assert.ok(shots.every((s) => s.hand === 'right' && !s.ballConfirmed && s.feet));
});

test('D3: an overhead (wrist above the head) is labelled overhead', () => {
  const shots = detectShots(poses([{ t: 2, side: 1, high: true }]), null);
  assert.equal(shots.length, 1);
  assert.equal(shots[0].kind, 'overhead');
});

test('D3: a ball changing direction at the wrist confirms the shot and moves contact to the ball', () => {
  const ball: BallTrackResult = { segments: [], events: [{ kind: 'deflection', t: 1.03, x: 660, y: 345, angleDeg: 120 }] };
  const [s] = detectShots(poses([{ t: 1, side: 1 }]), ball);
  assert.equal(s.ballConfirmed, true);
  assert.equal(s.t, 1.03);
  assert.deepEqual(s.contact, { x: 660, y: 345 });
});

/** The same player filmed in `slow`x slow motion: every movement takes `slow` times longer in media time. */
function slowPoses(swings: Array<{ t: number; side: 1 | -1 }>, slow: number, dur = 6, fps = 30): PoseSample[] {
  return Array.from({ length: Math.round(dur * slow * fps) }, (_, i) => ({ t: i / fps, kps: player(i / fps / slow, swings) }));
}

test('D3: an 8x slow-motion forehand is a shot when the ball changes direction at the racket', () => {
  // Measured on the real slow-motion demo clip: the wrist peaks at 1.7 torso lengths/s (real forehands: 10-13, the swing
  // threshold is 6), so no swing was found and there was no contact circle. The ball's own hit is what finds it.
  const p = slowPoses([{ t: 1, side: 1 }], 8);
  const hit: BallTrackResult = { segments: [], events: [{ kind: 'deflection', t: 8.4, x: 700, y: 345, angleDeg: 120 }] };
  const shots = detectShots(p, hit);
  assert.equal(shots.length, 1, JSON.stringify(shots.map((x) => [x.t, x.kind])));
  assert.equal(shots[0].ballConfirmed, true);
  assert.equal(shots[0].kind, 'forehand');
  assert.equal(shots[0].t, 8.4);
  assert.deepEqual(shots[0].contact, { x: 700, y: 345 });
});

test('D3: slow motion without a hit at the racket finds nothing (no ball, or a direction change far from the hand)', () => {
  const p = slowPoses([{ t: 1, side: 1 }], 8);
  assert.equal(detectShots(p, null).length, 0);
  const far: BallTrackResult = { segments: [], events: [{ kind: 'deflection', t: 8.4, x: 100, y: 600, angleDeg: 120 }] };
  assert.equal(detectShots(p, far).length, 0);
});

test('D3: standing still produces no shots; the faster wrist is the racket hand', () => {
  assert.equal(detectShots(poses([]), null).length, 0);
  assert.equal(guessHand(poses([{ t: 1, side: 1 }])), 'right');
});

// ── D4 ──────────────────────────────────────────────────────────────────────────────────────────────
const CAMERA: Mat3 = [62, 14, 330, 5, -20, 1010, 0, -0.0007, 1];
const NAMES: CourtPointName[] = ['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service'];
const cal = calibrateCourt(NAMES.map((name) => ({ name, image: applyH(CAMERA, COURT_POINTS[name])! })))!;
const img = (x: number, y: number) => applyH(CAMERA, { x, y })!;

test('D4: contact at the baseline, bounce 18 m away 0.9 s later -> 72 km/h average', () => {
  const r = hitToBounceSpeed(1.0, img(4, -0.5), [{ t: 1.9, ...img(4, 17.5) }], cal);
  assert.equal(r.tier, 'estimate');
  assert.ok(r.meters !== null && Math.abs(r.meters - 18) < 0.01);
  assert.ok(r.kmh !== null && Math.abs(r.kmh - 72) < 0.1, `${r.kmh}`);
});

test('D4: no calibration, no bounce, or an implausible bounce -> unavailable with a reason', () => {
  assert.equal(hitToBounceSpeed(1, img(4, 0), [{ t: 1.9, ...img(4, 17) }], null).tier, 'unavailable');
  assert.match(hitToBounceSpeed(1, img(4, 0), [], cal).why, /No bounce/);
  assert.match(hitToBounceSpeed(1, img(4, 0), [{ t: 1.5, ...img(4.5, 0.5) }], cal).why, /not a plausible shot/);
  // The bounce BEFORE the contact is not this shot's bounce.
  assert.match(hitToBounceSpeed(2, img(4, 0), [{ t: 1.5, ...img(4, 17) }], cal).why, /No bounce/);
});

// ── player pick (lib/analytics/followPlayer.ts) ─────────────────────────────────────────────────────
import { NO_PLAYER, pickPlayer, REACQUIRE_SEC, type PlayerPick } from '@/lib/analytics/followPlayer';

/** A person standing at (cx, top) with body height h: four confident joints (head, hands, feet) give the box. */
function person(cx: number, top: number, h: number): Array<{ x: number; y: number; score: number }> {
  return [{ x: cx, y: top, score: 0.9 }, { x: cx - h * 0.2, y: top + h * 0.5, score: 0.9 }, { x: cx + h * 0.2, y: top + h * 0.5, score: 0.9 }, { x: cx, y: top + h, score: 0.9 }];
}
function run(frames: Array<{ t: number; people: Array<ReturnType<typeof person>> }>) {
  let st: PlayerPick = NO_PLAYER;
  return frames.map((f) => { const r = pickPlayer(st, f.people, f.t); st = r.state; return { t: f.t, index: r.index }; });
}

test('player pick: a player first seen only partly in view is picked again after a second, not lost for good', () => {
  // First sighting at 0.4 s: 100 px of a player walking in. Then the full 300 px player, every 1/30 s.
  const frames = [{ t: 0.4, people: [person(200, 500, 100)] }];
  for (let t = 0.43; t < 4; t += 1 / 30) frames.push({ t, people: [person(220, 300, 300)] });
  const r = run(frames);
  const firstGood = r.find((x, i) => i > 0 && x.index === 0)!;
  assert.ok(firstGood && firstGood.t >= 0.4 + REACQUIRE_SEC - 1e-6 && firstGood.t < 0.4 + REACQUIRE_SEC + 0.1, `re-picked at ${firstGood?.t}`);
  assert.ok(r.filter((x) => x.t > 1.6).every((x) => x.index === 0), 'followed from then on');
});

test('player pick: a short loss (an occlusion under a second) keeps the same player; a bystander never replaces them', () => {
  const frames: Array<{ t: number; people: Array<ReturnType<typeof person>> }> = [];
  for (let t = 0; t < 3; t += 1 / 30) {
    const player = person(300 + 20 * t, 300, 300);
    const bystander = person(900, 330, 280);
    frames.push({ t, people: t > 1 && t < 1.5 ? [bystander] : [player, bystander] });
  }
  const r = run(frames);
  // While only the bystander is in view the player is "not in view" (index -1), and after 1.5 s the player is followed again: index 0.
  assert.ok(r.filter((x) => x.t > 1.05 && x.t < 1.45).every((x) => x.index === -1), 'the bystander is not taken for the player');
  assert.ok(r.filter((x) => x.t > 1.6).every((x) => x.index === 0), 'the player is followed again');
});

// ── effect geometry (lib/analytics/effects.ts) ──────────────────────────────────────────────────────
import { ballTail, playerRing, TAIL_MIN_SEC, TAIL_MIN_WIDTH_SHARE } from '@/lib/analytics/effects';
import type { BallSegment } from '@/lib/analytics/ball/track';

/** A flight piece drifting along a line: `n` points from (x0,y0), `dx`,`dy` per point, 1/30 s apart. */
function piece(t0: number, n: number, x0: number, y0: number, dx: number, dy: number, confidence = 0.6): BallSegment {
  const points = Array.from({ length: n }, (_, i) => ({ t: t0 + i / 30, x: x0 + dx * i, y: y0 + dy * i, rawX: 0, rawY: 0, score: 0.9, interpolated: false }));
  return { track: 0, start: points[0].t, end: points[n - 1].t, points, fitX: [0], fitY: [0], rmsPx: 1, confidence } as unknown as BallSegment;
}

test('effects: in slow motion the ball tail is chained from the short pieces but reaches back only 1 s', () => {
  // A ball drifting 0.5 px per frame, cut into 0.5 s pieces. The tail chains the earlier pieces, but only 1 s back (the user
  // wants the line 1 s behind the ball only, so long rallies do not draw lines back and forth).
  const pieces = [0, 1, 2, 3, 4].map((k) => piece(k * 0.5, 15, 100 + k * 7.5, 600, 0.5, 0));
  const tail = ballTail(pieces, 2.4, 720);
  assert.ok(tail.every((p, i) => i === 0 || p.t > tail[i - 1].t), 'points in time order');
  assert.ok(tail[tail.length - 1].t <= 2.4);
  assert.ok(2.4 - tail[0].t <= TAIL_MIN_SEC + 1e-9, `never longer than 1 s: starts at ${tail[0].t}`);
  assert.ok(2.4 - tail[0].t >= 0.7, 'chained across the short pieces, not just the last one');
  assert.ok(tail.length > 20);
});

test('effects: at normal speed the tail is just the recent flight; nothing when the ball is not tracked', () => {
  const fast = piece(0, 40, 50, 300, 12, 2); // 12 px per frame: 360 px/s
  const tail = ballTail([fast], 1.0, 720);
  assert.ok(tail.length > 0 && tail[0].t >= 1.0 - 6 - 1e-9);
  assert.ok(Math.hypot(tail[tail.length - 1].x - tail[0].x, tail[tail.length - 1].y - tail[0].y) >= TAIL_MIN_WIDTH_SHARE * 720);
  assert.deepEqual(ballTail([fast], 5, 720), [], 'not tracked at t=5');
  assert.deepEqual(ballTail([], 1, 720), []);
});

test('effects: the circle under the player sits at the feet and scales with the body; hidden feet = no circle', () => {
  const kp = (name: string, x: number, y: number, score = 0.9) => ({ name, x, y, score });
  const body = (scale: number) => [
    kp('left_shoulder', 400 - 50 * scale, 300), kp('right_shoulder', 400 + 50 * scale, 300), kp('left_hip', 400 - 35 * scale, 300 + 100 * scale), kp('right_hip', 400 + 35 * scale, 300 + 100 * scale),
    kp('left_ankle', 400 - 30 * scale, 300 + 260 * scale), kp('right_ankle', 400 + 30 * scale, 300 + 260 * scale),
  ];
  const a = playerRing(body(1))!, b = playerRing(body(2))!;
  assert.ok(Math.abs(a.cx - 400) < 1e-9 && a.cy > 300 + 260, 'centred between the feet, at floor level');
  assert.ok(Math.abs(b.rx / a.rx - 2) < 0.05, 'twice the body, twice the circle');
  assert.ok(a.ry < a.rx, 'seen at a slant: wider than tall');
  assert.equal(playerRing(body(1).filter((p) => p.name !== 'left_ankle')), null);
  assert.equal(playerRing(null), null);
});
