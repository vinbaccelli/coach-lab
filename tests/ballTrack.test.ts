// AI Analytics ball tracker core (lib/analytics/ball/track.ts): synthetic flights with detector
// noise, missed frames, bounces, hits, false detections and two balls at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { trackBall, fitPoly, evalPoly, derivPoly, type BallFrame } from '@/lib/analytics/ball/track';
import { ballTurnsOnly } from '@/lib/analytics/ball/ballPieces';

const W = 1920, H = 1080;
const DIAG = Math.hypot(W, H);
const FPS = 60;
const OPTS = { fps: FPS, frameDiagPx: DIAG };

/** Deterministic noise in [-1, 1]. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; };
}

type Path = (t: number) => { x: number; y: number } | null;

/** One frame per 1/FPS from t0 to t1; the detector sees the ball with ±noise px, misses `drop` frames. */
function frames(path: Path, t0: number, t1: number, o: { noise?: number; drop?: Set<number>; seed?: number; extra?: (i: number, t: number) => BallFrame['candidates'] } = {}): BallFrame[] {
  const r = rng(o.seed ?? 1);
  const out: BallFrame[] = [];
  const n = Math.round((t1 - t0) * FPS);
  for (let i = 0; i <= n; i++) {
    const t = t0 + i / FPS;
    const p = path(t);
    const c: BallFrame['candidates'] = [];
    if (p && !o.drop?.has(i)) c.push({ x: p.x + (o.noise ?? 1) * r(), y: p.y + (o.noise ?? 1) * r(), score: 0.9 });
    if (o.extra) c.push(...o.extra(i, t));
    out.push({ t, candidates: c });
  }
  return out;
}

const G = 2000; // image-space gravity, px/s²
/** Falls from (200,300) moving right; bounces at t=0.6 (y=900) losing 40% vertical speed. */
const bouncing: Path = (t) => {
  if (t <= 0.6) return { x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t };
  const u = t - 0.6;
  return { x: 740 + 720 * u, y: 900 - 960 * u + 0.5 * G * u * u };
};

test('fitPoly: recovers a parabola and its derivative', () => {
  const ts = [0, 0.1, 0.2, 0.3, 0.4];
  const p = fitPoly(ts, ts.map((t) => 3 + 2 * t + 5 * t * t), 2);
  assert.ok(Math.abs(evalPoly(p, 0.25) - (3 + 0.5 + 5 * 0.0625)) < 1e-9);
  assert.ok(Math.abs(derivPoly(p, 0.25) - (2 + 10 * 0.25)) < 1e-9);
});

test('one clean flight with missed frames: one segment, gaps filled, within 2 px of the truth', () => {
  const path: Path = (t) => ({ x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t });
  const drop = new Set([10, 11, 12, 20]);
  const r = trackBall(frames(path, 0, 0.55, { drop }), OPTS);
  assert.equal(r.segments.length, 1);
  assert.equal(r.events.length, 0);
  const s = r.segments[0];
  assert.equal(s.points.filter((p) => p.interpolated).length, 4, 'the four missed frames are filled');
  for (const p of s.points) {
    const truth = path(p.t)!;
    assert.ok(Math.hypot(p.x - truth.x, p.y - truth.y) < 2, `t=${p.t.toFixed(3)} off by ${Math.hypot(p.x - truth.x, p.y - truth.y).toFixed(2)} px`);
  }
  assert.ok(s.confidence > 0.6, `confidence ${s.confidence}`);
});

test('a bounce: two segments and one bounce event at the right time and place', () => {
  const r = trackBall(frames(bouncing, 0, 1.0), OPTS);
  assert.equal(r.segments.length, 2);
  assert.equal(r.events.length, 1);
  const e = r.events[0];
  assert.equal(e.kind, 'bounce');
  assert.ok(Math.abs(e.t - 0.6) <= 1 / FPS, `bounce at ${e.t}`);
  assert.ok(Math.hypot(e.x - 740, e.y - 900) < 15, `bounce at (${e.x.toFixed(1)}, ${e.y.toFixed(1)})`);
});

test('a hit (ball sent back the other way): a deflection, not a bounce', () => {
  const path: Path = (t) => (t <= 0.4
    ? { x: 300 + 1500 * t, y: 500 + 100 * t + 0.5 * G * t * t }
    : { x: 900 - 1800 * (t - 0.4), y: 700 - 600 * (t - 0.4) + 0.5 * G * (t - 0.4) ** 2 });
  const r = trackBall(frames(path, 0, 0.8), OPTS);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'deflection');
  assert.ok(Math.abs(r.events[0].t - 0.4) <= 1 / FPS);
});

test('real slow-motion clip: stray detections after the ball leaves the frame do not erase the flight or its hit', () => {
  // Real ball detections (AngleMotion demo clip, 1280x720, read at 20 fps, 8.3 s to 11 s): the ball comes in from the
  // right, is hit at ~9.55 s and leaves the frame at x=1246; a few stray detections follow. Before the fix the stray
  // tracks were joined onto the end of the outgoing flight (the old reach was "anywhere the ball could possibly go"),
  // the joined chain failed the curve fit and the outgoing flight and the hit were lost.
  const rows: Array<[number, number[][]]> = [[8.3,[]],[8.35,[]],[8.4,[[1267,422,1]]],[8.433,[]],[8.483,[[1233,418,1],[648,234,0.39]]],[8.517,[]],[8.567,[[1197,414,1]]],[8.6,[]],[8.65,[[1161,410,1]]],[8.7,[[1142,407,0.98]]],[8.733,[[1124,406,0.98]]],[8.783,[[1107,404,0.98]]],[8.817,[[1090,403,0.98]]],[8.867,[[1072,401,0.99]]],[8.9,[[1055,399,0.99],[649,268,0.37]]],[8.95,[[1037,398,0.99]]],[8.983,[[1027,398,0.51]]],[9.033,[[1003,396,1]]],[9.083,[[983,395,1]]],[9.133,[[968,394,1]]],[9.183,[[951,393,1]]],[9.217,[[934,392,1],[675,273,0.63],[655,268,0.6]]],[9.25,[[917,391,1]]],[9.3,[[900,391,1],[680,273,0.46]]],[9.333,[[883,390,1],[662,264,0.73]]],[9.4,[[850,389,1]]],[9.433,[]],[9.483,[[817,389,1],[847,639,0.82],[857,667,0.67],[867,693,0.63],[852,654,0.6]]],[9.533,[[799,388,1]]],[9.583,[]],[9.633,[[844,379,1]]],[9.667,[[894,374,1]]],[9.717,[[945,368,1],[534,654,0.57]]],[9.75,[[995,362,1],[534,652,0.35]]],[9.8,[[1045,357,1]]],[9.85,[[1095,352,1]]],[9.883,[[1145,347,1]]],[9.933,[[1196,341,1]]],[9.967,[[1246,336,1]]],[10.017,[]],[10.067,[]],[10.1,[]],[10.15,[]],[10.183,[]],[10.233,[]],[10.283,[]],[10.317,[[524,646,0.68],[510,657,0.62]]],[10.367,[]],[10.417,[]],[10.467,[]],[10.517,[]],[10.567,[]],[10.617,[[567,698,0.36]]],[10.65,[[522,641,0.52]]],[10.7,[]],[10.767,[]],[10.8,[]],[10.85,[]],[10.9,[[524,637,0.71]]],[10.95,[]],[11,[]]];
  const fr: BallFrame[] = rows.map(([t, cs]) => ({ t, candidates: cs.map(([x, y, score]) => ({ x, y, score })) }));
  const r = trackBall(fr, { fps: 20, frameDiagPx: Math.hypot(1280, 720) });
  const desc = r.segments.map((s) => `${s.start.toFixed(2)}-${s.end.toFixed(2)}`).join(', ');
  assert.ok(r.segments.some((s) => s.start < 8.6 && s.end > 9.3 && s.end < 9.7), `incoming flight kept: ${desc}`);
  assert.ok(r.segments.some((s) => s.start > 9.5 && s.start < 9.8 && s.end > 9.9), `outgoing flight kept: ${desc}`);
  assert.ok(r.events.some((e) => e.kind === 'deflection' && Math.abs(e.t - 9.57) <= 0.15), 'the hit is found');
});

test('real slow-motion clip, second read: a long gap must not pull the flight onto a stray detection', () => {
  // The same clip read a second time (frames arrive at slightly different times when the analysis drops frames). After
  // the ball leaves the right edge (9.95 s) the next stray detection is 7 frames later and 800 px away. The unbounded
  // quadratic prediction swung back across that gap, put the stray inside the gate and the flight was dragged onto it.
  const rows: Array<[number, number[][]]> = [[8.333,[]],[8.367,[[1275,425,0.82]]],[8.417,[[1266,422,1]]],[8.467,[[1249,419,0.99]]],[8.517,[[1231,418,1]]],[8.567,[[1197,414,1]]],[8.617,[[1178,411,0.98]]],[8.667,[[1159,409,0.99]]],[8.733,[[1126,406,1],[640,272,0.59]]],[8.783,[[1107,404,0.98]]],[8.817,[[1090,403,0.98]]],[8.883,[[1072,401,0.99]]],[8.917,[[1055,399,0.99],[649,268,0.37]]],[8.967,[[1037,398,0.99]]],[9.017,[[1027,398,0.51]]],[9.067,[[987,395,1]]],[9.1,[]],[9.15,[[952,393,1],[726,216,0.81]]],[9.2,[[934,392,1],[674,273,0.77],[654,268,0.71]]],[9.233,[[917,391,1]]],[9.283,[[900,391,1],[680,273,0.46]]],[9.317,[[883,390,1],[662,264,0.69]]],[9.383,[[866,389,1]]],[9.433,[[849,389,1]]],[9.467,[[840,389,0.47]]],[9.517,[[815,388,1]]],[9.567,[[827,588,0.71]]],[9.617,[[844,379,1]]],[9.65,[[894,374,1]]],[9.7,[[945,368,1],[534,654,0.57]]],[9.75,[[995,362,1],[534,652,0.35]]],[9.783,[[1045,357,1]]],[9.817,[[1095,352,1]]],[9.867,[[1145,347,1]]],[9.9,[[1196,341,1]]],[9.95,[[1246,336,1]]],[9.983,[[521,658,0.42]]],[10.033,[]],[10.067,[]],[10.117,[]],[10.167,[]],[10.2,[[530,644,0.44]]],[10.267,[[510,659,0.36]]],[10.3,[]],[10.333,[[524,646,0.68],[510,657,0.62]]],[10.383,[]],[10.417,[]],[10.467,[]],[10.517,[]],[10.55,[]],[10.6,[]],[10.65,[]],[10.683,[]],[10.733,[]],[10.767,[]],[10.817,[]],[10.867,[]],[10.917,[[569,685,0.4]]],[10.983,[]],[11.033,[]],[11.083,[]],[11.133,[]],[11.183,[]],[11.233,[]],[11.283,[]],[11.333,[]],[11.383,[]],[11.417,[[712,206,0.56]]],[11.467,[]],[11.517,[]],[11.55,[[598,697,0.67]]],[11.6,[[583,672,0.36]]],[11.633,[[585,674,0.4]]],[11.683,[[599,694,0.59]]],[11.733,[]],[11.8,[[599,690,0.5]]],[11.85,[[736,173,0.36]]],[11.883,[[607,696,0.47]]],[11.933,[[610,698,0.82]]],[11.983,[]],[12.033,[]],[12.067,[[597,664,0.36]]]];
  const fr: BallFrame[] = rows.map(([t, cs]) => ({ t, candidates: cs.map(([x, y, score]) => ({ x, y, score })) }));
  const r = trackBall(fr, { fps: 20, frameDiagPx: Math.hypot(1280, 720) });
  const desc = r.segments.map((s) => `${s.start.toFixed(2)}-${s.end.toFixed(2)}`).join(', ');
  assert.ok(r.segments.some((s) => s.start > 9.5 && s.start < 9.8 && s.end > 9.9), `outgoing flight kept: ${desc}`);
  assert.ok(r.events.some((e) => e.kind === 'deflection' && Math.abs(e.t - 9.58) <= 0.15), 'the hit is found');
});

test('real extreme slow motion: a ball drifting 0.3 px per frame makes no fake hits or bounces', () => {
  // Real ball detections from a back-view slow-motion clip (720x1280 at 30 fps, 5 s to 14 s of one stroke): the ball is
  // ~12 px wide and moves ~0.3 px per frame, less than the detector noise. The tracker cuts it into dozens of short
  // pieces, and between pieces the "direction change" is noise: it reported 16 deflections (fake hits) in this one
  // stroke, and each became a wrong contact circle. A direction change only counts when both pieces really move.
  const rows: Array<[number, number[][]]> = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/slowMotionBallDetections.json'), 'utf8'));
  const fr: BallFrame[] = rows.map(([t, cs]) => ({ t, candidates: cs.map(([x, y, score]) => ({ x, y, score })) }));
  const r = trackBall(fr, { fps: 30, frameDiagPx: Math.hypot(720, 1280) });
  assert.equal(r.events.length, 0, `fake events: ${r.events.map((e) => `${e.kind}@${e.t.toFixed(2)}`).join(' ')}`);
});

test('a static yellow sign detected every frame is not a ball', () => {
  const r = trackBall(frames(() => null, 0, 1, { extra: () => [{ x: 1500, y: 200, score: 0.95 }] }), OPTS);
  assert.equal(r.segments.length, 0);
});

test('scattered false detections do not create segments or break the real flight', () => {
  const r2 = rng(7);
  const extra = () => [{ x: 960 + 900 * r2(), y: 540 + 500 * r2(), score: 0.5 }];
  const r = trackBall(frames(bouncing, 0, 1.0, { extra }), OPTS);
  assert.equal(r.segments.length, 2, `segments: ${r.segments.map((s) => `${s.start.toFixed(2)}-${s.end.toFixed(2)} rms ${s.rmsPx.toFixed(1)}`).join(', ')}`);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'bounce');
});

test('one wild detection inside a flight is dropped: no fake event', () => {
  const path: Path = (t) => ({ x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t });
  const fs = frames(path, 0, 0.55);
  fs[15].candidates = [{ x: fs[15].candidates[0].x + 40, y: fs[15].candidates[0].y - 35, score: 0.9 }];
  const r = trackBall(fs, OPTS);
  assert.equal(r.segments.length, 1);
  assert.equal(r.events.length, 0);
  assert.ok(r.segments[0].points.every((p) => p.rawX === undefined || Math.abs(p.rawX - (fs[15].candidates[0].x)) > 1e-6 || p.t !== fs[15].t));
});

test('two balls in the air at once: two separate segments', () => {
  const a: Path = (t) => ({ x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t });
  const b: Path = (t) => ({ x: 1700 - 800 * t, y: 200 + 300 * t + 0.5 * G * t * t });
  const fa = frames(a, 0, 0.5, { seed: 3 });
  const fb = frames(b, 0, 0.5, { seed: 4 });
  const merged = fa.map((f, i) => ({ t: f.t, candidates: [...f.candidates, ...fb[i].candidates] }));
  const r = trackBall(merged, OPTS);
  assert.equal(r.segments.length, 2);
  assert.equal(r.events.length, 0);
});

test('a long gap splits the flight into separate tracks with no event across it', () => {
  const path: Path = (t) => ({ x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t });
  const drop = new Set(Array.from({ length: 15 }, (_, i) => 15 + i));
  const r = trackBall(frames(path, 0, 0.6, { drop }), OPTS);
  assert.equal(r.events.length, 0);
  assert.ok(r.segments.length >= 1 && r.segments.length <= 2);
  assert.ok(r.segments.every((s) => s.points.every((p) => p.t < 15 / FPS || p.t > 29 / FPS)), 'nothing invented inside the long gap');
});

test('low-score candidates are ignored', () => {
  const path: Path = (t) => ({ x: 200 + 900 * t, y: 300 + 400 * t + 0.5 * G * t * t });
  const fs = frames(path, 0, 0.5).map((f) => ({ t: f.t, candidates: f.candidates.map((c) => ({ ...c, score: 0.1 })) }));
  assert.equal(trackBall(fs, OPTS).segments.length, 0);
});

test('robustness sweep: 10% missed frames + false detections in 25% of frames, 40 seeds each at 30 and 60 fps', () => {
  for (const fps of [30, 60]) {
    let ok = 0;
    const SEEDS = 40;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = rng(seed * 7919);
      const fs: BallFrame[] = [];
      for (let i = 0; i <= fps; i++) {
        const t = i / fps;
        const p = bouncing(t)!;
        const c: BallFrame['candidates'] = [];
        if (r() > -0.8) c.push({ x: p.x + 2.5 * r(), y: p.y + 2.5 * r(), score: 0.9 });
        if (r() > 0.5) c.push({ x: 960 + 900 * r(), y: 540 + 500 * r(), score: 0.5 });
        fs.push({ t, candidates: c });
      }
      const res = trackBall(fs, { fps, frameDiagPx: DIAG });
      const b = res.events.filter((e) => e.kind === 'bounce');
      if (b.length === 1 && res.events.length === 1 && Math.abs(b[0].t - 0.6) <= 1 / fps) ok++;
    }
    assert.ok(ok / SEEDS >= 0.95, `${fps} fps: exactly one correct bounce in ${ok}/${SEEDS}`);
  }
});

// ── frame sampling (lib/analytics/ball/frameSampling.ts) ───────────────────────────────────────────────
import { detectionLag, DUPLICATE_FRAME_DIFF, evenFrameTimes, meanFrameDiff, MAX_DETECTION_LAG } from '@/lib/analytics/ball/frameSampling';

test('frame sampling: a repeated picture reads as a duplicate, a real change does not', () => {
  const a = new Uint8ClampedArray(64 * 64 * 4).fill(100);
  const same = new Uint8ClampedArray(a);
  const noisy = new Uint8ClampedArray(a); for (let i = 0; i < noisy.length; i += 4) noisy[i] += (i / 4) % 2; // +0/+1 on one channel: compression noise
  const moved = new Uint8ClampedArray(a); for (let i = 0; i < moved.length; i += 4 * 64 * 8) for (let j = 0; j < 4 * 64 * 2; j++) moved[i + j] = 220; // a band changed
  assert.equal(meanFrameDiff(a, same), 0);
  assert.ok(meanFrameDiff(a, noisy) < DUPLICATE_FRAME_DIFF, 'compression-level noise is still a duplicate');
  assert.ok(meanFrameDiff(a, moved) > DUPLICATE_FRAME_DIFF, 'a real change is a new frame');
});

test('frame sampling: the finder compares pictures about 0.05 s apart, 1 to 6 frames', () => {
  assert.equal(detectionLag(20), 1);
  assert.equal(detectionLag(30), 2);
  assert.equal(detectionLag(60), 3);
  assert.equal(detectionLag(120), 6);
  assert.equal(detectionLag(240), MAX_DETECTION_LAG);
  assert.equal(detectionLag(0), 1);
  assert.equal(detectionLag(NaN), 1);
});

test('frame sampling: a skipped picture stays a gap, the times around it are not bent (KNOWN_ISSUES 143)', () => {
  const skipped = new Set([15, 22, 23, 31, 40]), t = [...Array(60).keys()].filter((i) => !skipped.has(i)).map((i) => i / 24);
  assert.ok(evenFrameTimes(t).every((x, i) => Math.abs(x - t[i]) < 1e-9));
  // A phone's small timing noise without a gap is still evened out.
  const noisy = [...Array(40).keys()].map((i) => i / 60 + (i % 2 ? 0.0008 : 0)), e = evenFrameTimes(noisy);
  assert.ok(Math.max(...e.slice(1).map((x, i) => Math.abs(x - e[i] - 1 / 60))) < 0.0004);
});

test('frame sampling: a 24 fps film shown at 60 Hz (gaps of 2 and 3 frames) gets even times; a real gap keeps its time', () => {
  // Pictures at container frames 0,2,5,7,10,...: one film frame apart, but the media times alternate 2 and 3 frames.
  const t: number[] = []; let f = 0;
  for (let i = 0; i < 60; i++) { t.push(f / 60); f += i % 2 === 0 ? 2 : 3; }
  const e = evenFrameTimes(t);
  const gaps = e.slice(1).map((x, i) => x - e[i]);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.002, `even gaps: ${Math.min(...gaps)}..${Math.max(...gaps)}`);
  assert.ok(Math.abs(gaps[20] - 1 / 24) < 0.001, 'one film frame apart');
  // A real gap (a second missing in the middle) is not smoothed over.
  const g = t.map((x, i) => (i >= 30 ? x + 1 : x));
  const eg = evenFrameTimes(g);
  assert.ok(Math.abs(eg[31] - g[31]) < 0.03 && Math.abs(eg[29] - g[29]) < 0.03, 'times next to a real gap stay near their real times');
  assert.deepEqual(evenFrameTimes([0, 1, 2]), [0, 1, 2], 'too few pictures: unchanged');
});

test('real rally from behind: a ball hit right after its bounce still has its bounce, and a racket hit is never a bounce (KNOWN_ISSUES 118)', () => {
  const F = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ballTurns.json'), 'utf8')) as { fps: number; w: number; h: number; soon: unknown[][]; pair: unknown[][] };
  const run = (rows: unknown[][]) => trackBall(rows.map(([t, ...c]) => ({ t: t as number, candidates: (c as number[][]).map(([x, y, score]) => ({ x, y, score })) })), { fps: F.fps, frameDiagPx: Math.hypot(F.w, F.h) }).events;
  const at = (ev: ReturnType<typeof run>, t: number) => ev.filter((e) => Math.abs(e.t - t) < 0.07).map((e) => e.kind);
  assert.deepEqual(at(run(F.soon), 2.72), ['bounce'], 'the ball travels only about 15 px between this bounce and the racket');
  const pair = run(F.pair);
  assert.deepEqual(at(pair, 19.68), ['bounce']);
  assert.deepEqual(at(pair, 20.03), ['deflection'], 'it leaves faster than it came: the racket');
});

test('fast turns seen from behind: slower up than down is the ground, faster up than down is a racket, whichever way it drifts', () => {
  const turn = (down: number, up: number, vx0: number, vx1: number): Path => (t) => (t <= 0.4 ? { x: 900 + vx0 * (t - 0.4), y: 800 + down * (t - 0.4) } : { x: 900 + vx1 * (t - 0.4), y: 800 - up * (t - 0.4) });
  const kind = (...a: Parameters<typeof turn>) => trackBall(frames(turn(...a), 0, 0.8), OPTS).events.map((e) => e.kind);
  assert.deepEqual(kind(900, 350, 60, -40), ['bounce'], 'the sideways drift changes sign, still the ground');
  assert.deepEqual(kind(300, 1100, 60, 90), ['deflection'], 'same way sideways, but off the racket');
});

test('the far court seen from behind: a bounce of a few pixels is found, also when the ball is lost as it lands', () => {
  // A shot going away: 60 px/s down, then up; 0.12 s hidden at the white line. One smooth curve passes through it.
  const away: Path = (t) => ({ x: 900 + 20 * t, y: t <= 0.6 ? 400 + 260 * (t - 0.6) + 260 * (t - 0.6) ** 2 : 400 - 330 * (t - 0.6) + 260 * (t - 0.6) ** 2 });
  for (const drop of [new Set<number>(), new Set([33, 34, 35, 36, 37, 38, 39])]) {
    const b = trackBall(frames(away, 0.2, 1.05, { drop: new Set([...drop].map((i) => i - 12)) }), OPTS).events.filter((e) => e.kind === 'bounce');
    assert.equal(b.length, 1, `hidden ${drop.size}`);
    assert.ok(Math.abs(b[0].t - 0.6) < 0.04 && Math.abs(b[0].y - 400) < 6, `${b[0].t.toFixed(3)} ${b[0].y.toFixed(1)}`);
  }
  // The same height curve without a turn: no event.
  assert.deepEqual(trackBall(frames((t) => ({ x: 900 + 20 * t, y: 400 + 260 * (t - 0.6) ** 2 }), 0.2, 1.05), OPTS).events, []);
});

test('a small turn only counts on the piece that is the ball (a fan’s ball in the stands does not bounce)', () => {
  const seg = (track: number, x: number, conf: number) => ({ track, start: 0, end: 1, confidence: conf, rmsPx: 1, fitX: fitPoly([0, 1], [x, x], 1), fitY: fitPoly([0, 1], [0, 1], 1), points: Array.from({ length: 61 }, (_, i) => ({ t: i / 60, x: x + i * 4, y: 300 + i, score: 0.9, interpolated: false })) });
  const r = { segments: [seg(0, 200, 0.9), seg(1, 1400, 0.2)], events: [{ kind: 'bounce' as const, t: 0.5, x: 320, y: 330, angleDeg: 90, small: true }, { kind: 'bounce' as const, t: 0.5, x: 1520, y: 330, angleDeg: 90, small: true }, { kind: 'deflection' as const, t: 0.2, x: 1448, y: 312, angleDeg: 90 }] };
  assert.deepEqual(ballTurnsOnly(r, W).events.map((e) => e.x), [320, 1448], 'fast turns are not touched');
});

test('a ball coming towards a high camera bounces without going up the picture (KNOWN_ISSUES 120)', () => {
  // 1280x720 at 30 pictures a second: down the picture at 600 px/s, from the bounce at 1.0 s only at 200, seen for 6 more pictures.
  const o = { fps: 30, frameDiagPx: Math.hypot(1280, 720) };
  const at = (path: Path, t1: number, seed: number) => { const r = rng(seed); return Array.from({ length: Math.round((t1 - 0.6) * 30) + 1 }, (_, i) => { const t = 0.6 + i / 30, q = path(t); return { t, candidates: q ? [{ x: q.x + r(), y: q.y + r(), score: 0.9 }] : [] }; }); };
  const bounce: Path = (t) => ({ x: 700 + 160 * (t - 1), y: 440 + (t < 1 ? 600 * (t - 1) + 400 * (t - 1) ** 2 : 200 * (t - 1)) });
  for (let seed = 1; seed <= 20; seed++) {
    const e = trackBall(at(bounce, 1.2, seed), o).events;
    assert.deepEqual(e.map((q) => q.kind), ['bounce'], `seed ${seed}`);
    assert.ok(Math.abs(e[0].t - 1) < 0.04 && Math.hypot(e[0].x - 700, e[0].y - 440) < 14, `seed ${seed}: ${JSON.stringify(e[0])}`);
  }
  // Never: the same ball still falling (it only gets faster), or a track that ends on a racket standing still.
  const falling: Path = (t) => ({ x: 700 + 160 * (t - 1), y: 440 + 600 * (t - 1) + 400 * (t - 1) ** 2 });
  const racket: Path = (t) => (t < 1 ? falling(t) : { x: 702, y: 446 });
  for (let seed = 1; seed <= 20; seed++) for (const path of [falling, racket]) assert.equal(trackBall(at(path, 1.2, seed), o).events.filter((q) => q.kind === 'bounce').length, 0, `seed ${seed}`);
});

test('a far bounce behind the net or the white line: came down, not seen for 0.27 s, went up again (KNOWN_ISSUES 123)', () => {
  // 1280x720 at 60 a second, as on our back-view clips: the ball falls faster and faster to (660, 440) at 1.0 s and rises again.
  const o = { fps: 60, frameDiagPx: Math.hypot(1280, 720) }, low = 440;
  const y = (t: number) => (t < 1 ? low + 260 * (t - 1) - 250 * (t - 1) ** 2 : low - 260 * (t - 1) + 250 * (t - 1) ** 2);
  const run = (path: Path, seed: number) => { const r = rng(seed); return trackBall(Array.from({ length: 73 }, (_, i) => { const t = 0.4 + i / 60, q = path(t); return { t, candidates: q ? [{ x: q.x + r(), y: q.y + r(), score: 0.9 }] : [] }; }), o).events; };
  const hidden = (t: number) => t > 0.88 && t < 1.15;
  for (let seed = 1; seed <= 20; seed++) {
    const e = run((t) => (hidden(t) ? null : { x: 660 + 120 * (t - 1), y: y(t) }), seed);
    assert.deepEqual(e.map((q) => q.kind), ['bounce'], `seed ${seed}`);
    assert.ok(Math.abs(e[0].x - 660) < 8 && Math.abs(e[0].y - low) < 12, `seed ${seed}: ${JSON.stringify(e[0])}`);
    // The rise leads to another place: another yellow thing, no bounce. Sent back sideways: a racket, no bounce.
    assert.equal(run((t) => (hidden(t) ? null : { x: (t < 1 ? 660 : 760) + 120 * (t - 1), y: y(t) }), seed).length, 0, `elsewhere, seed ${seed}`);
    assert.equal(run((t) => (hidden(t) ? null : { x: 660 + 300 * (t < 1 ? t - 1 : 1 - t), y: y(t) }), seed).filter((q) => q.kind === 'bounce').length, 0, `racket, seed ${seed}`);
  }
});

test('30 pictures a second: three of them on one side of a far bounce are enough when the ball is fast', () => {
  const o = { fps: 30, frameDiagPx: Math.hypot(1280, 720) };
  const path: Path = (t) => (t > 1.12 ? null : { x: 630 + 90 * (t - 1), y: 297 - 250 * Math.abs(t - 1) });
  for (let seed = 1; seed <= 20; seed++) {
    const r = rng(seed), e = trackBall(Array.from({ length: 25 }, (_, i) => { const t = 0.6 + i / 30, q = path(t); return { t, candidates: q ? [{ x: q.x + 0.7 * r(), y: q.y + 0.7 * r(), score: 0.9 }] : [] }; }), o).events;
    assert.deepEqual(e.map((q) => q.kind), ['bounce'], `seed ${seed}`);
  }
});
