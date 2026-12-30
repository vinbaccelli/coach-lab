/**
 * AI Analytics: Anglemotion's own "is this candidate the ball in play?" model (2026-12-17, docs/BALL_BASELINE_2026-12-17.md).
 *
 * The finders (motion, bright, slow, colour) propose candidates; their scores say "blob-like and moving", not "ball". Measured on
 * our own footage the finders also propose yellow shorts, a yellow racket, skin, balls lying on the court and balls held in a
 * crowd, and the tracker's confidence (smoothness) cannot tell them from the ball. This module scores each candidate from what a
 * coach's eye uses: the colour of the spot against its surroundings, whether the ball-coloured pixels MOVE between pictures
 * about 0.05 s apart (a ball in flight does, one lying or held still does not), and how cluttered the neighbourhood is.
 *
 * Own design, own training: boosted shallow decision trees (120 trees of depth 2, about 15 KB) over the features below, trees trained by us from our own
 * recordings and our own hand labels (ml/ball/), stored in ballVerifierWeights.ts. No third-party model, weights or data.
 * Causal: uses the current picture and two earlier ones, so it runs while the video plays.
 */
import { VERIFIER_MODEL } from '@/lib/analytics/ball/ballVerifierWeights';

/** Window half-size in detection pixels (the 640-wide picture the finders run on): a 25 x 25 window. */
export const WIN = 12;

function isBallPx(r: number, g: number, b: number): boolean {
  return g >= 90 && g >= r * 0.95 && b < 0.7 * g && g - b >= 30;
}

/** The feature vector for a candidate at (x, y) in detection pixels. `p1`, `p2` = the pictures one and two lags back. */
export function ballFeatures(cur: Uint8ClampedArray, p1: Uint8ClampedArray | null, p2: Uint8ClampedArray | null, w: number, h: number, x: number, y: number, score: number): number[] {
  const cx = Math.round(x), cy = Math.round(y);
  const x0 = Math.max(0, cx - WIN), x1 = Math.min(w - 1, cx + WIN), y0 = Math.max(0, cy - WIN), y1 = Math.min(h - 1, cy + WIN);
  const R2 = 10 * 10 * 0.25 * 0.25 * 16; // centre disc radius 5 px (squared): ball-coloured pixels counted for the motion of the blob
  const stat = (buf: Uint8ClampedArray | null) => {
    let n = 0, sx = 0, sy = 0, nWin = 0;
    if (!buf) return { n: -1, mx: 0, my: 0, nWin: 0 };
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const i = (yy * w + xx) * 4;
      if (!isBallPx(buf[i], buf[i + 1], buf[i + 2])) continue;
      nWin++;
      const dx = xx - x, dy = yy - y;
      if (dx * dx + dy * dy <= R2) { n++; sx += xx; sy += yy; }
    }
    return { n, mx: n ? sx / n : 0, my: n ? sy / n : 0, nWin };
  };
  const s0 = stat(cur), s1 = stat(p1), s2 = stat(p2);
  // Colour of the centre (3 x 3) against the window's border ring (3 px wide), and window texture.
  let cr = 0, cg = 0, cb = 0, cn = 0, rr = 0, rg = 0, rb = 0, rn = 0, sum = 0, sum2 = 0, wn = 0;
  for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
    const i = (yy * w + xx) * 4, r = cur[i], g = cur[i + 1], b = cur[i + 2];
    const grey = (r + g + b) / 3; sum += grey; sum2 += grey * grey; wn++;
    if (Math.abs(xx - cx) <= 1 && Math.abs(yy - cy) <= 1) { cr += r; cg += g; cb += b; cn++; }
    else if (xx - x0 < 3 || x1 - xx < 3 || yy - y0 < 3 || y1 - yy < 3) { rr += r; rg += g; rb += b; rn++; }
  }
  cn = Math.max(1, cn); rn = Math.max(1, rn);
  const cen = [cr / cn / 255, cg / cn / 255, cb / cn / 255], ring = [rr / rn / 255, rg / rn / 255, rb / rn / 255];
  const mean = sum / Math.max(1, wn), std = Math.sqrt(Math.max(0, sum2 / Math.max(1, wn) - mean * mean)) / 255;
  // Motion: how much the window changes between pictures, centre against border; and how far the ball-coloured blob moves.
  const dif = (a: Uint8ClampedArray | null, b: Uint8ClampedArray | null, centre: boolean) => {
    if (!a || !b) return 0;
    let s = 0, n = 0;
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const inC = Math.abs(xx - cx) <= 5 && Math.abs(yy - cy) <= 5;
      if (inC !== centre) continue;
      const i = (yy * w + xx) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3;
    }
    return n ? s / n / 255 : 0;
  };
  const dC = dif(cur, p1, true), dB = dif(cur, p1, false), dC2 = dif(p1, p2, true);
  const shift = s0.n > 0 && s2.n > 0 ? Math.hypot(s0.mx - s2.mx, s0.my - s2.my) : -1;
  const f = [
    cen[0], cen[1], cen[2], ring[0], ring[1], ring[2], cen[0] - ring[0], cen[1] - ring[1], cen[2] - ring[2],
    Math.min(40, s0.n) / 40, Math.min(40, (s0.n + Math.max(0, s1.n) + Math.max(0, s2.n)) / 3) / 40, Math.min(200, s0.nWin) / 200,
    shift < 0 ? -0.2 : Math.min(8, shift) / 8, shift >= 1 ? 1 : 0,
    dC, dB, dC - dB, dC2, std, score,
  ];
  return f;
}

export const FEATURE_COUNT = 20;

/** Probability (0..1) that the candidate is the ball in play: our boosted decision trees (ballVerifierWeights.ts). */
export function ballProbability(features: readonly number[]): number {
  let z = VERIFIER_MODEL.init;
  for (const t of VERIFIER_MODEL.trees) {
    let n = 0;
    while (t.f[n] >= 0) n = Math.fround(features[t.f[n]]) <= t.t[n] ? t.l[n] : t.r[n];
    z += VERIFIER_MODEL.rate * t.v[n];
  }
  return 1 / (1 + Math.exp(-z));
}

/**
 * Re-score a frame's candidates with the model. `p1`, `p2` = the pictures one and two lags back (null at the start of the clip).
 * Score becomes `score * (floor + (1 - floor) * p)`: the finder's evidence stays, the model's verdict scales it. Candidates the
 * model finds hopeless (p < dropBelow) are dropped, so a clip without a visible ball gives the tracker nothing to chase.
 */
/** Tuning knobs (an object so the offline experiments in ml/ball can vary them; the app never changes them). */
export const VERIFIER_TUNING = { floor: 0.6, dropBelow: 0.03 };
export function verifyCandidates<T extends { x: number; y: number; score: number }>(cands: readonly T[], cur: Uint8ClampedArray, p1: Uint8ClampedArray | null, p2: Uint8ClampedArray | null, w: number, h: number): Array<T & { p: number }> {
  const out: Array<T & { p: number }> = [];
  for (const c of cands) {
    const p = ballProbability(ballFeatures(cur, p1, p2, w, h, c.x, c.y, c.score));
    if (p < VERIFIER_TUNING.dropBelow) continue;
    out.push({ ...c, p, score: c.score * (VERIFIER_TUNING.floor + (1 - VERIFIER_TUNING.floor) * p) });
  }
  return out;
}
