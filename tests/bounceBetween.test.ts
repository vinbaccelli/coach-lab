import test from 'node:test';
import assert from 'node:assert/strict';
import { hiddenBounces } from '@/lib/analytics/bounceBetween';
import { flyBack, flyOn } from '@/lib/analytics/flightLanding';
import { placeBounces, placeKey, sameAnalysis } from '@/lib/analytics/placeBounces';
import { asFloorCalibration, calibrateCamera, markWorld, projectPoint, type MarkName } from '@/lib/analytics/calibration/camera';
import { applyH } from '@/lib/analytics/calibration/court';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

// A phone 6.5 m behind the near baseline, 3 m up.
const cd = Math.cos(0.09), sd = Math.sin(0.09), PLACE = [4.4, -6.5, 3];
const row = (r: number[]) => [...r, -(r[0] * PLACE[0] + r[1] * PLACE[1] + r[2] * PLACE[2])], R = [row([1, 0, 0]), row([0, -sd, -cd]), row([0, cd, -sd])];
const P = [R[0].map((v, j) => 1040 * v + 640 * R[2][j]), R[1].map((v, j) => 1040 * v + 360 * R[2][j]), R[2]];
const NAMES: MarkName[] = ['near_left_baseline', 'near_right_baseline', 'near_left_service', 'near_right_service', 'far_left_baseline', 'far_right_baseline'];
const cal = calibrateCamera(NAMES.map((name) => ({ name, image: projectPoint(P, markWorld(name))! })), { w: 1280, h: 720 })!;
const floor = (p: { x: number; y: number }) => applyH(asFloorCalibration(cal).toCourt, p);
const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
type P3 = { t: number; x: number; y: number };
/** A ball that lands at time 0 of `t0`, seen 30 times a second, 1.5 px off, not seen for `hole` s around the landing. */
function rally(t0: number, land: { x: number; y: number }, v: number[], hole: number, seed: number, up = 0.75): P3[] {
  const r = rnd(seed), a = Array.from({ length: 17 }, (_, i) => -0.6 + i / 30).filter((t) => t < -hole / 2), b = Array.from({ length: 13 }, (_, i) => 0.02 + i / 30).filter((t) => t > hole / 2);
  const p = [...flyBack(land, v, 0.002, a).map((w, i) => ({ t: a[i], p: w.p })), ...flyOn({ ...land, z: 0.033 }, [v[0] * 0.7, v[1] * 0.7, -v[2] * up], 0, b).map((w, i) => ({ t: b[i], p: w.p }))];
  return p.map((q) => { const s = projectPoint(P, q.p)!; return { t: t0 + q.t, x: s.x + (r() - 0.5) * 3, y: s.y + (r() - 0.5) * 3 }; });
}

test('a far bounce hidden in a hole of a fifth of a second is found within a metre', () => {
  for (const [seed, land, v] of [[1, { x: 2, y: 20 }, [0.8, 19, -7]], [2, { x: 6.5, y: 17.5 }, [1, 32, -8]], [3, { x: 5, y: 3.5 }, [-1, -20, -7]]] as const) {
    const f = hiddenBounces(cal.P!, rally(5, land, [...v], 0.2, seed), [], floor, 720); assert.equal(f.length, 1, `ball ${seed}`);
    assert.ok(Math.hypot(f[0].court.x - land.x, f[0].court.y - land.y) < 1, `ball ${seed}: ${JSON.stringify(f[0].court)}`); assert.ok(Math.abs(f[0].t - 5) < 0.05);
    assert.equal(hiddenBounces(cal.P!, rally(5, land, [...v], 0.2, seed), [5.1], floor, 720).length, 0, 'already known');
  }
});

test('a racket, a net cord upwards and a free flight are no bounce', () => {
  const back = rally(5, { x: 4, y: 19 }, [0, 18, -4], 0, 4), hit = back.map((q) => q); const n = hit.filter((q) => q.t <= 5).length;
  // Struck back a metre above the ground: it comes the same way again.
  const r = rnd(7), struck = [...flyBack({ x: 4, y: 19 }, [0, 18, -4], 0, Array.from({ length: 14 }, (_, i) => -0.6 + i / 30)).map((w, i) => ({ t: 4.4 + i / 30, w: w.p })), ...flyOn({ x: 4, y: 17, z: 1.1 }, [0, -24, 4], 0, Array.from({ length: 14 }, (_, i) => i / 30)).map((w, i) => ({ t: 4.9 + i / 30, w: w.p }))].map((q) => { const s = projectPoint(P, q.w)!; return { t: q.t, x: s.x + r() * 2, y: s.y + r() * 2 }; });
  assert.ok(n > 5); assert.equal(hiddenBounces(cal.P!, struck, [], floor, 720).length, 0);
  const free = flyOn({ x: 3, y: 0, z: 1 }, [0.5, 22, 5], 0.003, Array.from({ length: 28 }, (_, i) => i / 30)).map((w, i) => { const s = projectPoint(P, w.p)!; return { t: 2 + i / 30, x: s.x + r() * 2, y: s.y + r() * 2 }; });
  assert.equal(hiddenBounces(cal.P!, free, [], floor, 720).length, 0);
});

test('added to the result: not at a known hit, replaced when the marks change, nothing without a real camera', async () => {
  const pts = rally(5, { x: 2, y: 20 }, [0.8, 19, -7], 0.2, 1), res = (shots: number[]) => ({ w: 1280, h: 720, shots: shots.map((t, i) => ({ n: i + 1, t })), ball: { segments: [{ start: pts[0].t, end: pts[pts.length - 1].t, points: pts }], events: [{ kind: 'bounce', t: 1, x: 5, y: 5, angleDeg: 0 }, { kind: 'bounce', t: 3, x: 9, y: 9, angleDeg: 0, placed: true }] } }) as unknown as AnalyticsResult;
  const go = (r: AnalyticsResult, stop = false) => placeBounces(r, cal, 1, () => stop, () => Promise.resolve());
  const a = (await go(res([])))!; assert.deepEqual(a.ball.events.map((e) => [Math.round(e.t), !!e.placed]), [[1, false], [5, true]]); assert.equal(a.placedFor, placeKey(cal, 1));
  assert.equal((await go(res([5.02])))!.ball.events.length, 1); assert.equal(await go(res([]), true), null); assert.equal(placeKey({ ...cal, real: undefined }, 1), null);
});

test('the analysis stays the same one when bounces are added to it: the other player read meanwhile is kept', async () => {
  const pts = rally(5, { x: 2, y: 20 }, [0.8, 19, -7], 0.2, 1), one = () => ({ w: 1280, h: 720, frames: [], shots: [], ball: { segments: [{ start: pts[0].t, end: pts[pts.length - 1].t, points: pts }], events: [] } }) as unknown as AnalyticsResult;
  const a = one(), placed = (await placeBounces(a, cal, 1, () => false, () => Promise.resolve()))!;
  assert.notEqual(placed, a); assert.ok(sameAnalysis(a, placed)); assert.ok(!sameAnalysis(one(), placed), 'another analysis'); assert.ok(!sameAnalysis(a, null));
});

test('a bounce that was seen AND is proven by the path goes to the middle of the two; far apart: not sure; other marks: worked out again from the tracker\'s place', async () => {
  const land = { x: 2, y: 20 }, pts = rally(5, land, [0.8, 19, -7], 0.2, 1), at = projectPoint(P, { ...land, z: 0 })!;
  const seen = (dy: number, t = 5.03) => ({ w: 1280, h: 720, frames: [], shots: [], ball: { segments: [{ start: pts[0].t, end: pts[pts.length - 1].t, points: pts }], events: [{ kind: 'bounce', t, x: at.x, y: at.y + dy, angleDeg: 0 }] } }) as unknown as AnalyticsResult;
  const go = async (r: AnalyticsResult) => (await placeBounces(r, cal, 1, () => false, () => Promise.resolve()))!;
  const off = (r: AnalyticsResult) => { const c = floor(r.ball.events[0])!; return Math.hypot(c.x - land.x, c.y - land.y); };
  const raw = seen(5), one = await go(raw), e = one.ball.events[0];
  assert.equal(one.ball.events.length, 1, 'the same bounce, not a second one'); assert.ok(off(one) < 0.7 * off(raw), `${off(raw)} -> ${off(one)}`);
  assert.deepEqual(e.was, { t: 5.03, x: at.x, y: at.y + 5 }); assert.equal(e.unsure, true); assert.ok(!e.placed);
  const again = await go(one); assert.ok(Math.abs(again.ball.events[0].y - e.y) < 1e-9, 'not halved a second time');
  assert.ok(!(await go(seen(0.5))).ball.events[0].unsure);
  assert.equal((await go(seen(5, 7))).ball.events.find((q) => q.t === 7)?.was, undefined, 'another moment: as it was');
});

