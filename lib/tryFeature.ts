/**
 * Features that are finished but OFF by default can be tried on one device with the address: /analysis?try=sound or ?try=sound,court.
 * Remembered until the tab is closed (the address changes while the app is used); ?try=none forgets it. Never on without the address.
 */
const KEY = 'am_try';
export type TryName = 'sound' | 'court' | 'live' | 'ahead' | 'match' | 'players' | 'racket' | 'cut' | 'skeleton';

/** Pure: which names an address asks for; null = the address says nothing about it. */
export function tryNames(search: string): string[] | null {
  const v = new URLSearchParams(search).get('try');
  return v === null ? null : v.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s && s !== 'none');
}

export function tryFeature(name: TryName): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const asked = tryNames(window.location.search);
    if (asked) window.sessionStorage.setItem(KEY, asked.join(','));
    return (asked ?? (window.sessionStorage.getItem(KEY) ?? '').split(',')).includes(name);
  } catch { return tryNames(window.location.search)?.includes(name) ?? false; }
}
