// AI Analytics ball tracker core (lib/analytics/ball/track.ts): synthetic flights with detector
// noise, missed frames, bounces, hits, false detections and two balls at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackBall, fitPoly, evalPoly, derivPoly, type BallFrame } from '@/lib/analytics/ball/track';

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
