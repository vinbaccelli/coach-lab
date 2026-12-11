// AI Analytics C1: the ball's flight in 3D from one camera (lib/analytics/flight3d.ts). Simulated flights WITH air drag,
// a camera behind the baseline calibrated from marks with ~1.5 px error, pixels with ~1 px noise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrateCamera, markWorld, netHeightAt, projectPoint, type Mark, type MarkName, type Mat34 } from '@/lib/analytics/calibration/camera';
import { arcSpeedKmh, fitFlight, netCrossing, NET_Y, type PixelObs } from '@/lib/analytics/flight3d';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; }; }

// The same pinhole camera as tests/cameraCalibration.test.ts: 7 m behind the near baseline, 2.2 m high; 1280x720, f = 1100 px.
const C = [4.1, -7, 2.2], target = [4.1, 14, 0.8], f = 1100;
const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
const fwd = unit(sub(target, C)), right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd);
const R = [right, up.map((x) => -x), fwd];
const Rt = R.map((row) => [...row, -dot(row, C)]);
const K = [[f, 0, 640], [0, f, 360], [0, 0, 1]];
const TRUE_P: Mat34 = K.map((kr) => [0, 1, 2, 3].map((c) => kr[0] * Rt[0][c] + kr[1] * Rt[1][c] + kr[2] * Rt[2][c]));
const NAMES: MarkName[] = ['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'far_center_service', 'net_left_base', 'net_right_base', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_centre_top', 'near_left_service', 'near_right_service'];
function camera(noise: number, seed: number): Mat34 {
  const r = rng(seed);
  const marks: Mark[] = NAMES.map((name) => { const q = projectPoint(TRUE_P, markWorld(name))!; return { name, image: { x: q.x + noise * r(), y: q.y + noise * r() } }; });
  return calibrateCamera(marks)!.P!;
}

/** A groundstroke from the near baseline to the far court, with quadratic air drag (tennis ball: k = 0.02 /m), until it lands. */
function simulate(seed: number) {
  const r = rng(seed);
  const p = { x: 4.1 + 2.5 * r(), y: -0.5 + 0.8 * r(), z: 0.9 + 0.3 * r() };
  const speed = (100 + 35 * r()) / 3.6; // 65..135 km/h
  const aim = { x: 4.1 + 2.8 * r() - p.x, y: 21 + 2 * r() - p.y };
  const elev = (6 + 3 * r()) * Math.PI / 180;
  const hd = Math.hypot(aim.x, aim.y);
  const v = { x: speed * Math.cos(elev) * aim.x / hd, y: speed * Math.cos(elev) * aim.y / hd, z: speed * Math.sin(elev) };
  const k = 0.02, dt = 1 / 2000, out: Array<{ s: number; x: number; y: number; z: number; v: number }> = [];
  let s = 0, crossing: { x: number; z: number } | null = null;
  const start = Math.hypot(v.x, v.y, v.z) * 3.6;
  while (p.z > 0 && s < 3) {
    const sp = Math.hypot(v.x, v.y, v.z);
    out.push({ s, ...p, v: sp });
    const prevY = p.y;
    v.x -= k * sp * v.x * dt; v.y -= k * sp * v.y * dt; v.z -= (9.81 + k * sp * v.z) * dt;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt; s += dt;
    if (!crossing && prevY < NET_Y && p.y >= NET_Y) crossing = { x: p.x, z: p.z };
  }
  return { samples: out, crossing, startKmh: start };
}

function observe(P: Mat34, sim: ReturnType<typeof simulate>, fps: number, slow: number, noise: number, seed: number): PixelObs[] {
  const r = rng(seed + 999);
  const obs: PixelObs[] = [];
  const step = 1 / fps; // real seconds between camera frames
  for (let s = 0.03; s < sim.samples[sim.samples.length - 1].s; s += step) {
    const q = sim.samples[Math.min(sim.samples.length - 1, Math.round(s * 2000))];
    const px = projectPoint(P, q)!;
    obs.push({ t: 10 + s * slow, x: px.x + noise * r(), y: px.y + noise * r() });
  }
  return obs;
}

const pct = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

test('flight3d: exact pixels of a drag-free arc give the arc back (clearance and speed)', () => {
  const P = TRUE_P;
  const p0 = { x: 3, y: 0, z: 1 }, v = { x: 0.6, y: 25, z: 3 };
  const obs: PixelObs[] = [];
  for (let i = 0; i < 25; i++) {
    const s = i / 30;
    const w = { x: p0.x + v.x * s, y: p0.y + v.y * s, z: p0.z + v.z * s - 4.905 * s * s };
    const q = projectPoint(P, w)!;
    obs.push({ t: 5 + s, x: q.x, y: q.y });
  }
  const fit = fitFlight(P, obs, 1)!;
  assert.ok(fit && fit.rmsPx < 0.01, `rms ${fit?.rmsPx}`);
  const c = netCrossing(fit.arc, obs[0].t, obs[obs.length - 1].t)!;
  const sNet = (NET_Y - p0.y) / v.y;
  const zNet = p0.z + v.z * sNet - 4.905 * sNet * sNet;
  assert.ok(Math.abs(c.clearance - (zNet - netHeightAt(p0.x + v.x * sNet))) < 0.005, `clearance ${c.clearance}`);
  assert.ok(c.seen);
  assert.ok(Math.abs(arcSpeedKmh(fit.arc, obs[0].t) - 3.6 * Math.hypot(v.x, v.y, v.z - 9.81 * (obs[0].t - 5))) < 0.5);
});

for (const { label, fps, slow } of [{ label: 'normal speed, 60 fps', fps: 60, slow: 1 }, { label: 'slow motion 240 fps played 8x slower', fps: 240, slow: 8 }]) {
  test(`flight3d: ${label}, drag, marks ±1.5 px, pixels ±1 px — clearance and speed errors (measured)`, () => {
    const cl: number[] = [], sp: number[] = [];
    let fails = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const P = camera(1.5, seed);
      const sim = simulate(seed);
      if (!sim.crossing) continue;
      const obs = observe(TRUE_P, sim, fps, slow, 1, seed);
      const fit = fitFlight(P, obs, slow);
      const c = fit ? netCrossing(fit.arc, obs[0].t, obs[obs.length - 1].t) : null;
      if (!fit || !c) { fails++; continue; }
      cl.push(Math.abs(c.clearance - (sim.crossing.z - netHeightAt(sim.crossing.x))));
      sp.push(Math.abs(arcSpeedKmh(fit.arc, obs[0].t) - sim.samples[Math.round(0.03 * 2000)].v * 3.6) / (sim.samples[Math.round(0.03 * 2000)].v * 3.6));
    }
    const med = pct(cl, 0.5), p90 = pct(cl, 0.9), smed = pct(sp, 0.5), s90 = pct(sp, 0.9);
    console.log(`[flight3d ${label}] fits ${cl.length}, failed ${fails}; clearance error median ${(med * 100).toFixed(1)} cm, 90% ${(p90 * 100).toFixed(1)} cm; speed error median ${(smed * 100).toFixed(1)}%, 90% ${(s90 * 100).toFixed(1)}%`);
    assert.ok(fails <= 2, `${fails} flights not fitted`);
    assert.ok(med < 0.10, `clearance median ${med}`);
    assert.ok(p90 < 0.30, `clearance 90% ${p90}`);
    assert.ok(smed < 0.15, `speed median ${smed}`);
  });
}

test('flight3d: a wrong slow-motion factor is visible (the clearance moves a lot), so the factor matters', () => {
  const sim = simulate(7);
  const obs = observe(TRUE_P, sim, 240, 8, 0.5, 7);
  const right = netCrossing(fitFlight(TRUE_P, obs, 8)!.arc, obs[0].t, obs[obs.length - 1].t)!;
  const wrong = fitFlight(TRUE_P, obs, 4);
  const truth = sim.crossing!.z - netHeightAt(sim.crossing!.x);
  assert.ok(Math.abs(right.clearance - truth) < 0.1);
  const w = wrong ? netCrossing(wrong.arc, obs[0].t, obs[obs.length - 1].t) : null;
  assert.ok(!w || Math.abs(w.clearance - truth) > Math.abs(right.clearance - truth), 'the wrong factor is not better');
});

test('flight3d: too few points or a non-flight gives null', () => {
  assert.equal(fitFlight(TRUE_P, [{ t: 0, x: 1, y: 1 }, { t: 0.1, x: 2, y: 2 }], 1), null);
  const r = rng(3);
  const junk: PixelObs[] = Array.from({ length: 20 }, (_, i) => ({ t: i / 30, x: 640 + 300 * r(), y: 360 + 200 * r() }));
  assert.equal(fitFlight(TRUE_P, junk, 1), null, 'random pixels are not explained by an arc');
});
