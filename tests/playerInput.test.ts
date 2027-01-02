import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPlayerInput, isRealDate } from '@/lib/players/playerInput';
import { readJsonObject } from '@/lib/api/readJson';
import { badValueMessage } from '@/lib/db/badValue';
import { cleanPost, QUESTION_COLS, REPLY_COLS } from '@/lib/academy/forum';

// docs/KNOWN_ISSUES.md 161: half of the ordinary bad requests ended in a 500, and the player save passed every column on.

const update = (b: Record<string, unknown>) => cleanPlayerInput(b, 'update');

test('only a coach\'s own fields are saved on a player', () => {
  assert.deepEqual(update({ notes: 'x', created_at: '2000-01-01', coach_id: 'other', id: 'x', google_doc_id: 'd' }), { ok: true, fields: { notes: 'x' } });
  assert.deepEqual(update({ created_at: '2000-01-01' }), { ok: false, error: 'Nothing to save.' });
});

test('what the profile page sends is saved as it was', () => {
  const body = { display_name: 'Ana', photo_url: null, date_of_birth: '2001-02-28', nationality: 'ES', playing_hand: 'left', notes: 'n', profile_fields: [{ label: 'Club', value: 'X' }] };
  assert.deepEqual(update(body), { ok: true, fields: body });
  const sheet = [{ label: 'Forehand', value: '', kind: 'track', entries: [] }];
  assert.deepEqual(update({ technical_sheet: sheet }), { ok: true, fields: { technical_sheet: sheet } });
  assert.deepEqual(update({ timeline_order: ['a', 'b'] }), { ok: true, fields: { timeline_order: ['a', 'b'] } });
  const bp = update({ blueprint: { junk: 1 } });
  assert.ok(bp.ok && 'blueprint' in bp.fields && !('junk' in (bp.fields.blueprint as object)));
});

test('a player always keeps a name, a real birth date and a known hand', () => {
  for (const display_name of ['', '   ', 5, null, 'x'.repeat(200_000)]) assert.equal(update({ display_name }).ok, false);
  assert.equal(cleanPlayerInput({}, 'create').ok, false);
  assert.deepEqual(cleanPlayerInput({ display_name: ' Ana ' }, 'create'), { ok: true, fields: { display_name: 'Ana' } });
  assert.equal(update({ date_of_birth: '2026-02-31' }).ok, false);
  assert.deepEqual(update({ date_of_birth: '' }), { ok: true, fields: { date_of_birth: null } });
  assert.equal(update({ playing_hand: 'both' }).ok, false);
  assert.deepEqual(update({ playing_hand: null }), { ok: true, fields: { playing_hand: 'unknown' } });
  assert.equal(update({ technical_sheet: 'x' }).ok, false);
  assert.ok(isRealDate('2024-02-29') && !isRealDate('2023-02-29') && !isRealDate('2026-13-40') && !isRealDate('1-1-1'));
});

test('a broken request is an empty answer, never a crash', async () => {
  const read = (body: string) => readJsonObject(new Request('https://x.test', { method: 'POST', body }));
  for (const bad of ['{"a":', 'null', '[1]', '5', '"x"', '']) assert.equal(await read(bad), null, bad);
  assert.deepEqual(await read('{"a":1}'), { a: 1 });
});

test('a value the database refuses is the request\'s fault; anything else is ours', () => {
  for (const code of ['22P02', '22007', '22008', '23514', '23502', '22001']) assert.ok(badValueMessage({ code }), code);
  for (const code of ['42501', '23505', '57014', undefined]) assert.equal(badValueMessage({ code }), null, String(code));
});

test('no save route reads the request without checking it', () => {
  // `await req.json()` alone crashes on a broken request.
  for (const f of ['players/route.ts', 'players/[id]/route.ts', 'players/[id]/entries/route.ts', 'players/[id]/sessions/route.ts', 'players/[id]/sessions/[sessionId]/route.ts',
    'coach-settings/route.ts', 'coach-profile/route.ts', 'google/create-document/route.ts', 'google/report/route.ts', 'google/upload-image/route.ts', 'players/[id]/google-doc/route.ts',
    'youtube/upload-session/route.ts', 'academy/route.ts', 'academy/questions/route.ts', 'academy/questions/[id]/replies/route.ts', 'academy/votes/route.ts']) {
    assert.doesNotMatch(readFileSync(`app/api/${f}`, 'utf8'), /req\.json\(\)(?!\.catch)/, f);
  }
});

test('the forum never sends out an e-mail address, and the name comes from the server', () => {
  for (const cols of [QUESTION_COLS, REPLY_COLS]) assert.doesNotMatch(cols, /\*|email|user_id/);
  for (const f of ['questions/route.ts', 'questions/[id]/replies/route.ts']) assert.doesNotMatch(readFileSync(`app/api/academy/${f}`, 'utf8'), /select\('\*'\)|body\.user_name/, f);
  assert.deepEqual(cleanPost({ title: ' T ', body: 'b', category: 'technique' }, 'question'), { ok: true, title: 'T', body: 'b', category: 'technique' });
  assert.deepEqual(cleanPost({ title: 'T', category: 'x' }, 'question'), { ok: true, title: 'T', body: '', category: 'general' });
  for (const bad of [null, {}, { title: 5 }, { title: 'x'.repeat(201) }, { title: 'x', body: 'y'.repeat(10_001) }]) assert.equal(cleanPost(bad, 'question').ok, false);
  assert.equal(cleanPost({ body: '  ' }, 'reply').ok, false);
});
