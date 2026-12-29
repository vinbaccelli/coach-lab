// A racket that is out of sight is not drawn: the wide net's "not visible" belief of head and tip decides (lib/racket/join.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hidden, HIDE_ABOVE, MAP, outOfSight } from '@/lib/racket/join';

test('outOfSight reads the last belief of the head and tip maps, not of handle and throat', () => {
  const n = MAP * MAP + 1, maps = new Float32Array(4 * n);
  maps[n - 1] = 1; maps[2 * n - 1] = 1; maps[3 * n - 1] = 0.5; maps[4 * n - 1] = 0.25;
  assert.equal(outOfSight(maps), 0.375);
});

test('hidden: above the limit nothing is shown; a picture that was not looked at follows its neighbours', () => {
  assert.equal(HIDE_ABOVE, 0.2);
  assert.deepEqual(hidden([0.1, 0.2, 0.21, 0.9]), [false, false, true, true]);
  assert.deepEqual(hidden([0.05, null, 0.05, null, 0.9, null, 0.6]), [false, false, false, true, true, true, true]);
  assert.deepEqual(hidden([null, 0.9]), [true, true]);
  assert.deepEqual(hidden([null]), [false]);
});
