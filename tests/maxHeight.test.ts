// AI Analytics: the highest point of a shot from flight time alone (lib/analytics/maxHeight.ts), on simulated flights WITH air drag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactHeightM, maxHeightFromFlightTime, DRAG_CORRECTION } from '@/lib/analytics/maxHeight';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; }; }

/** A shot with quadratic air drag (tennis ball k = 0.02 /m): the true apex, the time to the floor, and the start height. */
function simulate(seed: number) {
  const r = rng(seed);
  const h0 = 0.7 + 0.8 * (r() + 1) / 2;
  const speed = (60 + 70 * (r() + 1) / 2) / 3.6;
  const elev = (4 + 38 * (r() + 1) / 2) * Math.PI / 180; // groundstrokes up to high lobs
  const k = 0.02, dt = 1 / 4000;
  let x = 0, z = h0, vx = speed * Math.cos(elev), vz = speed * Math.sin(elev), t = 0, apex = h0;
  while (z > 0 && t < 6) {
    const sp = Math.hypot(vx, vz);
    vx -= k * sp * vx * dt; vz -= (9.81 + k * sp * vz) * dt;
    x += vx * dt; z += vz * dt; t += dt;
    if (z > apex) apex = z;
  }
  return { h0, apex, T: t, x };
}

test('max height: exact for a drag-free arc', () => {
  const h0 = 1, v = 6, T = (v + Math.sqrt(v * v + 2 * 9.81 * h0)) / 9.81;
  const m = maxHeightFromFlightTime(T, h0, false)!;
  assert.ok(Math.abs(m.apexM - (h0 + v * v / (2 * 9.81))) < 1e-9);
  assert.ok(Math.abs(m.apexAfterS - v / 9.81) < 1e-9);
});

test('max height: with air drag and a contact height off by ±0.25 m, the error is small (measured)', () => {
  const errs: number[] = [], rel: number[] = [], bias: number[] = [];
  let n = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const sim = simulate(seed);
    if (sim.T < 0.3 || sim.T > 2.6 || sim.apex > 5.5) continue; // longer or higher flights are refused by design (a missed bounce looks like one)
    const guess = sim.h0 + 0.25 * rng(seed + 7)();
    const m = maxHeightFromFlightTime(sim.T, guess);
    if (!m) continue;
    n++;
    errs.push(Math.abs(m.apexM - sim.apex)); rel.push(Math.abs(m.apexM - sim.apex) / sim.apex);
    const ideal = maxHeightFromFlightTime(sim.T, sim.h0, false)!;
    bias.push((ideal.apexM - sim.h0) / Math.max(1e-6, sim.apex - sim.h0));
  }
  const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
  const medBias = q(bias, 0.5);
  console.log(`[max height] ${n} flights; apex error median ${(q(errs, 0.5) * 100).toFixed(0)} cm, 90% ${(q(errs, 0.9) * 100).toFixed(0)} cm; relative median ${(q(rel, 0.5) * 100).toFixed(1)}%, 90% ${(q(rel, 0.9) * 100).toFixed(1)}%; ideal-gain / true-gain median ${medBias.toFixed(3)} (correction used ${DRAG_CORRECTION})`);
  assert.ok(n > 120);
  assert.ok(q(rel, 0.5) < 0.10, `relative median ${q(rel, 0.5)}`);
  assert.ok(q(rel, 0.9) < 0.25, `relative 90% ${q(rel, 0.9)}`);
  assert.ok(Math.abs(medBias * DRAG_CORRECTION - 1) < 0.06, `the correction is off: ideal/true ${medBias}`);
});

test('max height: realistic numbers, and impossible flights are refused', () => {
  assert.ok(Math.abs(maxHeightFromFlightTime(1.2, 1.0, false)!.apexM - 2.31) < 0.05, 'a 1.2 s groundstroke from 1 m peaks near 2.3 m');
  assert.ok(Math.abs(maxHeightFromFlightTime(1.9, 1.0, false)!.apexM - 4.9) < 0.1, 'a 1.9 s lob peaks near 4.9 m');
  assert.equal(maxHeightFromFlightTime(0.1, 1), null);
  assert.equal(maxHeightFromFlightTime(9, 1), null);
  assert.equal(maxHeightFromFlightTime(2.4, 1.0, true), null, 'a 2.4 s flight would peak near 7 m: more likely a missed bounce than a shot');
  assert.ok(maxHeightFromFlightTime(2.0, 1.0)!.apexM < 5.5, 'a high lob of 2 s is still shown');
  assert.equal(maxHeightFromFlightTime(1, 0), null);
  assert.equal(maxHeightFromFlightTime(0.3, 1.5)!.apexM, 1.5, 'a ball that only falls peaks at the contact');
});

test('contact height from the body: hips + the place between hips and shoulders, clamped; unknown = 1 m', () => {
  assert.equal(contactHeightM(null), 1.0);
  assert.ok(Math.abs(contactHeightM(0) - 0.95) < 1e-9);
  assert.ok(Math.abs(contactHeightM(1) - 1.45) < 1e-9);
  assert.equal(contactHeightM(-9), 0.3);
  assert.equal(contactHeightM(40), 2.8);
});
