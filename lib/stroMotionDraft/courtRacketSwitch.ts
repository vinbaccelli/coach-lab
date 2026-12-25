/** Switch for the empty-court racket pass (courtRacket.ts). OFF unless someone turns it on. No imports, no state. */
export const COURT_RACKET_KEY = 'stroCourtRacket';

export function courtRacketEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.__stroCourtRacket === 'boolean') return w.__stroCourtRacket;
  try { return window.localStorage.getItem(COURT_RACKET_KEY) === '1'; } catch { return false; }
}
