// A match is never lost: keeping it on the device and reading it back (lib/match/keep.ts, manualDraft.ts, repairDoc). Everything here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asKept, canon, drop, keep, keptAll, localKey, when, type Db, type Kept, type Places } from '@/lib/match/keep';
import { DRAFT_V, MANUAL_KEEP_ON, readDraft, stamp, type DraftPoint, type ManualDraft } from '@/lib/match/manualDraft';
import { decide, newDoc, repairDoc, scoreOf, withFound, type MatchDoc } from '@/lib/match/matchDoc';
import { allMatches, loadSpot, mirrorMatch, removeMatch, saveMatch, saveSpot } from '@/lib/match/matchStore';
import { findPoints } from '@/lib/match/findPoints';
import { applyFormattedPoint, defaultMatchFormat, emptyFormattedBoard } from '@/lib/tennis/matchFormat';
import { defaultStartingScore } from '@/lib/tennis/startingScore';

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
const database = () => { const rows = new Map<string, unknown>(); const db: Db = { put: async (r) => { rows.set(`${r.kind}:${r.id}`, structuredClone(r)); }, all: async () => [...rows.values()], del: async (k, id) => { rows.delete(`${k}:${id}`); } }; return { rows, db }; };
const full: Db = { put: async () => { throw new Error('QuotaExceededError'); }, all: async () => { throw new Error('closed'); }, del: async () => { throw new Error('closed'); } };
const fullLocal = () => ({ ...memory(), setItem: () => { throw new Error('QuotaExceededError'); } });
const rec = (id: string, savedAt: number, state: unknown = {}): Kept => ({ v: 1, kind: 'manual', id, savedAt, state });
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const point = (winner: 'player' | 'opponent'): DraftPoint => ({ winner, outcome: { kind: 'winner', stroke: 'Forehand' }, server: 'player', rallyLength: 4 as DraftPoint['rallyLength'], serveNumber: 1 });
const NONE = { pickWinner: null, cat: null, pendingReturnErrorStroke: false, pendingOutcome: null, errorCauseStep: 0, pendingErrorCause: {}, serveStepDone: false, rallyStepDone: false, rallyCustomOpen: false, rallyCustomValue: '', gameNoteOpen: false, gameNoteDraft: '' };
/** P P O P P = one game for the player, then 15-0 for the opponent. */
const draft = (more: Partial<ManualDraft> = {}): ManualDraft => {
  const points = (['player', 'player', 'opponent', 'player', 'player', 'opponent'] as const).map(point), format = defaultMatchFormat();
  return { phase: 'record', playerName: 'Ann', opponentName: 'Ben', matchDate: '2026-12-25', format, startingScore: defaultStartingScore(), origin: { server: 'player', gamesAtStart: 0 }, initialBoard: emptyFormattedBoard(), board: points.reduce((b, p) => applyFormattedPoint(b, p.winner, format), emptyFormattedBoard()), points, gameNotes: ['good start'], finishReason: 'in_progress', advancedServeStats: true, advancedErrorCounter: false, half: { ...NONE }, ...more };
};
const kept = (d: unknown, more: object = {}) => ({ v: DRAFT_V, draft: d, times: { startedAt: 1000, points: [1, 2, 3, 4, 5, 6] }, ...more });

test('the switch is off: the manual recorder is as before until it is turned on', () => { assert.equal(MANUAL_KEEP_ON, false); });

test('a match being recorded comes back exactly, half-entered point, notes and times included', () => {
  const d = draft({ half: { ...NONE, pickWinner: 'opponent', cat: 'ue', pendingOutcome: { kind: 'ue', stroke: 'Backhand' }, errorCauseStep: 2, pendingErrorCause: { depth: 'Deep' }, serveStepDone: true, pendingServeNumber: 2, gameNoteDraft: 'x' } });
  const r = readDraft(json(kept(d)))!;
  assert.equal(canon(r.draft), canon(d));
  assert.deepEqual([r.lost, r.times], [0, { startedAt: 1000, points: [1, 2, 3, 4, 5, 6] }]);
  assert.deepEqual([r.draft.board.games, r.draft.board.io], [[1, 0], 1]);
});

test('the score is counted from the points, not taken on trust', () => {
  const r = readDraft(json(kept({ ...draft(), board: { ...emptyFormattedBoard(), games: [5, 0] } })))!;
  assert.deepEqual(r.draft.board.games, [1, 0]);
});

test('a point that cannot be read: kept up to there, the rest reported, no score invented', () => {
  const d = json(draft({ phase: 'summary', finishReason: 'stopped_early', half: { ...NONE, pickWinner: 'player' } })) as unknown as { points: unknown[] };
  d.points[3] = { winner: 'nobody' };
  const r = readDraft(kept(d))!;
  assert.deepEqual([r.draft.points.length, r.lost, r.draft.phase, r.draft.finishReason, r.draft.half.pickWinner, r.times.points], [3, 3, 'record', 'in_progress', null, [1, 2, 3]]);
  assert.deepEqual([r.draft.board.games, r.draft.board.ip, r.draft.board.io], [[0, 0], 2, 1]);
});

test('everything is optional when reading; rubbish and newer versions are refused, never thrown at the page', () => {
  const r = readDraft({ draft: {} })!;
  assert.deepEqual([r.draft.playerName, r.draft.points, r.draft.board, r.draft.format, r.times.startedAt], ['Player', [], emptyFormattedBoard(), defaultMatchFormat(), 0]);
  assert.equal(readDraft({ draft: { points: json(draft().points), format: 'x', origin: 3, half: [], gameNotes: [1, 'a'] } })!.draft.board.games[0], 1);
  for (const x of [null, undefined, 3, 'x', [], {}, { draft: null }, kept(draft(), { v: DRAFT_V + 1 })]) assert.equal(readDraft(x), null);
});

test('times: a new point is stamped now, an undone point takes its time away', () => {
  let t = stamp({ startedAt: 5, points: [] }, 1, 10); t = stamp(t, 2, 20);
  assert.equal(stamp(t, 2, 30), t);
  assert.deepEqual([t.points, stamp(stamp(t, 1, 40), 2, 50).points], [[10, 20], [10, 50]]);
});

test('kept in two places: the newer copy counts, one full place loses nothing, both full is said', async () => {
  const local = memory(), { rows, db } = database(), p: Places = { local, db };
  const a = keep(rec('a', 1, 'old'), p);
  assert.equal(a.now, true); assert.equal(await a.kept, true);
  rows.set('manual:a', rec('a', 2, 'new')); // localStorage was full at the second save
  assert.deepEqual((await keptAll('manual', p)).map((r) => r.state), ['new']);
  assert.deepEqual([keep(rec('b', 3), { local: fullLocal(), db }).now, await keep(rec('b', 3), { local: fullLocal(), db }).kept], [false, true]);
  assert.equal(await keep(rec('c', 4), { local, db: full }).kept, true);
  assert.equal(await keep(rec('d', 5), { local: fullLocal(), db: full }).kept, false);
  assert.equal(await keep(rec('d', 5), { local: null, db: null }).kept, false);
  assert.deepEqual((await keptAll('manual', { local, db: full })).map((r) => r.id), ['c', 'a'], 'a dead database does not hide the rest');
});

test('a damaged entry hides nothing and stays until the user deletes it', async () => {
  const local = memory(), { rows, db } = database(), p = { local, db };
  await keep(rec('good', 1), p).kept;
  local.setItem(localKey('manual', 'cut'), '{"v":1,"kind":"manual","id":"cu'); rows.set('x', { nonsense: true }); rows.set('y', null);
  assert.deepEqual((await keptAll('manual', p)).map((r) => r.id), ['good']);
  assert.ok(local.getItem(localKey('manual', 'cut')));
  for (const x of [null, 1, {}, { id: 'a', kind: 'other', savedAt: 1 }, { id: 'a', kind: 'manual', savedAt: 'x' }]) assert.equal(asKept(x), null);
  await drop('manual', 'good', p);
  assert.deepEqual(await keptAll('manual', p), []);
});

test('the same content is the same text in any order (two tabs must not answer each other for ever)', () => {
  assert.equal(canon({ b: 1, a: { d: undefined, c: [2, { y: 1, x: 2 }] } }), canon({ a: { c: [2, { x: 2, y: 1 }] }, b: 1 }));
});

test('when: only the clock today, with the day before', () => {
  const now = new Date(2026, 11, 25, 18, 0).getTime();
  assert.equal(when(new Date(2026, 11, 25, 15, 20).getTime(), now), '15:20');
  assert.equal(when(new Date(2026, 11, 24, 15, 20).getTime(), now), '24 Dec, 15:20');
});

const doc = (): MatchDoc => { const hits = Array.from({ length: 5 }, (_, i) => [0, 1.3, 2.6, 3.9].map((d, k) => ({ t: 10 + 25 * i + d, p: 0.97, loud: k % 2 ? 25 : 34 }))).flat(); const d = withFound(newDoc('a.mov', 140), hits, findPoints(hits)); return decide(decide(d, d.points[0].id, 'A'), d.points[1].id, 'B'); };

test('match page: a saved match with holes is repaired, a wrong winner is open again, never guessed', () => {
  const d = doc();
  assert.deepEqual(repairDoc(json(d)), { doc: json(d), lost: 0 });
  const bad = json(d) as unknown as Record<string, unknown> & { points: Array<Record<string, unknown>> };
  delete bad.hits; delete bad.format; delete bad.names; delete bad.pictures; bad.points[1].winner = 'C'; bad.points[2].start = 'x'; delete bad.points[3].hits; delete bad.nextId;
  const r = repairDoc(bad)!;
  assert.deepEqual([r.lost, r.doc.points.length, r.doc.points[1].winner, r.doc.points[2].hits, r.doc.names.A, scoreOf(r.doc).now.points], [1, 4, null, [], 'Player 1', [1, 0]]);
  assert.ok(r.doc.nextId > Math.max(...r.doc.points.map((p) => p.id)));
  for (const x of [null, 1, {}, { v: 2, points: [] }, { v: 1 }]) assert.equal(repairDoc(x), null);
});

test('match page: saved in the database when localStorage is full; deleting removes both copies; the place in the video comes back', async () => {
  const local = memory(), { db } = database(), p = { local, db }, d = doc(), more = decide(d, d.points[2].id, 'A');
  saveMatch('k', d, local, 1); await mirrorMatch('k', d, 1, p);
  assert.equal(saveMatch('k', more, fullLocal(), 2), false);
  assert.equal(await mirrorMatch('k', more, 2, p), true);
  assert.deepEqual((await allMatches(p)).map((m) => [m.key, m.savedAt, scoreOf(m.doc).open]), [['k', 2, 2]]);
  saveSpot('k', { selected: 3, t: 61.5 }, local);
  assert.deepEqual(loadSpot('k', local), { selected: 3, t: 61.5 });
  await removeMatch('k', p);
  assert.deepEqual([await allMatches(p), loadSpot('k', local), local.m.size], [[], null, 0]);
});
