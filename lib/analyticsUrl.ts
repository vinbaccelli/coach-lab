/** Paths that carry a private token, or show a named player: never counted. */
const PRIVATE_PREFIXES = ['/share/', '/affiliate/', '/agreement/', '/r/', '/auth/', '/players/'];
/** Query parameters kept for measuring where visitors come from. Everything else is dropped. */
const KEPT_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/** The address to report, or null to report nothing. */
export function scrubAnalyticsUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (PRIVATE_PREFIXES.some((p) => url.pathname.startsWith(p))) return null;
  const kept = new URLSearchParams();
  for (const k of KEPT_PARAMS) {
    const v = url.searchParams.get(k);
    if (v) kept.set(k, v);
  }
  // "Start free" lands on /login?redirect=/analysis: keep that one marker so those taps can be counted.
  if (url.pathname === '/login' && url.searchParams.get('redirect') === '/analysis') kept.set('redirect', '/analysis');
  url.search = kept.toString();
  url.hash = '';
  return url.toString();
}
