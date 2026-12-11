import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CONTRACT_VERSION, contractEmail, contractPlainText, contractSections, normalizeAffiliateEmail, normalizeSignature, termsMatch, trackingAllowed,
} from '@/lib/affiliateContract';
import { commissionForInvoice } from '@/lib/affiliates';
import { acceptAgreement, agreementView, attributeReferral, issueContract, trackReferralClick } from '@/lib/affiliates.server';
import { sendEmail } from '@/lib/email';
import { grantExpiry, grantState } from '@/lib/accessGrants';

const src = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
type Row = Record<string, unknown>;

/** Just enough Supabase for the affiliates table: select / eq / is / maybeSingle, update + eq + select, insert. */
function fakeDb(affiliates: Row[]) {
  const clicks: Row[] = [];
  const referrals: Row[] = [];
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let op: 'select' | 'update' | 'insert' | 'upsert' = 'select';
    let payload: Row = {};
    const rows = () => (table === 'affiliates' ? affiliates : table === 'affiliate_clicks' ? clicks : referrals);
    const hit = () => rows().filter((r) => filters.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      insert: (p: Row) => { op = 'insert'; payload = p; return q; },
      upsert: (p: Row) => { op = 'upsert'; payload = p; return q; },
      update: (p: Row) => { op = 'update'; payload = p; return q; },
      async maybeSingle() { return { data: hit()[0] ?? null, error: null }; },
      then(resolve: (v: unknown) => void) {
        if (op === 'insert') { rows().push({ ...payload }); return resolve({ data: null, error: null }); }
        if (op === 'upsert') { rows().push({ ...payload }); return resolve({ data: [payload], error: null }); }
        if (op === 'update') { const h = hit(); h.forEach((r) => Object.assign(r, payload)); return resolve({ data: h.map((r) => ({ id: r.id })), error: null }); }
        return resolve({ data: hit(), error: null });
      },
    };
    return q;
  };
  return { db: { from } as unknown as SupabaseClient, affiliates, clicks, referrals };
}

const aff = (over: Row = {}): Row => ({
  id: 'a1', name: 'Dani', code: 'dani', view_token: 'v'.repeat(43), commission_pct: 20, recurring: false, active: true,
  email: 'dani@example.com', contract_status: 'pending', contract_token: 't'.repeat(43), ...over,
});

// ── The gate: no tracking until accepted ──────────────────────────────────────

test('trackingAllowed: accepted and exempt count, pending does not, a row from before contracts does', () => {
  assert.equal(trackingAllowed('accepted'), true);
  assert.equal(trackingAllowed('exempt'), true);
  assert.equal(trackingAllowed(undefined), true);
  assert.equal(trackingAllowed('pending'), false);
});

test('a PENDING affiliate: no click is recorded, no cookie code, no referral', async () => {
  const { db, clicks, referrals } = fakeDb([aff({ contract_status: 'pending' })]);
  assert.equal(await trackReferralClick(db, 'dani'), null);
  assert.equal(clicks.length, 0);
  assert.equal(await attributeReferral(db, 'user-1', 'dani'), 'none');
  assert.equal(referrals.length, 0);
});

test('an ACCEPTED or EXEMPT affiliate is tracked as before', async () => {
  for (const status of ['accepted', 'exempt']) {
    const { db, clicks } = fakeDb([aff({ contract_status: status })]);
    assert.equal(await trackReferralClick(db, 'dani'), 'dani', status);
    assert.equal(clicks.length, 1, status);
  }
});

test('a pending affiliate earns no commission even if a referral somehow existed', () => {
  const inv = { id: 'in_1', billing_reason: 'subscription_create', amount_paid: 10000, total_excluding_tax: 10000, currency: 'eur' };
  const a = { id: 'a1', commission_pct: 20, recurring: false, active: true };
  assert.equal(commissionForInvoice({ ...a, contract_status: 'pending' }, 'u', inv), null);
  assert.equal(commissionForInvoice({ ...a, contract_status: 'accepted' }, 'u', inv)?.commission_cents, 2000);
  assert.equal(commissionForInvoice(a, 'u', inv)?.commission_cents, 2000, 'existing affiliates (no status) unchanged');
});

// ── The contract text ─────────────────────────────────────────────────────────

test('the contract shows the affiliate\'s own percentage and renewal rule', () => {
  const first = contractPlainText({ name: 'Dani', pct: 20, recurring: false });
  assert.match(first, /20%/);
  assert.match(first, /first payment of each referred coach only/);
  const rec = contractPlainText({ name: 'Dani', pct: 12.5, recurring: true });
  assert.match(rec, /12\.5%/);
  assert.match(rec, /every payment the referred coach makes/);
  assert.equal(contractSections({ name: 'Dani', pct: 20, recurring: false }).length, 8);
  assert.match(first, new RegExp(CONTRACT_VERSION));
});

test('the contract email carries the accept link, the terms and says the link only counts after accepting', () => {
  const m = contractEmail({ name: 'Dani <b>', pct: 20, recurring: true }, 'tok'.repeat(15));
  assert.match(m.text, /https:\/\/www\.anglemotion\.com\/agreement\/tok/);
  assert.match(m.html, /agreement\/tok/);
  assert.match(m.text, /20% on every payment \(renewals included\)/);
  assert.match(m.text, /only starts counting once you accept/);
  assert.ok(!m.html.includes('<b>'), 'the name is escaped in the html');
  assert.match(contractEmail({ name: 'D', pct: 5, recurring: false }, 't'.repeat(43), { updated: true }).subject, /updated terms/);
});

test('email and signature validation', () => {
  assert.equal(normalizeAffiliateEmail(' Dani@Example.COM '), 'dani@example.com');
  for (const bad of ['', 'x', 'a@b', 'a b@c.de', 5, null]) assert.equal(normalizeAffiliateEmail(bad), null, String(bad));
  assert.equal(normalizeSignature('  Dani   Rossi '), 'Dani Rossi');
  for (const bad of ['', 'D', '12', '!!', 'x'.repeat(121), 7]) assert.equal(normalizeSignature(bad), null, String(bad));
  assert.equal(termsMatch({ pct: 20, recurring: false }, { pct: 20, recurring: false }), true);
  assert.equal(termsMatch({ pct: 20, recurring: false }, { pct: 25, recurring: false }), false);
  assert.equal(termsMatch({ pct: 20, recurring: false }, { pct: 20, recurring: true }), false);
  assert.equal(termsMatch(null, { pct: 20, recurring: false }), false);
});

// ── Sending ───────────────────────────────────────────────────────────────────

test('sendEmail: no key = nothing sent; success; rejection; network error — never throws', async () => {
  assert.deepEqual(await sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' }, {}), { ok: false, reason: 'not_configured' });
  let sent: { url: string; init: RequestInit } | null = null;
  const ok = (async (url: string, init: RequestInit) => { sent = { url, init }; return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' }, { RESEND_API_KEY: 're_x', EMAIL_FROM: 'Me <me@anglemotion.com>' }, ok), { ok: true });
  assert.equal(sent!.url, 'https://api.resend.com/emails');
  assert.equal((sent!.init.headers as Record<string, string>).Authorization, 'Bearer re_x');
  const body = JSON.parse(String(sent!.init.body));
  assert.deepEqual([body.from, body.to, body.subject], ['Me <me@anglemotion.com>', ['a@b.co'], 's']);
  const bad = (async () => new Response(JSON.stringify({ message: 'domain not verified' }), { status: 403 })) as unknown as typeof fetch;
  assert.deepEqual(await sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' }, { RESEND_API_KEY: 'k' }, bad), { ok: false, reason: 'rejected', detail: 'domain not verified' });
  const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
  assert.deepEqual(await sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' }, { RESEND_API_KEY: 'k' }, down), { ok: false, reason: 'network', detail: 'offline' });
});

test('issueContract: without an email key the affiliate stays pending and "sent" is NOT recorded; with one it is', async () => {
  const prevKey = process.env.RESEND_API_KEY;
  const prevFetch = globalThis.fetch;
  try {
    delete process.env.RESEND_API_KEY;
    const a = aff({ contract_token: null });
    const { db } = fakeDb([a]);
    const r1 = await issueContract(db, 'a1');
    assert.equal(r1?.status, 'pending');
    assert.deepEqual(r1?.email, { ok: false, reason: 'not_configured' });
    assert.equal(a.contract_status, 'pending');
    assert.ok(typeof a.contract_token === 'string' && (a.contract_token as string).length >= 32, 'a secret token was created');
    assert.equal(a.contract_sent_at, undefined, 'not marked as sent');
    const token = a.contract_token;

    process.env.RESEND_API_KEY = 're_test';
    let mail: { to: string[]; text: string } | null = null;
    globalThis.fetch = (async (_u: string, init: RequestInit) => { mail = JSON.parse(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    const r2 = await issueContract(db, 'a1');
    assert.deepEqual(r2?.email, { ok: true });
    assert.equal(a.contract_token, token, 'a resend keeps the same link');
    assert.ok(typeof a.contract_sent_at === 'string');
    assert.deepEqual(mail!.to, ['dani@example.com']);
    assert.ok(mail!.text.includes(`/agreement/${token}`));
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
  }
});

test('issueContract: an accepted affiliate is left alone, unless asked to accept new terms (then pending again)', async () => {
  const prevKey = process.env.RESEND_API_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.RESEND_API_KEY = 're_test';
    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
    const a = aff({ contract_status: 'accepted', contract_accepted_at: '2026-12-10T10:00:00Z', contract_accepted_name: 'Dani Rossi' });
    const { db } = fakeDb([a]);
    assert.equal((await issueContract(db, 'a1'))?.status, 'accepted');
    assert.equal(a.contract_status, 'accepted', 'unchanged');
    assert.equal((await issueContract(db, 'a1', { reaccept: true }))?.status, 'pending');
    assert.equal(a.contract_status, 'pending');
    assert.equal(a.contract_accepted_at, null, 'the old acceptance is cleared');
    assert.equal(await issueContract(db, 'missing'), null);
    await assert.rejects(issueContract(fakeDb([aff({ email: null })]).db, 'a1'), /no email/);
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
  }
});

// ── Accepting ─────────────────────────────────────────────────────────────────

test('acceptAgreement: records name, ip, version and the exact terms; the link switches on; a second accept changes nothing', async () => {
  const a = aff();
  const { db } = fakeDb([a]);
  const token = 't'.repeat(43);
  assert.equal(await acceptAgreement(db, token, 'D', '1.2.3.4'), 'bad_name');
  assert.equal(await acceptAgreement(db, 'short', 'Dani Rossi', null), 'not_found');
  assert.equal(await acceptAgreement(db, 'x'.repeat(43), 'Dani Rossi', null), 'not_found');
  assert.equal(a.contract_status, 'pending', 'nothing happened yet');
  assert.equal(await acceptAgreement(db, token, ' Dani  Rossi ', '1.2.3.4'), 'accepted');
  assert.equal(a.contract_status, 'accepted');
  assert.equal(a.contract_accepted_name, 'Dani Rossi');
  assert.equal(a.contract_accepted_ip, '1.2.3.4');
  assert.equal(a.contract_version, CONTRACT_VERSION);
  assert.deepEqual(a.contract_terms, { pct: 20, recurring: false, version: CONTRACT_VERSION });
  const first = a.contract_accepted_at;
  assert.equal(await acceptAgreement(db, token, 'Someone Else', '9.9.9.9'), 'already');
  assert.equal(a.contract_accepted_name, 'Dani Rossi');
  assert.equal(a.contract_accepted_at, first);
  assert.equal(await trackReferralClick(db, 'dani'), 'dani', 'accepted: the link now counts');
});

test('agreementView: shows the pending terms, then the terms that were ACCEPTED even if the admin edited them after', async () => {
  const a = aff();
  const { db } = fakeDb([a]);
  const token = 't'.repeat(43);
  const v1 = await agreementView(db, token);
  assert.equal(v1?.status, 'pending');
  assert.equal(v1?.pct, 20);
  await acceptAgreement(db, token, 'Dani Rossi', null);
  a.commission_pct = 35; a.recurring = true;
  const v2 = await agreementView(db, token);
  assert.equal(v2?.status, 'accepted');
  assert.equal(v2?.pct, 20, 'the accepted percentage, not the edited one');
  assert.equal(v2?.recurring, false);
  assert.equal(v2?.acceptedName, 'Dani Rossi');
  assert.equal(await agreementView(db, 'x'.repeat(43)), null);
  assert.equal(await agreementView(db, 'short'), null);
});

// ── Free access with an end date ──────────────────────────────────────────────

test('grants: active until the end, expired after it, revoked wins', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(grantState({ revoked_at: null, expires_at: null }, now), 'active');
  assert.equal(grantState({ revoked_at: null, expires_at: '2026-12-11T00:00:00Z' }, now), 'active');
  assert.equal(grantState({ revoked_at: null, expires_at: '2026-12-10T12:00:00Z' }, now), 'expired');
  assert.equal(grantState({ revoked_at: null, expires_at: '2026-12-01T00:00:00Z' }, now), 'expired');
  assert.equal(grantState({ revoked_at: '2026-12-02T00:00:00Z', expires_at: '2026-12-01T00:00:00Z' }, now), 'revoked');
});

test('grantExpiry: days or an end date; none = no end; past or silly = invalid', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(grantExpiry({}, now), null);
  assert.equal(grantExpiry({ days: '', until: '' }, now), null);
  assert.equal(grantExpiry({ days: 30 }, now), '2027-01-09T12:00:00.000Z');
  assert.equal(grantExpiry({ days: '7' }, now), '2026-12-17T12:00:00.000Z');
  assert.equal(grantExpiry({ until: '2026-12-31' }, now), '2026-12-31T23:59:59.999Z');
  for (const bad of [0, -3, 1.5, 'abc', 99999]) assert.equal(grantExpiry({ days: bad }, now), 'invalid', String(bad));
  for (const bad of ['2026-12-09', '31/12/2026', 'tomorrow', 5]) assert.equal(grantExpiry({ until: bad }, now), 'invalid', String(bad));
});

test('the SQL: my_access_grant() ignores an expired grant; the migration only ADDS (existing affiliates become exempt, grants keep no end)', () => {
  const sql = src('supabase/migrations/20261210120000_affiliate_contract_and_grant_expiry.sql');
  assert.match(sql, /and \(g\.expires_at is null or g\.expires_at > now\(\)\)/);
  assert.match(sql, /add column if not exists contract_status text not null default 'exempt'/);
  assert.match(sql, /add column if not exists expires_at timestamptz/);
  assert.doesNotMatch(sql, /drop (table|column)|delete from|truncate/i);
  assert.match(src('lib/players/coachHost.ts'), /expires_at\.is\.null,expires_at\.gt\./, 'the second place that reads grants honours the end date too');
});

test('wiring: the accept page and its API are public (token), the admin routes are gated, the entitlement resolver is untouched', () => {
  assert.match(src('middleware.ts'), /pathname\.startsWith\('\/agreement\/'\)/);
  for (const f of ['app/api/admin/affiliates/[id]/contract/route.ts', 'app/api/admin/access-grants/route.ts']) {
    assert.match(src(f), /adminInvoicesAccess\(\)/, f);
  }
  assert.doesNotMatch(src('app/api/affiliate-agreement/[token]/route.ts'), /adminInvoicesAccess/);
  assert.match(src('app/agreement/[token]/page.tsx'), /noindex/);
  assert.doesNotMatch(src('lib/entitlements.server.ts'), /expires_at|affiliate/);
});
