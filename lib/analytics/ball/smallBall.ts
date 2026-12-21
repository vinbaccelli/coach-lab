/**
 * AI Analytics: a finder for a SMALL, PALE ball far away (2026-12-20, KNOWN_ISSUES 110).
 *
 * Measured on IMG_6664 (wide stadium shot, 1280x720): at the far baseline the ball is 3-4 px wide and washed out by distance,
 * motion blur and the camera's compression (e.g. RGB 196,208,149 / 202,198,163), so the colour finder (colorBlob.ts, built for a
 * bright saturated ball) rejects it, and at the 640-wide detection picture it is below every finder's minimum size. The finders
 * offered the ball in 2 of 16 hand-marked far-court frames (3 of 16 even at 1280 wide).
 *
 * This finder works on the FULL-resolution picture (up to MAX_W wide) and keeps only pixels that are BOTH pale yellow (red and
 * green high, blue clearly lower: not a white line, not the blue court) AND changed since a picture about 0.05 s earlier (so the
 * yellow balls lying on the court and the sponsor boards stay out). Blobs of 1-40 px, roughly round. Own design.
 */
export interface SmallCandidate { x: number; y: number; score: number; area: number }

/** Widest picture this finder looks at (px). */
export const SMALL_MAX_W = 1280;
/** At most this many candidates per picture. */
export const MAX_SMALL = 40;

/** Pale tennis-ball yellow: bright red and green, blue clearly below green (white lines have blue ~ green). */
export function isPaleBall(r: number, g: number, b: number): boolean {
  return g >= 140 && r >= 0.78 * g && r <= 1.12 * g && b <= 0.88 * g && (r + g) / 2 - b >= 22;
}

export class SmallBallFinder {
  constructor(private readonly w: number, private readonly h: number) {}

  /** `cur` and `prev` (a picture about 0.05 s earlier): RGBA at w x h. Candidates in these pixels. */
  step(cur: Uint8ClampedArray, prev: Uint8ClampedArray | null): { candidates: SmallCandidate[] } {
    if (!prev) return { candidates: [] };
    const { w, h } = this;
    const n = w * h;
    const mask = new Uint8Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const r = cur[i], g = cur[i + 1], b = cur[i + 2];
      if (!isPaleBall(r, g, b)) continue;
      const d = Math.abs(r - prev[i]) + Math.abs(g - prev[i + 1]) + Math.abs(b - prev[i + 2]);
      if (d >= 45) mask[p] = 1;
    }
    const seen = new Uint8Array(n);
    const queue = new Int32Array(64);
    const out: SmallCandidate[] = [];
    for (let start = 0; start < n; start++) {
      if (!mask[start] || seen[start]) continue;
      let head = 0, tail = 0, area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, big = false;
      queue[tail++] = start; seen[start] = 1;
      while (head < tail) {
        const p = queue[head++];
        const x = p % w, y = (p / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (const q of nb) {
          if (q < 0 || !mask[q] || seen[q]) continue;
          seen[q] = 1;
          if (tail < queue.length) queue[tail++] = q; else big = true;
        }
      }
      if (big || area > 40) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.max(bw, bh) > 4 * Math.min(bw, bh) + 1) continue;
      // A far ball is 2-16 px: those score highest (bigger moving pale blobs are mostly the near player's clothes).
      out.push({ x: sx / area, y: sy / area, area, score: area >= 2 && area <= 16 ? 0.6 : 0.3 });
    }
    return { candidates: out.sort((p, q) => q.score - p.score).slice(0, MAX_SMALL) };
  }
}
