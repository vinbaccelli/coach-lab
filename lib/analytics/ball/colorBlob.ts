/**
 * AI Analytics: a finder for a yellow-green tennis ball by COLOUR alone (2026-12-17, KNOWN_ISSUES 105).
 *
 * The two motion finders (lib/analytics/ball/motionDetect.ts) need the ball to move between nearby frames, and the bright finder
 * needs it white. On a clip filmed from behind with the ball small against the court (IMG_3904: blue court, optic-yellow ball
 * 5-8 px wide) the motion finders offered the ball in only 56% of the frames the ball was visible. Its colour is the one thing
 * that never changes, so this finder looks for it directly. Per frame:
 *  1. pixels of ball colour (hue yellow-green, clearly saturated, not dark) are grouped into blobs;
 *  2. a blob must be ball-sized and roughly round;
 *  3. static yellow things (signs, logos, balls lying on the court) are dropped: a blob that stays at the same place for many
 *     frames is not the ball in flight.
 * The candidates go to the same tracker as the others; the tracker's flight fit decides which of them is the ball.
 */
export interface ColorCandidate { x: number; y: number; score: number; area: number }

export interface ColorOptions {
  minAreaShare?: number;
  maxAreaShare?: number;
  maxElongation?: number;
  persistFrames?: number;
  samePlaceShare?: number;
  maxCandidates?: number;
}

const D = { minAreaShare: 0.000007, maxAreaShare: 0.0004, maxElongation: 3.5, persistFrames: 12, samePlaceShare: 0.008, maxCandidates: 8 };

interface Anchor { x: number; y: number; age: number; last: number }

/** Is this pixel the yellow-green of a tennis ball? (G is the strongest channel, R clearly above B, B well below G.) */
export function isBallColour(r: number, g: number, b: number): boolean {
  return g >= 110 && r >= 70 && g >= r && b < 0.62 * g && r > 0.5 * g && g - b >= 45;
}

export class ColorBallFinder {
  private anchors: Anchor[] = [];
  private frame = 0;
  private readonly o: typeof D;
  constructor(private readonly w: number, private readonly h: number, options: ColorOptions = {}) { this.o = { ...D, ...options }; }

  step(cur: Uint8ClampedArray): { candidates: ColorCandidate[] } {
    const { w, h, o } = this;
    this.frame++;
    const n = w * h;
    const mask = new Uint8Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) if (isBallColour(cur[i], cur[i + 1], cur[i + 2])) mask[p] = 1;
    const minArea = Math.max(3, o.minAreaShare * w * w), maxArea = Math.max(minArea + 1, o.maxAreaShare * w * w);
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const blobs: ColorCandidate[] = [];
    for (let start = 0; start < n; start++) {
      if (!mask[start] || seen[start]) continue;
      let head = 0, tail = 0;
      queue[tail++] = start; seen[start] = 1;
      let area = 0, sx = 0, sy = 0, sg = 0, sb = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, tooBig = false;
      while (head < tail) {
        const p = queue[head++];
        const x = p % w, y = (p / w) | 0;
        area++; if (area > maxArea) tooBig = true;
        sx += x; sy += y; sg += cur[p * 4 + 1]; sb += cur[p * 4 + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0) { const q = p - 1; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (x < w - 1) { const q = p + 1; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (y > 0) { const q = p - w; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (y < h - 1) { const q = p + w; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
      }
      if (tooBig || area < minArea) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.max(bw, bh) / Math.min(bw, bh) > o.maxElongation) continue;
      if (area / (bw * bh) < 0.4) continue;
      // Saturation of the blob (how far G is above B) and its fullness decide the score; a ball-sized blob scores highest.
      const sat = Math.min(1, ((sg - sb) / area) / 140);
      blobs.push({ x: sx / area, y: sy / area, area, score: Math.max(0.05, Math.min(1, 0.35 + 0.65 * sat * Math.min(1, (area / (bw * bh)) * 1.2) * Math.min(1, area / (0.00006 * w * w)))) });
    }
    const R = Math.max(1.5, o.samePlaceShare * w);
    const out: ColorCandidate[] = [];
    for (const b of blobs) {
      let a = this.anchors.find((q) => Math.hypot(q.x - b.x, q.y - b.y) <= R);
      if (a) { a.age++; a.last = this.frame; } else { a = { x: b.x, y: b.y, age: 1, last: this.frame }; this.anchors.push(a); }
      if (a.age < o.persistFrames) out.push(b);
    }
    this.anchors = this.anchors.filter((q) => this.frame - q.last <= 3);
    return { candidates: out.sort((p, q) => q.score - p.score).slice(0, o.maxCandidates) };
  }
}
