/**
 * The manual match recorder's match while it is being recorded, in a form that can be kept and read back (lib/match/keep.ts). Pure.
 * Everything is optional when reading; what is missing gets the recorder's own default. The score is never taken on trust: it is counted again from
 * the points. Where a point cannot be read, the points before it are kept and the rest is reported, because a score past a missing point would be invented.
 */
import type { ErrorCause, FinishReason, ManualOutcome, RallyLength } from '@/lib/tennis/compileManualReport';
import type { Side } from '@/lib/tennis/gameScore';
import { applyFormattedPoint, defaultMatchFormat, emptyFormattedBoard, type FormattedBoard, type MatchFormatConfig } from '@/lib/tennis/matchFormat';
import type { PointSignificance } from '@/lib/tennis/pointSignificance';
import { serveOrigin, type ServeOrigin } from '@/lib/tennis/serving';
import { defaultStartingScore, seedBoardFromScore, type StartingScore } from '@/lib/tennis/startingScore';

/** Keep the manual recorder's match on the device (components/match/useManualKeep.tsx). OFF: to try it, /match-report?try=match */
export const MANUAL_KEEP_ON: boolean = false;
export const DRAFT_V = 1;
export interface DraftPoint { winner: Side; outcome: ManualOutcome; significance?: PointSignificance[]; server?: Side; rallyLength?: RallyLength; serveNumber?: 1 | 2 }
/** The point being entered: which question is on the screen, and the answers so far. */
export interface HalfPoint {
  pickWinner: Side | null; cat: string | null; pendingReturnErrorStroke: boolean; pendingOutcome: ManualOutcome | null; errorCauseStep: number; pendingErrorCause: ErrorCause;
  serveStepDone: boolean; pendingServeNumber?: 1 | 2; rallyStepDone: boolean; pendingRallyLength?: RallyLength; rallyCustomOpen: boolean; rallyCustomValue: string; gameNoteOpen: boolean; gameNoteDraft: string;
}
export interface ManualDraft {
  phase: 'record' | 'summary';
  playerName: string; opponentName: string; matchDate: string;
  format: MatchFormatConfig; startingScore: StartingScore; origin: ServeOrigin; initialBoard: FormattedBoard; board: FormattedBoard;
  points: DraftPoint[]; gameNotes: string[]; finishReason: FinishReason;
  advancedServeStats: boolean; advancedErrorCounter: boolean;
  half: HalfPoint;
}
export interface DraftTimes { /** Recording started. */ startedAt: number; /** When each point was entered; null = not known. */ points: Array<number | null> }

const NO_HALF: HalfPoint = { pickWinner: null, cat: null, pendingReturnErrorStroke: false, pendingOutcome: null, errorCauseStep: 0, pendingErrorCause: {}, serveStepDone: false, rallyStepDone: false, rallyCustomOpen: false, rallyCustomValue: '', gameNoteOpen: false, gameNoteDraft: '' };
type Any = Record<string, unknown>;
const obj = (x: unknown): Any | null => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Any) : null);
const text = (x: unknown, d = '') => (typeof x === 'string' ? x : d);
const side = (x: unknown): Side | null => (x === 'player' || x === 'opponent' ? x : null);
const pair = (x: unknown): x is [number, number] => Array.isArray(x) && x.length === 2 && x.every((n) => Number.isInteger(n) && n >= 0);
const outcome = (x: unknown): ManualOutcome | null => {
  const o = obj(x);
  return o && (o.kind === 'serve' ? typeof o.detail === 'string' : (o.kind === 'ue' || o.kind === 'forced' || o.kind === 'winner') && typeof o.stroke === 'string') ? (o as unknown as ManualOutcome) : null;
};
function board(x: unknown): FormattedBoard | null {
  const b = obj(x);
  return b && Array.isArray(b.sets) && b.sets.every(pair) && pair(b.games) && pair([b.ip, b.io]) && pair([b.tbIp, b.tbIo]) && ['regular', 'tiebreak', 'supertiebreak'].includes(b.phase as string) ? (b as unknown as FormattedBoard) : null;
}
/** Only fields of the right kind replace the defaults. */
const over = <T extends object>(base: T, x: unknown): T => { const o = obj(x), out = { ...base } as Any; if (o) for (const k of Object.keys(base)) if (typeof o[k] === typeof (base as Any)[k]) out[k] = o[k]; return out as T; };

export interface ReadDraft { draft: ManualDraft; times: DraftTimes; /** Points left out because one of them could not be read. */ lost: number }
/** Null: nothing in it can be used (or it was written by a newer version). Never throws. */
export function readDraft(x: unknown): ReadDraft | null {
  try {
    const s = obj(x), d = obj(s?.draft);
    if (!s || !d || (typeof s.v === 'number' && s.v > DRAFT_V)) return null;
    const raw = Array.isArray(d.points) ? d.points : [], points: DraftPoint[] = [];
    for (const q of raw) { const p = obj(q), w = side(p?.winner), o = outcome(p?.outcome); if (!p || !w || !o) break; points.push({ ...(p as unknown as DraftPoint), winner: w, outcome: o }); }
    const format = over(defaultMatchFormat(), d.format), startingScore = over(defaultStartingScore(), d.startingScore), seeded = seedBoardFromScore(startingScore, format);
    const initialBoard = board(d.initialBoard) ?? (seeded.ok ? seeded.board : emptyFormattedBoard());
    const o = obj(d.origin), origin = side(o?.server) && Number.isInteger(o!.gamesAtStart) ? serveOrigin(o!.server as Side, o!.gamesAtStart as number) : serveOrigin(startingScore.server, seeded.ok ? seeded.gamesAtStart : 0);
    const lost = raw.length - points.length, h = obj(d.half), half = over(NO_HALF, h);
    // Fields that are null or missing by default are not covered by `over`.
    half.pickWinner = side(h?.pickWinner); half.cat = typeof h?.cat === 'string' ? h.cat : null; half.pendingOutcome = outcome(h?.pendingOutcome); half.pendingErrorCause = (obj(h?.pendingErrorCause) ?? {}) as ErrorCause;
    if (h?.pendingServeNumber === 1 || h?.pendingServeNumber === 2) half.pendingServeNumber = h.pendingServeNumber;
    if (h?.pendingRallyLength !== undefined && h.pendingRallyLength !== null) half.pendingRallyLength = h.pendingRallyLength as RallyLength;
    const t = obj(s.times), at = Array.isArray(t?.points) ? t!.points : [], finish = text(d.finishReason);
    return {
      lost,
      draft: {
        phase: d.phase === 'summary' && !lost ? 'summary' : 'record',
        playerName: text(d.playerName) || 'Player', opponentName: text(d.opponentName) || 'Opponent', matchDate: text(d.matchDate) || new Date().toLocaleDateString('en-CA'),
        format, startingScore, origin, initialBoard, board: points.reduce((b, p) => applyFormattedPoint(b, p.winner, format), initialBoard),
        points, gameNotes: (Array.isArray(d.gameNotes) ? d.gameNotes : []).filter((n): n is string => typeof n === 'string'),
        finishReason: !lost && (finish === 'completed' || finish === 'stopped_early') ? finish : 'in_progress',
        advancedServeStats: d.advancedServeStats !== false, advancedErrorCounter: d.advancedErrorCounter !== false,
        // The questions of a half-entered point belong after the last point: not when points before it are missing.
        half: lost ? { ...NO_HALF } : half,
      },
      times: { startedAt: Number.isFinite(t?.startedAt) ? (t!.startedAt as number) : 0, points: points.map((_, i) => (Number.isFinite(at[i]) ? (at[i] as number) : null)) },
    };
  } catch { return null; }
}
/** The time of a new point is now; an undone point takes its time with it. */
export const stamp = (times: DraftTimes, n: number, now: number): DraftTimes => (n === times.points.length ? times : { ...times, points: n < times.points.length ? times.points.slice(0, n) : [...times.points, ...Array.from({ length: n - times.points.length }, () => now)] });
