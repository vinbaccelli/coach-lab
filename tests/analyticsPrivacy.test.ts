import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPrivatePath, scrubAnalyticsEvent } from '@/lib/analyticsUrl';
import { scrubEvent, scrubString, scrubUrl } from '@/lib/sentryConfig';

// docs/KNOWN_ISSUES.md 157: the address of a player's link IS the key to it, so it may never reach a statistics or error service.
const TOKEN = 'q3Vt0m1Zk8sXc2LrYp7Nw5Bh4JdGf6Ta9Ue-_RoMiQE';

test('statistics: nothing is sent from a private page', () => {
  for (const p of [`/share/${TOKEN}`, `/share/${TOKEN}/reports/1`, `/agreement/${TOKEN}`, `/affiliate/${TOKEN}`, '/players/5b0c', '/auth/callback', '/r/CODE']) {
    assert.ok(isPrivatePath(p), p);
    assert.equal(scrubAnalyticsEvent({ properties: { $current_url: p } }, p), null, p);
  }
  for (const p of ['/', '/pricing', '/players', '/analysis', '/coach/someone', '/academy/x']) assert.ok(!isPrivatePath(p), p);
  assert.equal(scrubAnalyticsEvent(null, '/'), null);
});

test('statistics: a private address never travels inside another page\'s event', () => {
  const event = {
    event: '$pageview',
    timestamp: new Date(0),
    properties: {
      $current_url: 'https://www.anglemotion.com/pricing?utm_source=ig',
      $referrer: `https://www.anglemotion.com/share/${TOKEN}?tab=timeline`,
      $prev_pageview_pathname: `/agreement/${TOKEN}`,
      $set_once: { $initial_current_url: `https://www.anglemotion.com/affiliate/${TOKEN}` },
      $elements: [{ tag_name: 'a', attr__href: `/share/${TOKEN}`, $el_text: 'Open' }],
      $elements_chain: `a:attr__href="/players/5b0c-1"nth-child="1"text="See \\"all\\" prices"`,
    },
  };
  const out = scrubAnalyticsEvent(event, '/pricing')!;
  const text = JSON.stringify(out);
  assert.ok(!text.includes(TOKEN) && !text.includes('5b0c'), text);
  assert.equal(out.properties.$current_url, 'https://www.anglemotion.com/pricing?utm_source=ig');
  assert.ok(out.timestamp instanceof Date);
  assert.ok(text.includes('See') && text.includes('"Open"'), 'a public page keeps the words of what was tapped');
});

test('statistics: on a signed-in page the words of what was tapped are left out (often a player\'s name)', () => {
  const out = scrubAnalyticsEvent({
    properties: {
      $el_text: 'Ana Rossi',
      $elements: [{ tag_name: 'button', $el_text: 'Ana Rossi', 'attr__aria-label': 'Delete Ana Rossi', attr__class: 'row' }],
      $elements_chain: 'button.row:attr__aria-label="Delete Ana \\"A\\" Rossi"attr__class="row"nth-child="2"text="Ana Rossi";div:nth-child="1"',
    },
  }, '/players')!;
  const text = JSON.stringify(out);
  assert.ok(!text.includes('Ana') && !text.includes('Rossi'), text);
  assert.ok(text.includes('nth-child') && text.includes('"row'), 'which button it was is kept');
});

test('the browser entry uses both rules', () => {
  const src = readFileSync('instrumentation-client.ts', 'utf8');
  assert.match(src, /if \(!isPrivatePath\(window\.location\.pathname\)\) \{\s*analytics\.init\(/);
  assert.match(src, /beforeSend: \(event\) => scrubAnalyticsEvent\(event, window\.location\.pathname\)/);
});

test('error reports: the secret part of a private link is removed', () => {
  for (const p of [`/share/${TOKEN}`, `/api/share/${TOKEN}/history`, `/agreement/${TOKEN}`, `/affiliate/${TOKEN}`]) {
    for (const s of [scrubUrl(`https://www.anglemotion.com${p}`), scrubString(`GET ${p} failed`)]) assert.ok(!s.includes(TOKEN), s);
  }
  const e = scrubEvent({ transaction: `/share/${TOKEN}`, request: { url: `https://x.y/share/${TOKEN}?a=1` }, exception: { values: [{ value: `fetch /api/share/${TOKEN} 500` }] } });
  assert.ok(!JSON.stringify(e).includes(TOKEN), JSON.stringify(e));
  assert.equal(scrubString('/share/[token]/page'), '/share/[token]/page');
});
