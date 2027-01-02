import type { SupabaseClient } from '@supabase/supabase-js';

/** What a coach may save on their public page, cleaned before it reaches the database. */

export interface ServiceRow { title: string; description: string; price: string; cta_label: string; cta_url: string }
export interface LinkRow { label: string; url: string; icon: string }

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const EMAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i;

/**
 * An address as a coach types it → one that works as a link, or null when it is not an address.
 * "www.site.com" used to be stored as it is, and the browser then looked for that page on OUR site.
 */
export function linkAddress(raw: unknown): string | null {
  const v = text(raw);
  if (!v) return '';
  if (v === '#' || /^\/(?!\/)/.test(v)) return v; // no link yet, or a page of our own
  if (/^(https?:\/\/|mailto:|tel:|sms:|whatsapp:)/i.test(v)) return /\s/.test(v) ? null : v;
  if (EMAIL.test(v)) return `mailto:${v}`;
  return DOMAIN.test(v) ? `https://${v}` : null;
}

export type Cleaned<T> = { ok: true; rows: T[] } | { ok: false; error: string };

const MAX_ROWS = 50;
const tooLong = (...v: string[]) => v.some((s) => s.length > 2048);

/** Rows the coach added and left empty are dropped; a half-filled one is named, so nothing empty is published. */
export function cleanServices(list: unknown[]): Cleaned<ServiceRow> {
  const rows: ServiceRow[] = [];
  for (const [i, raw] of list.entries()) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const row = { title: text(s.title), description: text(s.description), price: text(s.price), cta_label: text(s.cta_label) };
    const typed = text(s.cta_url);
    if (!row.title && !row.description && !row.price && !typed) continue;
    if (!row.title) return { ok: false, error: `Service ${i + 1} needs a title.` };
    const url = linkAddress(typed);
    if (url === null) return { ok: false, error: `The button link of “${row.title}” is not a web address. Example: https://buy.stripe.com/…` };
    if (row.title.length > 200 || row.price.length > 60 || row.cta_label.length > 60 || row.description.length > 4000 || tooLong(url)) return { ok: false, error: `A text in “${row.title.slice(0, 40)}” is too long.` };
    rows.push({ ...row, cta_label: row.cta_label || 'Book Now', cta_url: url || '#' });
  }
  return rows.length > MAX_ROWS ? { ok: false, error: `${MAX_ROWS} services at most.` } : { ok: true, rows };
}

export function cleanLinks(list: unknown[]): Cleaned<LinkRow> {
  const rows: LinkRow[] = [];
  for (const [i, raw] of list.entries()) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const label = text(l.label);
    const typed = text(l.url);
    if (!label && !typed) continue;
    const name = label ? `“${label.slice(0, 40)}”` : `Link ${i + 1}`;
    if (!typed) return { ok: false, error: `${name} needs an address.` };
    const url = linkAddress(typed);
    if (!url) return { ok: false, error: `The address of ${name} is not a web address. Example: https://instagram.com/yourname` };
    if (label.length > 200 || tooLong(url)) return { ok: false, error: `${name} is too long.` };
    rows.push({ label: label || url.replace(/^(https?:\/\/(www\.)?|mailto:|tel:|sms:)/i, '').split(/[/?#]/)[0], url, icon: text(l.icon) || 'external' });
  }
  return rows.length > MAX_ROWS ? { ok: false, error: `${MAX_ROWS} links at most.` } : { ok: true, rows };
}

/**
 * Put `rows` in place of a profile's present ones. The new rows go in FIRST and the old ones are removed by id only
 * once that worked: the other way round, one failed insert left the coach's page empty (docs/KNOWN_ISSUES.md 162).
 * Returns what went wrong, or null.
 */
export async function replaceProfileRows(db: Pick<SupabaseClient, 'from'>, table: 'coach_services' | 'coach_links', profileId: string, rows: object[]): Promise<string | null> {
  const before = await db.from(table).select('id').eq('profile_id', profileId);
  if (before.error) return before.error.message;
  if (rows.length) {
    const { error } = await db.from(table).insert(rows.map((r, i) => ({ profile_id: profileId, ...r, sort_order: i })));
    if (error) return error.message;
  }
  const ids = ((before.data ?? []) as { id: string }[]).map((r) => r.id);
  if (!ids.length) return null;
  const { error } = await db.from(table).delete().in('id', ids);
  return error ? error.message : null;
}
