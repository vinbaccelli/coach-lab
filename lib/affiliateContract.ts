/**
 * The affiliate collaboration contract (pure: no database, no email sending).
 *
 * A DRAFT standard agreement, written in plain English. It is rendered from the
 * affiliate's own terms (name, %, recurring or first payment only), so what they
 * accept is what the system pays. It should be reviewed by a professional before
 * many real affiliates sign. Bump CONTRACT_VERSION whenever the wording changes.
 */
import { PUBLIC_SITE } from '@/lib/affiliates';

export const CONTRACT_VERSION = '2026-12-10';

export type ContractTerms = { name: string; pct: number; recurring: boolean };
export type ContractSection = { title: string; body: string };
export type ContractStatus = 'pending' | 'accepted' | 'exempt';

/** Does a link of this affiliate count clicks, signups and commissions? Missing status = a row from before contracts. */
export function trackingAllowed(status: unknown): boolean {
  return status === undefined || status === null || status === 'accepted' || status === 'exempt';
}

/** A plausible email, lowercased; null otherwise. */
export function normalizeAffiliateEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

const pctText = (pct: number) => `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;

export function contractSections(t: ContractTerms): ContractSection[] {
  const when = t.recurring
    ? 'on every payment the referred coach makes while their subscription is active (the first payment and each renewal)'
    : 'on the first payment of each referred coach only (renewals do not earn a commission)';
  return [
    {
      title: '1. The role',
      body: `${t.name} ("you") may promote AngleMotion (anglemotion.com, "AngleMotion") with a personal referral link. You are an independent partner, not an employee, agent or representative of AngleMotion, and you cannot make promises or sign anything on its behalf.`,
    },
    {
      title: '2. Your commission',
      body: `You earn ${pctText(t.pct)} of the amount a referred coach actually pays for their subscription, after discounts and without tax, ${when}. A commission is recorded automatically when the payment is received.`,
    },
    {
      title: '3. Who counts as your referral',
      body: 'A coach counts as your referral when they open your link and then create a new AngleMotion account in the following 60 days. The first link a coach uses wins: a coach is never moved from one affiliate to another, and an account that already existed does not become a referral.',
    },
    {
      title: '4. Payment',
      body: 'Commissions are paid by AngleMotion outside the app (for example by bank transfer). Your private page shows each commission as pending, paid or void. A commission becomes void if the payment it came from is refunded, disputed or reversed.',
    },
    {
      title: '5. How you promote',
      body: 'Be honest: say clearly that you are an affiliate when you recommend AngleMotion, make no false or misleading claims about it, do not send unsolicited bulk messages, and follow the law and the rules of the platforms you use. Do not use your own link to refer yourself.',
    },
    {
      title: '6. Privacy',
      body: 'You never receive personal data of the coaches you refer. Your private page shows only totals and, for each commission, its date, amount and status.',
    },
    {
      title: '7. Changes and ending',
      body: 'Either side may end this agreement at any time by telling the other. Commissions for payments received before it ends are still paid. AngleMotion may pause your link if these rules are broken. If your percentage or the payment rule changes, you will be asked to accept the new terms before they apply.',
    },
    {
      title: '8. Acceptance',
      body: 'By accepting you confirm that you have read these terms and agree to them. Your typed name, the time and the version of this agreement are recorded as your acceptance. Your link starts counting only after you accept.',
    },
  ];
}

export function contractPlainText(t: ContractTerms): string {
  return [`AngleMotion affiliate agreement (version ${CONTRACT_VERSION})`, '', ...contractSections(t).flatMap((s) => [s.title, s.body, ''])].join('\n').trim();
}

export const agreementLink = (token: string) => `${PUBLIC_SITE}/agreement/${token}`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The email that carries the contract. Short: the full text is on the accept page. */
export function contractEmail(t: ContractTerms, token: string, opts: { updated?: boolean } = {}): { subject: string; html: string; text: string } {
  const link = agreementLink(token);
  const rule = t.recurring ? 'every payment (renewals included)' : 'the first payment only';
  const subject = opts.updated ? 'AngleMotion affiliate agreement: updated terms to accept' : 'AngleMotion affiliate agreement: please review and accept';
  const lead = opts.updated ? 'The terms of your AngleMotion affiliate agreement have changed.' : 'You have been invited to be an AngleMotion affiliate.';
  const text = `Hi ${t.name},\n\n${lead}\n\nCommission: ${pctText(t.pct)} on ${rule}.\n\nPlease read the agreement and accept it here. Your link only starts counting once you accept:\n${link}\n\nIf you were not expecting this, you can ignore this email.\n\nAngleMotion`;
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Hi ${esc(t.name)},</p>
<p>${esc(lead)}</p>
<p><strong>Commission:</strong> ${esc(pctText(t.pct))} on ${esc(rule)}.</p>
<p>Please read the agreement and accept it. <strong>Your link only starts counting once you accept.</strong></p>
<p><a href="${esc(link)}" style="display:inline-block;padding:10px 16px;background:#0a84ff;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Review and accept</a></p>
<p style="color:#666;font-size:13px">Or open this link: ${esc(link)}<br>If you were not expecting this, you can ignore this email.</p>
<p>AngleMotion</p></div>`;
  return { subject, html, text };
}

/** Do the terms the affiliate accepted still match the current ones? */
export function termsMatch(accepted: unknown, current: { pct: number; recurring: boolean }): boolean {
  const a = accepted as { pct?: unknown; recurring?: unknown } | null;
  return !!a && Number(a.pct) === Number(current.pct) && a.recurring === current.recurring;
}

/** A typed full name for the signature: 2 to 120 characters with at least two letters. */
export function normalizeSignature(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const n = raw.replace(/\s+/g, ' ').trim();
  return n.length >= 2 && n.length <= 120 && (n.match(/\p{L}/gu) ?? []).length >= 2 ? n : null;
}
