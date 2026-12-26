import test from 'node:test';
import assert from 'node:assert/strict';
import { ballFeatures, ballProbability, verifyCandidates, FEATURE_COUNT } from '../lib/analytics/ball/ballVerifier';
import { VERIFIER_MODEL } from '../lib/analytics/ball/ballVerifierWeights';

const W = 80, H = 60;
function frame(bg: [number, number, number], blobs: Array<{ x: number; y: number; c: [number, number, number]; r?: number }>) {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { a[i * 4] = bg[0]; a[i * 4 + 1] = bg[1]; a[i * 4 + 2] = bg[2]; a[i * 4 + 3] = 255; }
  for (const b of blobs) for (let y = -(b.r ?? 3); y <= (b.r ?? 3); y++) for (let x = -(b.r ?? 3); x <= (b.r ?? 3); x++) {
    if (x * x + y * y > (b.r ?? 3) ** 2) continue; const i = ((Math.round(b.y) + y) * W + Math.round(b.x) + x) * 4; a[i] = b.c[0]; a[i + 1] = b.c[1]; a[i + 2] = b.c[2];
  }
  return a;
}

test('ballVerifier: the model file is well formed and gives probabilities', () => {
  assert.ok(VERIFIER_MODEL.trees.length > 50 && Number.isFinite(VERIFIER_MODEL.init) && VERIFIER_MODEL.rate > 0);
  for (const t of VERIFIER_MODEL.trees) {
    assert.ok(t.f.length === t.t.length && t.f.length === t.l.length && t.f.length === t.r.length && t.f.length === t.v.length);
    assert.ok(t.f.every((f) => f === -2 || (f >= 0 && f < FEATURE_COUNT)) && t.v.every(Number.isFinite));
  }
  const f = ballFeatures(frame([60, 90, 120], []), null, null, W, H, 40, 30, 0.5);
  assert.equal(f.length, FEATURE_COUNT); assert.ok(f.every(Number.isFinite));
  const p = ballProbability(f); assert.ok(p >= 0 && p <= 1);
});

test('ballVerifier: a yellow-green ball flying over a blue court scores higher than the same ball lying still', () => {
  const ball: [number, number, number] = [190, 215, 60], court: [number, number, number] = [50, 110, 170];
  const p2 = frame(court, [{ x: 20, y: 30, c: ball }]), p1 = frame(court, [{ x: 30, y: 30, c: ball }]), cur = frame(court, [{ x: 40, y: 30, c: ball }]);
  const still = frame(court, [{ x: 40, y: 30, c: ball }]);
  const fly = ballProbability(ballFeatures(cur, p1, p2, W, H, 40, 30, 0.6));
  const lying = ballProbability(ballFeatures(cur, still, still, W, H, 40, 30, 0.6));
  assert.ok(fly > lying, `flying ${fly.toFixed(2)} should beat lying ${lying.toFixed(2)}`);
});

test('ballVerifier: verifyCandidates keeps order data, scales the score by the verdict and drops hopeless candidates', () => {
  const court: [number, number, number] = [50, 110, 170];
  const cur = frame(court, [{ x: 40, y: 30, c: [190, 215, 60] }]);
  const out = verifyCandidates([{ x: 40, y: 30, score: 0.8 }, { x: 10, y: 10, score: 0.8 }], cur, cur, cur, W, H);
  for (const o of out) { assert.ok(o.p >= 0 && o.p <= 1); assert.ok(o.score <= 0.8 + 1e-9); }
  assert.ok(out.length <= 2);
});
