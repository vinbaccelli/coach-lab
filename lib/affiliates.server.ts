import type { SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { sendEmail, type EmailResult } from '@/lib/email';
import {
  CONTRACT_VERSION, contractEmail, contractSections, normalizeSignature, trackingAllowed, type ContractSection,
} from '@/lib/affiliateContract';
import {
  commissionForInvoice, isNewAccount, normalizeAffiliateCode, REF_COOKIE, REF_COOKIE_MAX_AGE_S, summarizeAffiliate,
  type Affiliate, type AffiliateSummary, type CommissionStatus, type InvoiceFacts,
} from '@/lib/affiliates';

/**
 * Affiliate reads and writes (service-role client only: the four tables have
 * RLS on and no client policies). Rules live in lib/affiliates.ts.
 *
 * The three entry points that run inside other flows — the /r/<code> click,
 * the sign-in callback and the Stripe webhook — NEVER throw: any failure is
 * logged and reported as "nothing done", so an affiliate bug can never block
 * a visit, a sign-in or a payment.
 */

const AFFILIATE_COLUMNS = 'id, name, code, view_token, commission_pct, recurring, active, created_at, email, contract_status, contract_sent_at, contract_accepted_at, contract_accepted_name, contract_terms';

const warn = (msg: string, e: unknown) => console.warn(`[affiliates] ${msg}:`, e instanceof Error ? e.message : e);

async function activeAffiliateByCode(db: SupabaseClient, code: string): Promise<Affiliate | null> {
  const { data, error } = await db.from('affiliates').select(AFFILIATE_COLUMNS).eq('code', code).eq('active', true).maybeSingle<Affiliate>();
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  // An affiliate who has not accepted the contract yet is not tracked (no click, no referral).
  if (!data || !trackingAllowed(data.contract_status)) return null;
  return data;
}

/**
 * A visit to /r/<code>. Records a click for an ACTIVE affiliate and returns the
 * code to store in the cookie; returns null for an unknown or inactive code,
 * a missing database, or any error. Never throws.
 */
export async function trackReferralClick(db: SupabaseClient | null, rawCode: unknown): Promise<string | null> {
  try {
    const code = normalizeAffiliateCode(rawCode);
    if (!code || !db) return null;
    const affiliate = await activeAffiliateByCode(db, code);
    if (!affiliate) return null;
    const { error } = await db.from('affiliate_clicks').insert({ affiliate_id: affiliate.id });
    if (error) warn('click insert failed', error.message);
    return code;
  } catch (e) {
    warn('click tracking failed', e);
    return null;
  }
}

/**
 * The whole /r/<code> handler (app/r/[code]/route.ts), as a plain web Response
 * so it is testable without Next. Always a redirect to the home page: an
 * ACTIVE affiliate's code also records a click and sets the first-party cookie
 * am_ref=<code> (60 days, SameSite=Lax, Secure, HttpOnly, path /; it holds only
 * the code, which is a-z0-9- by construction). Never throws.
 */
export async function referralRedirect(
  req: Request,
  params: Promise<{ code: string }> | { code: string },
  getDb: () => SupabaseClient | null,
): Promise<Response> {
  let home = 'https://www.anglemotion.com/';
  try {
    home = new URL('/', req.url).toString();
  } catch {
    /* keep the default */
  }
  const headers = new Headers({ Location: home, 'Cache-Control': 'no-store' });
  try {
    const { code } = await params;
    const tracked = await trackReferralClick(getDb(), code);
    if (tracked) {
      headers.append('Set-Cookie', `${REF_COOKIE}=${tracked}; Max-Age=${REF_COOKIE_MAX_AGE_S}; Path=/; SameSite=Lax; Secure; HttpOnly`);
    }
  } catch (e) {
    warn('/r/ failed, redirecting anyway', e);
  }
  return new Response(null, { status: 307, headers });
}

/**
 * After a sign-in: if the am_ref cookie names an active affiliate, record the
 * coach as its referral. The first link wins: an existing referral is never
 * replaced (ON CONFLICT DO NOTHING). Never throws.
 */
export async function attributeReferral(
  db: SupabaseClient | null,
  userId: string | null | undefined,
  rawCode: unknown,
): Promise<'attributed' | 'kept' | 'none'> {
  try {
    const code = normalizeAffiliateCode(rawCode);
    if (!code || !db || !userId) return 'none';
    const affiliate = await activeAffiliateByCode(db, code);
    if (!affiliate) return 'none';
    const { data, error } = await db
      .from('affiliate_referrals')
      .upsert({ user_id: userId, affiliate_id: affiliate.id }, { onConflict: 'user_id', ignoreDuplicates: true })
      .select('user_id');
    if (error) throw new Error(`affiliate_referrals upsert failed: ${error.message}`);
    return data && data.length > 0 ? 'attributed' : 'kept';
  } catch (e) {
    warn('signup attribution failed', e);
    return 'none';
  }
}

/**
 * The sign-in callback's entry point: attribute ONLY a new account (created in
 * the last 15 minutes, lib/affiliates.ts isNewAccount). An existing coach
 * signing in again is never made a referral, whatever cookie they carry.
 * Never throws.
 */
export async function attributeNewSignup(
  db: SupabaseClient | null,
  user: { id?: string | null; created_at?: string | null } | null | undefined,
  rawCode: unknown,
  nowMs: number = Date.now(),
): Promise<'attributed' | 'kept' | 'none' | 'existing-account'> {
  try {
    if (!user?.id) return 'none';
    if (!isNewAccount(user.created_at, nowMs)) return 'existing-account';
    return await attributeReferral(db, user.id, rawCode);
  } catch (e) {
    warn('signup attribution failed', e);
    return 'none';
  }
}

/** The Stripe invoice fields the commission step reads (a subset of Stripe.Invoice). */
export type PaidInvoice = InvoiceFacts & {
  parent?: {
    subscription_details?: {
      metadata?: Record<string, string> | null;
      subscription?: string | { id: string } | null;
    } | null;
  } | null;
};

/**
 * The coach who paid: the `userId` the checkout put on the subscription
 * (snapshotted onto the invoice), else the subscriptions row the webhook has
 * just synced for that subscription.
 */
async function payerUserId(db: SupabaseClient, inv: PaidInvoice): Promise<string | null> {
  const details = inv.parent?.subscription_details;
  const fromMeta = details?.metadata?.userId;
  if (fromMeta) return fromMeta;
  const sub = details?.subscription;
  const subId = typeof sub === 'string' ? sub : sub?.id ?? null;
  if (!subId) return null;
  const { data, error } = await db.from('subscriptions').select('user_id').eq('stripe_subscription_id', subId).maybeSingle<{ user_id: string }>();
  if (error) throw new Error(`subscriptions read failed: ${error.message}`);
  return data?.user_id ?? null;
}

/**
 * invoice.paid, best effort: a commission for the affiliate who referred the
 * payer, when one is due (lib/affiliates.ts commissionForInvoice). Idempotent
 * through the unique stripe_invoice_id. Never throws, and never touches the
 * subscription or the fiscal invoice.
 */
export async function recordAffiliateCommission(
  db: SupabaseClient | null,
  inv: PaidInvoice,
): Promise<'recorded' | 'duplicate' | 'skipped'> {
  try {
    if (!db || !inv?.id || !(inv.amount_paid && inv.amount_paid > 0)) return 'skipped';
    const userId = await payerUserId(db, inv);
    if (!userId) return 'skipped';
    const { data: ref, error: refError } = await db
      .from('affiliate_referrals').select('affiliate_id').eq('user_id', userId).maybeSingle<{ affiliate_id: string }>();
    if (refError) throw new Error(`affiliate_referrals read failed: ${refError.message}`);
    if (!ref) return 'skipped';
    const { data: affiliate, error: affError } = await db
      .from('affiliates').select(AFFILIATE_COLUMNS).eq('id', ref.affiliate_id).maybeSingle<Affiliate>();
    if (affError) throw new Error(`affiliates read failed: ${affError.message}`);
    if (!affiliate) return 'skipped';
    const row = commissionForInvoice(affiliate, userId, inv);
    if (!row) return 'skipped';
    const { data, error } = await db
      .from('affiliate_commissions')
      .upsert(row, { onConflict: 'stripe_invoice_id', ignoreDuplicates: true })
      .select('id');
    if (error) throw new Error(`affiliate_commissions insert failed: ${error.message}`);
    return data && data.length > 0 ? 'recorded' : 'duplicate';
  } catch (e) {
    warn(`commission for invoice ${inv?.id ?? '?'} failed`, e);
    return 'skipped';
  }
}

async function countFor(db: SupabaseClient, table: 'affiliate_clicks' | 'affiliate_referrals', affiliateId: string): Promise<number> {
  const { count, error } = await db.from(table).select('affiliate_id', { count: 'exact', head: true }).eq('affiliate_id', affiliateId);
  if (error) throw new Error(`${table} count failed: ${error.message}`);
  return count ?? 0;
}

export type AdminCommission = {
  id: string; stripe_invoice_id: string; base_cents: number; pct: number; commission_cents: number;
  currency: string; status: CommissionStatus; paid_at: string | null; created_at: string;
};
export type AdminAffiliate = Affiliate & { summary: AffiliateSummary; commissions: AdminCommission[] };

/** /admin/affiliates: every affiliate with its totals and commissions (no coach data). */
export async function affiliateOverview(db: SupabaseClient): Promise<AdminAffiliate[]> {
  const { data: affiliates, error } = await db.from('affiliates').select(AFFILIATE_COLUMNS).order('created_at', { ascending: true });
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  const { data: rows, error: cError } = await db
    .from('affiliate_commissions')
    .select('id, affiliate_id, user_id, stripe_invoice_id, base_cents, pct, commission_cents, currency, status, paid_at, created_at')
    .order('created_at', { ascending: false });
  if (cError) throw new Error(`affiliate_commissions read failed: ${cError.message}`);
  const all = (rows ?? []) as Array<AdminCommission & { affiliate_id: string; user_id: string }>;
  return Promise.all(((affiliates ?? []) as Affiliate[]).map(async (a) => {
    const mine = all.filter((c) => c.affiliate_id === a.id);
    const [clicks, signups] = await Promise.all([countFor(db, 'affiliate_clicks', a.id), countFor(db, 'affiliate_referrals', a.id)]);
    return {
      ...a,
      summary: summarizeAffiliate(clicks, signups, mine),
      commissions: mine.map(({ id, stripe_invoice_id, base_cents, pct, commission_cents, currency, status, paid_at, created_at }) => (
        { id, stripe_invoice_id, base_cents, pct, commission_cents, currency, status, paid_at, created_at }
      )),
    };
  }));
}

export type InfluencerView = {
  name: string;
  code: string;
  active: boolean;
  /** 'pending' = the contract has not been accepted: the link does not count yet. */
  contractPending: boolean;
  summary: AffiliateSummary;
  /** Date, amount and status only: nothing that identifies the coach. */
  commissions: Array<{ date: string; amountCents: number; currency: string; status: CommissionStatus }>;
};

/** /affiliate/<token>: the affiliate's own totals. Null for an unknown token. */
export async function influencerView(db: SupabaseClient, rawToken: unknown): Promise<InfluencerView | null> {
  if (typeof rawToken !== 'string' || rawToken.length < 32 || rawToken.length > 200) return null;
  const { data: a, error } = await db
    .from('affiliates').select('id, name, code, active, contract_status').eq('view_token', rawToken)
    .maybeSingle<{ id: string; name: string; code: string; active: boolean; contract_status?: string }>();
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  if (!a) return null;
  const { data: rows, error: cError } = await db
    .from('affiliate_commissions').select('user_id, commission_cents, currency, status, created_at')
    .eq('affiliate_id', a.id).order('created_at', { ascending: false });
  if (cError) throw new Error(`affiliate_commissions read failed: ${cError.message}`);
  const commissions = (rows ?? []) as Array<{ user_id: string; commission_cents: number; currency: string; status: CommissionStatus; created_at: string }>;
  const [clicks, signups] = await Promise.all([countFor(db, 'affiliate_clicks', a.id), countFor(db, 'affiliate_referrals', a.id)]);
  return {
    name: a.name,
    code: a.code,
    active: a.active,
    contractPending: a.contract_status === 'pending',
    summary: summarizeAffiliate(clicks, signups, commissions),
    commissions: commissions.map((c) => ({ date: c.created_at, amountCents: c.commission_cents, currency: c.currency, status: c.status })),
  };
}

// ── Collaboration contract ───────────────────────────────────────────────────

export const newContractToken = () => randomBytes(32).toString('base64url');

export type IssueResult = { email: EmailResult; status: 'pending' | 'accepted' | 'exempt' };

/**
 * Send (or resend) the contract to the affiliate's email. `reaccept` is for an
 * affiliate who already accepted but whose terms changed: it puts them back to
 * pending (the link stops counting until they accept again). Creates the secret
 * token on first use; a resend keeps it, so an earlier email still works.
 * Records contract_sent_at only when the email really went out.
 */
export async function issueContract(db: SupabaseClient, affiliateId: string, opts: { reaccept?: boolean } = {}): Promise<IssueResult | null> {
  const { data: a, error } = await db
    .from('affiliates').select('id, name, email, commission_pct, recurring, contract_status, contract_token')
    .eq('id', affiliateId)
    .maybeSingle<{ id: string; name: string; email: string | null; commission_pct: number; recurring: boolean; contract_status: 'pending' | 'accepted' | 'exempt'; contract_token: string | null }>();
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  if (!a) return null;
  if (!a.email) throw new Error('This affiliate has no email address');
  if (a.contract_status === 'accepted' && !opts.reaccept) return { email: { ok: false, reason: 'rejected', detail: 'Already accepted' }, status: 'accepted' };
  const token = a.contract_token ?? newContractToken();
  const patch: Record<string, unknown> = { contract_status: 'pending', contract_token: token };
  if (a.contract_status !== 'pending') Object.assign(patch, { contract_accepted_at: null, contract_accepted_name: null, contract_accepted_ip: null });
  const { error: uError } = await db.from('affiliates').update(patch).eq('id', a.id);
  if (uError) throw new Error(`affiliates update failed: ${uError.message}`);
  const mail = contractEmail({ name: a.name, pct: Number(a.commission_pct), recurring: a.recurring }, token, { updated: a.contract_status === 'accepted' });
  const email = await sendEmail({ to: a.email, ...mail });
  if (email.ok) await db.from('affiliates').update({ contract_sent_at: new Date().toISOString() }).eq('id', a.id);
  return { email, status: 'pending' };
}

export type AgreementView = {
  name: string;
  pct: number;
  recurring: boolean;
  version: string;
  status: 'pending' | 'accepted' | 'exempt';
  sections: ContractSection[];
  acceptedAt: string | null;
  acceptedName: string | null;
};

const validToken = (t: unknown): t is string => typeof t === 'string' && t.length >= 32 && t.length <= 200;

/** What /agreement/<token> shows. Null for an unknown token. */
export async function agreementView(db: SupabaseClient, rawToken: unknown): Promise<AgreementView | null> {
  if (!validToken(rawToken)) return null;
  const { data: a, error } = await db
    .from('affiliates').select('name, commission_pct, recurring, contract_status, contract_accepted_at, contract_accepted_name, contract_terms')
    .eq('contract_token', rawToken)
    .maybeSingle<{ name: string; commission_pct: number; recurring: boolean; contract_status: 'pending' | 'accepted' | 'exempt'; contract_accepted_at: string | null; contract_accepted_name: string | null; contract_terms: { pct: number; recurring: boolean } | null }>();
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  if (!a) return null;
  // Once accepted, show the terms they accepted, not whatever the admin edited since.
  const pct = a.contract_status === 'accepted' && a.contract_terms ? Number(a.contract_terms.pct) : Number(a.commission_pct);
  const recurring = a.contract_status === 'accepted' && a.contract_terms ? a.contract_terms.recurring : a.recurring;
  return {
    name: a.name, pct, recurring, version: CONTRACT_VERSION, status: a.contract_status,
    sections: contractSections({ name: a.name, pct, recurring }),
    acceptedAt: a.contract_accepted_at, acceptedName: a.contract_accepted_name,
  };
}

/**
 * "I agree": records the typed name, time, IP, version and the exact terms, and
 * switches the link on. Only a pending contract can be accepted, and only once
 * (the update is conditional, so a double click or a replay changes nothing).
 */
export async function acceptAgreement(
  db: SupabaseClient, rawToken: unknown, rawName: unknown, ip: string | null,
): Promise<'accepted' | 'already' | 'bad_name' | 'not_found'> {
  if (!validToken(rawToken)) return 'not_found';
  const name = normalizeSignature(rawName);
  if (!name) return 'bad_name';
  const { data: a, error } = await db
    .from('affiliates').select('id, commission_pct, recurring, contract_status').eq('contract_token', rawToken)
    .maybeSingle<{ id: string; commission_pct: number; recurring: boolean; contract_status: string }>();
  if (error) throw new Error(`affiliates read failed: ${error.message}`);
  if (!a) return 'not_found';
  if (a.contract_status !== 'pending') return 'already';
  const { data, error: uError } = await db
    .from('affiliates')
    .update({
      contract_status: 'accepted', contract_version: CONTRACT_VERSION, contract_accepted_at: new Date().toISOString(),
      contract_accepted_name: name, contract_accepted_ip: ip,
      contract_terms: { pct: Number(a.commission_pct), recurring: a.recurring, version: CONTRACT_VERSION },
    })
    .eq('id', a.id).eq('contract_status', 'pending').select('id');
  if (uError) throw new Error(`affiliates update failed: ${uError.message}`);
  return data && data.length > 0 ? 'accepted' : 'already';
}
