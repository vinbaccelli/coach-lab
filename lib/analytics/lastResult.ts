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

/**
 * The skeleton of an analysis that has not finished (kept by lib/analytics/checkpoints.ts), so that after the page is closed
 * (memory) Analyze carries on at the ball step, in a page that never loaded the skeleton models.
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

/** Pure: like savedPoseAt, but between two saved poses the joints are blended, as the page reads its own AI Track. */
export function savedPoseBetween(poses: readonly SavedPose[], t: number, within = 0.12): SavedPose['kps'] | null {
  let lo = 0, hi = poses.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (poses[m].t < t) lo = m + 1; else hi = m; }
  const a = poses[lo - 1], b = poses[lo];
  if (!a || !b || b.t - a.t > 0.02 || t > b.t) return savedPoseAt(poses, t, within); // the edges of the track and of its gaps
  const f = (t - a.t) / (b.t - a.t);
  return a.kps.map((q) => { const r = b.kps.find((k) => k.name === q.name); return r ? { name: q.name, x: q.x + (r.x - q.x) * f, y: q.y + (r.y - q.y) * f, score: q.score + (r.score - q.score) * f } : q; });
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

/** Finished analyses kept, newest first; older ones are dropped (each is a few MB). */
const KEEP_FINISHED = 5;
const finished = (fp: string) => `done:${fp}`;
export async function saveLastAnalysis(s: SavedAnalysis): Promise<void> {
  await run('readwrite', (store) => { store.put(s, finished(s.fp)); return store.put(s, KEY); });
  const keys = ((await run('readonly', (store) => store.getAllKeys())) ?? []).filter((k) => String(k).startsWith('done:'));
  if (keys.length <= KEEP_FINISHED) return;
  const ages: Array<{ k: IDBValidKey; at: number }> = [];
  for (const k of keys) ages.push({ k, at: ((await run<unknown>('readonly', (store) => store.get(k))) as SavedAnalysis | null)?.savedAt ?? 0 });
  for (const { k } of ages.sort((x, y) => y.at - x.at).slice(KEEP_FINISHED)) await run('readwrite', (store) => store.delete(k));
}
export async function loadLastAnalysis(fp: string): Promise<SavedAnalysis | null> {
  for (const k of [finished(fp), KEY]) { const s = await run<unknown>('readonly', (store) => store.get(k)); if (usableFor(s, fp)) return s; }
  return null;
}
