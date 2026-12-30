import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubAnalyticsUrl } from '@/lib/analyticsUrl';
import { isInstallPromptPath } from '@/lib/installPrompt';
import { parseLead } from '@/lib/leads';
import { llmsText, planOffers } from '@/lib/seo/feeds';
import { NO_PRICES } from '@/lib/plans';

test('analytics never receives private-token addresses or stray query strings', () => {
  for (const p of ['/share/abc', '/affiliate/abc', '/agreement/abc', '/r/abc', '/players/123']) {
    assert.equal(scrubAnalyticsUrl(`https://www.anglemotion.com${p}`), null, p);
  }
  assert.equal(
    scrubAnalyticsUrl('https://www.anglemotion.com/pricing?email=a%40b.c&utm_source=ig#x'),
    'https://www.anglemotion.com/pricing?utm_source=ig',
  );
  assert.equal(
    scrubAnalyticsUrl('https://www.anglemotion.com/login?redirect=/analysis'),
    'https://www.anglemotion.com/login?redirect=%2Fanalysis',
  );
});

test('the install card shows in the app only', () => {
  assert.ok(isInstallPromptPath('/analysis'));
  assert.ok(isInstallPromptPath('/players/1'));
  for (const p of ['/', '/academy', '/pricing', '/login', '/share/x', '/coach/x']) assert.ok(!isInstallPromptPath(p), p);
});

test('a sign-up needs a real email, consent and an empty trap field', () => {
  const ok = { email: ' A@Example.com ', name: 'A', consent: true, article: 'some-post' };
  assert.deepEqual(parseLead(ok), { email: 'a@example.com', name: 'A', article: 'some-post' });
  assert.equal(parseLead({ ...ok, consent: false }), null);
  assert.equal(parseLead({ ...ok, website: 'spam' }), null);
  assert.equal(parseLead({ ...ok, email: 'nope' }), null);
  assert.equal(parseLead(null), null);
});

test('search offers carry the live prices and skip any that could not be read', () => {
  assert.deepEqual(planOffers(NO_PRICES), []);
  const offers = planOffers({ ...NO_PRICES, pro: { monthly: 34.9, yearly: null } });
  assert.deepEqual(offers.map((o) => [o.price, o.priceCurrency]), [[34.9, 'EUR']]);
});

test('the AI fact sheet states live prices, and no price section without them', () => {
  assert.ok(!llmsText([]).includes('## Plans and prices'));
  const text = llmsText([], { ...NO_PRICES, pro: { monthly: 34.9, yearly: 299 } });
  assert.ok(text.includes('## Plans and prices'));
  assert.ok(/- Pro: .*34\.9.*299/.test(text));
  assert.ok(!text.includes('- Light:'));
});
