/**
 * AI Analytics — offline ball tracker core (docs/RESEARCH_ai_analytics.md §6, plan item A1).
 *
 * Input: per-frame ball CANDIDATES from any detector (several per frame allowed, each with a score).
 * Output: ball flight SEGMENTS (smooth, gap-filled, with a confidence) and the EVENTS between them
 * (bounce / deflection candidates).
 *
 * Detector-independent on purpose: the model that proposes candidates can be replaced (colour
 * blobs today, our own trained model later) without touching this file. Clean-room code: written
 * from the general techniques named in the research report (gated nearest-neighbour association,
 * piecewise polynomial fitting, residual-based splitting), no third-party code or weights.
 *
 * Offline: the whole clip is known, so it fits each flight with least squares over ALL its points
 * (zero lag, like AI Track's centred smoothing) instead of a causal filter.
 *
 * Coordinates are video pixels, y down. Times are media seconds. Pure: no DOM, unit-tested.
 */

export interface BallCandidate { x: number; y: number; score: number }
export interface BallFrame { t: number; candidates: BallCandidate[] }

export interface TrackPoint {
  t: number;
  /** Fitted (smoothed) position. */
  x: number;
  y: number;
  /** What the detector reported (absent on interpolated points). */
  rawX?: number;
  rawY?: number;
  /** Detector score; 0 on interpolated points. */
  score: number;
  /** True when the detector missed this frame and the point comes from the flight's fit. */
  interpolated: boolean;
}

/** Polynomial in (t - t0) / s, lowest power first. */
export interface Poly { coef: number[]; t0: number; s: number }

export interface BallSegment {
  /** Which linked track it came from (segments of one track can have events between them). */
  track: number;
  start: number;
  end: number;
  points: TrackPoint[];
  fitX: Poly;
  fitY: Poly;
  /** Root-mean-square distance, detected points to the fit, in pixels. */
  rmsPx: number;
  /** 0..1: coverage of the frames it spans × fit quality × length. */
  confidence: number;
}

export type BallEventKind = 'bounce' | 'deflection';
export interface BallEvent {
  /** Image-space label only: a candidate, to be confirmed with pose / racket / court (research §8). */
  kind: BallEventKind;
  t: number;
  x: number;
  y: number;
  /** Direction change at the event, degrees. */
  angleDeg: number;
  /** True when the USER marked this event (lib/analytics/manualBall.ts withManualBall), not the tracker. */
  manual?: boolean;
  /** The ball left faster than it came, at real speed: a racket (never the ground). */
  racket?: boolean;
  /** Read from few places (a small turn on the far court, a slowdown towards the camera): only trusted on a piece that is the ball (ballTurnsOnly). */
  small?: boolean;
  /** Not seen by the tracker: found between two hits heard in the sound (lib/analytics/sound/heardLandings.ts); how sure, 0-1. */
  heard?: number;
  /** Not called by the tracker: the path before and after proves it (lib/analytics/bounceBetween.ts). */
  placed?: boolean;
  /** Seen by the tracker, put between its place and the one the path gives (placeBounces.ts): `was` = where the tracker had it; `unsure` = the two are far apart. */
  was?: { t: number; x: number; y: number };
  unsure?: boolean;
}

export interface BallTrackResult { segments: BallSegment[]; events: BallEvent[] }

export interface TrackOptions {
  /** Frames per second of the analysed frames (sets the per-frame motion budget). */
  fps: number;
  /** Video diagonal in pixels (every pixel tolerance scales with it). */
  frameDiagPx: number;
  /** Candidates below this score are ignored. */
  minScore?: number;
  /** Fastest plausible ball motion, in video diagonals per second. */
  maxSpeedDiagPerSec?: number;
  /** A track survives this many frames without a detection. */
  maxGapFrames?: number;
  /** Fewest detected points in a kept segment. */
  minSegmentPoints?: number;
  /** Expected detector noise in pixels. Fit tolerance is twice this. */
  noisePx?: number;
  /** Polynomial degree per flight (3 absorbs perspective on long flights; a bounce kink still breaks it). */
  degree?: number;
  /** Below this direction change between two segments, no event is reported. */
  minEventAngleDeg?: number;
  /** A track must move at least this many diagonals overall (drops static yellow logos and signs). */
  minTravelDiag?: number;
}

const DEFAULTS = {
  minScore: 0.3,
  maxSpeedDiagPerSec: 3,
  maxGapFrames: 6,
  minSegmentPoints: 5,
  degree: 3,
  minEventAngleDeg: 20,
  minTravelDiag: 0.03,
};

type Opts = Required<TrackOptions>;

function withDefaults(o: TrackOptions): Opts {
  const noisePx = o.noisePx ?? Math.max(1, o.frameDiagPx * 0.0012);
  return { ...DEFAULTS, ...o, noisePx } as Opts;
}

// ── Least-squares polynomial fit ────────────────────────────────────────────

/** Solve A x = b (small dense system, partial pivoting). Null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Least-squares polynomial of `degree` (lowered when there are too few points). */
export function fitPoly(ts: number[], vs: number[], degree: number): Poly {
  const n = ts.length;
  const t0 = n ? ts.reduce((a, b) => a + b, 0) / n : 0;
  const span = n > 1 ? Math.max(...ts) - Math.min(...ts) : 0;
  const s = span > 0 ? span / 2 : 1;
  for (let d = Math.min(degree, n - 1); d >= 0; d--) {
    const m = d + 1;
    const A = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const b = new Array<number>(m).fill(0);
    for (let i = 0; i < n; i++) {
      const u = (ts[i] - t0) / s;
      const pw: number[] = [1];
      for (let k = 1; k <= 2 * d; k++) pw.push(pw[k - 1] * u);
      for (let r = 0; r < m; r++) {
        b[r] += vs[i] * pw[r];
        for (let c = 0; c < m; c++) A[r][c] += pw[r + c];
      }
    }
    const coef = solve(A, b);
    if (coef) return { coef, t0, s };
  }
  return { coef: [n ? vs[0] : 0], t0, s };
}

export function evalPoly(p: Poly, t: number): number {
  const u = (t - p.t0) / p.s;
  let v = 0;
  for (let k = p.coef.length - 1; k >= 0; k--) v = v * u + p.coef[k];
  return v;
}

/** d/dt in units per second. */
export function derivPoly(p: Poly, t: number): number {
  const u = (t - p.t0) / p.s;
  let v = 0;
  for (let k = p.coef.length - 1; k >= 1; k--) v = v * u + k * p.coef[k];
  return v / p.s;
}

interface Fit { fx: Poly; fy: Poly; sse: number; rms: number }

function fitPoints(pts: TrackPoint[], degree: number): Fit {
  const ts = pts.map((p) => p.t);
  const fx = fitPoly(ts, pts.map((p) => p.rawX ?? p.x), degree);
  const fy = fitPoly(ts, pts.map((p) => p.rawY ?? p.y), degree);
  let sse = 0;
  for (const p of pts) {
    const dx = (p.rawX ?? p.x) - evalPoly(fx, p.t);
    const dy = (p.rawY ?? p.y) - evalPoly(fy, p.t);
    sse += dx * dx + dy * dy;
  }
  return { fx, fy, sse, rms: pts.length ? Math.sqrt(sse / pts.length) : 0 };
}

// ── Step 1: link candidates into tracks ─────────────────────────────────────

interface OpenTrack { pts: TrackPoint[]; lastIdx: number }

function predict(pts: TrackPoint[], t: number): { x: number; y: number } {
  const n = pts.length;
  const a = pts[n - 1];
  if (n === 1) return { x: a.x, y: a.y };
  const b = pts[n - 2];
  const dt1 = a.t - b.t;
  if (!(dt1 > 0)) return { x: a.x, y: a.y };
  let vx = (a.x - b.x) / dt1;
  let vy = (a.y - b.y) / dt1;
  let ax = 0, ay = 0;
  if (n >= 3) {
    const c = pts[n - 3];
    const dt0 = b.t - c.t;
    if (dt0 > 0) {
      const vx0 = (b.x - c.x) / dt0, vy0 = (b.y - c.y) / dt0;
      const dtm = (dt0 + dt1) / 2;
      ax = (vx - vx0) / dtm;
      ay = (vy - vy0) / dtm;
      // Velocity at the last point, not the mid-interval.
      vx += ax * dt1 / 2;
      vy += ay * dt1 / 2;
    }
  }
  const h = t - a.t;
  // The acceleration comes from three noisy points (and uneven frame times), so it is only trusted for a short
  // horizon (3 frame intervals); after that the ball is carried on at the speed it then has. Measured: across a
  // 7-frame gap the unbounded quadratic swung back by hundreds of pixels, which put a stray detection 800 px
  // from the real flight inside the gate, and the track left the ball and followed the stray.
  const ha = Math.min(h, 3 * dt1);
  return {
    x: a.x + vx * h + 0.5 * ax * ha * ha + ax * ha * (h - ha),
    y: a.y + vy * h + 0.5 * ay * ha * ha + ay * ha * (h - ha),
  };
}

function linkTracks(frames: BallFrame[], o: Opts): TrackPoint[][] {
  const stepPx = (o.maxSpeedDiagPerSec * o.frameDiagPx) / o.fps;
  const open: OpenTrack[] = [];
  const closed: TrackPoint[][] = [];
  frames.forEach((f, fi) => {
    // Retire tracks that have been missing too long.
    for (let i = open.length - 1; i >= 0; i--) {
      if (fi - open[i].lastIdx > o.maxGapFrames + 1) closed.push(open.splice(i, 1)[0].pts);
    }
    const cands = f.candidates.filter((c) => c.score >= o.minScore && Number.isFinite(c.x) && Number.isFinite(c.y));
    const pairs: Array<{ tr: OpenTrack; j: number; cost: number }> = [];
    for (const tr of open) {
      const gap = fi - tr.lastIdx;
      const p = predict(tr.pts, f.t);
      // A new track only knows where the ball was: anywhere the ball can reach. An established one
      // predicts well: a tighter gate that widens with every missed frame.
      const gate = tr.pts.length === 1 ? stepPx * gap : Math.max(4 * o.noisePx, 0.35 * stepPx * gap);
      cands.forEach((c, j) => {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d <= gate) pairs.push({ tr, j, cost: d / gate - 0.25 * c.score - 0.05 * Math.min(tr.pts.length, 10) });
      });
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const usedT = new Set<OpenTrack>();
    const usedC = new Set<number>();
    for (const pr of pairs) {
      if (usedT.has(pr.tr) || usedC.has(pr.j)) continue;
      usedT.add(pr.tr);
      usedC.add(pr.j);
      const c = cands[pr.j];
      pr.tr.pts.push({ t: f.t, x: c.x, y: c.y, rawX: c.x, rawY: c.y, score: c.score, interpolated: false });
      pr.tr.lastIdx = fi;
    }
    cands.forEach((c, j) => {
      if (usedC.has(j)) return;
      open.push({ pts: [{ t: f.t, x: c.x, y: c.y, rawX: c.x, rawY: c.y, score: c.score, interpolated: false }], lastIdx: fi });
    });
  });
  for (const tr of open) closed.push(tr.pts);
  return closed;
}

/**
 * Re-join tracks the linker cut at a bounce or a hit. There the ball reverses, so it lands outside
 * the tight prediction gate and starts a NEW track. A track that begins near where another ended,
 * a few frames later, is the same ball: join them, and let the splitter find the kink (and the event).
 */
/** Speed (px/s) over the last (or first) up-to-4 points of a track; 0 when it cannot be told. */
function endSpeed(pts: TrackPoint[], atEnd: boolean): number {
  const k = Math.min(4, pts.length);
  const a = atEnd ? pts[pts.length - k] : pts[0];
  const b = atEnd ? pts[pts.length - 1] : pts[k - 1];
  const dt = b.t - a.t;
  return dt > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / dt : 0;
}

function stitchTracks(tracks: TrackPoint[][], o: Opts): TrackPoint[][] {
  const stepPx = (o.maxSpeedDiagPerSec * o.frameDiagPx) / o.fps;
  const MIN_LEN = 3; // a stray single detection never extends a flight
  const live = tracks.map((pts) => [...pts]);
  const gone = new Set<number>();
  for (let changed = true; changed;) {
    changed = false;
    const order = live.map((_, i) => i).filter((i) => !gone.has(i) && live[i].length >= MIN_LEN)
      .sort((a, b) => live[a][live[a].length - 1].t - live[b][live[b].length - 1].t);
    for (const a of order) {
      if (gone.has(a)) continue;
      const end = live[a][live[a].length - 1];
      let best = -1;
      let bestCost = Infinity;
      live.forEach((pts, b) => {
        if (b === a || gone.has(b) || pts.length < MIN_LEN) return;
        const first = pts[0];
        const frames = Math.round((first.t - end.t) * o.fps);
        if (frames < 1 || frames > o.maxGapFrames + 1) return;
        const d = Math.hypot(first.x - end.x, first.y - end.y);
        // How far the ball can have gone: at the speed SEEN at the two ends (a hit can speed it up, hence the max and
        // the 1.6), never more than the fastest possible ball. Measured: with only the fastest-possible bound, a flight
        // leaving the frame at x=1246 was joined to a stray detection at x=524 a third of a second later, and the
        // joined chain failed the curve fit and took the real flight with it.
        const vEnd = Math.max(endSpeed(live[a], true), endSpeed(pts, false));
        const reach = Math.min(stepPx * frames, 1.6 * vEnd * (first.t - end.t) + 6 * o.noisePx);
        if (d > reach) return;
        const cost = d / reach - 0.05 * Math.min(pts.length, 10);
        if (cost < bestCost) { bestCost = cost; best = b; }
      });
      if (best >= 0) {
        live[a] = [...live[a], ...live[best]];
        gone.add(best);
        changed = true;
      }
    }
  }
  return live.filter((_, i) => !gone.has(i));
}

// ── Step 2: clean each track ────────────────────────────────────────────────

function travel(pts: TrackPoint[]): number {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return Math.hypot(maxX - minX, maxY - minY);
}

/**
 * Drop single false detections inside a flight: a point far from the smooth curve through its two
 * neighbours on each side, when those four agree with each other. At a real bounce or hit the four
 * neighbours do NOT agree (they straddle the kink), so the kink is kept.
 */
function dropSpikes(pts: TrackPoint[], o: Opts): TrackPoint[] {
  const tol = 2 * o.noisePx;
  const keep = pts.map(() => true);
  for (let i = 2; i < pts.length - 2; i++) {
    const nb = [pts[i - 2], pts[i - 1], pts[i + 1], pts[i + 2]];
    const f = fitPoints(nb, 2);
    if (f.rms > tol) continue;
    const p = pts[i];
    const d = Math.hypot((p.rawX ?? p.x) - evalPoly(f.fx, p.t), (p.rawY ?? p.y) - evalPoly(f.fy, p.t));
    if (d > 6 * o.noisePx) keep[i] = false;
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Curve degree for a run of n points. Short pieces are parabolas (a ball in free flight over a fraction of
 * a second is one), and every fit keeps spare points: with as many free coefficients as points, a curve
 * fits any random chain of false detections.
 */
function degreeFor(n: number, o: Opts): number {
  return n < 12 ? Math.min(o.degree, 2) : o.degree;
}

/** Fewest detected points in a piece: the parabola's 3 coefficients plus 3 spare. */
function minPiecePoints(o: Opts): number {
  return Math.max(o.minSegmentPoints, 6);
}

function fitRun(pts: TrackPoint[], o: Opts): Fit {
  return fitPoints(pts, degreeFor(pts.length, o));
}

/** Split a run where one smooth curve cannot explain it: the cut that best fits two curves. */
function splitRun(pts: TrackPoint[], o: Opts): TrackPoint[][] {
  const tol = 2 * o.noisePx;
  const minPts = minPiecePoints(o);
  const whole = fitRun(pts, o);
  if (whole.rms <= tol) return [pts];
  // A bad fit is often just its ends: a stray detection the linker attached after the flight ended,
  // or the bounce frame put on the wrong side of a cut. Trim up to two points per end first.
  const n = pts.length;
  const TRIMS: Array<[number, number]> = [[0, 1], [1, 0], [1, 1], [0, 2], [2, 0], [2, 1], [1, 2], [2, 2]];
  for (const [a, b] of TRIMS) {
    if (n - a - b < minPts) continue;
    const kept = pts.slice(a, n - b);
    if (fitRun(kept, o).rms <= tol) return [kept];
  }
  if (pts.length < 2 * minPts) return [pts];
  let best = -1;
  let bestSse = whole.sse;
  for (let k = minPts; k <= pts.length - minPts; k++) {
    const sse = fitRun(pts.slice(0, k), o).sse + fitRun(pts.slice(k), o).sse;
    if (sse < bestSse) { bestSse = sse; best = k; }
  }
  if (best < 0) return [pts];
  return [...splitRun(pts.slice(0, best), o), ...splitRun(pts.slice(best), o)];
}

// ── Step 3: segments, gap filling, events ───────────────────────────────────

function buildSegment(track: number, pts: TrackPoint[], frameTimes: number[], o: Opts): BallSegment {
  const f = fitRun(pts, o);
  const start = pts[0].t;
  const end = pts[pts.length - 1].t;
  const eps = 1e-6;
  const detected = pts.map((p) => ({ ...p, x: evalPoly(f.fx, p.t), y: evalPoly(f.fy, p.t) }));
  const have = new Set(pts.map((p) => p.t));
  const filled: TrackPoint[] = [];
  for (const t of frameTimes) {
    if (t < start - eps || t > end + eps || have.has(t)) continue;
    filled.push({ t, x: evalPoly(f.fx, t), y: evalPoly(f.fy, t), score: 0, interpolated: true });
  }
  const points = [...detected, ...filled].sort((a, b) => a.t - b.t);
  const spanned = points.length;
  const coverage = spanned ? pts.length / spanned : 0;
  const tol = 2 * o.noisePx;
  const quality = 1 / (1 + (f.rms / tol) ** 2);
  const length = Math.min(1, pts.length / 10);
  return {
    track, start, end, points, fitX: f.fx, fitY: f.fy, rmsPx: f.rms,
    confidence: Math.max(0, Math.min(1, coverage * quality * length)),
  };
}

function angleDeg(ax: number, ay: number, bx: number, by: number): number {
  const na = Math.hypot(ax, ay), nb = Math.hypot(bx, by);
  if (!(na > 0) || !(nb > 0)) return 0;
  const c = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (na * nb)));
  return (Math.acos(c) * 180) / Math.PI;
}

/**
 * Where piece `a` ends and piece `b` begins, if their curves really meet: the time they come closest,
 * searched from one frame before a's end to one frame after b's start. Null when they never come
 * within `meetPx` (two different balls, or a false piece).
 */
function closestApproach(a: BallSegment, b: BallSegment, o: Opts): { t: number; d: number } {
  const lo = a.end - 1 / o.fps;
  const hi = Math.max(b.start, a.end) + 1 / o.fps;
  let bestT = (lo + hi) / 2;
  let bestD = Infinity;
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = lo + ((hi - lo) * i) / steps;
    const d = Math.hypot(evalPoly(a.fitX, t) - evalPoly(b.fitX, t), evalPoly(a.fitY, t) - evalPoly(b.fitY, t));
    if (d < bestD) { bestD = d; bestT = t; }
  }
  return { t: bestT, d: bestD };
}

/** Real-time speed (video diagonals per second, up or down the picture) above which a turn says by itself what it is. */
const FAST_TURN = 0.2;

function eventBetween(a: BallSegment, b: BallSegment, bestT: number, o: Opts): (BallEvent & { fast: boolean }) | null {
  const va = { x: derivPoly(a.fitX, bestT), y: derivPoly(a.fitY, bestT) };
  const vb = { x: derivPoly(b.fitX, bestT), y: derivPoly(b.fitY, bestT) };
  const ang = angleDeg(va.x, va.y, vb.x, vb.y);
  if (ang < o.minEventAngleDeg) return null;
  const x = (evalPoly(a.fitX, bestT) + evalPoly(b.fitX, bestT)) / 2;
  const y = (evalPoly(a.fitY, bestT) + evalPoly(b.fitY, bestT)) / 2;
  // Image y grows downward: falling then rising, still travelling the same horizontal way = a bounce.
  const sameWay = Math.sign(va.x) === Math.sign(vb.x) || Math.abs(va.x) + Math.abs(vb.x) < 1e-9;
  // Off the ground a ball rises SLOWER than it fell; off a racket it leaves faster (KNOWN_ISSUES 118: right on 25 of 25 near-side
  // bounces and on all 11 near-side hits of the four back-view clips). Only for fast turns: a far or slow-motion ball is too slow to tell.
  // Up-and-down speeds over the last / first few pictures: a curve's own slope at its very end bends too easily.
  const slopeY = (s: BallSegment, i: number, j: number) => (s.points[j].y - s.points[i].y) / (s.points[j].t - s.points[i].t);
  const na = a.points.length - 1, fall = slopeY(a, Math.max(0, na - 4), na), rise = -slopeY(b, 0, Math.min(4, b.points.length - 1));
  const fast = FAST_TURN * o.frameDiagPx;
  const turn = fall > 0 && rise > 0;
  const offRacket = turn && rise > fall && rise >= fast;
  // A ball coming almost straight down the picture may drift a little to either side after the bounce.
  const offGround = turn && fall >= fast && rise <= fall && Math.max(Math.abs(va.x), Math.abs(vb.x)) <= 0.35 * fall;
  // Coming towards a high camera (TOWARD): the last pictures AND the whole curve must say so, and the ball must go on moving.
  const slowed = Math.min(fall, va.y) >= fast && rise <= 0 && Math.max(-rise, vb.y) <= TOWARD.maxKeep * Math.min(fall, va.y) && Math.hypot(vb.x, vb.y) >= TOWARD.minAfter * o.frameDiagPx && (sameWay || Math.max(Math.abs(va.x), Math.abs(vb.x)) <= 0.35 * fall);
  const kind: BallEventKind = slowed || (turn && !offRacket && (offGround || (sameWay && va.y > 0 && vb.y < 0))) ? 'bounce' : 'deflection';
  return { kind, t: bestT, x, y, angleDeg: ang, ...(offRacket && kind === 'deflection' ? { racket: true } : null), ...(slowed ? { small: true } : null), fast: slowed || turn && (kind === 'bounce' ? fall : rise) >= fast && Math.min(fall, rise) >= 0.02 * o.frameDiagPx };
}

/**
 * A bounce of a ball coming towards a high camera: it goes on DOWN the picture, only slower. In free flight a falling ball never slows
 * its way down the picture (gravity and coming nearer both speed it up), and the near player's racket sends it up. So a fast fall that
 * keeps at most `maxKeep` of its speed from one picture to the next is the ground (KNOWN_ISSUES 120).
 */
const TOWARD = {
  windowS: 0.15, minPoints: 3, maxKeep: 0.6, maxSideways: 0.5, maxGapS: 0.075,
  /** Each side must be seen for this long: three places at 60 pictures a second are over before noise is. */
  minSpanS: 0.06,
  /** After it the ball still moves (diagonals per second). What stands still is a racket or a mark the track ended on. */
  minAfter: 0.05,
};

function towardBounces(raw: TrackPoint[], o: Opts): BallEvent[] {
  const out: Array<BallEvent & { keep: number }> = [], fast = FAST_TURN * o.frameDiagPx;
  for (let i = TOWARD.minPoints - 1; i < raw.length - TOWARD.minPoints; i++) {
    const a = raw.slice(0, i + 1).filter((p) => raw[i].t - p.t <= TOWARD.windowS), b = raw.slice(i + 1).filter((p) => p.t - raw[i + 1].t <= TOWARD.windowS);
    if (a.length < TOWARD.minPoints || b.length < TOWARD.minPoints || raw[i + 1].t - raw[i].t > Math.max(TOWARD.maxGapS, 2.5 / o.fps)) continue;
    if (raw[i].t - a[0].t < TOWARD.minSpanS || b[b.length - 1].t - raw[i + 1].t < TOWARD.minSpanS) continue;
    const line = (q: TrackPoint[], k: 'x' | 'y') => fitPoly(q.map((p) => p.t), q.map((p) => p[k]), 1);
    const ya = line(a, 'y'), yb = line(b, 'y'), xa = line(a, 'x'), xb = line(b, 'x'), vy = derivPoly(ya, raw[i].t), wy = derivPoly(yb, raw[i].t), vx = derivPoly(xa, raw[i].t), wx = derivPoly(xb, raw[i].t);
    if (vy < fast || wy < 0 || wy > TOWARD.maxKeep * vy || Math.hypot(wx, wy) < TOWARD.minAfter * o.frameDiagPx || Math.abs(wx - vx) > TOWARD.maxSideways * (vy - wy)) continue;
    // The fall must be there before its last step too: one jump to another yellow thing is not a fall.
    if (derivPoly(line(a.slice(0, -1), 'y'), raw[i].t) < TOWARD.maxKeep * vy) continue;
    const off = (P: Poly, q: TrackPoint[]) => Math.sqrt(q.reduce((v, p) => v + (evalPoly(P, p.t) - p.y) ** 2, 0) / q.length);
    const tol = 0.5 * o.noisePx + 0.003 * vy; // a fast ball is a streak: its place along the path is less exact
    if (off(ya, a) > tol || off(yb, b) > tol) continue;
    // Where the two lines meet, never outside the two pictures around it.
    let t = raw[i].t, d = Infinity;
    for (let k = 0; k <= 20; k++) { const q = raw[i].t + ((raw[i + 1].t - raw[i].t) * k) / 20, e = Math.abs(evalPoly(ya, q) - evalPoly(yb, q)); if (e < d) { d = e; t = q; } }
    const ev = { kind: 'bounce' as const, t, x: (evalPoly(xa, t) + evalPoly(xb, t)) / 2, y: evalPoly(yb, t), angleDeg: angleDeg(vx, vy, wx, wy), small: true, keep: wy / vy };
    const last = out[out.length - 1];
    if (last && t - last.t < 0.2) { if (ev.keep < last.keep) out[out.length - 1] = ev; } else out.push(ev);
  }
  return out.map((e) => ({ kind: e.kind, t: e.t, x: e.x, y: e.y, angleDeg: e.angleDeg, small: true }));
}

/** Few places are only a ball when it was seen in a good part of the pictures between them: noise is full of holes. */
const dense = (q: TrackPoint[], o: Opts) => q.length >= 0.4 * ((q[q.length - 1].t - q[0].t) * o.fps + 1);

/**
 * A bounce that was not seen: on the far court the ball often disappears against the white line or the net as it lands. It came down, was
 * lost for up to `maxGapS`, and goes up again; carried on in straight lines, both paths lead to the same place (`meet`, diagonals) at the
 * same moment, and it goes on in the same direction. Each side is seen at least `minPoints` times over `minSpanS`.
 */
const LOST_TURN = { windowS: 0.27, minPoints: 4, minSpanS: 0.09, maxGapS: 0.3, meet: 0.008, cutS: 0.1 };

function lostBounces(raws: readonly TrackPoint[][], o: Opts): BallEvent[] {
  const runs: TrackPoint[][] = [], out: Array<BallEvent & { d: number }> = [];
  for (const raw of raws) {
    let from = 0;
    for (let i = 1; i <= raw.length; i++) if (i === raw.length || raw[i].t - raw[i - 1].t > LOST_TURN.cutS) { if (i - from >= LOST_TURN.minPoints) runs.push(raw.slice(from, i)); from = i; }
  }
  const minV = SMALL_TURN.minSpeed * o.frameDiagPx, min = SMALL_TURN.minNoise * o.noisePx, tol = 1.5 * o.noisePx;
  const side = (q: TrackPoint[]) => {
    if (q.length < LOST_TURN.minPoints || q[q.length - 1].t - q[0].t < LOST_TURN.minSpanS || !dense(q, o)) return null;
    const x = fitPoly(q.map((p) => p.t), q.map((p) => p.x), 1), y = fitPoly(q.map((p) => p.t), q.map((p) => p.y), 1), fall = q.length < 5 ? y : fitPoly(q.map((p) => p.t), q.map((p) => p.y), 2);
    const off = Math.sqrt(q.reduce((v, p) => v + (evalPoly(x, p.t) - p.x) ** 2 + (evalPoly(y, p.t) - p.y) ** 2, 0) / q.length);
    return { x, y, fall, off, vx: derivPoly(x, q[0].t), vy: derivPoly(y, q[0].t), moved: Math.abs(q[q.length - 1].y - q[0].y) };
  };
  for (const ra of runs) {
    const end = ra[ra.length - 1], a = side(ra.filter((p) => end.t - p.t <= LOST_TURN.windowS));
    if (!a || a.vy < minV || a.moved < min || a.off > 2 * tol) continue;
    for (const rb of runs) {
      const first = rb[0], gap = first.t - end.t;
      if (gap <= 0 || gap > LOST_TURN.maxGapS) continue;
      const b = side(rb.filter((p) => p.t - first.t <= LOST_TURN.windowS));
      if (!b || -b.vy < minV || b.moved < min || b.off > 2 * tol) continue;
      if (Math.sign(a.vx) !== Math.sign(b.vx) && Math.max(Math.abs(a.vx), Math.abs(b.vx)) > 0.5 * Math.max(a.vy, -b.vy)) continue; // sent back sideways: a racket
      const meet = (p: Poly, r: Poly) => {
        let t = end.t, d = Infinity;
        for (let k = 0; k <= 40; k++) { const q = end.t + (gap * k) / 40, e = Math.hypot(evalPoly(a.x, q) - evalPoly(b.x, q), evalPoly(p, q) - evalPoly(r, q)); if (e < d) { d = e; t = q; } }
        return { t, d, y: (evalPoly(p, t) + evalPoly(r, t)) / 2 };
      };
      // Lines find it. The ball falls faster and faster, so curves say better how low it came (lines: about 10 px too high in a 720p picture).
      const line = meet(a.y, b.y), curve = meet(a.fall, b.fall), limit = LOST_TURN.meet * o.frameDiagPx, { t, d, y } = curve.d <= limit ? curve : line;
      if (line.d > limit) continue;
      out.push({ kind: 'bounce', t, x: (evalPoly(a.x, t) + evalPoly(b.x, t)) / 2, y, angleDeg: angleDeg(a.vx, a.vy, b.vx, b.vy), small: true, d });
    }
  }
  // One bounce per moment: the one whose paths meet best.
  return out.sort((p, q) => p.d - q.d).filter((e, i, all) => !all.slice(0, i).some((v) => Math.abs(v.t - e.t) < 0.25))
    .map((e) => ({ kind: e.kind, t: e.t, x: e.x, y: e.y, angleDeg: e.angleDeg, small: true }));
}

/**
 * A small turn: within `windowS` the ball falls, then rises, at least `minNoise` detector-noise widths, each at `minSpeed` (diagonals per
 * second) or more. A far-court ball does 0.06-0.13; slow motion drifts at about 0.01.
 */
const SMALL_TURN = { windowS: 0.25, minNoise: 4, minSpeed: 0.035, minPoints: 5, maxGapS: 0.2 };

/**
 * The far court seen from behind: a bounce there is a V of a few pixels, which one smooth curve passes through within its
 * tolerance, so no event came out of it (KNOWN_ISSUES 118). In free flight the ball never falls and then rises, so every lowest point
 * of the MEASURED places with a clear fall before it and a clear rise after it is a turn: the ground, or a racket.
 */
function smallTurns(raw: TrackPoint[], o: Opts): BallEvent[] {
  const out: BallEvent[] = [];
  const min = SMALL_TURN.minNoise * o.noisePx, minV = SMALL_TURN.minSpeed * o.frameDiagPx;
  // As long as five pictures at 60 a second: three at 30. So few make a line, not a curve.
  const need = Math.max(3, Math.min(SMALL_TURN.minPoints, Math.ceil((SMALL_TURN.minPoints * o.fps) / 60)));
  const curve = (q: TrackPoint[], k: 'x' | 'y', deg: 1 | 2) => fitPoly(q.map((p) => p.t), q.map((p) => p[k]), q.length < SMALL_TURN.minPoints ? 1 : deg);
  for (let i = 0; i < raw.length - 1; i++) {
    // The turn is somewhere between raw[i] and raw[i + 1] (on the far court the ball is often lost there: the white line, the net).
    const a = raw.slice(0, i + 1).filter((p) => raw[i].t - p.t <= SMALL_TURN.windowS), b = raw.slice(i + 1).filter((p) => p.t - raw[i + 1].t <= SMALL_TURN.windowS);
    if (a.length < need || b.length < need) continue;
    if ((a.length < SMALL_TURN.minPoints && !dense(a, o)) || (b.length < SMALL_TURN.minPoints && !dense(b, o))) continue;
    if (raw[i].y - a[0].y < min || raw[i + 1].y - b[b.length - 1].y < min) continue;
    const ya = curve(a, 'y', 2), yb = curve(b, 'y', 2);
    const rms = (P: Poly, q: TrackPoint[]) => Math.sqrt(q.reduce((v, p) => v + (evalPoly(P, p.t) - p.y) ** 2, 0) / q.length);
    if (raw[i + 1].t - raw[i].t > SMALL_TURN.maxGapS || rms(ya, a) > 0.8 * o.noisePx || rms(yb, b) > 0.8 * o.noisePx) continue;
    // Where the two curves meet: the lowest point.
    let t = raw[i].t, d = Infinity;
    for (let k = 0; k <= 40; k++) { const q = raw[i].t + ((raw[i + 1].t - raw[i].t) * k) / 40, e = Math.abs(evalPoly(ya, q) - evalPoly(yb, q)); if (e < d) { d = e; t = q; } }
    if (d > 3 * o.noisePx) continue;
    const vy = derivPoly(ya, t), wy = derivPoly(yb, t);
    // Three or four places can be noise: then both sides must be fast.
    const v = a.length < SMALL_TURN.minPoints || b.length < SMALL_TURN.minPoints ? 2 * minV : minV;
    if (vy < v || -wy < v) continue;
    const xa = fitPoly(a.map((p) => p.t), a.map((p) => p.x), 1), xb = fitPoly(b.map((p) => p.t), b.map((p) => p.x), 1);
    const vx = derivPoly(xa, t), wx = derivPoly(xb, t);
    // Sent back sideways: a racket. A drift (less than the fall) may change side.
    const sideways = Math.sign(vx) !== Math.sign(wx) && Math.max(Math.abs(vx), Math.abs(wx)) > Math.max(vy, -wy);
    const ev: BallEvent & { d: number } = { kind: sideways ? 'deflection' : 'bounce', t, x: (evalPoly(xa, t) + evalPoly(xb, t)) / 2, y: (evalPoly(ya, t) + evalPoly(yb, t)) / 2, angleDeg: angleDeg(vx, vy, wx, wy), small: true, d };
    const last = out[out.length - 1] as (BallEvent & { d: number }) | undefined;
    // Neighbouring splits see the same turn: the one whose curves meet best.
    if (last && t - last.t < SMALL_TURN.windowS) { if (d < last.d) out[out.length - 1] = ev; } else out.push(ev);
  }
  return out.map((e) => ({ kind: e.kind, t: e.t, x: e.x, y: e.y, angleDeg: e.angleDeg, small: true }));
}

/**
 * Track the ball through a clip. `frames` must be in time order and should list EVERY analysed
 * frame, including frames with no candidates (their times are where gaps get filled).
 */
export function trackBall(frames: BallFrame[], options: TrackOptions): BallTrackResult {
  const o = withDefaults(options);
  const ordered = [...frames].sort((a, b) => a.t - b.t);
  const frameTimes = ordered.map((f) => f.t);
  const stitched = stitchTracks(linkTracks(ordered, o), o);
  const tracks = stitched.filter((pts) => pts.length >= minPiecePoints(o) && travel(pts) >= o.minTravelDiag * o.frameDiagPx);

  const segments: BallSegment[] = [];
  const small: BallEvent[] = [];
  const cleaned = tracks.map((raw) => dropSpikes(raw, o));
  // Too short to be a flight of its own, but long enough to be the fall just before a bounce, or the rise just after it.
  const scraps = stitched.filter((q) => !tracks.includes(q) && q.length >= SMALL_TURN.minPoints);
  for (const a of cleaned) small.push(...smallTurns(a, o), ...towardBounces(a, o));
  small.push(...lostBounces([...cleaned, ...stitched.filter((q) => !tracks.includes(q))], o));
  // The ball is often lost for a moment as it lands: the turn is then between the end of one track and the start of another.
  for (const a of [...cleaned, ...scraps]) {
    const end = a[a.length - 1];
    if (!end) continue;
    for (const b of cleaned.includes(a) ? [...cleaned, ...scraps] : cleaned) {
      const gap = b.length ? b[0].t - end.t : -1;
      if (b === a || gap <= 0 || gap > SMALL_TURN.maxGapS || Math.hypot(b[0].x - end.x, b[0].y - end.y) > 0.03 * o.frameDiagPx) continue;
      const near = (p: TrackPoint) => Math.abs(p.t - end.t) <= 2 * SMALL_TURN.windowS;
      const joined = [...a.filter(near), ...b.filter(near)];
      small.push(...[...smallTurns(joined, o), ...towardBounces(joined, o)].filter((e) => e.t >= end.t - 1e-6 && e.t <= b[0].t + 1e-6));
    }
  }
  tracks.forEach((_, ti) => {
    const runs = splitRun(cleaned[ti], o).filter((r) => r.length >= minPiecePoints(o));
    segments.push(...runs
      .map((r) => buildSegment(ti, r, frameTimes, o))
      // A run that still fits nothing is chained noise, not a ball.
      .filter((s) => s.rmsPx <= 4 * o.noisePx));
  });
  segments.sort((a, b) => a.start - b.start);

  // Events: piece A ends and, within a few frames, piece B (same track or not: the linker may have
  // cut the flight) begins where A's curve arrives. Each piece has at most one successor.
  const events: BallEvent[] = [];
  const sure = new Set<BallEvent>(); // the fast turns: never replaced by a small one
  const meetPx = Math.max(6 * o.noisePx, 0.008 * o.frameDiagPx);
  const maxJoin = (o.maxGapFrames + 1) / o.fps;
  const taken = new Set<BallSegment>();
  // A direction change is only meaningful when the ball really moves on both sides of it. A piece that travels less
  // than a few detector-noise widths has a direction made of noise. Measured on a real slow-motion clip (the ball
  // drifting 0.3 px per frame, cut into 43 short pieces): 16 fake "hits" in one stroke.
  const minPieceTravel = 20 * o.noisePx;
  const moves = (s: BallSegment) => travel(s.points) >= minPieceTravel;
  // A ball hit soon after its bounce has a short piece between the two (15-34 px on IMG_6768, where 7 of 11 bounces were lost). It
  // counts when the turn itself is fast; the slow-motion drift above never is. The same for two pieces that share a frame or two.
  const short = (s: BallSegment) => travel(s.points) >= 6 * o.noisePx;
  for (const a of [...segments].sort((p, q) => p.end - q.end)) {
    if (!short(a)) continue;
    let best: { b: BallSegment; t: number; d: number } | null = null;
    for (const b of segments) {
      if (b === a || taken.has(b) || b.start <= a.start || b.end <= a.end || b.start < a.end - 2.5 / o.fps || b.start - a.end > maxJoin || !short(b)) continue;
      if (!(moves(a) && moves(b) && b.start >= a.end - 1e-9) && !eventBetween(a, b, closestApproach(a, b, o).t, o)?.fast) continue;
      const c = closestApproach(a, b, o);
      if (c.d <= meetPx && (!best || c.d < best.d)) best = { b, ...c };
    }
    if (!best) continue;
    taken.add(best.b);
    const ev = eventBetween(a, best.b, best.t, o);
    if (!ev) continue;
    const { fast, ...event } = ev;
    events.push(event);
    if (fast) sure.add(event);
  }
  // The small turns the curves passed through. One replaces a slow turn right beside it (read off two smoothed curves, less exact).
  for (const e of small.sort((p, q) => p.t - q.t)) {
    const beside = events.filter((v) => Math.abs(v.t - e.t) < 0.2);
    if (beside.some((v) => sure.has(v) || v.small)) continue;
    for (const v of beside) events.splice(events.indexOf(v), 1);
    // A second one at the same end of the court with nothing between them: the ground, then the racket.
    const before = events.filter((v) => v.t < e.t).sort((p, q) => q.t - p.t)[0];
    const again = e.kind === 'bounce' && before?.kind === 'bounce' && e.t - before.t < 1.5 && Math.abs(e.y - before.y) < 0.07 * o.frameDiagPx && Math.abs(e.x - before.x) < 0.15 * o.frameDiagPx;
    events.push(again ? { ...e, kind: 'deflection', racket: true } : e);
  }
  events.sort((a, b) => a.t - b.t);
  return { segments, events };
}
