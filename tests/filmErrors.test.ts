import test from 'node:test';
import assert from 'node:assert/strict';
import { filmErrorText, soundOnly } from '@/lib/firstFrame';

// docs/KNOWN_ISSUES.md 170: a film without decodable pictures opened as a black stage, and a film damaged in the middle just stood still; no word either time.

test('an error before a picture was shown: as before', () => {
  assert.equal(filmErrorText({ touched: true, reachedMetadata: true }, true), null);
  assert.match(filmErrorText({ touched: true, reachedMetadata: false }, true)!, /not supported/);
  assert.match(filmErrorText(null, false)!, /Could not load/);
});
test('an error after the film was on the screen is said', () => {
  assert.match(filmErrorText({ touched: true, reachedMetadata: true, shown: true }, true)!, /could not be read any further/);
  assert.match(filmErrorText({ touched: false, reachedMetadata: true, shown: true }, false)!, /could not be read any further/);
});
test('sound without pictures is recognised, a film still loading is not', () => {
  assert.equal(soundOnly({ readyState: 4, videoWidth: 0, error: null }), true);
  for (const v of [{ readyState: 1, videoWidth: 0, error: null }, { readyState: 4, videoWidth: 1920, error: null }, { readyState: 4, videoWidth: 0, error: {} as MediaError }]) assert.equal(soundOnly(v), false);
});
