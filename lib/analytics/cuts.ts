/**
 * AI Analytics: where the video cuts to another take (KNOWN_ISSUES 101).
 *
 * A clip edited from several takes jumps from one picture to a different one in a single frame. The user's clicks on both sides
 * of such a cut were joined into one flight and the follow carried on into the next take ("it connected to the past stroke").
 * Takes are often joined by a cross-fade, which changes each frame only a little, so the picture is compared with the one
 * `CUT_LAG_S` earlier: the mean absolute difference of a coarse grey thumbnail must exceed `CUT_MIN_DIFF` and be `CUT_RATIO`
 * times the take's median. A player running moves only part of the picture and stays below that.
 */

/** Pictures this far apart (video seconds) are compared: a cross-fade between takes changes each frame only a little (measured on
 *  the Sinner clip: at most 1.8 of 255 frame to frame, 0.34 typical), but half a second apart it stands out (14.3 vs 2.7). */
export const CUT_LAG_S = 0.5;
/** The half-second difference must exceed this (0-255) ... */
export const CUT_MIN_DIFF = 8;
/** ... and be this many times the median of the take so far. */
export const CUT_RATIO = 4;
/** Two cuts closer than this (video seconds) are one. */
export const CUT_MIN_GAP_S = 1;

const STEP = 8; // sample every 8th pixel in x and y

export class CutDetector {
  private hist: Array<{ t: number; g: Uint8Array }> = [];
  private recent: number[] = [];
  private lastCut = -Infinity;
  readonly cuts: number[] = [];

  /** Feed one analysed frame (RGBA, w×h) at video time t. Returns true when a new take starts here. */
  step(rgba: Uint8ClampedArray, w: number, h: number, t: number): boolean {
    const g = grey(rgba, w, h);
    this.hist.push({ t, g });
    // Keep frames back to CUT_LAG_S; the oldest one at least that far back is the reference.
    while (this.hist.length > 2 && t - this.hist[1].t >= CUT_LAG_S) this.hist.shift();
    const ref = this.hist[0];
    if (t - ref.t < CUT_LAG_S * 0.8 || ref.g.length !== g.length) return false;
    let sum = 0;
    for (let i = 0; i < g.length; i++) sum += Math.abs(g[i] - ref.g[i]);
    const d = sum / g.length;
    const med = this.recent.length >= 10 ? median(this.recent) : null;
    const isCut = med !== null && d >= CUT_MIN_DIFF && d >= CUT_RATIO * Math.max(0.5, med) && t - this.lastCut >= CUT_MIN_GAP_S;
    if (!isCut) {
      if (t - this.lastCut >= CUT_LAG_S) { this.recent.push(d); if (this.recent.length > 90) this.recent.shift(); }
      return false;
    }
    this.lastCut = t;
    this.cuts.push(t);
    // The new take starts afresh: its own differences are the new normal, and nothing before the cut is compared with it.
    this.recent = [];
    this.hist = [{ t, g }];
    return true;
  }
}

/** A coarse grey thumbnail: the mean of each STEP×STEP block (every 2nd pixel), so single-pixel noise and texture average out. */
function grey(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const gw = Math.ceil(w / STEP), gh = Math.ceil(h / STEP);
  const sum = new Uint32Array(gw * gh), cnt = new Uint32Array(gw * gh);
  for (let y = 0; y < h; y += 2) {
    const row = ((y / STEP) | 0) * gw;
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4, k = row + ((x / STEP) | 0);
      sum[k] += (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8; cnt[k]++;
    }
  }
  const out = new Uint8Array(gw * gh);
  for (let k = 0; k < out.length; k++) out[k] = cnt[k] ? Math.round(sum[k] / cnt[k]) : 0;
  return out;
}

function median(a: readonly number[]): number { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

/** The stretch of video (between cuts) that holds time t: [after the last cut at or before t, the next cut after t). */
export function takeBounds(cuts: readonly number[] | undefined, t: number): { lo: number; hi: number } {
  let lo = -Infinity, hi = Infinity;
  for (const c of cuts ?? []) { if (c <= t + 1e-6) lo = Math.max(lo, c); else hi = Math.min(hi, c); }
  return { lo, hi };
}
