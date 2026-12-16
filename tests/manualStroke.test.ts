import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, addShot, setStroke, withManualBall, sanitizeManual } from '@/lib/analytics/manualBall';
import { isEmptyManual } from '@/lib/analytics/persist';

const result = (): any => ({ start: 0, end: 10, w: 720, h: 1280, fps: 30, frames: [], poses: [], shots: [{ n: 1, t: 2, kind: 'forehand', hand: 'right', wrist: { x: 0, y: 0 }, contact: { x: 0, y: 0 }, feet: null, ballConfirmed: true, peakWristSpeed: 8, contactHeight: null }], ball: { segments: [], events: [] } });

test('the user says a detected shot is a backhand: the shot reads backhand, a later say replaces it, Undo-able data survives a reload', () => {
  let m = setStroke(EMPTY_MANUAL, 2.05, 'backhand', 1);
  assert.equal(withManualBall(result(), m, 1).shots.find((s: any) => s.n === 1)!.kind, 'backhand');
  m = setStroke(m, 2.0, 'forehand', 1);
  assert.equal(m.strokes!.length, 1);
  assert.equal(withManualBall(result(), m, 1).shots.find((s: any) => s.n === 1)!.kind, 'forehand');
  assert.deepEqual(sanitizeManual(JSON.parse(JSON.stringify(m))).strokes, m.strokes);
  assert.equal(isEmptyManual(m), false);
});

test('an added shot (read as a forehand when the skeleton is unclear) can be said to be a backhand', () => {
  let m = addShot(EMPTY_MANUAL, { poses: [] }, { t: 6, x: 10, y: 10 }, 1);
  assert.equal(withManualBall(result(), m, 1).shots.find((s: any) => Math.abs(s.t - 6) < 1e-6)!.kind, 'forehand');
  m = setStroke(m, 6, 'backhand', 1);
  const sh = withManualBall(result(), m, 1).shots.filter((s: any) => s.n);
  assert.equal(sh.find((s: any) => Math.abs(s.t - 6) < 1e-6)!.kind, 'backhand');
  assert.equal(sh.find((s: any) => Math.abs(s.t - 2) < 1e-6)!.kind, 'forehand', 'the other shot is unchanged');
});
