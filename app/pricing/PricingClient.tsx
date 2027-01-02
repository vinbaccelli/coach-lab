'use client';

/**
 * Pricing (`/pricing`).
 *
 * Design system: the APP's tokens and ramp (`--cl-*`, DESIGN.md "The Quiet
 * Instrument"), NOT the landing page's marketing scale. This page is reached
 * from inside the app as often as from marketing — WorkspaceChrome, the trial
 * banner, /billing and ControlPanelHome all link here, and the middleware
 * subscription gate redirects here — so it has to sit comfortably beside app
 * chrome. The landing page keeps its own louder pricing section and links here
 * to close.
 *
 * Copy and feature lists come from lib/plans.ts, which the landing page renders
 * too; the amounts are the live Stripe prices handed in by app/pricing/page.tsx
 * (lib/billing/livePrices.ts). Neither surface hardcodes a price.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import {
  PLANS,
  DEMO,
  PRICING_HEADLINE,
  PRICING_SUBHEAD,
  PRICING_FOOTNOTE,
  PRICING_LABEL,
  PRICE_TAX_NOTE,
  formatMaybePrice,
  maxYearlySavingsPct,
  planBonusLines,
  planPrice,
  yearlyPerMonth,
  yearlySavingsLabel,
  type PlanId,
  type BillingCycle,
  type PlanPrices,
} from '@/lib/plans';
import { FEATURES, type Feature } from '@/lib/entitlements';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import {
  resumeCheckout,
  startCheckout,
  type CheckoutDeps,
  type CheckoutOutcome,
} from '@/lib/billing/checkoutIntent';

/** Signed in? Read from the session cookie the browser client already holds. */
async function browserIsSignedIn(): Promise<boolean> {
  const supabase = createSupabaseBrowserClient();
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return !!data.session;
}

const CHECKOUT_DEPS: CheckoutDeps = {
  isSignedIn: browserIsSignedIn,
  fetch: (...args) => fetch(...args),
};

const INK = 'var(--cl-text-primary)';
const MUTED = 'var(--cl-text-secondary)';
const ACCENT = 'var(--cl-accent)';

export default function PricingClient({ prices }: { prices: PlanPrices }) {
  const maxSaving = maxYearlySavingsPct(prices);
  /* Yearly is the default: it is the better deal on every tier and the only
     cycle that carries the Spin Mechanics ebook (Pro and Academy). Monthly
     stays one tap away. */
  const [cycle, setCycle] = useState<BillingCycle>('yearly');
  const [loading, setLoading] = useState<PlanId | null>(null);
  // Set when a gate redirected here: ?required=1 (no plan at all) or
  // ?required=pro&feature=<Feature> (a Pro tool on a lower plan).
  const [requiredNotice, setRequiredNotice] = useState<string | null>(null);
  // Shown under the plan's button when checkout could not start (never alert()).
  const [checkoutError, setCheckoutError] = useState<{ plan: PlanId; message: string; signInUrl?: string } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const required = q.get('required');
    const feature = q.get('feature');
    if (required && q.get('subscribed') === '1') {
      // Just paid: the plan is switched on by Stripe's message, usually within seconds (docs/KNOWN_ISSUES.md 166).
      setRequiredNotice('Thank you! Your plan is being switched on. This page opens your analysis by itself in a moment — do not pay again.');
      let tries = 0, timer: ReturnType<typeof setTimeout>;
      const look = async () => {
        const sub = await fetch('/api/stripe/subscription', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { plan?: string | null } | null;
        if (sub?.plan) { window.location.replace('/analysis'); return; }
        tries += 1;
        if (tries >= 40) { setRequiredNotice('Your plan is not active yet. If you finished the payment, wait a few minutes and open Video Analysis again. Do not pay twice; contact us if it stays like this.'); return; }
        timer = setTimeout(() => void look(), 3000);
      };
      void look();
      return () => clearTimeout(timer);
    }
    if (required === '1') {
      setRequiredNotice('Video Analysis requires an active plan — pick one below to unlock it.');
    } else if (required && feature && feature in FEATURES) {
      const f = FEATURES[feature as Feature];
      const plan: PlanId = f.plan;
      setRequiredNotice(`${f.label} is part of ${plan === 'light' ? 'every plan' : plan === 'pro' ? 'Pro and Academy' : 'Academy'} — pick a plan below to unlock it.`);
    }
  }, []);

  const applyOutcome = (plan: PlanId, outcome: CheckoutOutcome) => {
    if (outcome.kind === 'error') {
      setCheckoutError({ plan, message: outcome.message, signInUrl: outcome.signInUrl });
      setLoading(null);
      return;
    }
    // 'sign-in' or 'stripe': leave the page; the button reads "Redirecting…".
    window.location.href = outcome.url;
  };

  const handleCheckout = async (plan: PlanId) => {
    setCheckoutError(null);
    setLoading(plan);
    applyOutcome(plan, await startCheckout({ plan, interval: cycle }, CHECKOUT_DEPS));
  };

  // Back from sign-in (/pricing?plan=…&interval=…): start that checkout once.
  // The params are dropped from the address first, so a reload or a Back from
  // Stripe never starts it again. Invalid or missing params start nothing.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const resumed = await resumeCheckout(window.location.search, CHECKOUT_DEPS);
      if (cancelled) return;
      if (resumed.search !== window.location.search) {
        window.history.replaceState(null, '', `${window.location.pathname}${resumed.search}${window.location.hash}`);
      }
      if (!resumed.intent) return;
      setCycle(resumed.intent.interval);
      if (!resumed.outcome) return;
      setLoading(resumed.intent.plan);
      applyOutcome(resumed.intent.plan, resumed.outcome);
    })();
    return () => { cancelled = true; };
    // Runs once on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Returning with Back after leaving for Stripe or sign-in restores this page
  // from the back/forward cache with the button still on "Redirecting…".
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setLoading(null); };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const annual = cycle === 'yearly';

  return (
    // Own scroll container — globals.css locks body overflow for the canvas app.
    <div style={{
      height: '100dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch',
      background: 'var(--cl-bg-primary)', color: INK, fontFamily: 'var(--cl-font)',
    }}>
      <style>{PAGE_CSS}</style>

      {/* Nav */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 20px', borderBottom: '1px solid var(--cl-border-subtle)',
        background: 'rgba(255,255,255,0.85)', backdropFilter: 'blur(12px)',
        position: 'sticky', top: 0, zIndex: 20,
      }}>
        <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, textDecoration: 'none' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-square-new.jpg" alt="" style={{ width: 28, height: 28, borderRadius: 'var(--cl-radius-sm)' }} />
          <span style={{ fontSize: 14, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>AngleMotion</span>
        </Link>
        <Link href="/login" style={{
          display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 14px',
          fontSize: 13, fontWeight: 600, color: INK, textDecoration: 'none',
          borderRadius: 10, border: '1px solid var(--cl-border)',
        }}>
          Sign in
        </Link>
      </div>

      <div style={{ maxWidth: 1080, margin: '0 auto', padding: '52px 20px 72px', textAlign: 'center' }}>
        {requiredNotice && (
          <div style={{
            margin: '0 auto 28px', maxWidth: 560, padding: '12px 18px', borderRadius: 10,
            background: '#FFF7ED', border: '1px solid #FCA5A5', color: '#9A3412',
            fontSize: 13, fontWeight: 600,
          }}>
            {requiredNotice}
          </div>
        )}

        <h1 style={{
          margin: '0 auto 10px', maxWidth: 720,
          fontSize: 'clamp(32px, 6vw, 56px)', fontWeight: 800, lineHeight: 1.05, letterSpacing: '-0.03em',
        }}>
          {PRICING_HEADLINE}
        </h1>
        <p style={{ margin: '0 auto 22px', maxWidth: 620, fontSize: 15, lineHeight: 1.6, color: MUTED }}>
          {PRICING_SUBHEAD}
        </p>

        {/* Billing toggle */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 32 }}>
          <div
            role="group"
            aria-label="Billing period"
            style={{ display: 'inline-flex', background: 'var(--cl-bg-secondary)', borderRadius: 999, padding: 4 }}
          >
            <button type="button" onClick={() => setCycle('yearly')} aria-pressed={annual} style={toggleBtn(annual)}>
              Yearly
              {maxSaving !== null && (
                <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 800, opacity: annual ? 0.9 : 1, color: annual ? 'var(--cl-text-on-fill)' : ACCENT }}>
                  save up to {maxSaving}%
                </span>
              )}
            </button>
            <button type="button" onClick={() => setCycle('monthly')} aria-pressed={!annual} style={toggleBtn(!annual)}>
              Monthly
            </button>
          </div>
        </div>

        {/* Plan cards */}
        <div className="pr-plans">
          {PLANS.map((plan) => {
            const price = planPrice(prices, plan.id, cycle);
            return (
              <div
                key={plan.id}
                className="pr-plan"
                style={{
                  background: 'var(--cl-bg-panel)',
                  border: plan.featured ? `2px solid ${ACCENT}` : '1px solid var(--cl-border)',
                  borderRadius: 16,
                  padding: plan.featured ? 25 : 26,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.01em' }}>{plan.name}</span>
                  {plan.featured && (
                    <span style={{
                      fontSize: 10, fontWeight: 800, letterSpacing: '0.02em',
                      /* Action Primary, not accent: white on System Blue is
                         4.02:1 and this is 10px. */
                      background: 'var(--cl-action-primary)', color: 'var(--cl-text-on-fill)',
                      padding: '3px 8px', borderRadius: 999,
                    }}>
                      MOST POPULAR
                    </span>
                  )}
                  {plan.seats > 1 && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: MUTED }}>up to {plan.seats} coaches</span>
                  )}
                </div>

                <p style={{ fontSize: 13, color: MUTED, margin: '0 0 16px', lineHeight: 1.5, minHeight: 39 }}>
                  {plan.tagline}
                </p>

                {/* Ink, not accent: System Blue at 11px is ~4.0:1 on white,
                    under the 4.5 floor (docs/KNOWN_ISSUES.md 001). */}
                <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.04em', color: INK, marginBottom: 2 }}>
                  {PRICING_LABEL.toUpperCase()}
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <span className="pr-num" style={{ fontSize: 42, fontWeight: 800, letterSpacing: '-0.03em' }}>
                    {formatMaybePrice(price)}
                  </span>
                  <span style={{ fontSize: 15, color: MUTED }}>{annual ? '/year' : '/month'}</span>
                </div>
                <p className="pr-num" style={{ fontSize: 12, color: MUTED, margin: '4px 0 18px', minHeight: 16 }}>
                  {annual
                    ? [`${formatMaybePrice(yearlyPerMonth(prices, plan.id))}/mo`, yearlySavingsLabel(prices, plan.id)].filter(Boolean).join(' · ')
                    : 'Billed monthly · cancel anytime'}
                </p>

                <button
                  type="button"
                  disabled={loading !== null}
                  onClick={() => handleCheckout(plan.id)}
                  style={{
                    width: '100%', minHeight: 44, borderRadius: 10, border: 'none',
                    background: plan.featured ? ACCENT : 'var(--cl-action-primary)',
                    color: 'var(--cl-text-on-fill)', fontSize: 14, fontWeight: 700,
                    fontFamily: 'inherit',
                    cursor: loading ? 'not-allowed' : 'pointer',
                    opacity: loading && loading !== plan.id ? 0.5 : 1,
                  }}
                >
                  {loading === plan.id ? 'Redirecting…' : `Choose ${plan.name}`}
                </button>
                {checkoutError?.plan === plan.id && (
                  <p role="alert" style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 600, lineHeight: 1.45, color: 'var(--cl-destructive-text)' }}>
                    {checkoutError.signInUrl ? (
                      <a href={checkoutError.signInUrl} style={{ color: 'inherit' }}>{checkoutError.message}</a>
                    ) : (
                      checkoutError.message
                    )}
                  </p>
                )}

                <ul style={{ listStyle: 'none', padding: 0, margin: '18px 0 0', display: 'flex', flexDirection: 'column', gap: 9, textAlign: 'left' }}>
                  {plan.features.map((f) => (
                    <li key={f} style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5, color: INK }}>
                      <Check size={15} style={{ color: 'var(--cl-success-text)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                {/* Yearly bonuses (lib/plans.ts planBonusLines). On monthly only the
                    "switch to yearly" ebook hint shows, so an offer is never shown
                    as if a monthly buyer would receive it. */}
                {planBonusLines(plan, annual).map((line) => (
                  <p key={line} data-plan-bonus style={{
                    margin: '16px 0 0', padding: '10px 12px', borderRadius: 10,
                    background: 'var(--cl-accent-soft)', textAlign: 'left',
                    fontSize: 12, fontWeight: 600, lineHeight: 1.5, color: INK,
                  }}>
                    {line}
                  </p>
                ))}

              </div>
            );
          })}
        </div>

        <p style={{ margin: '30px auto 0', maxWidth: 560, fontSize: 14, fontWeight: 600, color: INK }}>
          {PRICING_FOOTNOTE}
        </p>
        <p style={{ margin: '8px auto 0', maxWidth: 560, fontSize: 13, color: MUTED }}>
          {PRICE_TAX_NOTE}
        </p>

        {/* Demo CTA */}
        <div style={{
          maxWidth: 560, margin: '18px auto 0', padding: '18px 22px', borderRadius: 16,
          background: 'var(--cl-bg-panel)', border: '1px solid var(--cl-border)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap',
        }}>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontSize: 14, fontWeight: 800 }}>Not sure which plan?</div>
            <div style={{ fontSize: 13, color: MUTED, lineHeight: 1.5 }}>{DEMO.note}</div>
          </div>
          <a
            href={DEMO.url}
            target={DEMO.url.startsWith('http') ? '_blank' : undefined}
            rel="noreferrer"
            style={{
              display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 20px',
              borderRadius: 999, background: 'var(--cl-bg-panel)', color: INK,
              border: '1px solid var(--cl-border)', fontWeight: 700, fontSize: 14,
              textDecoration: 'none', whiteSpace: 'nowrap',
            }}
          >
            {DEMO.label}
          </a>
        </div>

        <div style={{ marginTop: 36 }}>
          <Link href="/" style={{ fontSize: 12, color: MUTED, textDecoration: 'none' }}>
            Powered by anglemotion.com
          </Link>
        </div>
      </div>
    </div>
  );
}

const PAGE_CSS = `
.pr-num { font-variant-numeric: tabular-nums; }
.pr-plans {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  align-items: start;
  text-align: left;
}
/* The featured card sits level with the others rather than scaled up — a
   transform would blur its text in a screenshot. */
@media (max-width: 900px) {
  .pr-plans { grid-template-columns: 1fr; max-width: 420px; margin: 0 auto; }
}
`;

function toggleBtn(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', minHeight: 40, padding: '0 18px',
    borderRadius: 999, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
    fontSize: 13, fontWeight: 700,
    background: active ? ACCENT : 'transparent',
    color: active ? 'var(--cl-text-on-fill)' : INK,
  };
}
