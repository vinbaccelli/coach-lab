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
  return posts.sort((a, b) => publishTime(b) - publishTime(a) || a.slug.localeCompare(b.slug));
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
