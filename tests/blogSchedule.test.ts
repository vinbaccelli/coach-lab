import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseMeta } from '@/lib/blog/frontMatter';
import { getPublishedPosts, getPostBySlug, getUsedCategories } from '@/lib/blog/posts.server';
import { buildSitemap } from '@/lib/seo/sitemap';
import { cronRefusal } from '@/lib/blog/cronAuth';

const GOOD = { title: 'T', description: 'D', category: 'articles' };
const AT = '2026-12-29T09:00:00+01:00';
const file = (extra: string) => `---\ntitle: T\ndescription: D\ncategory: articles\n${extra}\n---\nBody.\n`;

test('publishAt: needs a time and an offset on a real day; date comes from it', () => {
  assert.equal(parseMeta('p', { ...GOOD, publishAt: AT }).date, '2026-12-29');
  for (const bad of ['2026-12-29', '2026-12-29T09:00:00', '2027-02-30T09:00:00+01:00', 'soon']) {
    assert.throws(() => parseMeta('p', { ...GOOD, publishAt: bad }), /publishAt must be/, bad);
  }
});

test('a post is public only from publishAt on, and never while draft', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'blog-'));
  writeFileSync(path.join(dir, 'due.md'), file(`publishAt: ${AT}`));
  writeFileSync(path.join(dir, 'hidden.md'), file(`publishAt: ${AT}\ndraft: true`));
  writeFileSync(path.join(dir, 'legacy.md'), file('date: 2026-11-19'));
  try {
    const at = Date.parse(AT);
    const slugs = (now: number) => getPublishedPosts(dir, now).map((p) => p.slug);
    assert.deepEqual(slugs(at - 1), ['legacy']);
    assert.deepEqual(slugs(at), ['due', 'legacy']);
    assert.equal(getPostBySlug('due', dir, at - 1), undefined);
    assert.equal(getPostBySlug('hidden', dir, at + 1), undefined);
    assert.deepEqual(getUsedCategories(dir, Date.parse('2026-01-01T00:00:00Z')), []);
    const [due] = getPublishedPosts(dir, at);
    const map = buildSitemap({ posts: [due], categories: [], coachSlugs: [] });
    assert.equal(map.find((e) => e.url.endsWith('/academy/due'))?.lastModified, AT);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('video: a YouTube embed URL with its upload date, or nothing', () => {
  const base = { ...GOOD, date: '2026-11-19' };
  const video = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
  assert.equal(parseMeta('p', { ...base, video, videoDate: '2026-11-01' }).video, video);
  assert.throws(() => parseMeta('p', { ...base, video }), /go together/);
  assert.throws(() => parseMeta('p', { ...base, video: 'https://youtu.be/dQw4w9WgXcQ', videoDate: '2026-11-01' }), /video must be/);
});

test('SECURITY: the cron route refuses everything without the exact secret', async () => {
  const call = async (auth?: string) => cronRefusal(new Request('https://x.test/', auth ? { headers: { authorization: auth } } : {}))!;
  const before = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await call('Bearer undefined')).status, 401);
    process.env.CRON_SECRET = 'test-secret';
    assert.equal((await call()).status, 401);
    assert.equal((await call('Bearer wrong-secret')).status, 401);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
});
