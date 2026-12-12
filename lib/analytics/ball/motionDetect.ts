/**
 * AI Analytics — classical ball CANDIDATE finder: motion + colour + size (plan item D1).
 *
 * Replaces the lab's colour-only finder (lib/ballDetection.ts returns ONE yellow-green blob per frame:
 * it locks onto signs, balls lying on the court, the racket head, and loses the ball at contact).
 *
 * Three-frame difference: a pixel is "moving" when the current frame differs from BOTH of the two
 * previous frames. Balls lying on the court, banners and signs never move, so they never appear.
 * Moving pixels are grouped into blobs; a blob is a candidate when its size and shape fit a ball (a
 * round dot or a short blur streak) and its MEAN colour is tennis-ball yellow-green (the mean is used
 * because blur mixes the ball with the court). Up to `maxCandidates` per frame, scored, so the tracker
 * (lib/analytics/ball/track.ts) can pick the one that follows a flight.
 *
 * Our own code, no model weights (clean-room; legal review 2026-12-07). Pure: RGBA buffers in,
 * candidates out, in the buffer's pixel coordinates. Unit-tested with synthetic frames.
 */

export interface MotionCandidate { x: number; y: number; score: number; area: number }

export interface MotionDetectResult {
  candidates: MotionCandidate[];
  /** Share of pixels that moved. Above `maxMovingShare` the camera moved: no candidates are trusted. */
  movingShare: number;
  cameraMoved: boolean;
}

export interface MotionDetectOptions {
  /** Per-pixel mean RGB difference (0-255) that counts as motion. */
  diffThreshold?: number;
  /** Above this share of moving pixels the frame is treated as a camera move. */
  maxMovingShare?: number;
  /** Blob area limits as fractions of the frame width squared (ball dot to short blur streak). */
  minAreaPx?: number;
  maxAreaFrac?: number;
  /** Longest side / shortest side of the blob's box (blur makes streaks). */
  maxElongation?: number;
  maxCandidates?: number;
  minScore?: number;
}

const D = {
  diffThreshold: 18,
  maxMovingShare: 0.12,
  minAreaPx: 3,
  maxAreaFrac: 0.035 * 0.035,
  maxElongation: 6,
  maxCandidates: 5,
  minScore: 0.35,
};

function hsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

/** 0..1: how tennis-ball-like a mean colour is (yellow-green, saturated, not dark). */
export function ballColourScore(r: number, g: number, b: number): number {
  const [h, s, l] = hsl(r, g, b);
  // Core hue 50-85 (optic yellow), soft edges out to 35 and 100.
  const hue = h >= 50 && h <= 85 ? 1 : h >= 35 && h < 50 ? (h - 35) / 15 : h > 85 && h <= 100 ? (100 - h) / 15 : 0;
  const sat = Math.max(0, Math.min(1, (s - 0.12) / 0.25));
  const light = l < 0.28 ? 0 : l > 0.95 ? 0 : 1;
  return hue * sat * light;
}

function diff(a: Uint8ClampedArray, b: Uint8ClampedArray, i: number): number {
  return (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
}

/**
 * Find ball candidates in `cur`, given the two previous frames (same size, RGBA). Coordinates are in the
 * buffers' pixel space.
 */
export function detectMovingBalls(
  cur: Uint8ClampedArray, prev1: Uint8ClampedArray, prev2: Uint8ClampedArray,
  w: number, h: number, options: MotionDetectOptions = {},
): MotionDetectResult {
  const o = { ...D, ...options };
  const n = w * h;
  const moving = new Uint8Array(n);
  const strength = new Float32Array(n);
  let count = 0;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const d1 = diff(cur, prev1, i);
    if (d1 <= o.diffThreshold) continue;
    const d2 = diff(cur, prev2, i);
    if (d2 <= o.diffThreshold) continue;
    moving[p] = 1;
    strength[p] = Math.min(d1, d2);
    count++;
  }
  const movingShare = count / n;
  if (movingShare > o.maxMovingShare) return { candidates: [], movingShare, cameraMoved: true };

  return { candidates: blobCandidates(cur, moving, strength, w, h, o), movingShare, cameraMoved: false };
}

/** Moving pixels -> ball-sized, ball-shaped, ball-coloured blobs, best first. Shared by both finders. */
function blobCandidates(cur: Uint8ClampedArray, moving: Uint8Array, strength: Float32Array, w: number, h: number, o: typeof D): MotionCandidate[] {
  const n = w * h;
  const maxArea = Math.max(o.minAreaPx + 1, o.maxAreaFrac * w * w);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const out: MotionCandidate[] = [];
  for (let start = 0; start < n; start++) {
    if (!moving[start] || seen[start]) continue;
    let head = 0, tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let area = 0, sx = 0, sy = 0, sr = 0, sg = 0, sb = 0, ss = 0;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let tooBig = false;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w, y = (p / w) | 0;
      area++;
      if (area > maxArea) tooBig = true;
      if (!tooBig) {
        const i = p * 4;
        sx += x; sy += y; sr += cur[i]; sg += cur[i + 1]; sb += cur[i + 2]; ss += strength[p];
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      // 8-connected: a thin diagonal blur streak stays one blob.
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if ((dx === 0 && dy === 0) || xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (moving[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q; }
        }
      }
    }
    if (tooBig || area < o.minAreaPx) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (Math.max(bw, bh) / Math.min(bw, bh) > o.maxElongation) continue;
    if (area / (bw * bh) < 0.2) continue;
    const colour = ballColourScore(sr / area, sg / area, sb / area);
    if (colour <= 0) continue;
    const motion = Math.min(1, ss / area / 80);
    const score = 0.75 * colour + 0.25 * motion;
    if (score < o.minScore) continue;
    out.push({ x: sx / area, y: sy / area, score, area });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, o.maxCandidates);
}

/**
 * The slow-ball finder (plan item C3): a background picture kept as an APPROXIMATE MEDIAN of the recent frames (each pixel
 * steps one level toward the current frame per update; McFarlane & Schofield 1995, a standard trick of ball and vehicle
 * trackers). The frame difference above only sees a ball that moves a few pixels within ~0.05 s; in slow motion a ball can
 * drift well under a pixel per frame (measured: ~0.3 px) and is invisible to it. Against the background it stands out,
 * because the background takes many frames to absorb it. A ball lying still on the court IS absorbed, so it is not found.
 *
 * Our own code, no model weights. Feed every new frame to `step`; it returns the candidates of that frame (none while the
 * background is still forming, during `warmup` frames).
 */
export class BackgroundBallFinder {
  private bg: Float32Array | null = null;
  private frames = 0;
  constructor(private readonly w: number, private readonly h: number, private readonly options: MotionDetectOptions & { warmup?: number; stepPerFrame?: number } = {}) {}

  step(cur: Uint8ClampedArray): MotionDetectResult {
    const o = { ...D, diffThreshold: 28, maxCandidates: 3, minScore: 0.35, ...this.options };
    const n = this.w * this.h;
    const warmup = this.options.warmup ?? 8;
    const k = this.options.stepPerFrame ?? 1.5;
    if (!this.bg) {
      this.bg = new Float32Array(n * 3);
      for (let p = 0, i = 0; p < n; p++, i += 4) { this.bg[p * 3] = cur[i]; this.bg[p * 3 + 1] = cur[i + 1]; this.bg[p * 3 + 2] = cur[i + 2]; }
      this.frames = 1;
      return { candidates: [], movingShare: 0, cameraMoved: false };
    }
    const bg = this.bg;
    const moving = new Uint8Array(n);
    const strength = new Float32Array(n);
    let count = 0;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const j = p * 3;
      const d = (Math.abs(cur[i] - bg[j]) + Math.abs(cur[i + 1] - bg[j + 1]) + Math.abs(cur[i + 2] - bg[j + 2])) / 3;
      if (d > o.diffThreshold) { moving[p] = 1; strength[p] = d; count++; }
      // Approximate median: step toward the current value (capped so the step never overshoots).
      for (let c = 0; c < 3; c++) {
        const diff = cur[i + c] - bg[j + c];
        bg[j + c] += diff > k ? k : diff < -k ? -k : diff;
      }
    }
    this.frames++;
    const movingShare = count / n;
    if (this.frames <= warmup) return { candidates: [], movingShare, cameraMoved: false };
    // The camera moved (or the light changed): the whole picture differs. Start the background again from this frame.
    if (movingShare > o.maxMovingShare) {
      for (let p = 0, i = 0; p < n; p++, i += 4) { bg[p * 3] = cur[i]; bg[p * 3 + 1] = cur[i + 1]; bg[p * 3 + 2] = cur[i + 2]; }
      this.frames = 1;
      return { candidates: [], movingShare, cameraMoved: true };
    }
    return { candidates: blobCandidates(cur, moving, strength, this.w, this.h, o), movingShare, cameraMoved: false };
  }
}

/** Candidates from both finders, the second only where the first has none within `radius` px. */
export function mergeCandidates(primary: MotionCandidate[], extra: MotionCandidate[], radius: number, max = 6): MotionCandidate[] {
  const out = [...primary];
  for (const c of extra) if (!out.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < radius)) out.push({ ...c, score: c.score * 0.9 });
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}
