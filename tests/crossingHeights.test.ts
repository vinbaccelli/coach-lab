// 2026-12-21: one height per crossing, from one change of direction to the next (lib/analytics/crossings.ts). The user: "detect
// the highest point of the trajectory from one side to the other, so the height shows on every change of direction". It
// replaced the bounce-to-bounce heights of 2026-12-19: a volley, or the other player's hit between two bounces, broke them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apexBetween } from '@/lib/analytics/maxHeight';
import { crossingHeights } from '@/lib/analytics/crossings';
import { rallyInsights } from '@/lib/analytics/rally';
import { addShot, EMPTY_MANUAL, withManualBall } from '@/lib/analytics/manualBall';
import { calibrateCamera, markWorld, projectPoint, type Mark, type MarkName, type Mat34 } from '@/lib/analytics/calibration/camera';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

const G = 9.81;
const H = 1.0; // contactHeight 0.1 in body units = 0.95 + 0.05 = 1.0 m (lib/analytics/maxHeight.ts contactHeightM)
const shot = (n: number, t: number, x = 640, y = 650) => ({ n, t, kind: 'forehand', hand: 'right', wrist: { x, y }, contact: { x, y }, feet: null, ballConfirmed: true, peakWristSpeed: 10, contactHeight: 0.1 });
// The ball seen all along (so every label has a place): one piece, a point every 1/30 s.
const seen = (t0: number, t1: number) => ({ track: 1, start: t0, end: t1, confidence: 0.9, rmsPx: 1, fitX: { t0, s: 1, coef: [0] }, fitY: { t0, s: 1, coef: [0] },
  points: Array.from({ length: Math.round((t1 - t0) * 30) + 1 }, (_, i) => ({ t: t0 + i / 30, x: 300 + 10 * i, y: 400 - 50 * Math.sin(i / 5), score: 0.9, interpolated: false })) });
type Ev = { kind: 'bounce' | 'deflection'; t: number; x: number; y: number; angleDeg: number; manual?: boolean };
const bounce = (t: number, y = 500): Ev => ({ kind: 'bounce', t, x: 600, y, angleDeg: 40 });
const turn = (t: number, angleDeg = 150): Ev => ({ kind: 'deflection', t, x: 640, y: 300, angleDeg });
const rally = (shots: ReturnType<typeof shot>[], events: Ev[], extra: Partial<AnalyticsResult> = {}) =>
  ({ start: 0, end: 10, frames: [], poses: [], fps: 30, w: 1280, h: 720, ball: { segments: [seen(0, 6)], events }, shots, ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false, ...extra }) as unknown as AnalyticsResult;
const close = (a: number, b: number, msg = '') => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b} ${msg}`);

test('every hit seen: one height per crossing, the highest of its flights (hit to bounce, bounce to the next hit)', () => {
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(1.8), turn(2.3), bounce(3.0)]);
  const c = crossingHeights(a, 1);
  assert.equal(c.length, 2, 'player -> other, other -> player; nothing after the last hit (no bounce seen)');
  close(c[0].apexM, Math.max(apexBetween(0.8, H, 0)!.apexM, apexBetween(0.5, 0, H)!.apexM));
  close(c[1].apexM, Math.max(apexBetween(0.7, H, 0)!.apexM, apexBetween(0.5, 0, H)!.apexM));
  assert.deepEqual(c.map((x) => [x.t0, x.t1]), [[1.0, 2.3], [2.3, 3.5]]);
  assert.ok(c.every((x) => x.source === 'time'));
  const st = rallyInsights(a, null, 1);
  assert.equal(st.crossings.length, 2, 'the stats read the same crossings');
  close(st.topHeightM!, Math.max(...c.map((x) => x.apexM)));
});

test('a volley: no bounce between two quick hits = the hit-to-hit flight; a long flight with no bounce seen gets no number', () => {
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [turn(1.6)]);
  const c = crossingHeights(a, 1);
  assert.equal(c.length, 1);
  close(c[0].apexM, apexBetween(0.6, H, H)!.apexM);
  assert.deepEqual([c[0].t0, c[0].t1], [1.0, 1.6]);
});

test("the other player's hit not seen: no height across it (it used to be the bounce-to-bounce flight)", () => {
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(1.8), bounce(3.0)]);
  const c = crossingHeights(a, 1);
  assert.equal(c.length, 1, "only the player's own crossing: the one after the unseen hit has no known start");
  close(c[0].apexM, apexBetween(0.8, H, 0)!.apexM);
  assert.deepEqual([c[0].t0, c[0].t1], [1.0, null]);
  assert.ok(!c.some((x) => Math.abs(x.apexM - G * 1.2 * 1.2 / 8) < 1e-6), 'no bounce-to-bounce height');
});

test('only the bounce on the player\'s side seen: no number rather than a wrong one (a 2 s "flight")', () => {
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(3.0)]);
  assert.equal(crossingHeights(a, 1).length, 0);
});

test('after the last hit: its first bounce, unless it comes too late to be this flight\'s (a bounce after an unseen return)', () => {
  const near = crossingHeights(rally([shot(1, 1.0)], [bounce(1.9)]), 1);
  assert.equal(near.length, 1);
  close(near[0].apexM, apexBetween(0.9, H, 0)!.apexM);
  assert.equal(crossingHeights(rally([shot(1, 1.0)], [bounce(3.0)]), 1).length, 0, 'a 2 s "flight" is not given a number');
});

test('the ball not tracked in a crossing (a far ball, or marked by hand): still a height, labelled between the hit and the bounce', () => {
  const a = { ...rally([shot(1, 1.0, 600, 650)], [bounce(1.8, 300)]), ball: { segments: [], events: [bounce(1.8, 300)] } } as unknown as AnalyticsResult;
  const c = crossingHeights(a, 1);
  assert.equal(c.length, 1);
  close(c[0].apexM, apexBetween(0.8, H, 0)!.apexM);
  const u = apexBetween(0.8, H, 0)!.apexAfterS / 0.8;
  close(c[0].apex.image.y, 650 + u * (300 - 650), 'on the line from the contact to the bounce');
});

test('a tracker "bounce" right after a hit is the racket: not used (it made the whole flight look like a bounce-to-hit arc)', () => {
  const a = rally([shot(1, 1.0)], [bounce(1.03), turn(2.2)]);
  assert.equal(crossingHeights(a, 1).length, 0, 'no bounce seen on the other side, and 1.2 s is too long for a volley');
  const b = rally([shot(1, 1.0)], [bounce(1.03), bounce(1.8), turn(2.3)]);
  const c = crossingHeights(b, 1);
  assert.equal(c.length, 1);
  close(c[0].apexM, Math.max(apexBetween(0.8, H, 0)!.apexM, apexBetween(0.5, 0, 1.0)!.apexM), 'the real bounce at 1.8 s is the one used');
});

test('a tracker turn of less than 60 degrees is not a change of direction', () => {
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(1.8), turn(2.3, 30), bounce(3.0)]);
  assert.equal(crossingHeights(a, 1).length, 1);
});

test("the user marks the other player's hit with the Fix bar: that crossing gets its height (the other player's contact is a typical 1 m)", () => {
  // The followed player's skeleton is at the bottom of the picture; the user's contact is far from it (the other player).
  const kps = [[600, 560], [680, 560], [600, 620], [680, 620], [610, 700], [670, 700], [640, 520]].map(([x, y], i) => ({ x, y, score: 0.9, name: `k${i}` }));
  const poses = Array.from({ length: 200 }, (_, i) => ({ t: i / 30, kps }));
  const a = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(1.8), bounce(3.0)], { poses } as Partial<AnalyticsResult>);
  const m = addShot(EMPTY_MANUAL, a, { t: 2.3, x: 640, y: 200 }, 1);
  const withMine = withManualBall(a, m, 1);
  const c = crossingHeights(withMine, 1, { manual: m });
  assert.equal(c.length, 2);
  close(c[1].apexM, Math.max(apexBetween(0.7, 1.0, 0)!.apexM, apexBetween(0.5, 0, H)!.apexM));
  // The same contact while the followed player's skeleton SWINGS (racket wrist moving fast) is theirs: three hits in a row by
  // them, so every crossing has an unseen start or no bounce. Not where it is in the picture: from behind, the near player's
  // body covers the far player (Chromium, IMG_6664).
  const body = (wx: number) => [['left_shoulder', 600, 560], ['right_shoulder', 680, 560], ['left_hip', 600, 620], ['right_hip', 680, 620], ['left_wrist', 590, 600], ['right_wrist', wx, 600]]
    .map(([name, x, y]) => ({ x: x as number, y: y as number, score: 0.9, name: name as string }));
  const swinging = Array.from({ length: 200 }, (_, i) => ({ t: i / 30, kps: body(Math.abs(i / 30 - 2.3) < 0.15 ? 690 + 30 * (i % 2) : 690) }));
  const b = rally([shot(1, 1.0), shot(2, 3.5)], [bounce(1.8), bounce(3.0)], { poses: swinging } as Partial<AnalyticsResult>);
  const own = addShot(EMPTY_MANUAL, b, { t: 2.3, x: 640, y: 200 }, 1);
  assert.equal(crossingHeights(withManualBall(b, own, 1), 1, { manual: own }).length, 0, 'player, player, player: every crossing has an unseen start or no bounce');
});

test('with the net marked, a bounce\'s side decides its crossing (not its timing)', () => {
  const net = { topY: 380, baseY: 420 }; // behind the near baseline: above the net's foot in the picture = the far side
  // Far bounce 0.9 s before the player's next hit: by timing alone it would read as the bounce on the player's side.
  const a = rally([shot(1, 1.0), shot(2, 2.5)], [bounce(1.6, 300), bounce(2.2, 600)]);
  const c = crossingHeights(a, 1, { net });
  assert.equal(c.length, 1);
  close(c[0].apexM, apexBetween(0.6, H, 0)!.apexM);
  assert.equal(crossingHeights(a, 1).length, 0, 'without the net the timing rule leaves both bounces to the unseen crossing');
});

// ── With the court marked: the 3D fit gives the crossing after a hit that was not seen ──
const C = [4.1, -7, 2.2], target = [4.1, 14, 0.8], f = 1100;
const sub = (p: number[], q: number[]) => p.map((x, i) => x - q[i]);
const dot = (p: number[], q: number[]) => p.reduce((s, x, i) => s + x * q[i], 0);
const cross = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const unit = (p: number[]) => { const n = Math.hypot(...p); return p.map((x) => x / n); };
const fwd = unit(sub(target, C)), right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd);
const Rt = [right, up.map((x) => -x), fwd].map((row) => [...row, -dot(row, C)]);
const K = [[f, 0, 640], [0, f, 360], [0, 0, 1]];
const TRUE_P: Mat34 = K.map((kr) => [0, 1, 2, 3].map((c) => kr[0] * Rt[0][c] + kr[1] * Rt[1][c] + kr[2] * Rt[2][c]));
const NAMES: MarkName[] = ['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'far_center_service', 'net_left_base', 'net_right_base', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_centre_top', 'near_left_service', 'near_right_service'];

for (const slow of [1, 4]) {
  test(`3D: with the court marked, the crossing after the other player's unseen hit gets its height from the ball seen in it (slow ${slow})`, () => {
    const cal = calibrateCamera(NAMES.map((name): Mark => ({ name, image: projectPoint(TRUE_P, markWorld(name))! })))!;
    assert.ok(cal?.P);
    // The other player hits from their baseline at 1 m (not seen); the ball lands in the near court 0.72 s later.
    const vy = -25, T = 0.72, vz = (4.905 * T * T - 1) / T, apexTrue = 1 + (vz * vz) / (2 * G);
    const tHit = 2, tBounce = tHit + T * slow;
    const pts = [];
    for (let s = 0.3; s <= T + 1e-9; s += 1 / 60) {
      const p = projectPoint(TRUE_P, { x: 4.1, y: 23 + vy * s, z: 1 + vz * s - 4.905 * s * s })!;
      pts.push({ t: tHit + s * slow, x: p.x, y: p.y, score: 0.9, interpolated: false });
    }
    const piece = { track: 1, start: pts[0].t, end: pts[pts.length - 1].t, confidence: 0.9, rmsPx: 1, fitX: { t0: 0, s: 1, coef: [0] }, fitY: { t0: 0, s: 1, coef: [0] }, points: pts };
    const land = projectPoint(TRUE_P, { x: 4.1, y: 23 + vy * T, z: 0 })!;
    const a = { ...rally([shot(1, 1.0), shot(2, tBounce + 0.4 * slow)], [{ kind: 'bounce', t: tBounce, x: land.x, y: land.y, angleDeg: 40 }]), ball: { segments: [piece], events: [{ kind: 'bounce', t: tBounce, x: land.x, y: land.y, angleDeg: 40 }] } } as unknown as AnalyticsResult;
    const c = crossingHeights(a, slow, { cal });
    const c3 = c.find((x) => x.source === '3d');
    assert.ok(c3, `found: ${JSON.stringify(c)}`);
    assert.ok(Math.abs(c3!.apexM - apexTrue) < 0.05, `${c3!.apexM.toFixed(3)} vs ${apexTrue.toFixed(3)}`);
    assert.equal(c3!.t0, null);
    assert.equal(crossingHeights(a, slow).length, 0, 'without the court: no number for it');
  });
}

for (const slow of [1, 4]) {
  test(`3D: court marked, the far bounce NOT seen: the player's crossing gets its height from the ball seen right after the hit (slow ${slow})`, () => {
    const cal = calibrateCamera(NAMES.map((name): Mark => ({ name, image: projectPoint(TRUE_P, markWorld(name))! })))!;
    // The followed player hits from the near baseline at 1 m toward the far court (lands 0.84 s later, not seen).
    const vy = 25, T = 0.84, vz = (4.905 * T * T - 1) / T, apexTrue = 1 + (vz * vz) / (2 * G);
    const tHit = 1;
    const pts = [];
    for (let s = 0.05; s <= 0.6 + 1e-9; s += 1 / 60) {
      const p = projectPoint(TRUE_P, { x: 4.1, y: 0 + vy * s, z: 1 + vz * s - 4.905 * s * s })!;
      pts.push({ t: tHit + s * slow, x: p.x, y: p.y, score: 0.9, interpolated: false });
    }
    const piece = { track: 1, start: pts[0].t, end: pts[pts.length - 1].t, confidence: 0.9, rmsPx: 1, fitX: { t0: 0, s: 1, coef: [0] }, fitY: { t0: 0, s: 1, coef: [0] }, points: pts };
    const a = { ...rally([shot(1, tHit), shot(2, tHit + 2.5 * slow)], []), ball: { segments: [piece], events: [] } } as unknown as AnalyticsResult;
    const c = crossingHeights(a, slow, { cal }).find((x) => x.t0 === tHit);
    assert.ok(c && c.source === '3d', `found: ${JSON.stringify(crossingHeights(a, slow, { cal }))}`);
    assert.ok(Math.abs(c!.apexM - apexTrue) < 0.05, `${c!.apexM.toFixed(3)} vs ${apexTrue.toFixed(3)}`);
    assert.equal(crossingHeights(a, slow).length, 0, 'without the court: no number (the bounce is needed)');
  });
}
