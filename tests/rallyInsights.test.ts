// AI Analytics: what each shot did (lib/analytics/rally.ts), the slow-motion speed fix (lib/analytics/speed.ts), the effect
// styles (lib/analytics/drawEffects.ts) and a draw smoke test of every effect and style (lib/analytics/overlay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrateCamera, markWorld, netHeightAt, projectPoint, type Mark, type MarkName, type Mat34 } from '@/lib/analytics/calibration/camera';
import { estimateSpeed } from '@/lib/analytics/speed';
import { trackBall, type BallFrame, type BallSegment } from '@/lib/analytics/ball/track';
import { rallyInsights, currentShot } from '@/lib/analytics/rally';
import { NET_Y } from '@/lib/analytics/flight3d';
import { DEFAULT_AI_OVERLAY, EFFECTS, makeAnalyticsOverlay, type AiOverlayOptions } from '@/lib/analytics/overlay';
import { nextStyle, RING_STYLES, TAIL_STYLES } from '@/lib/analytics/drawEffects';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; }; }

// ── The slow-motion speed fix ────────────────────────────────────────────────

/** A ball flying sideways at 20 m/s, 0.01 m per pixel, filmed at `captureFps` and played `slow` times slower. */
function sideFlight(captureFps: number, slow: number): BallFrame[] {
  const r = rng(4), mpp = 0.01, out: BallFrame[] = [];
  for (let i = 0; i <= Math.round(0.6 * captureFps); i++) {
    const s = i / captureFps; // real seconds
    out.push({ t: s * slow, candidates: [{ x: 300 + (20 / mpp) * s + r(), y: 500 - (4 / mpp) * s + 0.5 * (9.81 / mpp) * s * s + r(), score: 0.9 }] });
  }
  return out;
}

test('speed: a slow-motion clip (240 fps played 8x slower) reads the real speed once the factor is given', () => {
  const frames = sideFlight(240, 8);
  const seg = trackBall(frames, { fps: 30, frameDiagPx: Math.hypot(1920, 1080) }).segments.sort((a, b) => b.points.length - a.points.length)[0];
  const truth = Math.hypot(20, 4 - 9.81 * 0.05) * 3.6; // sampled ~15% into the flight
  const withFactor = estimateSpeed(seg, { fps: 30, slow: 8 });
  assert.ok(withFactor.kmh !== null && Math.abs(withFactor.kmh - truth) / truth < 0.08, `with the factor: ${withFactor.kmh} vs ~${truth.toFixed(0)}`);
  const without = estimateSpeed(seg, { fps: 30 });
  assert.ok(without.kmh === null || without.kmh > 4 * truth, 'without the factor it reads far too fast (or is refused as implausible)');
  // The camera's own frame rate counts for the tier (240 fps), not the playback's 30.
  assert.doesNotMatch(withFactor.why, /at 30 fps/);
});

// ── Per-shot insights from a simulated rally seen from behind ────────────────

const C = [4.1, -7, 2.2], target = [4.1, 14, 0.8], f = 1100;
const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
const fwd = unit(sub(target, C)), right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd);
const Rt = [right, up.map((x) => -x), fwd].map((row) => [...row, -dot(row, C)]);
const K = [[f, 0, 640], [0, f, 360], [0, 0, 1]];
const P: Mat34 = K.map((kr) => [0, 1, 2, 3].map((c) => kr[0] * Rt[0][c] + kr[1] * Rt[1][c] + kr[2] * Rt[2][c]));
const NAMES: MarkName[] = ['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'net_left_base', 'net_right_base', 'net_centre_top', 'net_left_top', 'net_right_top', 'near_left_service', 'near_right_service'];
const MARKS: Mark[] = NAMES.map((name) => ({ name, image: projectPoint(P, markWorld(name))! }));

const poly = { coef: [0], t0: 0, s: 1 };
/** One shot at video time 1.0 from the near baseline: a drag-free arc to the far court, its bounce, a second shot later. */
function rally(slow: number, landX = 4) {
  const p0 = { x: 4.1, y: 0.2, z: 1.0 };
  const flight = 0.95; // real seconds to the bounce
  // Aim: land at (landX, 19) after `flight` seconds.
  const v = { x: (landX - p0.x) / flight, y: (19 - p0.y) / flight, z: (0 - p0.z + 4.905 * flight * flight) / flight };
  const at = (s: number) => ({ x: p0.x + v.x * s, y: p0.y + v.y * s, z: p0.z + v.z * s - 4.905 * s * s });
  const points = [];
  for (let s = 0; s <= flight; s += 1 / 60) { const q = projectPoint(P, at(s))!; points.push({ t: 1 + s * slow, x: q.x, y: q.y, score: 0.9, interpolated: false }); }
  const seg: BallSegment = { track: 0, start: points[0].t, end: points[points.length - 1].t, points, fitX: poly, fitY: poly, rmsPx: 0.5, confidence: 0.9 };
  const land = projectPoint(P, at(flight))!;
  const sNet = (NET_Y - p0.y) / v.y, net = at(sNet);
  const feet = projectPoint(P, { x: p0.x, y: p0.y, z: 0 })!;
  const shot = (n: number, t: number, kind: 'forehand' | 'backhand') => ({ n, t, kind, hand: 'right', wrist: feet, contact: feet, feet, ballConfirmed: true, peakWristSpeed: 10, heightInBody: 0.5 });
  const a = {
    start: 0, end: 1 + 3 * slow, frames: [], poses: [], fps: 60 / slow * slow, w: 1280, h: 720,
    ball: { segments: [seg], events: [{ kind: 'bounce', t: 1 + flight * slow, x: land.x, y: land.y, angleDeg: 30 }] },
    shots: [shot(1, 1, 'forehand'), shot(2, 1 + 2.5 * slow, 'backhand')],
    ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false,
  } as unknown as AnalyticsResult;
  return { a, truthClear: net.z - netHeightAt(net.x), truthKmh: 3.6 * Math.hypot(v.x, v.y, v.z - 9.81 * (0.03)) };
}

for (const slow of [1, 8]) {
  test(`rally: speed, net clearance and landing from behind with the court and net marked (slow ${slow})`, () => {
    const { a, truthClear, truthKmh } = rally(slow);
    const cal = calibrateCamera(MARKS)!;
    const st = rallyInsights(a, cal, slow);
    const s1 = st.shots.find((s) => s.n === 1)!;
    assert.equal(s1.speedSource, '3d');
    assert.ok(Math.abs(s1.speedKmh! - truthKmh) / truthKmh < 0.03, `speed ${s1.speedKmh} vs ${truthKmh}`);
    assert.ok(Math.abs(s1.clearanceCm! / 100 - truthClear) < 0.03, `clearance ${s1.clearanceCm} cm vs ${(truthClear * 100).toFixed(0)}`);
    assert.ok(s1.crossing && s1.crossing.t > 1 && s1.crossing.t < 1 + 0.95 * slow);
    assert.equal(s1.landing?.inside, true);
    assert.ok(Math.hypot(s1.landing!.court!.x - 4, s1.landing!.court!.y - 19) < 0.05);
    assert.equal(st.strokes, 2);
    assert.equal(st.forehands, 1);
    assert.equal(st.backhands, 1);
    assert.equal(st.landed, 1);
    assert.equal(st.landedIn, 1);
  });
}

test('rally: a ball landing wide of the singles court is "out"; without marks there is no clearance and no court spot', () => {
  const { a } = rally(1, 9.5);
  const cal = calibrateCamera(MARKS)!;
  assert.equal(rallyInsights(a, cal, 1).shots[0].landing?.inside, false);
  const bare = rallyInsights(a, null, 1).shots[0];
  assert.equal(bare.clearanceCm, null);
  assert.equal(bare.landing?.court, null);
  assert.equal(bare.landing?.inside, null);
  assert.notEqual(bare.speedSource, '3d');
});

test('rally: the current shot is the last one at or before t, within the hold time', () => {
  const { a } = rally(1);
  const st = rallyInsights(a, null, 1);
  assert.equal(currentShot(st, 0.5, 2), null);
  assert.equal(currentShot(st, 1.2, 2)?.n, 1);
  assert.equal(currentShot(st, 3.6, 2)?.n, 2);
  assert.equal(currentShot(st, 9, 2), null);
});

// ── Styles, effect list, and drawing every effect ───────────────────────────

test('styles: one tap cycles to the next style and wraps around', () => {
  assert.equal(nextStyle(TAIL_STYLES, 'comet'), 'neon');
  assert.equal(nextStyle(TAIL_STYLES, TAIL_STYLES[TAIL_STYLES.length - 1]), TAIL_STYLES[0]);
  assert.equal(nextStyle(RING_STYLES, 'halo'), 'spotlight');
  assert.equal(nextStyle(RING_STYLES, RING_STYLES[RING_STYLES.length - 1]), RING_STYLES[0]);
});

test('effects: net clearance needs the net marked, the placement map and court lines the court; every effect has a switch', () => {
  const by = new Map(EFFECTS.map((e) => [e.key, e]));
  assert.equal(by.get('netClearance')?.needs, 'net');
  assert.equal(by.get('placementMap')?.needs, 'court');
  assert.equal(by.get('courtLines')?.needs, 'court');
  for (const k of ['skeleton', 'playerRing', 'trail', 'shots', 'bounces', 'speeds', 'statsPanel'] as const) assert.ok(by.has(k), k);
});

/** A 2D context that accepts every call (node has no canvas): catches a throw anywhere in the drawing code. */
function fakeCtx(): { ctx: CanvasRenderingContext2D; calls: string[] } {
  const calls: string[] = [];
  const grad = { addColorStop() { /* ok */ } };
  const ctx = new Proxy({}, {
    get: (_t, k: string) => {
      if (k === 'measureText') return () => ({ width: 40 });
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => grad;
      return (...args: unknown[]) => { calls.push(k); return args.length ? undefined : undefined; };
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

test('overlay: every effect and every style draws without throwing, with and without marks, in normal and slow motion', () => {
  const kps = ['left_ankle', 'right_ankle', 'left_shoulder', 'right_shoulder', 'left_hip', 'right_hip'].map((name, i) => ({ name, x: 600 + (i % 2) * 40, y: [620, 620, 420, 420, 520, 520][i], score: 0.9 }));
  for (const slow of [1, 8]) {
    const { a } = rally(slow);
    (a as { poses: unknown[] }).poses = [{ t: 1, kps }, { t: 1 + slow, kps }];
    for (const cal of [null, calibrateCamera(MARKS)]) {
      for (const tailStyle of TAIL_STYLES) for (const ringStyle of RING_STYLES) {
        const o: AiOverlayOptions = { ...DEFAULT_AI_OVERLAY, netClearance: true, placementMap: true, statsPanel: true, courtLines: true, unconfirmed: true, tailStyle, ringStyle };
        const draw = makeAnalyticsOverlay(a, o, cal, slow);
        const { ctx, calls } = fakeCtx();
        for (const t of [0.9, 1, 1.2, 1 + 0.5 * slow, 1 + 0.95 * slow, 1 + 1.2 * slow, 1 + 2.6 * slow]) draw(ctx, t, { dx: 0, dy: 0, sx: 1, sy: 1 });
        assert.ok(calls.length > 0);
      }
    }
  }
});

test('rally: a side-view read below 30 km/h is dropped (a back view read as a side view), a real one is kept', () => {
  const make = (mps: number) => {
    const r = rng(9), mpp = 0.01, frames: BallFrame[] = [];
    for (let i = 0; i <= 36; i++) { const s = i / 60; frames.push({ t: 1 + s, candidates: [{ x: 300 + (mps / mpp) * s + r(), y: 500 - (2 / mpp) * s + 0.5 * (9.81 / mpp) * s * s + r(), score: 0.9 }] }); }
    const ball = trackBall(frames, { fps: 60, frameDiagPx: Math.hypot(1920, 1080) });
    const shot = { n: 1, t: 1, kind: 'forehand', hand: 'right', wrist: { x: 300, y: 500 }, contact: { x: 300, y: 500 }, feet: null, ballConfirmed: true, peakWristSpeed: 10, heightInBody: 0.5 };
    return { start: 0, end: 3, frames: [], poses: [], fps: 60, w: 1920, h: 1080, ball, shots: [shot], ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false } as unknown as AnalyticsResult;
  };
  const slowRead = rallyInsights(make(4), null, 1).shots[0];
  assert.equal(slowRead.speedKmh, null, `a ${slowRead.speedKmh} km/h read is not shown`);
  const real = rallyInsights(make(25), null, 1).shots[0];
  assert.equal(real.speedSource, 'side');
  assert.ok(real.speedKmh! > 80 && real.speedKmh! < 100, `${real.speedKmh}`);
});

for (const slow of [1, 8]) {
  test(`rally: the highest point of a shot needs no marks and respects the slow-motion factor (slow ${slow})`, () => {
    const { a } = rally(slow);
    const truth = 1 + (((-1 + 4.905 * 0.95 * 0.95) / 0.95) ** 2) / (2 * 9.81); // contact 1 m, 0.95 s to the floor
    const none = rallyInsights(a, null, slow).shots[0]; // no court, no net
    assert.ok(none.maxHeightM !== null && Math.abs(none.maxHeightM - truth) < 0.05, `${none.maxHeightM} vs ${truth.toFixed(2)}`);
    assert.ok(none.apex && none.apex.t > 1 && none.apex.t < 1 + 0.95 * slow, 'the apex time is inside the flight, in video seconds');
    assert.ok(rallyInsights(a, null, slow).topHeightM !== null);
    // The same clip read as normal speed would call it a 8x longer flight: not a possible flight, so no number (not a wrong one).
    if (slow === 8) assert.equal(rallyInsights(a, null, 1).shots[0].maxHeightM, null);
  });
}

for (const slow of [1, 8]) {
  test(`rally: an approximate net clearance from only the net's centre top and bottom, marked "≈" (slow ${slow})`, () => {
    const { a, truthClear } = rally(slow);
    const top = projectPoint(P, { x: 4.115, y: NET_Y, z: 0.914 })!, base = projectPoint(P, { x: 4.115, y: NET_Y, z: 0 })!;
    const net = { topY: top.y, baseY: base.y };
    const s = rallyInsights(a, null, slow, undefined, net).shots[0];
    assert.ok(s.clearanceCm !== null && s.clearanceApprox, 'an approximate clearance is given');
    assert.ok(Math.abs(s.clearanceCm! / 100 - truthClear) < 0.3, `${s.clearanceCm} cm vs ${(truthClear * 100).toFixed(0)} cm`);
    assert.ok(s.crossing && s.crossing.t > 1 && s.crossing.t < 1 + 0.95 * slow);
    // With the full camera fit the exact one is used instead, and it is not marked approximate.
    const exact = rallyInsights(a, calibrateCamera(MARKS)!, slow, undefined, net).shots[0];
    assert.equal(exact.clearanceApprox, false);
    // Without a bounce (the tracker saw none and the user has not tapped) there is no flight time, so no approximate clearance.
    const noBounce = { ...a, ball: { ...a.ball, events: [] } } as AnalyticsResult;
    assert.equal(rallyInsights(noBounce, null, slow, undefined, net).shots[0].clearanceCm, null);
  });
}

test('rally: a bounce of no shot of this player goes on the map as an extra dot; the shot\'s own bounce, a racket "bounce" and a far-off place do not', () => {
  const { a } = rally(1);
  const cal = calibrateCamera(MARKS)!, at = (x: number, y: number) => projectPoint(cal.P!, { x, y, z: 0 })!;
  const own = a.ball.events[0], near = at(3, 4), wide = at(-6, 4);
  a.ball.events = [own, { kind: 'bounce', t: 3.2, ...near, angleDeg: 30 }, { kind: 'bounce', t: 3.55, ...near, angleDeg: 30 }, { kind: 'bounce', t: 3.0, ...wide, angleDeg: 30 }];
  const st = rallyInsights(a, cal, 1); // the second shot is at 3.5 s
  assert.deepEqual(st.otherBounces.map((b) => [b.t, +b.court.x.toFixed(2), +b.court.y.toFixed(2)]).filter(([t]) => t !== st.shots[1].landing?.t), [[3.2, 3, 4]]);
  assert.deepEqual(rallyInsights(a, null, 1).otherBounces, []);
});

test('rally: the other player\'s bounce on this player\'s side is not this shot\'s landing; a deep ball that came back was in (KNOWN_ISSUES 113)', () => {
  const cal = calibrateCamera(MARKS)!, at = (x: number, y: number) => projectPoint(cal.P!, { x, y, z: 0 })!;
  const only = (t: number, x: number, y: number, second = 3.5) => { const { a } = rally(1); a.shots[1].t = second; a.ball.events = [{ kind: 'bounce', t, ...at(x, y), angleDeg: 30 }]; return rallyInsights(a, cal, 1); };
  const own = only(3.0, 3, 3); // 2 s after the shot, on the near side: the far bounce was missed
  assert.equal(own.shots[0].landing, null);
  assert.deepEqual(own.otherBounces.map((b) => b.t), [3.0], 'it still goes on the map, as the other player\'s ball');
  assert.equal(only(1.6, 3, 10).shots[0].landing?.inside, false, 'soon after the shot on its own side: in the net');
  assert.equal(only(1.95, 4, 25.2).shots[0].landing?.inside, true, '1.4 m long as measured, but the player hit the next ball');
  assert.equal(only(1.95, 4, 25.2, 9).shots[0].landing?.inside, false, 'nobody played it back');
});

test('speeds stay out of the picture until asked for: off by default, and then not on the stats card either', () => {
  assert.equal(DEFAULT_AI_OVERLAY.speeds, false);
  const { a } = rally(1), cal = calibrateCamera(MARKS)!;
  const texts = (speeds: boolean) => { const out: string[] = []; const ctx = new Proxy({} as Record<string, unknown>, { get: (o, k) => (k === 'fillText' || k === 'strokeText' ? (s: string) => { out.push(s); } : k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k in o ? o[k as string] : () => {}), set: (o, k, v) => { o[k as string] = v; return true; } });
    makeAnalyticsOverlay(a, { ...DEFAULT_AI_OVERLAY, speeds }, cal, 1, undefined, 'video')(ctx as unknown as CanvasRenderingContext2D, 1.5, { dx: 0, dy: 0, sx: 1, sy: 1 }); return out.join(' '); };
  assert.match(texts(true), /km\/h/); assert.doesNotMatch(texts(false), /km\/h|SPEED/);
});
