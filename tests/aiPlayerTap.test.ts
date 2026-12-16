import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_PLAYER, pickPlayer, type PlayerPick } from '@/lib/analytics/followPlayer';

/** A person standing at (cx, top) with body height h: four confident joints (head, hands, feet) give the box. */
function person(cx: number, top: number, h: number): Array<{ x: number; y: number; score: number }> {
  return [{ x: cx, y: top, score: 0.9 }, { x: cx - h * 0.2, y: top + h * 0.5, score: 0.9 }, { x: cx + h * 0.2, y: top + h * 0.5, score: 0.9 }, { x: cx, y: top + h, score: 0.9 }];
}

test('player tap: the coach taps the far player, who is followed instead of the big person nearest the camera', () => {
  let st: PlayerPick = NO_PLAYER;
  const out: number[] = [];
  for (let t = 0; t < 3; t += 1 / 30) {
    const near = person(400, 400, 800);          // big, near the camera, not playing
    const far = person(150 + 30 * t, 100, 90);   // small, far, moving
    const r = pickPlayer(st, [near, far], t, { x: 150, y: 140 });
    st = r.state; out.push(r.index);
  }
  assert.ok(out.every((i) => i === 1), 'the tapped (far) player is followed all along');
  // Without a tap the biggest person is taken, as before.
  const r0 = pickPlayer(NO_PLAYER, [person(400, 400, 800), person(150, 100, 90)], 0);
  assert.equal(r0.index, 0);
});

test('player tap: after a loss of over a second the person nearest to where the player was is taken again, not the biggest', () => {
  let st: PlayerPick = NO_PLAYER;
  const seen: Array<{ t: number; i: number }> = [];
  for (let t = 0; t < 4; t += 1 / 30) {
    const near = person(400, 400, 800);
    const people = t > 1 && t < 2.5 ? [near] : [near, person(160, 100, 90)];
    const r = pickPlayer(st, people, t, { x: 160, y: 140 });
    st = r.state; seen.push({ t, i: r.index });
  }
  assert.ok(seen.filter((x) => x.t > 2.6).every((x) => x.i === 1), 'the far player is followed again when back');
});
