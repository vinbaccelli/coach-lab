/**
 * Auto swing path — where the racket head positions come from.
 *
 * The app side (range, path building, drawing, progress, cancel) only knows this interface. The detector (our own model) is
 * plugged in at ONE place: loadRacketHeadSource() below.
 */
import type { TimeRange } from '@/lib/swingPath/range';

/**
 * One entry per picture looked at, any order.
 *  t      video seconds: the time of the picture (the same clock as `video.currentTime`)
 *  x, y   the racket head's centre in video pixels (0..videoWidth, 0..videoHeight, as the picture is shown, rotation applied)
 *  score  0..1. A picture where the head was not seen may be left out, or given with score 0 (x, y are then ignored).
 */
export interface RacketHeadPoint { t: number; x: number; y: number; score: number }
export type RacketHeadTrack = RacketHeadPoint[];

export interface RacketHeadSource {
  /**
   * Look at every picture of `range` (video seconds, both ends included).
   *  signal      stop soon after it aborts, free everything, and reject with an AbortError
   *  onProgress  0..1
   * Rejects with an Error on a real failure. "Nothing seen" is not a failure: resolve with what there is, even [].
   * It must not touch the page's own video: read the file with its own element or decoder.
   */
  track(range: TimeRange, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<RacketHeadTrack>;
}

/** The video to read: its URL (blob: for an upload) and its size in pixels. */
export interface RacketHeadVideo { src: string; width: number; height: number }

/**
 * THE PLUG. Return the detector for this video, or null when there is none (the coach is then told so).
 * To plug the model in: replace the last line with its own dynamic import, and turn ENABLE_AUTO_SWING_PATH on.
 */
export async function loadRacketHeadSource(video: RacketHeadVideo): Promise<RacketHeadSource | null> {
  // Development only: a made-up racket head that matches the made-up clip of scripts/swing-path/make-clip.ts.
  if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_AUTO_SWING_PATH === 'demo') {
    const { demoRacketHeadSource } = await import('@/lib/swingPath/fakeSource');
    return demoRacketHeadSource(video);
  }
  return null;
}
