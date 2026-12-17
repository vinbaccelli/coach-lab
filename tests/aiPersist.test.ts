import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintBlob, loadWork, saveWork, isEmptyManual, type KeyValueStore } from '@/lib/analytics/persist';
import { EMPTY_MANUAL, placePoint, placeBounce, shotWindow } from '@/lib/analytics/manualBall';

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); }, key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; } };
};

test('the same video file has the same fingerprint, another file another one', async () => {
  const a = new Blob([new Uint8Array(200_000).map((_, i) => i % 251)], { type: 'video/mp4' });
  const a2 = new Blob([new Uint8Array(200_000).map((_, i) => i % 251)], { type: 'video/mp4' });
  const b = new Blob([new Uint8Array(200_000).map((_, i) => (i * 7) % 251)], { type: 'video/mp4' });
  assert.equal(await fingerprintBlob(a), await fingerprintBlob(a2));
  assert.notEqual(await fingerprintBlob(a), await fingerprintBlob(b));
  assert.notEqual(await fingerprintBlob(a), await fingerprintBlob(new Blob([new Uint8Array(1000)])));
});

test('the user\'s clicks, bounces and court marks come back when the same video is loaded again; nothing to keep removes the entry', () => {
  const st = memory();
  let m = placePoint(EMPTY_MANUAL, { t: 5, x: 10, y: 20 });
  m = placeBounce(m, 4, shotWindow(4, undefined, 1), { t: 5.5, x: 3, y: 4 }, 1);
  const court = { marks: [{ name: 'net_centre_top' as const, image: { x: 100, y: 200 } }], slowFactor: 16 };
  assert.equal(loadWork('f1', st), null);
  saveWork('f1', { manual: m, court }, st);
  const back = loadWork('f1', st)!;
  assert.deepEqual(back.manual, m);
  assert.deepEqual(back.court, court);
  assert.equal(loadWork('other', st), null, 'another video: nothing');
  saveWork('f1', { manual: EMPTY_MANUAL, court: { marks: [], slowFactor: 1 } }, st);
  assert.equal(st.data.size, 0, 'emptied work is removed');
  assert.ok(isEmptyManual(EMPTY_MANUAL) && !isEmptyManual(m));
  // A damaged copy never throws.
  st.setItem('aa-user-v1:bad', '{not json'); assert.equal(loadWork('bad', st), null);
  // Only the 12 newest videos are kept.
  for (let i = 0; i < 15; i++) saveWork(`v${i}`, { manual: m, court }, st);
  assert.ok([...st.data.keys()].filter((k) => k.startsWith('aa-user-v1:v')).length <= 12);
});
