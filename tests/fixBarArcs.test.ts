// 2026-12-19: heights of every flight (lib/analytics/maxHeight.ts apexBetween, rally.ts arcs), "No contact here" (manualBall.ts
// markNoShot), and the analysis screen leaving the panels out (overlay.ts view).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apexBetween } from '@/lib/analytics/maxHeight';
import { EMPTY_MANUAL, addShot, markNoShot, withManualBall } from '@/lib/analytics/manualBall';
import { rallyInsights } from '@/lib/analytics/rally';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

const G = 9.81;

test('apexBetween: bounce to bounce is g T^2 / 8; equal to the hit-to-bounce formula when one end is the floor; null when impossible', () => {
  assert.ok(Math.abs(apexBetween(1.2, 0, 0)!.apexM - G * 1.44 / 8) < 1e-9);
  assert.ok(Math.abs(apexBetween(1.2, 0, 0)!.apexAfterS - 0.6) < 1e-9, 'the top is half way');
  const hb = apexBetween(1.0, 1.0, 0)!, bh = apexBetween(1.0, 0, 1.0)!;
  assert.ok(Math.abs(hb.apexM - bh.apexM) < 1e-9, 'a flight seen backwards has the same top');
  assert.equal(apexBetween(0.1, 0, 0), null, 'too short');
  assert.equal(apexBetween(4, 0, 0), null, 'too long');
});

const shot = (n: number, t: number) => ({ n, t, kind: 'forehand', hand: 'right', wrist: { x: 0, y: 0 }, contact: { x: 0, y: 0 }, feet: null, ballConfirmed: true, peakWristSpeed: 10, contactHeight: 0.1 });
const seg = (t0: number, t1: number) => ({ track: 1, start: t0, end: t1, confidence: 0.9, rmsPx: 1, fitX: { t0, s: 1, coef: [100, 10] }, fitY: { t0, s: 1, coef: [400, 0, 0] }, points: Array.from({ length: 30 }, (_, i) => { const t = t0 + (t1 - t0) * i / 29; return { t, x: 100 + i * 10, y: 400 - 200 * Math.sin(Math.PI * i / 29), score: 0.8, interpolated: false }; }) });
const result = () => ({
  start: 0, end: 10, frames: [], poses: [], fps: 30, w: 1280, h: 720,
  ball: { segments: [seg(1, 3.5)], events: [{ kind: 'bounce', t: 2, x: 0, y: 0, angleDeg: 0 }, { kind: 'bounce', t: 3.2, x: 0, y: 0, angleDeg: 0 }] },
  shots: [shot(1, 1)], ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false,
}) as unknown as AnalyticsResult;

test("rally arcs: the flight from one bounce to the next gets its own height (the hit-to-bounce one stays the shot's)", () => {
  const st = rallyInsights(result(), null, 1);
  assert.ok(st.shots[0].maxHeightM !== null, "hit -> first bounce: the shot's own height");
  assert.equal(st.arcs!.length, 1);
  const arc = st.arcs![0];
  assert.equal(arc.from, 'bounce'); assert.equal(arc.to, 'bounce');
  assert.ok(Math.abs(arc.apexM - G * 1.2 * 1.2 / 8) < 1e-9);
  assert.ok(arc.apex.t > 2 && arc.apex.t < 3.2, 'drawn between the two bounces');
  assert.ok(st.topHeightM! >= arc.apexM);
});

test('"No contact here" drops the detected shot near the frame (and a shot the user added there); undo = the old copy', () => {
  const a = result();
  const m = markNoShot(EMPTY_MANUAL, 1.1, 1);
  assert.equal(withManualBall(a, m, 1).shots.filter((s) => s.n).length, 0);
  assert.equal(withManualBall(a, markNoShot(EMPTY_MANUAL, 5, 1), 1).shots.filter((s) => s.n).length, 1, 'far from the shot: nothing removed');
  const withAdded = addShot(EMPTY_MANUAL, a, { t: 6, x: 1, y: 2 }, 1);
  const gone = markNoShot(withAdded, 6.05, 1);
  assert.equal(gone.shots, undefined, 'the shot the user added there is removed');
  assert.equal(withManualBall(a, gone, 1).shots.filter((s) => s.n).length, 1);
});
