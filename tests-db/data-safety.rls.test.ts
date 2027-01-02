import test from 'node:test';
import assert from 'node:assert/strict';
import { as, connect, errorCode, makePlayer, COACH_A, COACH_B } from './helpers';

/** docs/KNOWN_ISSUES.md 167-169, migration 20270102100000. */
test('a coach cannot write into, or move a row to, another coach’s player', async () => {
  const c = await connect();
  const pa = await makePlayer(c, COACH_A, 'Safety A'), pa2 = await makePlayer(c, COACH_A, 'Safety A2'), pb = await makePlayer(c, COACH_B, 'Safety B');
  const one = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].id as string;
  try {
    const entry = 'insert into public.player_entries (coach_id, player_id, category, folder_label) values ($1, $2, \'technique\', \'x\')';
    const session = "insert into public.player_sessions (coach_id, player_id, title, analysis_type) values ($1, $2, 'x', 'other')";
    const rows = {
      player_entries: await one(`${entry} returning id`, [COACH_A, pa]), player_sessions: await one(`${session} returning id`, [COACH_A, pa]),
      player_metrics: await one("insert into public.player_metrics (coach_id, player_id, name, value) values ($1, $2, 'weight', 70) returning id", [COACH_A, pa]),
      player_shares: await one("insert into public.player_shares (coach_id, player_id, token_hash, token_enc) values ($1, $2, repeat('a', 64), 'x') returning id", [COACH_A, pa]),
    };
    for (const sql of [entry, session]) {
      assert.equal(await errorCode(c, 'authenticated', COACH_A, sql, [COACH_A, pa]), null, sql);
      assert.equal(await errorCode(c, 'authenticated', COACH_A, sql, [COACH_A, pb]), '42501', sql);
    }
    for (const [table, id] of Object.entries(rows)) {
      const move = `update public.${table} set player_id = $1 where id = $2`;
      assert.equal(await errorCode(c, 'authenticated', COACH_A, move, [pb, id]), '42501', table);
      if (table !== 'player_shares') assert.equal(await errorCode(c, 'authenticated', COACH_A, move, [pa2, id]), null, `${table}: own other player`);
    }
  } finally { await c.query('delete from public.players where id = any($1)', [[pa, pa2, pb]]); await c.end(); }
});

test('forum: members only, no e-mail addresses, and the votes are counted', async () => {
  const c = await connect();
  const q = (await c.query("insert into public.academy_questions (user_id, user_email, user_name, title) values ($1, 'a@example.test', 'a', 'Safety') returning id", [COACH_A])).rows[0].id;
  const votes = async () => (await c.query('select upvotes from public.academy_questions where id = $1', [q])).rows[0].upvotes;
  try {
    assert.equal(await errorCode(c, 'anon', null, 'select id from public.academy_questions'), '42501');
    assert.equal(await errorCode(c, 'authenticated', COACH_B, 'select user_email from public.academy_questions'), '42501');
    assert.equal(await errorCode(c, 'authenticated', COACH_B, 'select user_email from public.academy_replies'), '42501');
    assert.equal(await errorCode(c, 'authenticated', COACH_B, 'select id,user_name,title,body,category,upvotes,created_at from public.academy_questions'), null);
    const add = 'insert into public.academy_questions (user_id, user_email, title, upvotes) values ($1, $2, $3, $4)';
    assert.equal(await errorCode(c, 'authenticated', COACH_B, add, [COACH_B, 'b@example.test', 'x', 0]), null);
    assert.equal(await errorCode(c, 'authenticated', COACH_B, add, [COACH_B, 'b@example.test', 'x', 99]), '42501');
    await as(c, 'authenticated', COACH_B, async (run) => {
      await run('insert into public.academy_votes (user_id, question_id) values ($1, $2)', [COACH_B, q]);
      assert.equal((await run('select upvotes from public.academy_questions where id = $1', [q])).rows[0].upvotes, 1);
      await run('delete from public.academy_votes where user_id = $1 and question_id = $2', [COACH_B, q]);
      assert.equal((await run('select upvotes from public.academy_questions where id = $1', [q])).rows[0].upvotes, 0);
    });
    assert.equal(await votes(), 0);
  } finally { await c.query('delete from public.academy_questions where id = $1', [q]); await c.end(); }
});

test('a review cannot approve itself', async () => {
  const c = await connect();
  const p = (await c.query("insert into public.coach_profiles (user_id, slug, name) values ($1, repeat('a', 64), 'x') returning id", [COACH_B])).rows[0].id;
  try {
    const cols = (await c.query("select column_name from information_schema.columns where table_name = 'coach_reviews' and is_nullable = 'NO' and column_default is null")).rows.map((r) => r.column_name as string).filter((k) => k !== 'profile_id');
    const sql = `insert into public.coach_reviews (profile_id, approved${cols.map((k) => `, ${k}`).join('')}) values ($1, $2${cols.map((k) => (k === 'rating' ? ', 5' : ", 'x'")).join('')})`;
    assert.equal(await errorCode(c, 'anon', null, sql, [p, false]), null);
    assert.equal(await errorCode(c, 'anon', null, sql, [p, true]), '42501');
  } finally { await c.query('delete from public.coach_profiles where id = $1', [p]); await c.end(); }
});
