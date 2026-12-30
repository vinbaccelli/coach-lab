import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tryFeature, tryNames } from '@/lib/tryFeature';

test('try: only the names in the address, nothing without it, none forgets', () => {
  assert.equal(tryNames(''), null);
  assert.equal(tryNames('?id=3'), null);
  assert.deepEqual(tryNames('?try=sound'), ['sound']);
  assert.deepEqual(tryNames('?a=1&try=Sound, court'), ['sound', 'court']);
  assert.deepEqual(tryNames('?try=none'), []);
  assert.equal(tryFeature('sound'), false, 'off where there is no window');
});

test('try: remembered in the tab after the address has changed', () => {
  const store = new Map<string, string>(), w = { location: { search: '?try=sound' }, sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } };
  (globalThis as unknown as { window: unknown }).window = w;
  try {
    assert.equal(tryFeature('sound'), true);
    w.location.search = '';
    assert.equal(tryFeature('sound'), true);
    w.location.search = '?try=none';
    assert.equal(tryFeature('sound'), false);
    w.location.search = '';
    assert.equal(tryFeature('sound'), false);
  } finally { delete (globalThis as unknown as { window?: unknown }).window; }
});
