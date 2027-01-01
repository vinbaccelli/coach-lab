import test from 'node:test';
import assert from 'node:assert/strict';
import { ownedWork, ownKeptWork, withPage, worthOffering } from '../lib/analytics/checkpoints';

test('a finished analysis is offered again however the page ended', () => {
  assert.equal(worthOffering(false, true, false), true);
  assert.equal(worthOffering(true, false, false), true);
  assert.equal(worthOffering(false, false, true), true);
  assert.equal(worthOffering(false, false, false), false);
});

test('drawings made after the analysis replace the kept ones; speed and player stay', () => {
  const rec = { fp: 'a', page: { strokes: '[]', angles: '[]', section: null }, settings: { speed: '0.25×', tap: { x: 1, y: 2 }, options: {} as never, court: { marks: [], slowFactor: 1 }, manual: { points: [] } as never } };
  const manual = { points: [1] } as never;
  const next = withPage(rec, { strokes: '[1]', angles: '[]', section: null }, { options: {} as never, court: rec.settings.court, manual });
  assert.equal(next.page.strokes, '[1]');
  assert.equal(next.settings.manual, manual);
  assert.equal(next.settings.speed, '0.25×');
  assert.deepEqual(next.settings.tap, { x: 1, y: 2 });
});

test('no video owns the kept drawings until it is analysed or carried on', () => {
  assert.equal(ownedWork(), null);
  ownKeptWork('a');
  assert.equal(ownedWork(), 'a');
  ownKeptWork(null);
  assert.equal(ownedWork(), null);
});
