import { isCategory, type CategoryKey } from './categories';

/** Parsed and validated article metadata. */
export interface PostMeta {
  slug: string;
  title: string;
  description: string;
  /** `YYYY-MM-DD`. The day of `publishAt` when that is set. */
  date: string;
  /** ISO date-time with its UTC offset: the post is hidden until then. */
  publishAt?: string;
  updated?: string;
  category: CategoryKey;
  author: string;
  /** Site-relative image path, or an https URL. */
  image?: string;
  /** Describes `image`; required with it (lib/blog/posts.server.ts). */
  imageAlt?: string;
  tags: string[];
  /** Slugs of related articles, shown first under the post once they are public. */
  related: string[];
  /** A PDF anyone may download, under /academy-pdfs/. */
  pdf?: string;
  draft: boolean;
  /** `https://www.youtube.com/embed/<id>`; set together with `videoDate`. */
  video?: string;
  /** `YYYY-MM-DD` the video was uploaded to YouTube. */
  videoDate?: string;
}

export interface ParsedFile {
  data: Record<string, string>;
  body: string;
}

/**
 * Splits `---` front matter from the body. Front matter is flat `key: value`
 * lines (optionally quoted); anything richer is rejected on purpose so posts
 * stay easy to write and review.
 */
export function splitFrontMatter(raw: string): ParsedFile | null {
  const m = raw.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return null;
  const data: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 1) continue;
    data[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return { data, body: m[2].trim() };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Addresses under /academy that are not articles. */
const RESERVED = ['category', 'feed'];
const PDF = /^\/academy-pdfs\/[A-Za-z0-9._-]+\.pdf$/;

const list = (v?: string): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/;
const YOUTUBE_EMBED = /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{11}$/;

/** A real calendar day (rejects 2027-02-30, which Date.parse would roll over). */
function validDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
}

/** Validates front matter and returns the post's metadata, or throws with the reason and the file. */
export function parseMeta(slug: string, data: Record<string, string>): PostMeta {
  const fail = (why: string): never => {
    throw new Error(`blog post "${slug}": ${why}`);
  };
  if (!SLUG.test(slug)) fail('the file name must be lowercase words joined by hyphens');
  if (RESERVED.includes(slug)) fail(`"${slug}" is a reserved address`);
  const req = (k: string): string => data[k]?.trim() || fail(`missing "${k}"`);

  const title = req('title');
  const description = req('description');
  const publishAt = data.publishAt?.trim() || undefined;
  if (publishAt) {
    const m = DATE_TIME.exec(publishAt);
    if (!m || !validDate(m[1])) fail('publishAt must be an ISO date-time with its offset, e.g. 2026-12-29T09:00:00+01:00');
  }
  const date = publishAt ? publishAt.slice(0, 10) : req('date');
  const category = req('category');
  if (title.length > 70) fail(`title is ${title.length} characters; keep it at 70 or fewer`);
  if (description.length > 160) fail(`description is ${description.length} characters; keep it at 160 or fewer`);
  if (!validDate(date)) fail('date must be YYYY-MM-DD');
  const updated = (data.updatedAt || data.updated)?.trim() || undefined;
  if (updated && !validDate(updated)) fail('updated must be YYYY-MM-DD');
  const pdf = data.pdf?.trim() || undefined;
  if (pdf && !PDF.test(pdf)) fail('pdf must be a file under /academy-pdfs/ (never a signed or private link)');
  if (!isCategory(category)) fail(`unknown category "${category}"`);
  const image = data.image?.trim();
  if (image && !(image.startsWith('/') && !image.startsWith('//')) && !image.startsWith('https://')) {
    fail('image must be a site path starting with / or an https URL');
  }
  const draft = (data.draft ?? 'false').trim().toLowerCase();
  if (draft !== 'true' && draft !== 'false') fail('draft must be true or false');

  const video = data.video?.trim() || undefined;
  const videoDate = data.videoDate?.trim() || undefined;
  if (video && !YOUTUBE_EMBED.test(video)) fail('video must be https://www.youtube.com/embed/<11-character id>');
  if (!video !== !videoDate) fail('video and videoDate go together');
  if (videoDate && !validDate(videoDate)) fail('videoDate must be YYYY-MM-DD');

  return {
    slug,
    title,
    description,
    date,
    publishAt,
    updated,
    category: category as CategoryKey,
    author: data.author?.trim() || 'Vin Baccelli',
    image: image || undefined,
    imageAlt: data.imageAlt?.trim() || undefined,
    tags: list(data.tags),
    related: list(data.related),
    pdf,
    draft: draft === 'true',
    video,
    videoDate,
  };
}
