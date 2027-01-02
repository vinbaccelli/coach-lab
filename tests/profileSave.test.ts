import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveQueue, keepTyped, profileChanges, saveErrorText, type SaveState } from '@/lib/players/profileSave';

// docs/KNOWN_ISSUES.md 171.
const gate = () => { let open!: () => void, fail!: (e: Error) => void; const wait = new Promise<void>((a, b) => { open = a; fail = b; }); return { wait, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

test('two quick saves go one after the other and the newest is the last one sent', async () => {
  const sent: unknown[] = []; const gates = [gate(), gate()];
  const q = createSaveQueue(async (f) => { sent.push(f.technical_sheet); await gates[sent.length - 1].wait; }, () => {});
  void q.save({ technical_sheet: ['one'] });
  void q.save({ technical_sheet: ['one', 'two'] });
  void q.save({ technical_sheet: ['one', 'two', 'three'] });
  await tick();
  assert.deepEqual(sent, [['one']]);
  gates[0].open(); await tick(); gates[1].open(); await tick();
  assert.deepEqual(sent, [['one'], ['one', 'two', 'three']]);
  assert.equal(q.hasUnsaved(), false);
});

test('a failed save is said, kept, and sent again with what came after it', async () => {
  const sent: unknown[] = []; const states: SaveState[] = []; let broken = true;
  const q = createSaveQueue(async (f) => { sent.push(f); if (broken) throw new Error('No connection.'); }, (s) => states.push(s));
  await q.save({ technical_sheet: ['note'], blueprint: 1 });
  assert.deepEqual(states.at(-1), { saving: false, error: 'No connection.' });
  assert.equal(q.hasUnsaved(), true);
  broken = false;
  await q.save({ blueprint: 2 });
  assert.deepEqual(sent.at(-1), { technical_sheet: ['note'], blueprint: 2 });
  assert.deepEqual(states.at(-1), { saving: false, error: null });
  assert.equal(q.hasUnsaved(), false);
});

test('only what changed is sent, so an old page cannot erase what another device saved', () => {
  const server = { display_name: 'Ana', date_of_birth: null, notes: null };
  assert.deepEqual(profileChanges(server, { ...server, date_of_birth: '2001-02-03' }, null), { date_of_birth: '2001-02-03' });
  assert.deepEqual(profileChanges(server, { ...server, notes: '' }, null), {});
  assert.deepEqual(profileChanges({ ...server, notes: 'x' }, { ...server, notes: '' }, null), { notes: null });
});

test('the nationality can be emptied', () => {
  const p = { display_name: 'Ana' };
  assert.deepEqual(profileChanges(p, p, [{ label: 'Nationality', value: ' ' }]), { profile_fields: [{ label: 'Nationality', value: ' ' }], nationality: null });
});

test('text typed while saving stays', () => {
  const sent = { display_name: 'Ana', notes: 'first' };
  assert.deepEqual(keepTyped({ display_name: 'Ana', notes: 'first and second' }, sent, { display_name: 'Ana', notes: 'first', id: 1 } as never), { display_name: 'Ana', notes: 'first and second', id: 1 });
  assert.equal(keepTyped(sent, sent, { display_name: 'Anna', notes: 'first' }).display_name, 'Anna');
});

test('no browser words for a missing connection', () => {
  assert.equal(saveErrorText(new TypeError('Failed to fetch')), 'No connection.');
  assert.equal(saveErrorText(new Error('Too long')), 'Too long');
});

test('a comment is shown on the reader\'s own day, a measurement on the day it is about', async () => {
  const { itemDay } = await import('@/components/players/ui');
  const before = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(itemDay({ type: 'comment', date: '2026-12-15', created_at: '2026-12-15T04:30:00.000Z' }), '2026-12-14');
    assert.equal(itemDay({ type: 'measurement', date: '2026-12-15', created_at: '2026-12-15T04:30:00.000Z' }), '2026-12-15');
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});
