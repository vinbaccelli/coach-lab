// AI Analytics: serves from the skeleton, their moment from the sound (lib/analytics/sound/serves.ts). A made-up player; no clip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoseSample, Shot } from '@/lib/analytics/shots';
import type { HeardClick } from '@/lib/analytics/sound/hitSound';
import { findServes, joinSound, servesFit } from '@/lib/analytics/sound/serves';

/** Heights above the shoulders in torso lengths (100 px) of the left and the right wrist at time t. */
function player(to: number, hands: (t: number) => [number | null, number | null], fps = 30): PoseSample[] {
  return Array.from({ length: Math.round(to * fps) }, (_, i) => {
    const t = i / fps, [l, r] = hands(t), k = (name: string, x: number, y: number, score = 0.9) => ({ name, x, y, score });
    return { t, kps: [k('nose', 300, 370), k('left_shoulder', 285, 400), k('right_shoulder', 315, 400), k('left_hip', 288, 500), k('right_hip', 312, 500), k('left_ankle', 288, 650), k('right_ankle', 312, 650), k('left_wrist', 280, 400 - 100 * (l ?? 0), l === null ? 0.1 : 0.9), k('right_wrist', 320, 400 - 100 * (r ?? 0), r === null ? 0.1 : 0.9)] };
  });
}
/** A serve with the contact at c: the ball hand up from c - 1 to c - 0.25, the racket hand up at the contact. */
const serve = (c: number) => (t: number): [number, number] => [t > c - 1 && t < c - 0.25 ? 1.4 : -0.5, Math.abs(t - c) < 0.12 ? 1.3 : -0.8];
const click = (t: number, p = 0.95): HeardClick => ({ t, p, loud: 30, rise: 25, bands: [], decay: [], attack: 3, crest: 6 });
const swing = (t: number): Shot => ({ n: 0, t, kind: 'forehand', hand: 'right', wrist: { x: 1, y: 1 }, contact: { x: 1, y: 1 }, feet: null, ballConfirmed: false, peakWristSpeed: 12, contactHeight: 1 });

test('a serve is found, with the racket hand, right- or left-handed, also when the racket hand is not seen on its way up', () => {
  const [a] = findServes(player(5, serve(3)));
  assert.ok(a && a.hand === 'right' && Math.abs(a.t - 3) < 0.2, JSON.stringify(a));
  assert.equal(findServes(player(5, (t) => { const [l, r] = serve(3)(t); return [r, l]; }))[0]?.hand, 'left');
  const hidden = findServes(player(5, (t) => { const [l, r] = serve(3)(t); return [l, t > 2.7 ? null : r]; }));
  assert.ok(hidden.length === 1 && Math.abs(hidden[0].t - 3) < 0.2);
});

test('not a serve: both hands up after a backhand, a hand raised for a moment, a ball thrown up and caught', () => {
  assert.deepEqual(findServes(player(5, (t) => (t > 2 && t < 3 ? [1.3, 1.2] : [-0.5, -0.5]))), []);
  assert.deepEqual(findServes(player(5, (t) => [t > 2 && t < 2.12 ? 1.4 : -0.5, -0.8])), []);
  assert.deepEqual(findServes(player(5, (t) => [t > 2 && t < 2.8 ? 1.4 : -0.5, -0.8])), []);
});

test('the sound gives the moment; the swing found today just before it is the same stroke', () => {
  const { shots } = joinSound({ clicks: [click(3.03 + 0.035)], shots: [swing(2.78)], poses: player(5, serve(3)), ball: null });
  assert.equal(shots.length, 1);
  assert.ok(shots[0].serve && shots[0].kind === 'overhead' && shots[0].n === 1 && Math.abs(shots[0].t - 3.03) < 1e-6);
  const mute = joinSound({ clicks: null, shots: [swing(2.78)], poses: player(5, serve(3)), ball: null }).shots;
  assert.ok(mute.length === 1 && mute[0].serve && Math.abs(mute[0].t - 3) < 0.2, 'without sound: from the skeleton');
});

test('two serves that are heard show that the sound is this video\'s, and the return is a hit of the other player', () => {
  const poses = player(14, (t) => (t < 6 ? serve(3)(t) : serve(10)(t))), clicks = [3, 10].map((t) => click(t + 0.035)).concat(click(10.9 + 0.105));
  assert.equal(servesFit(findServes(poses), clicks, 0.035), true);
  assert.equal(servesFit(findServes(poses), clicks.map((c) => ({ ...c, t: c.t + 1 })), 0.035), false);
  const { joined } = joinSound({ clicks, shots: [], poses, ball: null });
  assert.deepEqual(joined.contacts.map((c) => c.who), ['near', 'near', 'far']);
  assert.deepEqual(joined.rallies.map((r) => r.hits), [1, 2]);
});

test('no serve in it: the strokes come out exactly as without this step', () => {
  const shots = [{ ...swing(2), ballConfirmed: true, n: 1 }];
  assert.deepEqual(joinSound({ clicks: null, shots, poses: player(5, () => [-0.5, -0.5]), ball: null }).shots, shots);
});
