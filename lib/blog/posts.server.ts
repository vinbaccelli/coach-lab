import 'server-only';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { splitFrontMatter, parseMeta, type PostMeta } from './frontMatter';
import { parseMarkdown, plainText, type Block } from './markdown';
import type { CategoryKey } from './categories';

export interface Post extends PostMeta {
  blocks: Block[];
  readingMinutes: number;
}

/** Posts are Markdown files in this folder, one per article; the file name is the URL slug. */
export const BLOG_DIR = path.join(process.cwd(), 'content', 'blog');

/**
 * Reads every post in a folder. Throws on the first invalid post, so a broken
 * article fails the build and the test run instead of silently disappearing.
 */
export function loadPostsFromDir(dir: string): Post[] {
  if (!existsSync(dir)) return [];
  const posts = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((file) => {
      const slug = file.replace(/\.md$/, '');
      const parsed = splitFrontMatter(readFileSync(path.join(dir, file), 'utf8'));
      if (!parsed) throw new Error(`blog post "${slug}": missing front matter (--- block at the top)`);
      const meta = parseMeta(slug, parsed.data);
      const blocks = parseMarkdown(parsed.body);
      const words = plainText(blocks).split(/\s+/).filter(Boolean).length;
      return { ...meta, blocks, readingMinutes: Math.max(1, Math.round(words / 200)) } satisfies Post;
    });
  checkCollection(posts);
  // Real articles only (that is what the build reads): test fixtures in other folders may repeat titles.
  if (dir === BLOG_DIR) checkDuplicates(posts);
  return posts.sort((a, b) => publishTime(b) - publishTime(a) || a.slug.localeCompare(b.slug));
}

/** Rules that need the whole folder or the body. A broken one fails the build. */
function checkCollection(posts: Post[]): void {
  const slugs = new Set(posts.map((p) => p.slug));
  for (const p of posts) {
    const fail = (why: string): never => {
      throw new Error(`blog post "${p.slug}": ${why}`);
    };
    if (p.image && !p.imageAlt) fail('image needs imageAlt');
    for (const r of p.related) if (!slugs.has(r) || r === p.slug) fail(`related "${r}" is not another article`);
    const text = `${p.title} ${p.description} ${plainText(p.blocks)}`;
    if (/stromotion/i.test(text)) fail('use "Motion Layer", never StroMotion');
    if (/detects? (your )?mistakes|tells you what('s| is) wrong|fix(es)? your (mistakes|technique)/i.test(text)) fail('the AI must not be described as finding or fixing mistakes');
    if (/\bguarantee/i.test(text)) fail('no guarantees');
  }
}

/** No two articles may share a title or a description. */
export function checkDuplicates(posts: Pick<PostMeta, 'slug' | 'title' | 'description'>[]): void {
  const seen = new Map<string, string>();
  for (const p of posts) {
    for (const value of [p.title, p.description]) {
      const other = seen.get(value.toLowerCase());
      if (other && other !== p.slug) throw new Error(`blog post "${p.slug}": repeats the title or description of "${other}"`);
      seen.set(value.toLowerCase(), p.slug);
    }
  }
}

/** When a post goes public. Posts without `publishAt` use the start of their `date` in Rome (winter offset). */
function publishTime(p: PostMeta): number {
  return Date.parse(p.publishAt ?? `${p.date}T00:00:00+01:00`);
}

/**
 * Public posts, newest first: not a draft, and due. Drafts (`draft: true`) and
 * future posts are excluded everywhere.
 */
export function getPublishedPosts(dir: string = BLOG_DIR, now: number = Date.now()): Post[] {
  return loadPostsFromDir(dir).filter((p) => !p.draft && publishTime(p) <= now);
}

export function getPostBySlug(slug: string, dir: string = BLOG_DIR, now: number = Date.now()): Post | undefined {
  return getPublishedPosts(dir, now).find((p) => p.slug === slug);
}

/** Categories that have at least one published post. */
export function getUsedCategories(dir: string = BLOG_DIR, now: number = Date.now()): CategoryKey[] {
  return [...new Set(getPublishedPosts(dir, now).map((p) => p.category))];
}
