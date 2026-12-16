/**
 * AI Analytics: from ONE click on the ball, chain the tracker's own pieces that continue it (the user is in control).
 *
 * The analysis already found many short pieces of ball path (BallSegment). A click on the ball picks the piece under it, then
 * links forward and backward every piece that continues the motion: it starts soon after the last point (a gap of up to
 * MAX_GAP_REAL_S real seconds, scaled by slow motion) and near where the ball should be by then (last position plus the recent
 * velocity, with room that grows with speed and with the gap). It uses what is already computed, so it is instant and reads no
 * video. Pure: no DOM, no state. The caller turns the points into the user's clicks (lib/analytics/manualBall.ts placePoint).
 */
import type { BallSegment } from '@/lib/analytics/ball/track';

export interface ChainPoint { t: number; x: number; y: number }

export interface ChainOptions {
  /** Picture diagonal in pixels (sets how near a click must be to a piece, and the slack of the link). */
  frameDiagPx: number;
  /** How many times slower than real life the clip plays (1 = real time). */
  slow: number;
  /** Longest gap between two linked pieces, in real seconds. Default 0.5. */
  maxGapRealS?: number;
  /** Most points returned (both directions together). Default 800. */
  maxPoints?: number;
}

const MAX_GAP_REAL_S = 0.5;
/** No link reaches further than this share of the picture diagonal, whatever the speed or the gap (a long guess is not a link). */
const MAX_REACH_SHARE = 0.1;
/** A piece shorter than this (points) is a blip, not a flight: never linked to. */
const MIN_LINK_POINTS = 4;
/** A click this close in time to a piece point (real seconds) can pick it. */
const SEED_TIME_REAL_S = 0.15;

/** Same frame as the click (placePoint treats times closer than this as one point): never chained, or it would replace the click. */
const SAME_FRAME_S = 1e-3;

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Speed (px/s) from the last few points of `hist` (time increasing). 0 when there are too few. */
function velocity(hist: ChainPoint[]): { vx: number; vy: number } {
  const h = hist.slice(-5);
  if (h.length < 2) return { vx: 0, vy: 0 };
  const dt = h[h.length - 1].t - h[0].t;
  if (!(dt > 0)) return { vx: 0, vy: 0 };
  return { vx: (h[h.length - 1].x - h[0].x) / dt, vy: (h[h.length - 1].y - h[0].y) / dt };
}

/** Forward in time from the click through the seed piece and every piece that continues it. */
function forward(segments: readonly BallSegment[], seed: BallSegment, click: ChainPoint, o: Required<ChainOptions>): ChainPoint[] {
  const k = Math.max(1, o.slow);
  const used = new Set<BallSegment>([seed]);
  const out: ChainPoint[] = [];
  const hist: ChainPoint[] = [...seed.points.filter((p) => p.t < click.t - SAME_FRAME_S).map((p) => ({ t: p.t, x: p.x, y: p.y })), click];
  let pts = seed.points.filter((p) => p.t > click.t + SAME_FRAME_S).map((p) => ({ t: p.t, x: p.x, y: p.y }));
  const baseR = Math.max(30, 0.05 * o.frameDiagPx);
  for (let link = 0; link < 60; link++) {
    for (const p of pts) { out.push(p); hist.push(p); }
    if (out.length >= o.maxPoints) break;
    const last = hist[hist.length - 1];
    const { vx, vy } = velocity(hist);
    const speed = Math.hypot(vx, vy);
    let best: BallSegment | null = null, bd = Infinity;
    for (const c of segments) {
      if (used.has(c) || c.points.length < MIN_LINK_POINTS || c.end <= last.t || c.start < last.t - 0.3 * k) continue;
      const q = c.points.find((p) => p.t > last.t);
      if (!q) continue;
      const gap = q.t - last.t;
      if (gap > o.maxGapRealS * k) continue;
      const d = Math.hypot(q.x - (last.x + vx * gap), q.y - (last.y + vy * gap));
      if (d <= Math.min(MAX_REACH_SHARE * o.frameDiagPx, baseR + 0.6 * speed * gap) && d < bd) { best = c; bd = d; }
    }
    if (!best) break;
    used.add(best);
    pts = best.points.filter((p) => p.t > last.t).map((p) => ({ t: p.t, x: p.x, y: p.y }));
  }
  return out.slice(0, o.maxPoints);
}

const mirror = (s: BallSegment): BallSegment => ({
  ...s, start: -s.end, end: -s.start, points: [...s.points].reverse().map((p) => ({ ...p, t: -p.t })),
});

/**
 * The points of the ball's path through `click` (time t, picture position x, y), from the tracker's pieces: the click's own
 * piece and every piece that continues it, backward and forward. `[]` when no piece passes near the click. The click itself
 * is not in the result. Points come in time order.
 */
export function chainFromClick(segments: readonly BallSegment[], click: ChainPoint, options: ChainOptions): ChainPoint[] {
  const o: Required<ChainOptions> = { maxGapRealS: MAX_GAP_REAL_S, maxPoints: 800, ...options };
  const k = Math.max(1, o.slow);
  const seedR = Math.max(24, 0.05 * o.frameDiagPx);
  let seed: BallSegment | null = null, sd = Infinity;
  for (const s of segments) {
    for (const p of s.points) {
      if (Math.abs(p.t - click.t) > SEED_TIME_REAL_S * k) continue;
      const d = dist(p, click);
      if (d <= seedR && d < sd) { seed = s; sd = d; }
    }
  }
  if (!seed) return [];
  const fwd = forward(segments, seed, click, o);
  const m = segments.map(mirror);
  const back = forward(m, m[segments.indexOf(seed)], { t: -click.t, x: click.x, y: click.y }, o)
    .map((p) => ({ t: -p.t, x: p.x, y: p.y })).reverse();
  return [...back, ...fwd].slice(0, o.maxPoints);
}
