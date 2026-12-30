/**
 * AI Analytics: the LAST finished analysis is kept on the device, so a page the phone closes (memory) does not lose the wait.
 * One record only, in IndexedDB, under the video file's fingerprint (lib/analytics/persist.ts). It is never put back by itself:
 * the coach is offered a button (2026-12-16: saved work coming back by itself was confusing). Never throws.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { Mark } from '@/lib/analytics/calibration/camera';

export interface SavedAnalysis { fp: string; result: AnalyticsResult; marks: Mark[]; slowFactor: number; savedAt: number }

/** Pure: a stored record is only offered for the same file, and only when it looks whole. */
export function usableFor(saved: unknown, fp: string): saved is SavedAnalysis {
  const s = saved as Partial<SavedAnalysis> | null | undefined;
  const r = s?.result;
  return !!s && s.fp === fp && Array.isArray(s.marks) && !!r && Array.isArray(r.frames) && r.frames.length > 0
    && Array.isArray(r.poses) && Array.isArray(r.shots) && !!r.ball && Array.isArray(r.ball.segments);
}

const DB = 'anglemotion-ai-analytics', STORE = 'last', KEY = 'last';

function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(STORE, mode), q = act(tx.objectStore(STORE));
          tx.oncomplete = () => { db.close(); resolve(q.result ?? null); };
          tx.onabort = tx.onerror = () => { db.close(); resolve(null); };
        } catch { db.close(); resolve(null); }
      };
    } catch { resolve(null); }
  });
}

export async function saveLastAnalysis(s: SavedAnalysis): Promise<void> { await run('readwrite', (store) => store.put(s, KEY)); }
export async function loadLastAnalysis(fp: string): Promise<SavedAnalysis | null> {
  const s = await run<unknown>('readonly', (store) => store.get(KEY));
  return usableFor(s, fp) ? s : null;
}
