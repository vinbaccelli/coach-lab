import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { oauthErrorText, popupResultHtml } from '@/lib/youtube/oauth';

// docs/KNOWN_ISSUES.md 159: text from the address (?error=…) was written into the page's own script, so a crafted link could run
// any code on our site, in the session of whoever opened it. No sign-in was needed to reach it.
const ATTACKS = [
  '</script><script>alert(1)</script>',
  '</SCRIPT ><img src=x onerror=alert(1)>',
  '<!--<script>',
  '"};alert(1);//',
  "'-alert(1)-'",
  '\u2028alert(1)\u2029',
];

/** The page's one script, and everything outside it. */
function parts(html: string) {
  const m = /^([\s\S]*?)<script>([\s\S]*?)<\/script>([\s\S]*)$/i.exec(html);
  assert.ok(m, 'one inline script');
  return { script: m[2], outside: m[1] + m[3] };
}

test('whatever the error text says, it cannot end the script, start a new one or add markup', () => {
  for (const error of ATTACKS) {
    const html = popupResultHtml('https://www.anglemotion.com', { ok: false, error });
    assert.equal((html.match(/<script/gi) ?? []).length, 1, error);
    assert.equal((html.match(/<\/script/gi) ?? []).length, 1, error);
    const { script, outside } = parts(html);
    assert.ok(!/[<>\u2028\u2029]/.test(/var msg = (.*);/.exec(script)![1]), error);
    assert.ok(!/<img|<!--/i.test(outside), error);
    // The opener still receives exactly the original text.
    const sent: unknown[] = [];
    new Function('window', 'setTimeout', script)({ opener: { postMessage: (m: unknown, to: string) => sent.push(m, to) }, close() {} }, () => 0);
    assert.deepEqual(sent, [{ type: 'youtube-connect', ok: false, error }, 'https://www.anglemotion.com']);
  }
});

test('a crafted address is not repeated at all, Google\'s own codes still are', () => {
  for (const a of ATTACKS) assert.equal(oauthErrorText(a), 'Google refused the connection (unknown error).', a);
  assert.equal(oauthErrorText('access_denied'), 'Authorization was cancelled.');
  assert.match(oauthErrorText('admin_policy_enforced'), /admin_policy_enforced/);
  const route = readFileSync('app/api/youtube/connect/callback/route.ts', 'utf8');
  assert.match(route, /if \(oauthError\) return done\(req, \{ ok: false, error: oauthErrorText\(oauthError\) \}\);/);
});
