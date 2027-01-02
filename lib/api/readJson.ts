/**
 * The request's JSON body when it is an object, or null (broken JSON, `null`, a list, a bare value).
 * `await req.json()` on its own throws on broken JSON, and reading a field of `null` throws too: both used to end in
 * an empty 500 (docs/KNOWN_ISSUES.md 161).
 */
export async function readJsonObject<T extends object = Record<string, unknown>>(req: Request): Promise<Partial<T> | null> {
  const body: unknown = await req.json().catch(() => null);
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Partial<T>) : null;
}

export const BAD_REQUEST_BODY = 'The request could not be read. Reload the page and try again.';
