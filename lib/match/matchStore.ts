/**
 * Match page — the work kept in this browser after every tap (localStorage), under the fingerprint of the video file (lib/analytics/persist.ts).
 * The video itself is not kept: after a reload the same file is opened again and everything is back. Nothing leaves the device.
 */
import type { KeyValueStore } from '@/lib/analytics/persist';
import { repairDoc, type MatchDoc } from '@/lib/match/matchDoc';
import { browserPlaces, drop, keep, keptAll, type Places } from '@/lib/match/keep';
import { UNDO_MAX, type UndoStep } from '@/lib/match/undo';

const PREFIX = 'am-match-v1:', UNDO = 'am-match-undo-v1:', SPOT = 'am-match-spot-v1:';
interface Saved { savedAt: number; doc: MatchDoc }
export interface SavedMatch { key: string; savedAt: number; doc: MatchDoc; /** Points that could not be read. */ lost?: number }
const browser = (): KeyValueStore | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };

function parse(raw: string | null): Saved | null {
  if (!raw) return null;
  try { const s = JSON.parse(raw) as Saved, r = repairDoc(s?.doc); return r ? { ...s, savedAt: Number.isFinite(s.savedAt) ? s.savedAt : 0, doc: r.doc } : null; } catch { return null; }
}
export function loadMatch(key: string, store = browser()): MatchDoc | null { try { return parse(store?.getItem(PREFIX + key) ?? null)?.doc ?? null; } catch { return null; } }
/** False = it could not be kept (storage full or switched off): the page must say so. */
export function saveMatch(key: string, doc: MatchDoc, store = browser(), now = Date.now()): boolean {
  try { if (!store) return false; store.setItem(PREFIX + key, JSON.stringify({ savedAt: now, doc } satisfies Saved)); return true; } catch { return false; }
}
/** When it was last saved, by whichever tab. */
export function savedAt(key: string, store = browser()): number { try { return parse(store?.getItem(PREFIX + key) ?? null)?.savedAt ?? 0; } catch { return 0; } }
/** The last undo steps, beside the match. Losing them loses no work, so a failure is not reported. */
export function saveUndo(key: string, steps: readonly UndoStep[], store = browser()): void { try { store?.setItem(UNDO + key, JSON.stringify(steps.slice(-UNDO_MAX))); } catch { try { store?.removeItem(UNDO + key); } catch { /* storage switched off */ } } }
export function loadUndo(key: string, store = browser()): UndoStep[] { try { const u = JSON.parse(store?.getItem(UNDO + key) ?? '[]') as UndoStep[]; return Array.isArray(u) && u.every((s) => Array.isArray(s?.points) && Array.isArray(s.drop) && Array.isArray(s.gone)) ? u : []; } catch { return []; } }
/**
 * The second copy, in the browser's database (lib/match/keep.ts): much more room than localStorage, so a full localStorage loses nothing.
 * True = kept there.
 */
export const mirrorMatch = (key: string, doc: MatchDoc, savedAt: number, p: Places = browserPlaces()): Promise<boolean> => keep({ v: 1, kind: 'match', id: key, savedAt, state: doc }, p, false).kept;
/** All saved matches from both places, of two copies the newer. */
export async function allMatches(p: Places = browserPlaces()): Promise<SavedMatch[]> {
  const best = new Map(savedMatches(p.local).map((m) => [m.key, m]));
  for (const k of await keptAll('match', p)) { const r = repairDoc(k.state), had = best.get(k.id); if (r && (!had || k.savedAt > had.savedAt)) best.set(k.id, { key: k.id, savedAt: k.savedAt, doc: r.doc, lost: r.lost }); }
  return [...best.values()].sort((a, b) => b.savedAt - a.savedAt);
}
export async function removeMatch(key: string, p: Places = browserPlaces()): Promise<void> { forgetMatch(key, p.local); await drop('match', key, p); }

/** Where the user was: the chosen point and the moment of the video. Only a convenience: never needed to read the match. */
export interface Spot { selected: number | null; t: number }
export function saveSpot(key: string, s: Spot, store = browser()): void { try { store?.setItem(SPOT + key, JSON.stringify(s)); } catch { /* not needed */ } }
export function loadSpot(key: string, store = browser()): Spot | null { try { const s = JSON.parse(store?.getItem(SPOT + key) ?? 'null') as Spot | null; return s && Number.isFinite(s.t) ? { t: s.t, selected: Number.isFinite(s.selected) ? s.selected : null } : null; } catch { return null; } }
export const storageKeyOf = (key: string): string => PREFIX + key;

/** A match as a file, for a browser that keeps nothing (private window) or clears its storage (Safari after a week without a visit). */
export const toFile = (key: string, doc: MatchDoc): string => JSON.stringify({ savedAt: Date.now(), key, doc });
export function fromFile(text: string): { key: string; doc: MatchDoc } | null { const s = parse(text) as (Saved & { key?: unknown }) | null; return s && typeof s.key === 'string' && s.key ? { key: s.key, doc: s.doc } : null; }
export function forgetMatch(key: string, store = browser()): void { try { store?.removeItem(PREFIX + key); store?.removeItem(UNDO + key); store?.removeItem(SPOT + key); } catch { /* nothing to do */ } }
export function savedMatches(store = browser()): SavedMatch[] {
  const out: SavedMatch[] = [];
  try {
    for (let i = 0; i < (store?.length ?? 0); i++) { const k = store!.key?.(i); if (!k?.startsWith(PREFIX)) continue; const s = parse(store!.getItem(k)); if (s) out.push({ key: k.slice(PREFIX.length), ...s }); }
  } catch { /* storage switched off */ }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}
