/**
 * AI Analytics: which video frames the ball finder compares (plan item 3a).
 *
 * The ball finder marks pixels that changed from BOTH of two earlier frames (lib/analytics/ball/motionDetect.ts), so
 * the ball must move a few pixels between those frames. Measured on real clips:
 *  - a 60 fps container holding 20 fps pictures (every picture shown three times): the ball stands still for two
 *    frames and then jumps, and neighbouring frames differ by nothing at all;
 *  - true 60 fps and 30 fps slow-motion footage: the ball moves 0.3-4 px per frame, so neighbouring frames show almost
 *    no motion (ball found in 11 of 102 visible frames at a lag of 1 frame, 94 of 102 at a lag of 3).
 * So: frames that repeat the previous picture are skipped, and the finder compares frames about 0.05 s apart.
 */

/** Mean absolute difference (0-255) of two RGBA buffers, sampled every 16th pixel (cheap, enough for "same picture"). */
export function meanFrameDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const n = Math.min(a.length, b.length);
  let s = 0, c = 0;
  for (let i = 0; i + 2 < n; i += 64) { s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); c += 3; }
  return c ? s / c : 0;
}

/** Below this mean difference a frame is the previous picture shown again (measured: repeats < 0.3, real frames >= 0.6). */
export const DUPLICATE_FRAME_DIFF = 0.3;

/** Most frames kept back for the lag (memory: a portrait 640-wide frame is 2.9 MB). */
export const MAX_DETECTION_LAG = 6;

/** Frames between the compared pictures for `fps` pictures per second: about 0.05 s apart, 1 to 6 frames. */
export function detectionLag(fps: number): number {
  if (!(fps > 0) || !Number.isFinite(fps)) return 1;
  return Math.max(1, Math.min(MAX_DETECTION_LAG, Math.round(fps * 0.05)));
}

/**
 * Even spacing for pictures that really are evenly spaced. A 24 fps film shown at 60 Hz (3:2 repeats) or a 20 fps clip
 * shown three times each gives kept pictures whose media times alternate 2 and 3 container frames apart, though the
 * pictures themselves are one film frame apart. A ball moving 25 px per picture then looks 10 px off its path
 * (measured: that timing noise alone made the tracker drop the flight after a hit).
 *
 * Each picture's time is replaced by a straight-line fit of time against picture number over the 8 pictures either
 * side of it (a local fit: an odd extra picture or a real gap only disturbs its neighbourhood). A picture keeps its
 * real time when that fit is further than 0.6 of a picture interval away (a real gap, variable frame rate).
 */
export function evenFrameTimes(times: number[]): number[] {
  const n = times.length;
  if (n < 12) return times.slice();
  const W = 8;
  return times.map((t, i) => {
    const lo = Math.max(0, i - W), hi = Math.min(n - 1, i + W);
    const m = hi - lo + 1;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let k = lo; k <= hi; k++) { const x = k - lo; sx += x; sy += times[k]; sxx += x * x; sxy += x * times[k]; }
    const den = m * sxx - sx * sx;
    if (den <= 0) return t;
    const b = (m * sxy - sx * sy) / den;
    const a = (sy - b * sx) / m;
    if (!(b > 0)) return t;
    const fit = a + b * (i - lo);
    return Math.abs(t - fit) <= 0.6 * b ? fit : t;
  });
}
