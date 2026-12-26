/** Switch for our own cut-out network (cutNet.ts). OFF unless someone turns it on. No imports, no state. */
export const CUT_NET_KEY = 'stroCutNet';

export function cutNetEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.__stroCutNet === 'boolean') return w.__stroCutNet;
  try { return window.localStorage.getItem(CUT_NET_KEY) === '1'; } catch { return false; }
}
