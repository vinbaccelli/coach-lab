import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seekWaitOver, SEEK_GIVE_UPS, SEEK_MAX_MS, SEEK_PAINT_MS } from '../lib/trackSeek';

test('AI Track seek: a picture that is there is taken after the usual time, as before', () => {
  assert.equal(seekWaitOver({ seeking: false, readyState: 4 }, SEEK_PAINT_MS), true);
  assert.equal(seekWaitOver({ seeking: false, readyState: 4 }, 100), false);
});

test('AI Track seek: a slow device is given time while the video is still looking for the picture', () => {
  assert.equal(seekWaitOver({ seeking: true, readyState: 1 }, SEEK_PAINT_MS), false);
  assert.equal(seekWaitOver({ seeking: true, readyState: 1 }, 1127), false);
  assert.equal(seekWaitOver({ seeking: false, readyState: 1 }, 1127), false);
});

test('AI Track seek: it never waits for ever', () => {
  assert.equal(seekWaitOver({ seeking: true, readyState: 0 }, SEEK_MAX_MS), true);
});

test('AI Track seek: a video that never answers does not cost the long wait at every sample', () => {
  assert.equal(seekWaitOver({ seeking: true, readyState: 1 }, SEEK_PAINT_MS, SEEK_GIVE_UPS), true);
  assert.equal(seekWaitOver({ seeking: true, readyState: 1 }, SEEK_PAINT_MS, SEEK_GIVE_UPS - 1), false);
});
