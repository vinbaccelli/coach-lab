import { sanitizeBlueprint } from '@/lib/players/blueprint';

/**
 * What a coach may write on a player, cleaned. The browser is not trusted: only these fields are passed on (the PATCH
 * route used to hand the whole request to the database, so `created_at` or a document id could be overwritten, an empty
 * name was stored, and such a player could never be deleted, because deleting asks for the name).
 */
export type PlayerInput = { ok: true; fields: Record<string, unknown> } | { ok: false; error: string };

export const MAX_PLAYER_NAME = 200;
const MAX_LINE = 200;
const MAX_NOTES = 50_000;
/** Generous: an old photo may be stored as the picture itself. */
const MAX_PHOTO = 4_000_000;
/** The technical sheet, profile rows and timeline order are lists; this is far above what the page can produce by hand. */
const MAX_LIST_CHARS = 3_000_000;

/** A real calendar day, YYYY-MM-DD. */
export function isRealDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const no = (error: string): PlayerInput => ({ ok: false, error });

export function cleanPlayerInput(body: Record<string, unknown>, mode: 'create' | 'update'): PlayerInput {
  const fields: Record<string, unknown> = {};

  if ('display_name' in body || mode === 'create') {
    const name = typeof body.display_name === 'string' ? body.display_name.trim() : '';
    if (!name) return no('The player needs a name.');
    if (name.length > MAX_PLAYER_NAME) return no(`The name is too long (${MAX_PLAYER_NAME} characters at most).`);
    fields.display_name = name;
  }

  const text = (key: string, label: string, max: number): string | null => {
    if (!(key in body)) return null;
    const v = body[key];
    if (v === null || v === undefined || v === '') { fields[key] = null; return null; }
    if (typeof v !== 'string') return `${label} is not valid.`;
    if (v.length > max) return `${label} is too long.`;
    fields[key] = v;
    return null;
  };
  const wrong = text('photo_url', 'The photo', MAX_PHOTO) ?? text('nationality', 'The nationality', MAX_LINE) ?? text('notes', 'The notes', MAX_NOTES);
  if (wrong) return no(wrong);

  if ('date_of_birth' in body) {
    const v = body.date_of_birth;
    if (v === null || v === undefined || v === '') fields.date_of_birth = null;
    else if (isRealDate(v)) fields.date_of_birth = v;
    else return no('The date of birth is not a real date.');
  }

  if ('playing_hand' in body) {
    const v = body.playing_hand ?? 'unknown';
    if (v !== 'right' && v !== 'left' && v !== 'unknown') return no('The playing hand must be right or left.');
    fields.playing_hand = v;
  }

  if (mode === 'update') {
    for (const key of ['technical_sheet', 'profile_fields', 'timeline_order'] as const) {
      if (!(key in body)) continue;
      const v = body[key] ?? null;
      if (v !== null && !Array.isArray(v)) return no('The request could not be read. Reload the page and try again.');
      if (v !== null && JSON.stringify(v).length > MAX_LIST_CHARS) return no('There is too much text to save at once.');
      fields[key] = v;
    }
    if ('blueprint' in body) fields.blueprint = sanitizeBlueprint(body.blueprint);
  }

  return Object.keys(fields).length ? { ok: true, fields } : no('Nothing to save.');
}
