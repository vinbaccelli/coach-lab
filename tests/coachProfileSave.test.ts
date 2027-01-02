import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLinks, cleanServices, linkAddress, replaceProfileRows } from '@/lib/coach/profileInput';

// docs/KNOWN_ISSUES.md 162: saving the coach page deleted the services and links first, so one failed insert left the page empty.

/** A tiny table with switchable failures, answering like supabase-js. */
function fakeDb(rows: { id: string; profile_id: string; title: string }[], fail: { select?: boolean; insert?: boolean; delete?: boolean } = {}) {
  let n = 0;
  const log: string[] = [];
  const err = (what: string) => ({ data: null, error: { message: `${what} failed` } });
  const from = () => ({
    select: () => ({ eq: async (_c: string, id: string) => { log.push('select'); return fail.select ? err('select') : { data: rows.filter((r) => r.profile_id === id).map((r) => ({ id: r.id })), error: null }; } }),
    insert: async (add: { profile_id: string; title: string }[]) => { log.push('insert'); if (fail.insert) return err('insert'); add.forEach((r) => rows.push({ id: `new${(n += 1)}`, ...r })); return { error: null }; },
    delete: () => ({ in: async (_c: string, ids: string[]) => { log.push('delete'); if (fail.delete) return err('delete'); ids.forEach((id) => rows.splice(rows.findIndex((r) => r.id === id), 1)); return { error: null }; } }),
  });
  return { db: { from } as never, rows, log };
}
const saved = () => [{ id: 'a', profile_id: 'p', title: 'Old 1' }, { id: 'b', profile_id: 'p', title: 'Old 2' }, { id: 'x', profile_id: 'other', title: 'Another coach' }];

test('a save that works replaces the rows, and only this profile\'s', async () => {
  const t = fakeDb(saved());
  assert.equal(await replaceProfileRows(t.db, 'coach_services', 'p', [{ title: 'New' }]), null);
  assert.deepEqual(t.rows.map((r) => r.title), ['Another coach', 'New']);
  assert.deepEqual(t.log, ['select', 'insert', 'delete']);
});

test('a save that fails never loses what was there', async () => {
  for (const fail of [{ select: true }, { insert: true }, { delete: true }]) {
    const t = fakeDb(saved(), fail);
    assert.match((await replaceProfileRows(t.db, 'coach_services', 'p', [{ title: 'New' }])) ?? '', /failed/, JSON.stringify(fail));
    assert.deepEqual(t.rows.filter((r) => r.title.startsWith('Old')).length, 2, JSON.stringify(fail));
  }
});

test('an emptied list removes the old rows', async () => {
  const t = fakeDb(saved());
  assert.equal(await replaceProfileRows(t.db, 'coach_services', 'p', []), null);
  assert.deepEqual(t.rows.map((r) => r.title), ['Another coach']);
});

test('an address typed without https:// becomes a working link; what is not an address is refused', () => {
  const same = ['https://x.com/a', 'http://x.com', 'mailto:a@b.co', 'tel:+34600000000', '#', '/coaches', ''];
  for (const a of same) assert.equal(linkAddress(a), a);
  assert.equal(linkAddress(' www.site.com '), 'https://www.site.com');
  assert.equal(linkAddress('instagram.com/vin?x=1'), 'https://instagram.com/vin?x=1');
  assert.equal(linkAddress('me@site.com'), 'mailto:me@site.com');
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', '//evil.test', '@vin', 'my page', 'https://a b.com', 5, null].filter((v) => v !== null)) assert.ok(!linkAddress(bad), String(bad));
});

test('empty rows are dropped, half-filled ones are named', () => {
  const s = cleanServices([{ title: '', description: '', price: '', cta_label: '', cta_url: '' }, { title: ' Lesson ', price: '€79', cta_url: 'buy.stripe.com/x' }]);
  assert.deepEqual(s, { ok: true, rows: [{ title: 'Lesson', description: '', price: '€79', cta_label: 'Book Now', cta_url: 'https://buy.stripe.com/x' }] });
  assert.deepEqual(cleanServices([{ title: '', price: '€79' }]), { ok: false, error: 'Service 1 needs a title.' });
  assert.deepEqual(cleanLinks([{ label: '', url: '' }, { label: 'Site', url: 'www.site.com', icon: 'globe' }, { label: '', url: 'instagram.com/vin' }]), {
    ok: true, rows: [{ label: 'Site', url: 'https://www.site.com', icon: 'globe' }, { label: 'instagram.com', url: 'https://instagram.com/vin', icon: 'external' }],
  });
  assert.deepEqual(cleanLinks([{ label: 'Site', url: '' }]), { ok: false, error: '“Site” needs an address.' });
  assert.equal(cleanLinks([{ label: 'X', url: 'javascript:alert(1)' }]).ok, false);
  assert.equal(cleanLinks([null, 'x', 7]).ok, true);
});
