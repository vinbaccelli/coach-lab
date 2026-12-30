/**
 * AI Track's exact-frame seek: when to stop waiting for the picture (KNOWN_ISSUES 122).
 * A slow device or a video with few key frames can need well over 300 ms to show the asked picture. Detecting before that finds
 * nobody, and the sample was lost: a gap in the skeleton.
 */
/** The picture is normally painted within this (ms); a browser that never reports it stops waiting here. */
export const SEEK_PAINT_MS = 300;
/** Still seeking after this (ms): give up on this sample. */
export const SEEK_MAX_MS = 3000;
/** How often to look again while the video is still seeking (ms). */
export const SEEK_POLL_MS = 50;

/** After this many samples in a row that were given up, the video is not going to answer: only the usual time for the rest. */
export const SEEK_GIVE_UPS = 3;

/** Is there nothing left to wait for? The video has a picture for the asked time, or it takes too long. `givenUp` = samples given up in a row before this one. */
export function seekWaitOver(video: { seeking: boolean; readyState: number }, waitedMs: number, givenUp = 0): boolean {
  if (waitedMs < SEEK_PAINT_MS) return false;
  return waitedMs >= SEEK_MAX_MS || givenUp >= SEEK_GIVE_UPS || (!video.seeking && video.readyState >= 2);
}
