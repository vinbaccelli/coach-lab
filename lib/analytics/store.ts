'use client';

/**
 * AI Analytics — per-tab state, kept OUT of React so it survives the panel closing and reopening (the
 * toolbar unmounts a screen's panel when the coach leaves it). One analysis per video file; loading another
 * video forgets it. Separate from every Metrics / AI Track store.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { DEFAULT_AI_OVERLAY, type AiOverlayOptions } from '@/lib/analytics/overlay';

export interface AiAnalyticsState {
  src: string | null;
  section: { start: number | null; end: number | null };
  result: AnalyticsResult | null;
  options: AiOverlayOptions;
}

let state: AiAnalyticsState = { src: null, section: { start: null, end: null }, result: null, options: DEFAULT_AI_OVERLAY };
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
  state = { src, section: { start: null, end: null }, result: null, options: state.options };
  listeners.forEach((l) => l());
}
