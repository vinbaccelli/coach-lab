// The skeleton pass reading a frozen picture on an iPhone is noticed (lib/analytics/frozenPicture.ts, KNOWN_ISSUES 116).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FROZEN_SAMPLES, FrozenPictureWatch, trackIsStill } from '@/lib/analytics/frozenPicture';

const pic = (seed: number) => Array.from({ length: 64 }, (_, i) => (i * 7 + (i === 20 ? seed : 0)) % 256);

test('the same picture while the time moves on is frozen', () => {
  const w = new FrozenPictureWatch(); const got: boolean[] = [];
  for (let i = 0; i < FROZEN_SAMPLES + 2; i++) got.push(w.step({ t: i * 0.1, grey: pic(1) }));
  assert.deepEqual(got.slice(0, FROZEN_SAMPLES - 1), new Array(FROZEN_SAMPLES - 1).fill(false));
  assert.equal(got[FROZEN_SAMPLES - 1], true);
});
test('a real video, one grey level different in one place, is not frozen', () => {
  const w = new FrozenPictureWatch();
  for (let i = 0; i < 50; i++) assert.equal(w.step({ t: i * 0.1, grey: pic(i % 2) }), false);
});
test('a video that has not moved yet (same time, same picture) says nothing', () => {
  const w = new FrozenPictureWatch();
  for (let i = 0; i < 50; i++) assert.equal(w.step({ t: 2, grey: pic(1) }), false);
});
test('a skeleton that hardly moves for 3 seconds is not a player; a short or moving one is fine', () => {
  assert.equal(trackIsStill(0.004, 31), true);
  assert.equal(trackIsStill(0.5, 31), false);
  assert.equal(trackIsStill(0.004, 1), false);
});
