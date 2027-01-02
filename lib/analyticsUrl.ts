/** Paths that carry a private token, or show a named player: never counted. */
const PRIVATE_PREFIXES = ['/share/', '/affiliate/', '/agreement/', '/r/', '/auth/', '/players/'];
/** Pages anyone can open. Only there may a statistics event keep the text of what was tapped. */
const PUBLIC_PAGES = /^\/($|pricing(\/|$)|coaches(\/|$)|coach\/|academy(\/|$)|login(\/|$)|privacy(\/|$)|terms(\/|$))/;
/** A private path inside any address or text: everything after the first part is removed. */
const PRIVATE_IN_TEXT = /\/(share|affiliate|agreement|r|auth|players)\/[^\s"'<>)\\]+/g;
/** The same words inside the one-line form of a tapped element ($elements_chain). */
const CHAIN_TEXT = /(text|attr__(?:aria-label|title|alt|value|placeholder))="(?:[^"\\]|\\.)*"/g;
/** Query parameters kept for measuring where visitors come from. Everything else is dropped. */
const KEPT_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/** True for a page whose visits are never counted or measured. */
export function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((p) => pathname.startsWith(p));
}

function withoutPrivateParts(value: unknown, keepText: boolean, depth = 8): unknown {
  if (typeof value === 'string') return value.replace(PRIVATE_IN_TEXT, '/$1/[private]');
  if (depth <= 0 || value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => withoutPrivateParts(v, keepText, depth - 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // What was tapped, in words: on a signed-in page that is often a player's name.
    if (!keepText && /^(\$el_text|text|\$elements_chain_texts|attr__(aria-label|title|alt|value|placeholder))$/.test(k)) continue;
    const w = withoutPrivateParts(v, keepText, depth - 1);
    out[k] = !keepText && k === '$elements_chain' && typeof w === 'string' ? w.replace(CHAIN_TEXT, '$1=""') : w;
  }
  return out;
}

/**
 * For the HeyCatch statistics (instrumentation-client.ts): null drops the event. Nothing is sent from a private page (a player's
 * link holds its secret token in the address), private addresses are cut out of everything else (the page you came from, a tapped
 * link), and on signed-in pages the text of what was tapped is left out.
 */
export function scrubAnalyticsEvent<T extends { properties: Record<string, unknown> }>(event: T | null, pathname: string): T | null {
  if (!event || isPrivatePath(pathname)) return null;
  return withoutPrivateParts(event, PUBLIC_PAGES.test(pathname)) as T;
}

/** The address to report, or null to report nothing. */
export function scrubAnalyticsUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (isPrivatePath(url.pathname)) return null;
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
