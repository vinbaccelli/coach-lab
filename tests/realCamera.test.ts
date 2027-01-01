import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateCamera, markWorld, projectPoint, type Mark, type MarkName, type World } from '@/lib/analytics/calibration/camera';
import { realCamera } from '@/lib/analytics/calibration/realCamera';
import { flightBelievable, flightFromHit, flightToLanding, flyBack, flyOn, pathNetCrossing } from '@/lib/analytics/flightLanding';

const SIZE = { w: 1280, h: 720 };
/** A phone on a fence 6.5 m behind the near baseline, 3 m up, looking slightly down. */
function camera(place: World, down: number, turn: number, f: number): number[][] {
  const cd = Math.cos(down), sd = Math.sin(down), ct = Math.cos(turn), st = Math.sin(turn);
  const right = [ct, -st, 0], ahead = [st * cd, ct * cd, -sd], low = [-st * sd, -ct * sd, -cd];
  const row = (r: number[]) => [...r, -(r[0] * place.x + r[1] * place.y + r[2] * place.z)], R = [row(right), row(low), row(ahead)];
  return [R[0].map((v, j) => f * v + 640 * R[2][j]), R[1].map((v, j) => f * v + 360 * R[2][j]), R[2]];
}
const PLACE = { x: 4.4, y: -6.5, z: 3 }, P = camera(PLACE, 0.09, 0.02, 1040);
const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const FLOOR: MarkName[] = ['near_left_baseline', 'near_right_baseline', 'near_left_service', 'near_right_service', 'near_center_service', 'far_left_baseline', 'far_right_baseline'];
const marks = (names: MarkName[], noise = 0, seed = 1): Mark[] => { const r = rnd(seed); return names.map((name) => { const q = projectPoint(P, markWorld(name))!; return { name, image: { x: q.x + (r() - 0.5) * 2 * noise, y: q.y + (r() - 0.5) * 2 * noise } }; }); };

test('real camera: found from four corners of the court alone, no net marks', () => {
  const c = calibrateCamera(marks(['near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline']), SIZE)!;
  assert.ok(c.P && c.real); assert.ok(Math.hypot(c.real!.place[0] - PLACE.x, c.real!.place[1] - PLACE.y, c.real!.place[2] - PLACE.z) < 0.1);
  assert.equal(c.raisedRmsPx, null);
});

test('real camera: with marks 1.5 px off it stands within a metre of the truth; net marks alone put it anywhere', () => {
  const all: MarkName[] = [...FLOOR, 'net_centre_top', 'net_left_top', 'net_right_top'];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const c = calibrateCamera(marks(all, 1.5, seed), SIZE)!;
    assert.ok(Math.hypot(c.real!.place[0] - PLACE.x, c.real!.place[1] - PLACE.y, c.real!.place[2] - PLACE.z) < 1, `seed ${seed}: ${c.real!.place}`);
    // A ball 2 m up over the far service line is drawn where it is.
    const q = projectPoint(c.P!, { x: 3, y: 18, z: 2 })!, w = projectPoint(P, { x: 3, y: 18, z: 2 })!; assert.ok(Math.hypot(q.x - w.x, q.y - w.y) < 4);
  }
});

test('real camera: marks that no camera can see give no height at all; without a size nothing changes', () => {
  const m = marks([...FLOOR, 'net_centre_top', 'net_left_top']); m[5] = { ...m[5], image: { x: 200, y: 268 } };
  assert.equal(calibrateCamera(m, SIZE)!.P, null);
  assert.equal(calibrateCamera(marks(FLOOR))!.P, null); assert.equal(calibrateCamera(marks(FLOOR))!.real, undefined);
  assert.equal(realCamera([], [1, 0, 0, 0, 1, 0, 0, 0, 1], SIZE), null);
});

test('flight tied to its landing: speed and height over the net from noisy places, with drag and spin', () => {
  const c = calibrateCamera(marks(FLOOR, 1, 3), SIZE)!;
  for (const [seed, vel, spin, land, flight] of [[1, [1, 18, -7.5], 0.004, { x: 5, y: 21 }, 0.9], [2, [-1.5, -22, -7.5], 0.002, { x: 2, y: 4 }, 0.85], [3, [0.5, 13, -7], -0.003, { x: 6, y: 18.5 }, 1.3]] as const) {
    const r = rnd(seed), n = Math.round(flight * 30), ts = Array.from({ length: n }, (_, i) => -flight + i / 30), true_ = flyBack(land, vel, spin, ts);
    const obs = true_.map((b, i) => { const q = projectPoint(P, b.p)!; return { t: 10 + ts[i], x: q.x + (r() - 0.5) * 4, y: q.y + (r() - 0.5) * 4 }; });
    obs[Math.round(n / 2)] = { ...obs[Math.round(n / 2)], x: obs[Math.round(n / 2)].x + 60 }; // one wrong place
    const f = flightToLanding(c.P!, obs, { t: 10, ...land }, 10 - flight)!, v0 = 3.6 * Math.hypot(true_[0].v.x, true_[0].v.y, true_[0].v.z);
    assert.ok(f, `flight ${seed}`); assert.ok(Math.abs(f.speedKmh - v0) < 0.1 * v0, `flight ${seed}: ${f.speedKmh.toFixed(0)} for ${v0.toFixed(0)} km/h`);
    const net = pathNetCrossing(f.path)!, k = true_.findIndex((b, i) => i > 0 && (b.p.y - 11.885) * (true_[i - 1].p.y - 11.885) <= 0); assert.ok(Math.abs(net.z - (true_[k].p.z + true_[k - 1].p.z) / 2) < 0.25, `flight ${seed}: ${net.z} for ${true_[k].p.z}`);
  }
});

test('flight tied to its landing: places that cannot be one ball give nothing', () => {
  const r = rnd(9), obs = Array.from({ length: 25 }, (_, i) => ({ t: 9.1 + i / 30, x: 300 + r() * 600, y: 200 + r() * 300 }));
  assert.equal(flightToLanding(P, obs, { t: 10, x: 4, y: 20 }, 9.05), null);
  assert.equal(flightToLanding(P, obs.slice(0, 4), { t: 10, x: 4, y: 20 }, 9.05), null);
});

test('flight from the hit when no landing was seen: speed and height over the net; what cannot be shown is not', () => {
  const c = calibrateCamera(marks(FLOOR, 1, 5), SIZE)!, land = { x: 5, y: 21 }, vel = [1, 18, -7.5], flight = 0.9, r = rnd(4), ts = Array.from({ length: 27 }, (_, i) => -flight + i / 30);
  const true_ = flyBack(land, vel, 0.004, ts), v0 = 3.6 * Math.hypot(true_[0].v.x, true_[0].v.y, true_[0].v.z), h = true_[0].p;
  // Seen for half a second only; the feet say the hit is 0.3 m to the side and 0.4 m further back than it was.
  const obs = true_.slice(1, 17).map((b, i) => { const q = projectPoint(P, b.p)!; return { t: 5 + ts[i + 1] + flight, x: q.x + (r() - 0.5) * 3, y: q.y + (r() - 0.5) * 3 }; });
  const f = flightFromHit(c.P!, obs, { t: 5, x: h.x + 0.3, y: h.y - 0.4, z: h.z + 0.1 })!;
  assert.ok(f); assert.ok(Math.abs(f.speedKmh - v0) < 0.15 * v0, `${f.speedKmh.toFixed(0)} for ${v0.toFixed(0)} km/h`); assert.ok(flightBelievable(f));
  assert.ok(Math.abs(f.path[f.path.length - 1].p.y - land.y) < 3, `lands ${f.path[f.path.length - 1].p.y}`);
  assert.equal(flightBelievable({ ...f, speedKmh: 288 }), false);
  assert.equal(flightBelievable({ ...f, path: f.path.map((q) => ({ ...q, p: { ...q.p, y: h.y + 2 * (q.p.y - h.y) } })) }), false, 'lands far behind the court');
});

test('flight tied to its landing AND to where it was struck: a serve keeps its speed when the bounce is read a little wrong', () => {
  const from = { x: 4.4, y: 0.3, z: 2.8 }, v = [0.3, 46, -5.1], ts = Array.from({ length: 90 }, (_, i) => i / 60), fly = flyOn(from, v, 0.002, ts), e = fly.findIndex((q) => q.p.z < 0.033);
  assert.ok(e > 10 && fly[e].p.y > 12 && fly[e].p.y < 24);
  const real = 3.6 * Math.hypot(...v);
  const obs = flyOn(from, v, 0.002, Array.from({ length: 30 }, (_, i) => 0.06 + i / 30).filter((t) => t < ts[e])).map((q, i) => { const c = projectPoint(P, q.p)!; return { t: 5.06 + i / 30, x: c.x + (i % 2 ? 1 : -1), y: c.y + (i % 3 ? 0.7 : -1.4) }; });
  const miss = (late: number, short: number, hit?: World) => Math.abs(flightToLanding(P, obs, { t: 5 + ts[e] + late, x: fly[e].p.x, y: fly[e].p.y - short }, 5, 1, 3, hit)!.speedKmh / real - 1);
  for (const [late, short] of [[0, 0], [1 / 60, 0], [0, 0.5]]) assert.ok(miss(late, short, from) < 0.06, `${late} s, ${short} m: ${miss(late, short, from)}`);
  assert.ok(miss(1 / 60, 0.5, { x: 4.1, y: 0.6, z: 2.7 }) < miss(1 / 60, 0.5), 'everything wrong at once: still closer than without the hit');
});

test('a serve whose landing was not seen is tied to the service box (KNOWN_ISSUES 156)', () => {
  const from = { x: 4.4, y: 0.4, z: 2.7 }, v = [0.5, 35, -2.2], real = 3.6 * Math.hypot(...v);
  for (const seed of [3, 5, 8]) {
    // Seen for a quarter of a second only; the hit is said 0.05 s late, 0.5 m and 0.3 m off. Without the service box seeds 3 and 5 read 2.28 times too fast.
    const r = rnd(seed), obs = flyOn(from, v, 0.003, Array.from({ length: 14 }, (_, i) => 0.1 + i / 60)).map((q, i) => { const c = projectPoint(P, q.p)!; return { t: 5.1 + i / 60, x: c.x + (r() - 0.5) * 3, y: c.y + (r() - 0.5) * 3 }; });
    const f = flightFromHit(P, obs, { t: 5.05, x: 4.5, y: 0.9, z: 3 }, 1, 3, true)!; assert.ok(f);
    assert.ok(Math.abs(f.speedKmh / real - 1) < 0.1, `seed ${seed}: ${f.speedKmh.toFixed(0)} for ${real.toFixed(0)} km/h`); assert.ok(flightBelievable(f, true));
    assert.equal(flightBelievable({ ...f, path: f.path.map((q) => ({ ...q, p: { ...q.p, y: q.p.y * 1.2 } })) }, true), false, 'past the service line: no number');
  }
});
