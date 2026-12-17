import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetAllWork, loadWork, saveWork, type KeyValueStore } from '@/lib/analytics/persist';
import { EMPTY_MANUAL, placePoint } from '@/lib/analytics/manualBall';

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); }, key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; } };
};

test('every video starts clean: saved fixes from earlier builds are removed, other site data stays', () => {
  const st = memory();
  const m = placePoint(EMPTY_MANUAL, { t: 5, x: 10, y: 20 });
  saveWork('a', { manual: m, court: { marks: [], slowFactor: 1 } }, st);
  saveWork('b', { manual: m, court: { marks: [], slowFactor: 1 } }, st);
  st.setItem('other-setting', 'keep');
  assert.equal(forgetAllWork(st), 2);
  assert.equal(loadWork('a', st), null);
  assert.equal(loadWork('b', st), null);
  assert.equal(st.getItem('other-setting'), 'keep');
  assert.equal(forgetAllWork(null), 0, 'no storage: nothing happens');
});
