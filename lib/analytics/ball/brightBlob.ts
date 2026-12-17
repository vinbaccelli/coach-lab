/**
 * AI Analytics: a finder for a small WHITE (bright, over-exposed) ball that moves slowly: the case the two motion finders
 * (lib/analytics/ball/motionDetect.ts) and the yellow-green colour score miss (KNOWN_ISSUES 093).
 *
 * It does not need the ball to move between nearby frames and does not need it to be yellow. Per frame:
 *  1. bright pixels (every colour channel high) are grouped into blobs;
 *  2. a blob must be ball-sized, roughly round, and have a clearly DARKER surround (rejects lines, shirts, sky, clouds);
 *  3. static clutter (net knots, signs, glints on the fence) is dropped: a blob that stays at the same place for many frames is
 *     not the ball, which moves a little every frame even in slow motion.
 * The candidates go to the same tracker as the others; the tracker's flight fit decides which of them is the ball.
 */
export interface BrightCandidate { x: number; y: number; score: number; area: number }

export interface BrightOptions {
  /** Lowest value of the darkest colour channel for a "bright" pixel (0-255). */
  minChannel?: number;
  /** Blob area limits as shares of the frame width squared. */
  minAreaShare?: number;
  maxAreaShare?: number;
  /** Longest side / shortest side of the blob's box. */
  maxElongation?: number;
  /** How much darker (0-255) the ring around the blob must be than the blob. */
  minContrast?: number;
  /** A blob this many frames at the same place is clutter. */
  persistFrames?: number;
  /** Same place = within this share of the frame width. */
  samePlaceShare?: number;
  maxCandidates?: number;
}

const D = { minChannel: 200, minAreaShare: 0.00004, maxAreaShare: 0.0003, maxElongation: 4, minContrast: 60, persistFrames: 10, samePlaceShare: 0.008, maxCandidates: 8 };

interface Anchor { x: number; y: number; age: number; last: number }

export class BrightBallFinder {
  private anchors: Anchor[] = [];
  private frame = 0;
  private readonly o: typeof D;
  constructor(private readonly w: number, private readonly h: number, options: BrightOptions = {}) { this.o = { ...D, ...options }; }

  step(cur: Uint8ClampedArray): { candidates: BrightCandidate[] } {
    const { w, h, o } = this;
    this.frame++;
    const n = w * h;
    const mask = new Uint8Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) if (cur[i] >= o.minChannel && cur[i + 1] >= o.minChannel && cur[i + 2] >= o.minChannel) mask[p] = 1;
    const minArea = Math.max(4, o.minAreaShare * w * w), maxArea = Math.max(minArea + 1, o.maxAreaShare * w * w);
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const blobs: BrightCandidate[] = [];
    for (let start = 0; start < n; start++) {
      if (!mask[start] || seen[start]) continue;
      let head = 0, tail = 0;
      queue[tail++] = start; seen[start] = 1;
      let area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, tooBig = false;
      while (head < tail) {
        const p = queue[head++];
        const x = p % w, y = (p / w) | 0;
        area++; if (area > maxArea) tooBig = true;
        sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0) { const q = p - 1; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (x < w - 1) { const q = p + 1; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (y > 0) { const q = p - w; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
        if (y < h - 1) { const q = p + w; if (mask[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; } }
      }
      if (tooBig || area < minArea) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.max(bw, bh) / Math.min(bw, bh) > o.maxElongation) continue;
      if (area / (bw * bh) < 0.4) continue; // a ring or a thin bent line, not a ball (a lit crescent of a ball still passes)
      const cx = sx / area, cy = sy / area;
      // The ring around the blob must be clearly darker.
      const rr = Math.sqrt(area / Math.PI) * 1.8 + 2;
      let ring = 0, rc = 0;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * 2 * Math.PI;
        const x = Math.round(cx + Math.cos(a) * rr), y = Math.round(cy + Math.sin(a) * rr);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4; ring += (cur[i] + cur[i + 1] + cur[i + 2]) / 3; rc++;
      }
      if (rc < 8) continue;
      const contrast = 255 - ring / rc;
      if (contrast < o.minContrast) continue;
      // Bigger blobs score higher up to a ball's size: tiny sparkles (glints, noise) are the commonest false finds.
      blobs.push({ x: cx, y: cy, area, score: Math.min(1, (contrast / 255) * 1.3) * Math.min(1, (area / (bw * bh)) * 1.2) * Math.min(1, area / (0.0001 * w * w)) });
    }
    // Static clutter: remember where bright blobs sit; one that has stayed at the same place for persistFrames is not the ball.
    const R = Math.max(1.5, o.samePlaceShare * w);
    const out: BrightCandidate[] = [];
    for (const b of blobs) {
      let a = this.anchors.find((q) => Math.hypot(q.x - b.x, q.y - b.y) <= R);
      if (a) { a.age++; a.last = this.frame; } else { a = { x: b.x, y: b.y, age: 1, last: this.frame }; this.anchors.push(a); }
      if (a.age < o.persistFrames) out.push(b);
    }
    // An anchor not seen for a few frames is forgotten (the blob moved away or went out).
    this.anchors = this.anchors.filter((q) => this.frame - q.last <= 3);
    return { candidates: out.sort((p, q) => q.score - p.score).slice(0, o.maxCandidates) };
  }
}
