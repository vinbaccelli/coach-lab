/**
 * Match page — undo that survives a reload. A step keeps only what a change took away (a whole document is over 100 kB, a step mostly under 1 kB),
 * so the last steps fit in the browser's storage beside the match. Pure.
 */
import type { MatchDoc, MatchPoint } from '@/lib/match/matchDoc';

export const UNDO_MAX = 40;
type Rest = Omit<MatchDoc, 'points' | 'pictures' | 'hits' | 'nextId'>;
export interface UndoStep {
  /** Points as they were; ids that did not exist yet. */
  points: MatchPoint[]; drop: number[];
  /** Pictures the change threw away or replaced, and ids it added. */
  pictures: MatchDoc['pictures']; unread: number[];
  /** Any other field that changed, as it was. `gone` = fields that were not there. */
  rest: Partial<Rest>; gone: Array<keyof Rest>;
  selected: number | null;
}

export function undoStep(before: MatchDoc, after: MatchDoc, selected: number | null): UndoStep {
  const now = new Map(after.points.map((p) => [p.id, p])), old = new Set(before.points.map((p) => p.id));
  const rest: Partial<Rest> = {}, gone: Array<keyof Rest> = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof MatchDoc>) {
    if (k === 'points' || k === 'pictures' || k === 'hits' || k === 'nextId' || before[k] === after[k]) continue;
    if (before[k] === undefined) gone.push(k); else Object.assign(rest, { [k]: before[k] });
  }
  return {
    points: before.points.filter((p) => now.get(p.id) !== p), drop: after.points.filter((p) => !old.has(p.id)).map((p) => p.id),
    pictures: Object.fromEntries(Object.entries(before.pictures).filter(([id, q]) => after.pictures[Number(id)] !== q)),
    unread: Object.keys(after.pictures).map(Number).filter((id) => !before.pictures[id]), rest, gone, selected,
  };
}
/** The step taken back. What was heard or read from the pictures since is no decision: it stays. */
export function applyUndo(d: MatchDoc, u: UndoStep): MatchDoc {
  const back = new Set(u.points.map((p) => p.id)), drop = new Set(u.drop), out: MatchDoc = { ...d, ...u.rest };
  for (const k of u.gone) delete (out as Partial<MatchDoc>)[k];
  out.points = [...d.points.filter((p) => !back.has(p.id) && !drop.has(p.id)), ...u.points].sort((a, b) => a.start - b.start);
  const edges = (p?: MatchPoint) => p && `${p.start},${p.end}`;
  // Pictures read for other edges of a point do not fit the old ones.
  const unread = new Set(u.unread ?? []);
  const kept = Object.entries(d.pictures).filter(([id]) => !unread.has(Number(id)) && !drop.has(Number(id)) && (!back.has(Number(id)) || edges(d.points.find((p) => p.id === Number(id))) === edges(u.points.find((p) => p.id === Number(id)))));
  out.pictures = { ...u.pictures, ...Object.fromEntries(kept) };
  return out;
}
