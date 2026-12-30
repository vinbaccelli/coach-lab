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

const DB = 'anglemotion-ai-analytics', STORE = 'last', KEY = 'last', SKELETON = 'skeleton';

/**
 * The skeleton of an analysis that has not finished: saved as soon as the skeleton pass ends, so that after the page is closed
 * (memory) Analyze carries on at the ball step, in a page that never loaded the skeleton models. Removed when the analysis
 * finishes, so it never stands in for a new skeleton pass afterwards.
 */
export interface SavedPose { t: number; kps: Array<{ x: number; y: number; score: number; name: string }> }
export interface SavedSkeleton { fp: string; start: number; end: number; quality: string; poses: SavedPose[]; savedAt: number }

/** Pure: same file, same speed, and the saved pass covers the whole selection (`end` null = to the end of the video). */
export function skeletonFits(s: unknown, fp: string, start: number, end: number, quality: string): s is SavedSkeleton {
  const k = s as Partial<SavedSkeleton> | null | undefined;
  return !!k && k.fp === fp && k.quality === quality && Array.isArray(k.poses) && k.poses.length > 1
    && typeof k.start === 'number' && typeof k.end === 'number' && k.start <= start + 0.2 && k.end >= end - 0.2;
}

/** Pure: the saved pose nearest to `t` (poses in time order), or null when none is within `within` seconds. */
export function savedPoseAt(poses: readonly SavedPose[], t: number, within = 0.12): SavedPose['kps'] | null {
  let lo = 0, hi = poses.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (poses[m].t < t) lo = m + 1; else hi = m; }
  let best: SavedPose | null = null;
  for (const p of [poses[lo - 1], poses[lo]]) if (p && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  return best && Math.abs(best.t - t) <= within ? best.kps : null;
}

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

export async function saveSkeleton(s: SavedSkeleton): Promise<void> { await run('readwrite', (store) => store.put(s, SKELETON)); }
export async function clearSkeleton(): Promise<void> { await run('readwrite', (store) => store.delete(SKELETON)); }
export async function loadSkeleton(fp: string, start: number, end: number, quality: string): Promise<SavedSkeleton | null> {
  const s = await run<unknown>('readonly', (store) => store.get(SKELETON));
  return skeletonFits(s, fp, start, end, quality) ? s : null;
}
