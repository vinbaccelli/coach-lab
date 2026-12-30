/**
 * Matches kept on this device, twice: in localStorage (written at once, so a reload right after a tap loses nothing) and in IndexedDB (much more
 * room, so a full localStorage loses nothing). Reading takes the newer of the two. Nothing leaves the device, nothing is ever deleted by itself.
 * Every failure is an answer (false, or an empty list), never an exception.
 */
import type { KeyValueStore } from '@/lib/analytics/persist';

export type KeptKind = 'manual' | 'match';
export interface Kept { v: number; kind: KeptKind; id: string; savedAt: number; /** The browser tab that wrote it. */ tab?: string; state: unknown }
/** What is needed of IndexedDB; tests use a plain one. */
export interface Db { put(r: Kept): Promise<void>; all(): Promise<unknown[]>; del(kind: KeptKind, id: string): Promise<void> }
export interface Places { local: KeyValueStore | null; db: Db | null }

const PREFIX = 'am-kept-v1:', WAIT_MS = 3000;
export const localKey = (kind: KeptKind, id: string): string => `${PREFIX}${kind}:${id}`;
/** Pure: is this a record at all? What is inside is judged by who reads it. */
export function asKept(x: unknown): Kept | null {
  const r = x as Kept | null;
  return r && typeof r === 'object' && typeof r.id === 'string' && !!r.id && (r.kind === 'manual' || r.kind === 'match') && Number.isFinite(r.savedAt) ? r : null;
}

let opening: Promise<IDBDatabase | null> | null = null;
/** Null when the browser refuses. Safari can leave the opening unanswered: then it is given up, and tried again next time. */
function database(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((res) => {
    const give = (d: IDBDatabase | null) => { window.clearTimeout(timer); if (!d) opening = null; res(d); };
    const timer = window.setTimeout(() => give(null), WAIT_MS);
    try {
      const q = indexedDB.open('am-matches', 1);
      q.onupgradeneeded = () => { q.result.createObjectStore('kept', { keyPath: ['kind', 'id'] }); };
      q.onsuccess = () => { const d = q.result; d.onclose = d.onversionchange = () => { opening = null; d.close(); }; give(d); };
      q.onerror = q.onblocked = () => give(null);
    } catch { give(null); }
  });
  return opening;
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await database();
  if (!d) throw new Error('no database');
  return new Promise<T>((res, rej) => {
    // iPhones close the database of a page in the background: open it anew next time.
    let t: IDBTransaction; try { t = d.transaction('kept', mode); } catch (e) { opening = null; rej(e as Error); return; }
    const timer = window.setTimeout(() => rej(new Error('no answer')), WAIT_MS), q = f(t.objectStore('kept'));
    t.oncomplete = () => { window.clearTimeout(timer); res(q.result); };
    t.onerror = t.onabort = () => { window.clearTimeout(timer); rej(t.error ?? new Error('not written')); };
    if (mode === 'readwrite') t.commit?.();
  });
}
const again = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch { return f(); } };
const browserDb: Db = {
  put: async (r) => { await again(() => run('readwrite', (s) => s.put(r))); },
  all: () => again(() => run<unknown[]>('readonly', (s) => s.getAll())),
  del: async (kind, id) => { await again(() => run('readwrite', (s) => s.delete([kind, id]))); },
};
export function browserPlaces(): Places {
  let local: KeyValueStore | null = null;
  try { local = window.localStorage; } catch { /* switched off */ }
  return { local, db: typeof indexedDB === 'undefined' ? null : browserDb };
}
const tryLocal = (f: () => void): boolean => { try { f(); return true; } catch { return false; } };

/** `now`: written already when this returns. `kept`: is it safe in at least one of the two places? */
export function keep(r: Kept, p: Places = browserPlaces(), withLocal = true): { now: boolean; kept: Promise<boolean> } {
  const now = withLocal && !!p.local && tryLocal(() => p.local!.setItem(localKey(r.kind, r.id), JSON.stringify(r)));
  return { now, kept: (p.db ? p.db.put(r).then(() => true, () => false) : Promise.resolve(false)).then((ok) => ok || now) };
}
/** Everything kept of one kind, the newest first; of two copies the newer. A damaged entry does not hide the others. */
export async function keptAll(kind: KeptKind, p: Places = browserPlaces()): Promise<Kept[]> {
  const best = new Map<string, Kept>(), take = (x: unknown) => { const r = asKept(x); if (r?.kind === kind && !((best.get(r.id)?.savedAt ?? -1) >= r.savedAt)) best.set(r.id, r); };
  tryLocal(() => { for (let i = 0; i < (p.local?.length ?? 0); i++) { const k = p.local!.key?.(i); if (k?.startsWith(PREFIX)) tryLocal(() => take(JSON.parse(p.local!.getItem(k) ?? 'null'))); } });
  try { (await p.db?.all())?.forEach(take); } catch { /* only the other place */ }
  return [...best.values()].sort((a, b) => b.savedAt - a.savedAt);
}
export function readLocal(kind: KeptKind, id: string, local = browserPlaces().local): Kept | null { try { return asKept(JSON.parse(local?.getItem(localKey(kind, id)) ?? 'null')); } catch { return null; } }
/** Only ever called because the user asked. */
export async function drop(kind: KeptKind, id: string, p: Places = browserPlaces()): Promise<void> {
  tryLocal(() => p.local?.removeItem(localKey(kind, id)));
  try { await p.db?.del(kind, id); } catch { /* nothing more to do */ }
}
/** The same content gives the same text, in whatever order its fields were set. */
export const canon = (x: unknown): string => JSON.stringify(x, (_, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
/** "15:20" today, "24 Dec, 15:20" before. */
export function when(t: number, now = Date.now()): string {
  const d = new Date(t), hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${hm}`;
}
