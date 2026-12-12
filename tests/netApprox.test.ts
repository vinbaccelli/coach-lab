// An approximate net clearance from the net's centre top and bottom only (lib/analytics/netApprox.ts), measured on simulated
// flights WITH air drag, seen by a camera behind the baseline (pitched down ~4 degrees), marks and pixels with noise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectPoint, type Mat34 } from '@/lib/analytics/calibration/camera';
import { NET_Y } from '@/lib/analytics/flight3d';
import { approxNetClearance, arcHeight, netRef, netScale } from '@/lib/analytics/netApprox';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; }; }
const C = [4.1, -7, 2.2], target = [4.1, 14, 0.8], f = 1100;
const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
function makeCamera(cam: number[], tgt: number[], focal: number): Mat34 {
  const fwd = unit(sub(tgt, cam)), right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd);
  const Rt = [right, up.map((x) => -x), fwd].map((row) => [...row, -dot(row, cam)]);
  const K = [[focal, 0, 640], [0, focal, 360], [0, 0, 1]];
  return K.map((kr) => [0, 1, 2, 3].map((c) => kr[0] * Rt[0][c] + kr[1] * Rt[1][c] + kr[2] * Rt[2][c]));
}

/** A groundstroke or lob with quadratic drag from near the baseline to the far court; samples every 1/2000 s. */
function simulate(seed: number, lobs: boolean) {
  const r = rng(seed);
  const p = { x: 4.1 + 2.5 * r(), y: -0.5 + 0.8 * r(), z: 0.8 + 0.5 * (r() + 1) / 2 };
  const speed = ((lobs ? 55 : 85) + 30 * (r() + 1) / 2) / 3.6;
  const aim = { x: 4.1 + 2.8 * r() - p.x, y: 20 + 3 * r() - p.y };
  const elev = ((lobs ? 28 : 5) + 6 * (r() + 1) / 2) * Math.PI / 180;
  const hd = Math.hypot(aim.x, aim.y);
  const v = { x: speed * Math.cos(elev) * aim.x / hd, y: speed * Math.cos(elev) * aim.y / hd, z: speed * Math.sin(elev) };
  const k = 0.02, dt = 1 / 2000, samples: Array<{ s: number; x: number; y: number; z: number }> = [];
  const h0 = p.z; let s = 0, crossing: { x: number; z: number } | null = null;
  while (p.z > 0 && s < 4) {
    samples.push({ s, ...p });
    const prevY = p.y, sp = Math.hypot(v.x, v.y, v.z);
    v.x -= k * sp * v.x * dt; v.y -= k * sp * v.y * dt; v.z -= (9.81 + k * sp * v.z) * dt;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt; s += dt;
    if (!crossing && prevY < NET_Y && p.y >= NET_Y) crossing = { x: p.x, z: p.z };
  }
  return { samples, crossing, h0, T: s };
}

function run(seed: number, opts: { cam?: number[]; tgt?: number[]; focal?: number; lobs?: boolean; markNoise?: number; guessH0?: number }) {
  const P = makeCamera(opts.cam ?? C, opts.tgt ?? target, opts.focal ?? f);
  const sim = simulate(seed, opts.lobs ?? false);
  if (!sim.crossing || sim.T < 0.4 || sim.T > 2.6) return null;
  const r = rng(seed + 31), mn = opts.markNoise ?? 1.5;
  const top = projectPoint(P, { x: 4.115, y: NET_Y, z: 0.914 })!, base = projectPoint(P, { x: 4.115, y: NET_Y, z: 0 })!;
  const net = netRef({ x: top.x, y: top.y + mn * r() }, { x: base.x, y: base.y + mn * r() });
  if (!net) return null;
  const obs: Array<{ t: number; y: number }> = [];
  for (let s = 0.04; s < sim.T - 0.02; s += 1 / 60) {
    const q = sim.samples[Math.min(sim.samples.length - 1, Math.round(s * 2000))];
    const px = projectPoint(P, q)!;
    obs.push({ t: 10 + s, y: px.y + 1 * r() });
  }
  const truth = sim.crossing.z - 0.914; // the net's centre height (the model's reference), at the ball's own lateral spot the tape is up to 15 cm higher
  const a = approxNetClearance(net, obs, 10, 1, opts.guessH0 ?? sim.h0 + 0.2 * r(), sim.T);
  return a ? { err: Math.abs(a.clearanceM - truth), clearance: a.clearanceM, truth } : { err: NaN, clearance: NaN, truth };
}
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];

function summary(label: string, o: Parameters<typeof run>[1]) {
  const errs: number[] = []; let fail = 0, n = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const r = run(seed, o); if (!r) continue;
    n++; if (Number.isNaN(r.err)) fail++; else errs.push(r.err);
  }
  console.log(`[net approx] ${label}: ${n} flights, no answer ${fail}; error median ${(q(errs, 0.5) * 100).toFixed(0)} cm, 90% ${(q(errs, 0.9) * 100).toFixed(0)} cm`);
  return { errs, fail, n };
}

test('net approx: the net scale and a usable pair of taps', () => {
  const n = netRef({ x: 500, y: 400 }, { x: 500, y: 460 })!;
  assert.ok(Math.abs(netScale(n) - 60 / 0.914) < 1e-9);
  assert.equal(netRef({ x: 1, y: 400 }, { x: 1, y: 402 }), null, 'too short to be a net');
  assert.equal(netRef(null, { x: 1, y: 1 }), null);
  assert.ok(Math.abs(arcHeight(1, 0.9, 0.9) - 0) < 1e-9, 'the arc is at the floor at the bounce');
});

test('net approx: measured on simulated flights (camera ~4 degrees down, marks ±1.5 px, pixels ±1 px, contact height guess ±0.2 m)', () => {
  const g = summary('groundstrokes', {});
  const l = summary('lobs (refused)', { lobs: true });
  assert.ok(g.n > 60 && l.n > 60);
  assert.ok(g.fail <= g.n * 0.1, `groundstrokes with no answer: ${g.fail}/${g.n}`);
  assert.ok(q(g.errs, 0.5) < 0.2, `median ${q(g.errs, 0.5)}`);
  assert.ok(q(g.errs, 0.9) < 0.5, `90% ${q(g.errs, 0.9)}`);
  assert.ok(l.fail >= l.n * 0.6, `lobs should mostly be refused, not guessed: ${l.fail}/${l.n} refused`);
  if (l.errs.length) assert.ok(q(l.errs, 0.5) < 0.6, 'a lob that IS answered must not be metres off');
});
