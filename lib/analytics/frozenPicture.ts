/**
 * AI Analytics — is the skeleton pass reading a frozen picture? (KNOWN_ISSUES 116)
 *
 * On an iPhone the page's video, stepped by seeking, can keep handing over the SAME picture while its time moves on. The skeleton
 * is then one pose for the whole clip. A real picture is never pixel-for-pixel the same as one from another moment (compression
 * alone changes it), so: the same small thumbnail at different times, again and again, means the picture is frozen. Pure.
 */
export interface PictureSample { t: number; grey: ArrayLike<number> }

/** So many samples in a row with the very same picture ... */
export const FROZEN_SAMPLES = 6;
/** ... spread over at least this much video time. */
export const FROZEN_SPAN_S = 0.3;

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export class FrozenPictureWatch {
  private ref: PictureSample | null = null;
  private n = 0;
  private lo = 0;
  private hi = 0;
  private last = NaN;
  /** Feed one sample; true once the picture is known to be frozen. */
  step(s: PictureSample): boolean {
    if (s.t === this.last) return false; // the video has not moved since the last look: says nothing
    this.last = s.t;
    if (!this.ref || !same(this.ref.grey, s.grey)) { this.ref = s; this.n = 1; this.lo = this.hi = s.t; return false; }
    this.n++; this.lo = Math.min(this.lo, s.t); this.hi = Math.max(this.hi, s.t);
    return this.n >= FROZEN_SAMPLES && this.hi - this.lo >= FROZEN_SPAN_S;
  }
}

/** A stored skeleton that never moves more than this share of its own size ... */
export const STILL_MOTION = 0.02;
/** ... over at least this many seconds is not a player: the pass read one picture. */
export const STILL_SPAN_S = 3;
export function trackIsStill(motion: number, spanS: number): boolean { return spanS >= STILL_SPAN_S && motion < STILL_MOTION; }
