/**
 * Match page — everything the user has decided about one video, and every change they can make to it. Pure: each change gives a new document,
 * so undo is keeping the old one. Only points with a winner the USER chose count for the score.
 */
import { chainsOf, cleanRally, type Found, type Hit, type LeftOut } from '@/lib/match/findPoints';
import { FORMATS, other, replay, startOf, type Format, type Played, type Score, type Side, type StartScore } from '@/lib/match/score';
import type { Mark } from '@/lib/analytics/calibration/camera';
import type { PointPictures } from '@/lib/match/pictures';

export interface MatchPoint {
  id: number; start: number; end: number;
  by: 'found' | 'user';
  hits: Hit[]; faults: number[];
  sure: number; doubts: string[];
  /** Chosen by the user; null = still open, and not counted. */
  winner: Side | null;
  /** The user's own count, when the heard one is wrong. */
  shots?: number;
}
export interface PutAside { start: number; end: number; hits: Hit[]; why: LeftOut['why'] | 'you removed it' }
export interface MatchDoc {
  v: 1;
  file: string; duration: number;
  names: { A: string; B: string };
  format: Format; formatId: string;
  /** Who serves the first point of the video. */
  first: Side;
  /** Who plays at the camera's end when the video starts; null = not said. */
  near: Side | null;
  startScore: StartScore;
  /** Who plays with the left hand (missing = right). */
  left?: { A?: boolean; B?: boolean };
  points: MatchPoint[]; aside: PutAside[];
  hits: Hit[];
  /** null = the sound was not read (yet). */
  heard: { pause: number | null; otherCourt: boolean } | null;
  marks: Mark[];
  pictures: Record<number, PointPictures>;
  nextId: number;
}

export const newDoc = (file: string, duration: number): MatchDoc => ({
  v: 1, file, duration, names: { A: 'Player 1', B: 'Player 2' }, format: FORMATS[0].format, formatId: FORMATS[0].id, first: 'A', near: null, startScore: {},
  points: [], aside: [], hits: [], heard: null, marks: [], pictures: {}, nextId: 1,
});
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/**
 * A saved match read back, whatever is missing in it: everything has a default, and a point that cannot be read is left out and told (`lost`).
 * A winner that is not one of the two is open again, never guessed. Null = not a match, or from a newer version.
 */
export function repairDoc(x: unknown): { doc: MatchDoc; lost: number } | null {
  const d = x as Partial<MatchDoc> | null;
  if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.points)) return null;
  const hitsOf = (h: unknown): Hit[] => (Array.isArray(h) ? h.filter((q): q is Hit => num(q?.t) && num(q?.p) && num(q?.loud)) : []);
  const base = newDoc(typeof d.file === 'string' ? d.file : '', num(d.duration) ? d.duration : 0), points: MatchPoint[] = [], ids = new Set<number>();
  for (const p of d.points as Array<Partial<MatchPoint> | null>) {
    if (!p || !num(p.id) || ids.has(p.id) || !num(p.start) || !num(p.end)) continue;
    ids.add(p.id);
    points.push({ ...p, id: p.id, start: p.start, end: p.end, by: p.by === 'found' ? 'found' : 'user', hits: hitsOf(p.hits), faults: Array.isArray(p.faults) ? p.faults.filter(num) : [], sure: num(p.sure) ? p.sure : 1, doubts: Array.isArray(p.doubts) ? p.doubts : [], winner: p.winner === 'A' || p.winner === 'B' ? p.winner : null });
  }
  const f = d.format, side = (s: unknown): s is Side => s === 'A' || s === 'B';
  const doc: MatchDoc = {
    ...base, ...d, file: base.file, duration: base.duration,
    names: { A: typeof d.names?.A === 'string' ? d.names.A : base.names.A, B: typeof d.names?.B === 'string' ? d.names.B : base.names.B },
    ...(f && num(f.sets) && num(f.games) && num(f.tiebreakTo) && num(f.lastTo) ? { format: f, formatId: d.formatId ?? base.formatId } : { format: base.format, formatId: base.formatId }),
    first: side(d.first) ? d.first : 'A', near: side(d.near) ? d.near : null, startScore: d.startScore && typeof d.startScore === 'object' ? d.startScore : {},
    points: byTime(points), aside: Array.isArray(d.aside) ? d.aside.filter((a) => a && num(a.start) && num(a.end)).map((a) => ({ ...a, hits: hitsOf(a.hits) })) : [], hits: hitsOf(d.hits),
    heard: d.heard && typeof d.heard === 'object' ? d.heard : null, marks: Array.isArray(d.marks) ? d.marks : [],
    pictures: d.pictures && typeof d.pictures === 'object' ? Object.fromEntries(Object.entries(d.pictures).filter(([, q]) => Array.isArray(q?.strokes))) : {},
    nextId: Math.max(num(d.nextId) ? d.nextId : 1, 1 + Math.max(0, ...ids)),
  };
  return { doc, lost: d.points.length - points.length };
}
/** Shortest point (s). */
const MIN_S = 0.3;
const byTime = <T extends { start: number }>(a: readonly T[]) => [...a].sort((p, q) => p.start - q.start);
const tidy = (h: Hit): Hit => ({ t: Math.round(h.t * 1000) / 1000, p: Math.round(h.p * 100) / 100, loud: Math.round(h.loud * 10) / 10 });

export function withFound(d: MatchDoc, all: readonly Hit[], f: Found): MatchDoc {
  let id = d.nextId;
  // Points the user already made stay; proposals under them are dropped.
  const mine = d.points.filter((p) => p.by === 'user' || p.winner), over = (s: number, e: number) => (p: { start: number; end: number }) => p.start < e + 0.5 && p.end > s - 0.5;
  // What the user said is no point does not come back as a proposal.
  const no = d.aside.filter((p) => p.why === 'you removed it'), free = (s: number, e: number) => ![...mine, ...no].some(over(s, e));
  const found = f.points.filter((p) => free(p.start, p.end)).map((p): MatchPoint => ({ id: id++, start: p.start, end: p.end, by: 'found', hits: p.hits.map(tidy), faults: p.faults, sure: p.sure, doubts: p.doubts, winner: null }));
  return { ...d, points: byTime([...mine, ...found]), aside: byTime([...no, ...f.left.filter((l) => free(l.start, l.end)).map((l) => ({ ...l, hits: l.hits.map(tidy) }))]), hits: all.map(tidy), heard: { pause: f.pause, otherCourt: f.otherCourt }, nextId: id };
}

/** The rally and the faults inside a stretch of the video. */
export function readStretch(hits: readonly Hit[], start: number, end: number): Pick<MatchPoint, 'hits' | 'faults'> {
  const chains = chainsOf(hits.filter((h) => h.t >= start - 0.3 && h.t <= end + 0.3));
  const last = chains.pop();
  return { hits: last ? cleanRally(last.hits) : [], faults: chains.filter((c) => c.hits.length <= 2).slice(-1).map((c) => c.start) };
}
const change = (d: MatchDoc, id: number, f: (p: MatchPoint) => MatchPoint): MatchDoc => ({ ...d, points: byTime(d.points.map((p) => (p.id === id ? f(p) : p))) });
/** New edges: what is heard inside is read again; the pictures no longer fit. */
function edges(d: MatchDoc, id: number, start: number, end: number): MatchDoc {
  const pictures = { ...d.pictures }; delete pictures[id];
  return { ...change(d, id, (p) => ({ ...p, start, end, by: 'user' as const, ...readStretch(d.hits, start, end), sure: 1, doubts: [], shots: undefined })), pictures };
}
const point = (d: MatchDoc, id: number) => d.points.find((p) => p.id === id);
const after = (d: MatchDoc, id: number) => d.points[d.points.findIndex((p) => p.id === id) + 1];

export function setStart(d: MatchDoc, id: number, t: number): MatchDoc { const p = point(d, id); return p ? edges(d, id, t, Math.max(p.end, t + MIN_S)) : d; }
export function setEnd(d: MatchDoc, id: number, t: number): MatchDoc { const p = point(d, id); return p ? edges(d, id, Math.min(p.start, Math.max(0, t - MIN_S)), t) : d; }
/** This point and the next one are one. The winner chosen for the later one stays. */
export function joinNext(d: MatchDoc, id: number): MatchDoc {
  const p = point(d, id), q = after(d, id);
  if (!p || !q) return d;
  const pictures = { ...d.pictures }; delete pictures[q.id];
  return edges({ ...d, pictures, points: d.points.filter((x) => x !== q).map((x) => (x === p ? { ...p, winner: q.winner ?? p.winner } : x)) }, id, p.start, Math.max(p.end, q.end));
}
/** Two points: one up to t, one from t. Both are open again. */
export function split(d: MatchDoc, id: number, t: number): MatchDoc {
  const p = point(d, id);
  if (!p || t <= p.start + MIN_S || t >= p.end - MIN_S) return d;
  const heard = d.hits.filter((h) => h.t >= p.start - 0.3 && h.t <= p.end + 0.3), a = heard.filter((h) => h.t < t).pop(), b = heard.find((h) => h.t >= t);
  const second: MatchPoint = { ...p, id: d.nextId, start: b?.t ?? t, by: 'user', winner: null };
  const cut = edges({ ...d, nextId: d.nextId + 1, points: byTime([...d.points.map((x) => (x === p ? { ...p, winner: null } : x)), second]) }, id, p.start, a && a.t > p.start + MIN_S ? a.t : t);
  return edges(cut, second.id, second.start, p.end);
}
/** Not a point: put aside, to be taken back from the strip. */
export function remove(d: MatchDoc, id: number): MatchDoc {
  const p = point(d, id);
  if (!p) return d;
  const pictures = { ...d.pictures }; delete pictures[id];
  return { ...d, pictures, points: d.points.filter((x) => x !== p), aside: byTime([...d.aside, { start: p.start, end: p.end, hits: p.hits, why: 'you removed it' }]) };
}
/** Everything not decided before this moment is no point: the match starts here. */
export function matchStartsAt(d: MatchDoc, t: number): MatchDoc { return d.points.filter((p) => p.end < t && !p.winner).reduce((x, p) => remove(x, p.id), d); }
export function takeBack(d: MatchDoc, i: number): { doc: MatchDoc; id: number } {
  const l = d.aside[i], id = d.nextId;
  if (!l) return { doc: d, id: -1 };
  const p: MatchPoint = { id, start: l.start, end: Math.max(l.end, l.start + MIN_S), by: 'user', ...readStretch(d.hits, l.start, l.end), sure: 1, doubts: [], winner: null };
  return { doc: { ...d, nextId: id + 1, aside: d.aside.filter((_, k) => k !== i), points: byTime([...d.points, p]) }, id };
}
/** A new point at t: up to the last hit of the rally going on there, else 5 s; never over the next point. */
export function add(d: MatchDoc, t: number): { doc: MatchDoc; id: number } {
  const id = d.nextId, next = d.points.find((p) => p.start > t), rally = chainsOf(d.hits).find((c) => c.end > t + 0.5 && c.start < t + 3);
  const end = Math.max(t + MIN_S, Math.min(rally?.end ?? t + 5, next ? next.start - 0.1 : Infinity, d.duration || Infinity));
  const p: MatchPoint = { id, start: t, end, by: 'user', ...readStretch(d.hits, t, end), sure: 1, doubts: [], winner: null };
  return { doc: { ...d, nextId: id + 1, points: byTime([...d.points, p]) }, id };
}
export const decide = (d: MatchDoc, id: number, winner: Side | null): MatchDoc => change(d, id, (p) => ({ ...p, winner }));
export const setShots = (d: MatchDoc, id: number, shots: number): MatchDoc => change(d, id, (p) => ({ ...p, shots: Math.max(1, Math.round(shots)) }));
export const shotsOf = (p: Pick<MatchPoint, 'shots' | 'hits'>): number | null => p.shots ?? (p.hits.length || null);

export interface Scored {
  now: Score;
  /** Per confirmed point. */
  played: Map<number, Played>;
  /** The score when any point (also an open one) begins, from the confirmed points before it. */
  before: Map<number, Score>;
  /** Open points that lie before the last confirmed one: the score is not right until they are decided. */
  gaps: number;
  open: number;
}
export function scoreOf(d: MatchDoc): Scored {
  const done = d.points.filter((p) => p.winner), r = replay(d.format, d.first, done.map((p) => p.winner!), d.startScore);
  const played = new Map(done.map((p, i) => [p.id, r.points[i]]));
  const before = new Map<number, Score>();
  let s = startOf(d.format, d.first, d.startScore), gaps = 0;
  const lastDone = done[done.length - 1];
  for (const p of d.points) { before.set(p.id, s); const q = played.get(p.id); if (q) s = q.after; else if (lastDone && p.start < lastDone.start) gaps++; }
  return { now: r.now, played, before, gaps, open: d.points.length - done.length };
}
/** Who plays at the camera's end during a point that begins with this score. */
export const nearNow = (d: Pick<MatchDoc, 'near'>, s: Score | undefined): Side | null => (!d.near || !s ? null : s.endChanges % 2 === 0 ? d.near : other(d.near));

/**
 * Long breaks against the score: players sit down after odd games, so a break of more than a minute where the score says "in the middle of a
 * game" means a point is missing or too many before it. A hint only (injuries, balls lost, a phone call also make long breaks).
 */
export function oddBreaks(d: MatchDoc, s: Scored, from = 60): number[] {
  const out: number[] = [];
  d.points.forEach((p, i) => {
    const q = d.points[i - 1], w = q && s.played.get(q.id);
    if (w && !w.late && !w.after.winner && p.start - q.end > from && !w.wonGame && !(w.after.tiebreak && w.changeEnds)) out.push(p.id);
  });
  return out;
}
