import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadPostsFromDir, getPublishedPosts, checkDuplicates } from '@/lib/blog/posts.server';
import { buildDraftFile, romeDateTime } from '@/lib/blog/draftFile';
import { faqFromBlocks } from '@/lib/blog/faq';
import { parseMarkdown, type Block, type Inline } from '@/lib/blog/markdown';
import { rssFeed, llmsText } from '@/lib/seo/feeds';

const post = (title: string, extra = '') => `---\ntitle: ${title}\ndescription: About ${title}\ndate: 2026-11-19\ncategory: articles\n${extra}---\nBody.\n`;

function load(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'academy-'));
  for (const [n, c] of Object.entries(files)) writeFileSync(path.join(dir, n), c);
  try {
    return { all: loadPostsFromDir(dir), published: getPublishedPosts(dir) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('feed and llms.txt carry public articles only', () => {
  const { published } = load({
    'live.md': post('Live'),
    'draft.md': post('Draft', 'draft: true\n'),
    'later.md': post('Later', 'publishAt: 2099-01-01T09:00:00+01:00\n'),
  });
  for (const out of [rssFeed(published), llmsText(published)]) {
    assert.ok(out.includes('https://www.anglemotion.com/academy/live'));
    assert.ok(!/academy\/(draft|later)/.test(out));
  }
  assert.ok(llmsText(published).includes('Motion Layer composites (Pro)'));
  assert.ok(!/stromotion/i.test(llmsText(published)));
});

test('the build refuses duplicates, missing alt text, unknown related articles and private PDF links', () => {
  assert.throws(() => checkDuplicates(load({ 'a.md': post('Same'), 'b.md': post('Same') }).all), /repeats/);
  assert.throws(() => load({ 'a.md': post('A', 'image: /x.jpg\n') }), /imageAlt/);
  assert.throws(() => load({ 'a.md': post('A', 'related: nope\n') }), /related/);
  assert.throws(() => load({ 'a.md': post('A', 'pdf: https://x.supabase.co/sign/a.pdf?token=1\n') }), /pdf must be/);
});

test('the admin form always writes a draft, with the Rome offset of that date', () => {
  assert.equal(romeDateTime('2026-12-29T09:00'), '2026-12-29T09:00:00+01:00');
  assert.equal(romeDateTime('2027-06-01T09:00'), '2027-06-01T09:00:00+02:00');
  const input = { slug: 'a-post', title: 'T', description: 'D', category: 'articles', publishAt: '2026-12-29T09:00', body: 'Text' };
  const { all, published } = load({ 'a-post.md': buildDraftFile(input) });
  assert.equal(all[0].draft, true);
  assert.equal(published.length, 0);
  assert.throws(() => buildDraftFile({ ...input, title: 'x'.repeat(71) }), /title is 71/);
});

test('FAQ data comes only from the visible FAQ section', () => {
  const blocks = parseMarkdown('## Other\n### Not one?\nNo.\n## FAQ\n### Is it free?\nThe articles are.\n## Sources\nText.');
  assert.deepEqual(faqFromBlocks(blocks), [{ question: 'Is it free?', answer: 'The articles are.' }]);
});

test('no published article has a broken internal link', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const posts = getPublishedPosts();
  const links: string[] = [];
  const inline = (n: Inline[]) => n.forEach((x) => { if (x.t === 'link') links.push(x.href); if ('c' in x) inline(x.c); });
  const walk = (b: Block[]) => b.forEach((x) => {
    if (x.t === 'ul' || x.t === 'ol') x.items.forEach(inline);
    else if (x.t === 'quote') walk(x.c);
    else if ('c' in x) inline(x.c as Inline[]);
  });
  posts.forEach((p) => walk(p.blocks));
  for (const href of links.filter((h) => h.startsWith('/'))) {
    const p = href.split(/[?#]/)[0];
    const article = /^\/academy\/([a-z0-9-]+)$/.exec(p);
    const ok = article
      ? posts.some((x) => x.slug === article[1])
      : existsSync(path.join(root, 'app', p, 'page.tsx')) || existsSync(path.join(root, 'public', p)) || p.startsWith('/coach/');
    assert.ok(ok, `broken internal link ${href}`);
  }
});

test('the old /blog addresses redirect to /academy, apex first', () => {
  const src = readFileSync(path.resolve(import.meta.dirname, '..', 'next.config.js'), 'utf8');
  assert.ok(src.includes("['/blog/:slug', '/academy/:slug']"));
  assert.ok(src.indexOf('...moved.map') < src.indexOf("source: '/:path*'"));
});
