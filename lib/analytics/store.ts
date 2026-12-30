'use client';

/**
 * AI Analytics — per-tab state, kept OUT of React so it survives the panel closing and reopening (the
 * toolbar unmounts a screen's panel when the coach leaves it). One analysis per video file; loading another
 * video forgets it. Separate from every Metrics / AI Track store.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { DEFAULT_AI_OVERLAY, type AiOverlayOptions } from '@/lib/analytics/overlay';
import type { Mark } from '@/lib/analytics/calibration/camera';
import { EMPTY_MANUAL, type ManualBall } from '@/lib/analytics/manualBall';
import type { PlayersResult } from '@/lib/analytics/players/readPlayers';

/**
 * The court and net marks and the slow-motion factor belong to the CAMERA, not to one clip: they are kept when another clip
 * is loaded (several clips from the same tripod position), and cleared by the coach. Marks are in video pixels.
 */
export interface CourtState {
  marks: Mark[];
  /** Filmed in slow motion: how many times slower than real life (1 = normal). */
  slowFactor: number;
}

export interface AiAnalyticsState {
  src: string | null;
  court: CourtState;
  section: { start: number | null; end: number | null };
  result: AnalyticsResult | null;
  options: AiOverlayOptions;
  /** What the user told the app about the ball (taps on bounces): kept for this video, wins over the tracker. */
  manual: ManualBall;
  /** The other player (?try=players): their skeleton and strokes, only valid for the `result` it was read from. Never mixed into `result`. */
  players?: PlayersResult | null;
  /** Moments at which the user said the players had changed ends. */
  ends?: number[];
}

let state: AiAnalyticsState = { src: null, court: { marks: [], slowFactor: 1 }, section: { start: null, end: null }, result: null, options: DEFAULT_AI_OVERLAY, manual: EMPTY_MANUAL };
const listeners = new Set<() => void>();

export function getAiAnalytics(): AiAnalyticsState { return state; }

export function subscribeAiAnalytics(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function setAiAnalytics(patch: Partial<AiAnalyticsState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** A different video: drop everything that belonged to the previous one. */
export function bindAiAnalyticsVideo(src: string | null): void {
  if (state.src === src) return;
  state = { src, court: state.court, section: { start: null, end: null }, result: null, options: state.options, manual: EMPTY_MANUAL };
  listeners.forEach((l) => l());
}

/**
 * The toolbar's big Undo button only knows drawings. While AI Analytics' Fix the ball / Contact and bounce controls are open they
 * register their own undo here, and the toolbar Undo runs it first (it returns true when it undid something), so there is one
 * Undo to find, not two.
 */
let aiUndo: (() => boolean) | null = null;
export function registerAiUndo(fn: (() => boolean) | null): void { aiUndo = fn; }
export function runAiUndo(): boolean { return aiUndo ? aiUndo() : false; }
