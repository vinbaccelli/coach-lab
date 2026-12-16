import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angleArcGeometry, ANGLE_ARC_MAX_R, calcAngleDeg } from '@/lib/drawingTools';

const V = { x: 100, y: 100 };
const deg = (r: number) => (r * 180) / Math.PI;
// Sweep of the arc as drawn by ctx.arc(a1 -> a2, anticlockwise): always positive, in radians.
const sweep = (g: ReturnType<typeof angleArcGeometry>) => {
  let d = g.anticlockwise ? g.a1 - g.a2 : g.a2 - g.a1;
  while (d < 0) d += 2 * Math.PI;
  while (d >= 2 * Math.PI) d -= 2 * Math.PI;
  return d;
};

test('angle arc: the arc is always the short way round, whichever side the second arm is on', () => {
  for (const p2 of [{ x: 127, y: 120 }, { x: 127, y: 80 }, { x: 60, y: 130 }, { x: 60, y: 70 }, { x: 100, y: 150 }, { x: 100, y: 40 }, { x: 40, y: 100 }]) {
    const p1 = { x: 130, y: 100 };
    const g = angleArcGeometry(V, p1, p2);
    assert.ok(Math.abs(deg(sweep(g)) - calcAngleDeg(p1, V, p2)) <= 1, `sweep matches the degrees for ${JSON.stringify(p2)}`);
  }
});

test('angle arc: across the +-180 degree line the arc and the label stay on the angle, not on the opposite side', () => {
  const p1 = { x: 70, y: 98 }, p2 = { x: 70, y: 102 }; // both arms point left, a few degrees apart
  const g = angleArcGeometry(V, p1, p2);
  assert.ok(Math.abs(deg(sweep(g)) - calcAngleDeg(p1, V, p2)) <= 1);
  assert.ok(Math.cos(g.midA) < -0.99, 'the label direction points left, between the arms');
});

test('angle arc: short arms get a short arc and the label stays close; long arms are capped', () => {
  const short = angleArcGeometry(V, { x: 120, y: 100 }, { x: 115, y: 115 });
  assert.ok(short.r <= 0.6 * Math.hypot(20, 0) + 1e-9 && short.r < ANGLE_ARC_MAX_R, 'arc no longer than the shortest arm');
  assert.ok(short.labelDist < 30, 'the label is not pushed out to a fixed distance');
  const long = angleArcGeometry(V, { x: 400, y: 100 }, { x: 400, y: 300 });
  assert.equal(long.r, ANGLE_ARC_MAX_R);
});

test('angle arc: degenerate arms (a click on the vertex) give a finite, small arc', () => {
  const g = angleArcGeometry(V, V, { x: 150, y: 100 });
  assert.ok(Number.isFinite(g.r) && g.r >= 6 && Number.isFinite(g.midA));
});
