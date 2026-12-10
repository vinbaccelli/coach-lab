/** Complimentary-access rules (pure). The database side is public.access_grants; the check is my_access_grant(). */

export type GrantRow = { email: string; note: string | null; created_at: string | null; revoked_at: string | null; expires_at: string | null };
export type GrantState = 'active' | 'expired' | 'revoked';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_GRANT_DAYS = 3650;

/** active = not revoked and not past its end; revoked wins over expired. */
export function grantState(g: Pick<GrantRow, 'revoked_at' | 'expires_at'>, nowMs: number): GrantState {
  if (g.revoked_at) return 'revoked';
  if (g.expires_at && Date.parse(g.expires_at) <= nowMs) return 'expired';
  return 'active';
}

/**
 * The end of a grant as an ISO time, from a number of days or a calendar date
 * (YYYY-MM-DD, valid through the END of that day, UTC). null = no end date.
 * 'invalid' = in the past, not a date, or an absurd length.
 */
export function grantExpiry(input: { days?: unknown; until?: unknown }, nowMs: number): string | null | 'invalid' {
  const { days, until } = input;
  const has = (v: unknown) => v !== undefined && v !== null && v !== '';
  if (has(until)) {
    if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until)) return 'invalid';
    const end = Date.parse(`${until}T23:59:59.999Z`);
    return Number.isFinite(end) && end > nowMs && end - nowMs <= MAX_GRANT_DAYS * DAY_MS ? new Date(end).toISOString() : 'invalid';
  }
  if (has(days)) {
    const n = typeof days === 'string' ? Number(days) : days;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_GRANT_DAYS) return 'invalid';
    return new Date(nowMs + n * DAY_MS).toISOString();
  }
  return null;
}
