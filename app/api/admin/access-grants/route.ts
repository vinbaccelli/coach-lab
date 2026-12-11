import { NextResponse } from 'next/server';
import { adminInvoicesAccess } from '@/lib/billing/invoicing/adminAccess';
import { normalizeAffiliateEmail } from '@/lib/affiliateContract';
import { grantExpiry, grantState, type GrantRow } from '@/lib/accessGrants';

/**
 * Admin: complimentary Pro access by email, optionally until a date (public.access_grants).
 * Same gate as /api/admin/invoices. A grant never touches Stripe, subscriptions or invoices.
 */
export async function GET() {
  const access = await adminInvoicesAccess();
  if ('response' in access) return access.response;
  const { data, error } = await access.db.from('access_grants').select('email, note, created_at, revoked_at, expires_at').order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const now = Date.now();
  return NextResponse.json({ grants: ((data ?? []) as GrantRow[]).map((g) => ({ ...g, state: grantState(g, now) })) });
}

/** Body: { email, days? | until? (YYYY-MM-DD), note? }. No end date given = no end. Re-adding an email renews it. */
export async function POST(req: Request) {
  const access = await adminInvoicesAccess();
  if ('response' in access) return access.response;
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; days?: unknown; until?: unknown; note?: unknown };
  const email = normalizeAffiliateEmail(body.email);
  if (!email) return NextResponse.json({ error: 'A valid email is required' }, { status: 400 });
  const expiry = grantExpiry({ days: body.days, until: body.until }, Date.now());
  if (expiry === 'invalid') return NextResponse.json({ error: 'The end date must be in the future (or leave it empty for no end)' }, { status: 400 });
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) || null : null;
  const { error } = await access.db
    .from('access_grants')
    .upsert({ email, tier: 'pro', note, expires_at: expiry, revoked_at: null }, { onConflict: 'email' });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, expiresAt: expiry });
}

/** Body: { email }. Revokes the grant now (it can be re-added). */
export async function PATCH(req: Request) {
  const access = await adminInvoicesAccess();
  if ('response' in access) return access.response;
  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const email = normalizeAffiliateEmail(body.email);
  if (!email) return NextResponse.json({ error: 'A valid email is required' }, { status: 400 });
  const { data, error } = await access.db.from('access_grants').update({ revoked_at: new Date().toISOString() }).eq('email', email).select('email');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
