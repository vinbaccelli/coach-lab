/**
 * AI Analytics: keep the user's work when the same video is loaded again (a new page, a reload, or the same file opened a second time:
 * the blob address of a loaded file changes every time, so the in-memory state of lib/analytics/store.ts is dropped).
 *
 * What the user told the app (clicks on the ball, bounces, contacts, shots they added) and the court and net marks are saved in
 * the browser (localStorage) under a fingerprint of the video FILE, and put back when the same file is loaded again. Nothing
 * leaves the device. The analysis itself is not saved (it is large and can be run again); the user's clicks are what costs effort.
 */
import { sanitizeManual, EMPTY_MANUAL, type ManualBall } from '@/lib/analytics/manualBall';
import type { Mark } from '@/lib/analytics/calibration/camera';

const PREFIX = 'aa-user-v1:';
/** localStorage keeps this many videos' work; the oldest is dropped. */
const MAX_VIDEOS = 12;

export interface SavedWork { manual: ManualBall; court: { marks: Mark[]; slowFactor: number } | null; savedAt: number }
export interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; key?(i: number): string | null; readonly length?: number }

/** A short fingerprint of a video file: its size and type plus a hash of its first and last 64 KB. Same file = same fingerprint. */
export async function fingerprintBlob(blob: Blob): Promise<string> {
  const part = 64 * 1024;
  const head = await blob.slice(0, part).arrayBuffer();
  const tail = blob.size > part ? await blob.slice(Math.max(part, blob.size - part)).arrayBuffer() : new ArrayBuffer(0);
  const all = new Uint8Array(head.byteLength + tail.byteLength);
  all.set(new Uint8Array(head), 0); all.set(new Uint8Array(tail), head.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', all);
  const hex = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${blob.size}-${hex}`;
}

export function isEmptyManual(m: ManualBall): boolean {
  return !m.bounces.length && !m.none.length && !m.points.length && !m.absent.length && !m.contacts?.length && !m.shots?.length && !m.rejected?.length && !m.ignoreTracker && !m.strokes?.length;
}

function defaultStore(): KeyValueStore | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function loadWork(fp: string, store: KeyValueStore | null = defaultStore()): SavedWork | null {
  if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + fp);
    if (!raw) return null;
    const o = JSON.parse(raw) as { manual?: unknown; court?: { marks?: unknown; slowFactor?: unknown } | null; savedAt?: unknown };
    const manual = sanitizeManual(o.manual);
    const marks = Array.isArray(o.court?.marks) ? (o.court!.marks as Mark[]).filter((m) => m && typeof m.name === 'string' && m.image && Number.isFinite(m.image.x) && Number.isFinite(m.image.y)) : [];
    const slow = Number(o.court?.slowFactor);
    return { manual, court: marks.length || slow > 1 ? { marks, slowFactor: Number.isFinite(slow) && slow >= 1 ? slow : 1 } : null, savedAt: Number(o.savedAt) || 0 };
  } catch { return null; }
}

/** Save (or, when there is nothing to keep, remove) the work for this video. Never throws: storage can be full or blocked. */
export function saveWork(fp: string, work: { manual: ManualBall; court: { marks: Mark[]; slowFactor: number } }, store: KeyValueStore | null = defaultStore()): void {
  if (!store) return;
  try {
    const nothing = isEmptyManual(work.manual) && !work.court.marks.length && work.court.slowFactor === 1;
    if (nothing) { store.removeItem(PREFIX + fp); return; }
    store.setItem(PREFIX + fp, JSON.stringify({ manual: work.manual, court: work.court, savedAt: Date.now() }));
    prune(store);
  } catch { /* storage full or blocked: the work stays in memory */ }
}

function prune(store: KeyValueStore): void {
  if (!store.key || store.length === undefined) return;
  const entries: Array<{ k: string; at: number }> = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k || !k.startsWith(PREFIX)) continue;
    try { entries.push({ k, at: Number(JSON.parse(store.getItem(k) ?? '{}').savedAt) || 0 }); } catch { entries.push({ k, at: 0 }); }
  }
  entries.sort((a, b) => b.at - a.at).slice(MAX_VIDEOS).forEach((e) => store.removeItem(e.k));
}

export { EMPTY_MANUAL };

/**
 * Remove every video's saved work (2026-12-16: each video now starts clean; saved fixes coming back by themselves was confusing).
 * Never throws. Returns how many entries were removed.
 */
export function forgetAllWork(store: KeyValueStore | null = defaultStore()): number {
  if (!store || !store.key || store.length === undefined) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith(PREFIX)) keys.push(k); }
    keys.forEach((k) => store.removeItem(k));
    return keys.length;
  } catch { return 0; }
}
