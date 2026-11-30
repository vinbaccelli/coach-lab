// Regression: the live skeleton followed the locked player, then jumped to the coach at the net the moment
// the player walked out of the picture (user clip, 12 s forehand drill). Live poses are now compared with the
// last accepted one; a different-sized body is not drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveGateStep, LIVE_GATE_RESET_S, type LiveGateState } from '../lib/liveLockGate';

// A body of height h whose top-left is (x, y): 8 confident joints from head to feet.
const body = (x: number, y: number, h: number) => {
  const w = h * 0.3;
  return [
    ['left_shoulder', x, y + h * 0.2], ['right_shoulder', x + w, y + h * 0.2],
    ['left_hip', x, y + h * 0.5], ['right_hip', x + w, y + h * 0.5],
    ['left_knee', x, y + h * 0.75], ['right_knee', x + w, y + h * 0.75],
    ['left_ankle', x, y + h], ['right_ankle', x + w, y + h],
  ].map(([name, px, py]) => ({ name: name as string, x: px as number, y: py as number, score: 0.9 }));
};

test('the coach (a body 1/6 the size, far away) is rejected while the player is being followed', () => {
  let s: LiveGateState | null = null;
  for (let i = 0; i < 30; i++) {
    const r = liveGateStep(s, body(200 + i * 4, 300, 500), i / 30);
    assert.equal(r.accept, true); s = r.state;
  }
  const coach = liveGateStep(s, body(700, 200, 80), 30 / 30);
  assert.equal(coach.accept, false);
  assert.equal(coach.state, s, 'the followed player is remembered, not replaced');
  // and he is still rejected a second later
  assert.equal(liveGateStep(s, body(700, 200, 80), 2).accept, false);
});

test('the player coming back at a similar size is accepted again', () => {
  const s: LiveGateState = { box: { x0: 200, y0: 300, x1: 350, y1: 800 }, t: 1, ref: 500 };
  assert.equal(liveGateStep(s, body(210, 310, 480), 1.8).accept, true);
});

test('a player walking away (shrinking a few % per frame) is followed all the way', () => {
  let s: LiveGateState | null = null;
  let h = 500;
  for (let i = 0; i < 90; i++) {
    h *= 0.985;
    const r = liveGateStep(s, body(300 + i, 250 + (500 - h), h), i / 30);
    assert.equal(r.accept, true, `frame ${i}`); s = r.state;
  }
});

test('a pose with too few confident joints is passed through untouched', () => {
  const s: LiveGateState = { box: { x0: 0, y0: 0, x1: 100, y1: 400 }, t: 0, ref: 400 };
  const weak = [{ name: 'nose', x: 5, y: 5, score: 0.9 }, { name: 'left_eye', x: 6, y: 4, score: 0.9 }];
  const r = liveGateStep(s, weak, 0.1);
  assert.equal(r.accept, true);
  assert.equal(r.state, s);
});

test('after RESET seconds the gate starts over, but only a body of the player\'s usual size is taken (never the coach)', () => {
  const s: LiveGateState = { box: { x0: 200, y0: 300, x1: 350, y1: 800 }, t: 0, ref: 500 };
  const coach = liveGateStep(s, body(700, 200, 80), LIVE_GATE_RESET_S + 0.5);
  assert.equal(coach.accept, false, 'a body 1/6 of the usual size is not adopted');
  assert.equal(coach.state, s);
  const back = liveGateStep(s, body(100, 250, 300), LIVE_GATE_RESET_S + 0.5);
  assert.equal(back.accept, true, 'the player at 0.6x of his usual size is taken');
  assert.ok(back.state && back.state.t === LIVE_GATE_RESET_S + 0.5);
});

test('a jump in the video (a seek far away) does not let the coach in', () => {
  let s: LiveGateState | null = null;
  for (let i = 0; i < 30; i++) s = liveGateStep(s, body(200, 300, 500), i / 30).state;
  assert.equal(liveGateStep(s, body(700, 200, 80), 12.3).accept, false);
  assert.equal(liveGateStep(s, body(150, 280, 520), 12.3).accept, true);
});

test('the first pose after locking is always accepted', () => {
  assert.equal(liveGateStep(null, body(200, 300, 500), 0).accept, true);
});
