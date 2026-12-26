/** Builds a new article file for the admin form. Always a draft: going live needs a reviewed change. */
import { parseMeta, splitFrontMatter } from './frontMatter';

export interface DraftInput {
  slug: string;
  title: string;
  description: string;
  category: string;
  /** Rome wall-clock time, `YYYY-MM-DDTHH:mm` (a datetime-local input). */
  publishAt: string;
  image?: string;
  imageAlt?: string;
  pdf?: string;
  body: string;
}

/** Adds Europe/Rome's offset (summer or winter) to a wall-clock time. */
export function romeDateTime(local: string): string {
  const asUtc = Date.parse(`${local}:00Z`);
  if (Number.isNaN(asUtc)) throw new Error('pick a publish date and time');
  const offsetAt = (t: number) => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'longOffset' })
      .formatToParts(t)
      .find((p) => p.type === 'timeZoneName')!.value;
    return name.replace('GMT', '');
  };
  const hours = Number(offsetAt(asUtc).slice(0, 3));
  return `${local}:00${offsetAt(asUtc - hours * 3_600_000)}`;
}

export function buildDraftFile(d: DraftInput): string {
  const line = (k: string, v?: string) => (v?.trim() ? `${k}: ${v.trim().replace(/\s*\n\s*/g, ' ')}\n` : '');
  const file =
    '---\n' +
    line('title', d.title) +
    line('description', d.description) +
    line('category', d.category) +
    line('publishAt', romeDateTime(d.publishAt)) +
    line('image', d.image) +
    line('imageAlt', d.imageAlt) +
    line('pdf', d.pdf) +
    'draft: true\n---\n\n' +
    `${d.body.trim()}\n`;
  // The same rules the build applies, so a mistake shows here rather than on the pull request.
  parseMeta(d.slug, splitFrontMatter(file)!.data);
  if (d.image?.trim() && !d.imageAlt?.trim()) throw new Error('an image needs alt text');
  return file;
}
