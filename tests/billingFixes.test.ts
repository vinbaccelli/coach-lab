import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import type Stripe from 'stripe';
import { processStripeEvent, RetryableError, type SyncDeps } from '@/lib/billing/webhookSync';
import { startCheckout } from '@/lib/billing/checkoutIntent';

// docs/KNOWN_ISSUES.md 164 (thrown out while allowed in), 165 (free hour started by a link on the screen), 166 (second subscription).

const sub = (o: { id: string; status?: string; price?: string; metadata?: Record<string, string> }) => ({
  id: o.id, status: o.status ?? 'active', customer: 'cus_1', metadata: o.metadata ?? { userId: 'u1' },
  items: { data: [{ price: { id: o.price ?? 'price_pro', recurring: { interval: 'month' } } }] },
}) as unknown as Stripe.Subscription;
type Stored = Awaited<ReturnType<NonNullable<SyncDeps['storedSubscription']>>>;
function run(type: string, object: object, s: Stripe.Subscription, stored: Stored = null, matched = 0) {
  const log = { upserts: [] as string[], fiscal: [] as { plan?: unknown }[], recorded: 0 };
  const deps = {
    retrieveSubscription: async () => s, retrieveCustomer: async (id: string) => ({ id, name: 'X', email: 'x@example.test', address: null }),
    paymentIntentForInvoice: async () => 'pi', recordFiscalInvoice: async (d: { plan?: unknown }) => { log.fiscal.push(d); }, upsertBillingCountry: async () => {},
    tierForPriceId: (p: string) => (p === 'price_pro' ? 'pro' : p === 'price_light' ? 'light' : null),
    hasProcessedEvent: async () => false, recordEvent: async () => { log.recorded += 1; },
    upsertSubscription: async (r: { stripe_subscription_id: string }) => { log.upserts.push(r.stripe_subscription_id); },
    storedSubscription: async () => stored, updateBySubscriptionId: async () => matched, now: () => new Date(0), log: () => {},
  } as unknown as SyncDeps;
  return { log, done: processStripeEvent({ id: 'e', type, created: 1, data: { object } } as unknown as Stripe.Event, deps) };
}

test('the end of an old subscription does not take the new plan away', async () => {
  const running = { stripe_subscription_id: 'sub_new', status: 'active', tier: 'pro' };
  for (const status of ['canceled', 'unpaid', 'incomplete_expired']) {
    const r = run('customer.subscription.deleted', { id: 'sub_old' }, sub({ id: 'sub_old', status }), running);
    assert.equal(await r.done, 'processed'); assert.deepEqual(r.log.upserts, [], status); assert.equal(r.log.recorded, 1);
  }
});

test('everything that must be written still is', async () => {
  const stored = (status: string) => ({ stripe_subscription_id: 'sub_1', status, tier: 'pro' });
  for (const [what, s, row] of [
    ['the coach\'s own subscription ends', sub({ id: 'sub_1', status: 'canceled' }), stored('active')],
    ['a new one after the old one ended', sub({ id: 'sub_2' }), stored('canceled')],
    ['a plan change to another subscription', sub({ id: 'sub_2', price: 'price_light' }), stored('active')],
    ['the first one', sub({ id: 'sub_2' }), null],
  ] as const) { const r = run('customer.subscription.updated', { id: s.id }, s, row); await r.done; assert.equal(r.log.upserts.length, 1, what); }
});

test('a subscription that is not an app plan: its payment is recorded and Stripe is answered', async () => {
  const foreign = sub({ id: 'sub_x', price: 'price_group_lessons', metadata: {} });
  const invoice = { id: 'in_1', object: 'invoice', customer: 'cus_1', amount_paid: 5000, total: 5000, subtotal: 5000, currency: 'eur', status: 'paid', created: 1, lines: { data: [] }, parent: { subscription_details: { subscription: 'sub_x' } } };
  const r = run('invoice.paid', invoice, foreign);
  assert.equal(await r.done, 'processed');
  assert.deepEqual([r.log.upserts.length, r.log.fiscal.length, r.log.recorded], [0, 1, 1]);
  // One of OUR coaches on a price the app does not know is a wrong setting: still retried.
  await assert.rejects(run('customer.subscription.updated', { id: 's' }, sub({ id: 's', price: 'price_new' })).done, RetryableError);
  await assert.rejects(run('customer.subscription.updated', { id: 's' }, sub({ id: 's', price: 'price_new', metadata: {} }), null, 1).done, RetryableError);
});

test('a coach who already has a plan is told so, not "try again"', async () => {
  const answer = (status: number) => startCheckout({ plan: 'pro', interval: 'monthly' }, { isSignedIn: async () => true, fetch: (async () => Response.json({ error: 'You already have the Pro plan.' }, { status })) as unknown as typeof fetch });
  assert.deepEqual(await answer(409), { kind: 'error', message: 'You already have the Pro plan.' });
  assert.notEqual((await answer(502) as { message: string }).message, 'You already have the Pro plan.');
});

test('the free-hour clock asks the same question as the page gate', () => {
  const route = readFileSync('app/api/trial/status/route.ts', 'utf8');
  assert.match(route, /getEntitlement\(/);
  assert.doesNotMatch(route, /from\('subscriptions'\)/);
});

test('no link fetches a page ahead that starts the free hour', () => {
  const files = ['app', 'components'].flatMap((d) => readdirSync(d, { recursive: true }).map((f) => `${d}/${f}`)).filter((f) => f.endsWith('.tsx'));
  const gated = /\bhref=(\{\s*)?["'`]\/(analysis|library|decoder|match-report)\b/;
  let seen = 0;
  for (const f of files) for (const tag of readFileSync(f, 'utf8').matchAll(/<Link\b[^>]*>/g)) {
    if (!gated.test(tag[0]) && !(f.endsWith('ControlPanelHome.tsx') && /href=\{href\}/.test(tag[0]))) continue;
    seen += 1; assert.match(tag[0], /prefetch=\{false\}/, `${f}: ${tag[0].slice(0, 90)}`);
  }
  assert.ok(seen >= 5, `only ${seen} links found`);
});
