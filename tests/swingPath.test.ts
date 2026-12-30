import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSwingPath, drawnCurve, MAX_POINTS, type PathPt, type SwingPathResult } from '@/lib/swingPath/buildPath';
import { FAKE_CLIP, FAKE_STROKE, fakeHeadAt, fakeTrack, seeded } from '@/lib/swingPath/fakeSource';
import { checkSection, MAX_SECTION_S, slowFactorOf, strokeChoices, strokeNear, strokeRange } from '@/lib/swingPath/range';
import type { RacketHeadTrack } from '@/lib/swingPath/source';
import { swingPathVisibleAt } from '@/lib/drawingTools';
import type { PoseSample } from '@/lib/analytics/shots';
import { AUTO_SWING_PATH_DEMO, ENABLE_AUTO_SWING_PATH } from '@/lib/featureFlags';

const V = { width: FAKE_CLIP.width, height: FAKE_CLIP.height };
const S0 = FAKE_CLIP.strokes[0];
const STROKE = { start: S0, end: S0 + FAKE_STROKE.end };
const truth = (t: number): PathPt => { const p = fakeHeadAt(t); return { x: p.x * V.width, y: p.y * V.height }; };

/** The perfect track: every picture, no shake. */
function clean(range = STROKE, fps = 30, place = truth): RacketHeadTrack {
  const out: RacketHeadTrack = [];
  for (let f = Math.ceil(range.start * fps - 1e-6); f / fps <= range.end + 1e-6; f++) out.push({ t: f / fps, ...place(f / fps), score: 0.9 });
  return out;
}
function good(r: SwingPathResult) { assert.ok(r.ok, `expected a path, got ${r.ok ? '' : r.reason}`); return r; }
/** How far (px) the DRAWN curve is from the true head at time t. */
function missAt(pts: PathPt[], p: PathPt): number {
  const c = drawnCurve(pts);
  let d = Infinity;
  for (let i = 0; i + 1 < c.length; i++) for (let k = 0; k <= 8; k++) d = Math.min(d, Math.hypot(c[i].x + ((c[i + 1].x - c[i].x) * k) / 8 - p.x, c[i].y + ((c[i + 1].y - c[i].y) * k) / 8 - p.y));
  return d;
}
function worstMiss(r: SwingPathResult, place = truth): number {
  const g = good(r);
  let m = 0;
  for (let t = g.times[0]; t <= g.times[g.times.length - 1]; t += 0.005) m = Math.max(m, missAt(g.pts, place(t)));
  return m;
}

// ── The path ─────────────────────────────────────────────────────────────────

test('auto swing path: a clean track gives few points, each with its time, inside the section', () => {
  const r = good(buildSwingPath(clean(), STROKE, V));
  assert.equal(r.pts.length, r.times.length);
  assert.ok(r.pts.length >= 6 && r.pts.length <= MAX_POINTS, `${r.pts.length} points`);
  r.times.forEach((t, i) => assert.ok(i === 0 || t > r.times[i - 1], 'times increase'));
  assert.ok(r.times[0] >= STROKE.start - 1e-6 && r.times[r.times.length - 1] <= STROKE.end + 1e-6);
  assert.equal(r.missingStart, 0);
  assert.equal(r.missingEnd, 0);
  assert.ok(worstMiss(r) < 8, `${worstMiss(r)} px`);
});

test('auto swing path: shown during the stroke only, by the manual path\'s own rule', () => {
  const r = good(buildSwingPath(clean(), STROKE, V));
  assert.equal(swingPathVisibleAt(r.times, STROKE.start - 0.05), false);
  assert.equal(swingPathVisibleAt(r.times, S0 + FAKE_STROKE.contact), true);
  assert.equal(swingPathVisibleAt(r.times, STROKE.end + 0.05), false);
});

test('auto swing path: shake, false finds and a blurred head at contact, at 30, 60 and 240 pictures a second', () => {
  for (const fps of [30, 60, 240]) {
    const m = worstMiss(buildSwingPath(fakeTrack(STROKE, V, fps), STROKE, V));
    assert.ok(m < 20, `${fps} fps: ${m.toFixed(1)} px of ${V.width}`);
  }
});

test('auto swing path: the turn of the backswing and contact are not cut', () => {
  const rnd = seeded(3);
  const shaky = clean().map((p) => ({ ...p, x: p.x + (rnd() - 0.5) * 6, y: p.y + (rnd() - 0.5) * 6 }));
  const r = good(buildSwingPath(shaky, STROKE, V));
  for (const s of [FAKE_STROKE.turn, FAKE_STROKE.contact]) {
    const m = missAt(r.pts, truth(S0 + s));
    assert.ok(m < 7, `${s}: ${m.toFixed(1)} px`);
  }
});

test('auto swing path: a dead-sharp corner (there and back at a steady speed) keeps its tip', () => {
  const place = (t: number): PathPt => (t < 0.7 ? { x: 100 + 700 * t, y: 300 } : { x: 590 - 600 * (t - 0.7), y: 300 + 500 * (t - 0.7) });
  const r = good(buildSwingPath(clean({ start: 0, end: 1.4 }, 30, place), { start: 0, end: 1.4 }, V));
  assert.ok(missAt(r.pts, { x: 590, y: 300 }) < 12, `${missAt(r.pts, { x: 590, y: 300 })} px`);
});

test('auto swing path: a run of false finds elsewhere in the picture is stepped over', () => {
  const t = clean({ start: STROKE.start, end: STROKE.end }, 60);
  for (let i = 20; i < 25; i++) t[i] = { ...t[i], x: 650, y: 1200, score: 0.95 };
  const m = worstMiss(buildSwingPath(t, STROKE, V));
  assert.ok(m < 20, `${m.toFixed(1)} px`);
});

test('auto swing path: a small, far player works the same', () => {
  const place = (t: number): PathPt => { const p = truth(t); return { x: 300 + p.x * 0.15, y: 500 + p.y * 0.15 }; };
  const t = clean(STROKE, 30, place);
  t[12] = { ...t[12], x: t[12].x + 60, y: t[12].y - 50 };
  assert.ok(worstMiss(buildSwingPath(t, STROKE, V), place) < 4);
});

test('auto swing path: the section wins over what the detector also saw outside it', () => {
  const r = good(buildSwingPath(clean({ start: 0, end: 6 }), STROKE, V));
  assert.ok(r.times[0] >= STROKE.start - 1e-3 && r.times[r.times.length - 1] <= STROKE.end + 1e-3);
});

test('auto swing path: never a made-up path', () => {
  const t = clean();
  assert.deepEqual(buildSwingPath([], STROKE, V), { ok: false, reason: 'not-seen' });
  assert.deepEqual(buildSwingPath(t.map((p) => ({ ...p, score: 0.1 })), STROKE, V), { ok: false, reason: 'not-seen' }, 'low scores');
  assert.deepEqual(buildSwingPath(t.slice(0, 14), STROKE, V), { ok: false, reason: 'not-seen' }, 'only the backswing');
  assert.deepEqual(buildSwingPath(t.filter((_, i) => i < 14 || i > 26), STROKE, V), { ok: false, reason: 'not-seen' }, 'the whole forward swing missing');
  assert.deepEqual(buildSwingPath(t.map((p, i) => (i % 3 ? { ...p, score: 0 } : p)), STROKE, V), { ok: false, reason: 'not-seen' }, 'seen in one picture of three');
  const rnd = seeded(5);
  assert.equal(buildSwingPath(t.map((p) => ({ ...p, x: rnd() * V.width, y: rnd() * V.height })), STROKE, V).ok, false, 'noise');
  assert.deepEqual(buildSwingPath(t.map((p) => ({ ...p, x: 300, y: 400 })), STROKE, V), { ok: false, reason: 'no-swing' }, 'a head that does not move');
});

test('auto swing path: says which end of the section was not seen', () => {
  const r = good(buildSwingPath(clean().filter((p) => p.t < STROKE.end - 0.4), STROKE, V));
  assert.equal(r.missingStart, 0);
  assert.ok(r.missingEnd > 0.35 && r.missingEnd < 0.5);
});

test('auto swing path: bad numbers and doubles in the track do no harm', () => {
  const t = clean();
  const r = good(buildSwingPath([...t, { t: NaN, x: 1, y: 1, score: 1 }, { t: t[5].t, x: 5, y: 5, score: 0.4 }, { t: t[6].t, x: Infinity, y: 5, score: 1 }].reverse(), STROKE, V));
  assert.ok(r.pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.ok(worstMiss(r) < 8);
});

test('auto swing path: the curve used for thinning is the one the canvas draws', () => {
  const src = readFileSync('components/Canvas.tsx', 'utf8');
  assert.match(src, /for \(let i = 1; i < n - 1; i\+\+\) \{\s*const xMid = \(points\[i\]\.x \+ points\[i \+ 1\]\.x\) \/ 2;\s*const yMid = \(points\[i\]\.y \+ points\[i \+ 1\]\.y\) \/ 2;\s*ctx\.quadraticCurveTo\(points\[i\]\.x, points\[i\]\.y, xMid, yMid\);/);
});

// ── The section ──────────────────────────────────────────────────────────────

/** A skeleton whose right wrist moves at `speed(t)` torso lengths per second (torso = 100 px). */
function poses(speed: (t: number) => number, end: number, fps = 30): PoseSample[] {
  const out: PoseSample[] = [];
  let x = 0;
  for (let i = 0; i <= end * fps; i++) {
    x += (speed(i / fps) * 100) / fps;
    const kp = (name: string, px: number, py: number) => ({ name, x: px, y: py, score: 0.9 });
    out.push({ t: i / fps, kps: [kp('left_shoulder', 80, 100), kp('right_shoulder', 120, 100), kp('left_hip', 85, 200), kp('right_hip', 115, 200), kp('right_wrist', x, 150)] });
  }
  return out;
}
/** Still, backswing 1.0-1.5, a short turn, forward swing 1.6-2.2 (contact 1.9), still. */
const swing = (t: number) => (t > 1 && t < 1.5 ? 4 : t >= 1.6 && t < 2.2 ? 11 : 0.2);

test('stroke section: from the start of the backswing to the end of the follow-through, through the short turn', () => {
  const r = strokeRange({ t: 1.9, hand: 'right', poses: poses(swing, 4), duration: 4 });
  assert.ok(Math.abs(r.start - 1) < 0.1, `start ${r.start}`);
  assert.ok(Math.abs(r.end - 2.2) < 0.1, `end ${r.end}`);
});

test('stroke section: slow motion stretches with the clip', () => {
  const r = strokeRange({ t: 7.6, hand: 'right', poses: poses((t) => swing(t / 4) / 4, 16), duration: 16 });
  assert.ok(Math.abs(r.start - 4) < 0.4, `start ${r.start}`);
  assert.ok(Math.abs(r.end - 8.8) < 0.4, `end ${r.end}`);
  assert.equal(slowFactorOf([null, 12]), 1);
});

test('stroke section: no skeleton gives the usual length, inside the video, the take and half way to the next stroke', () => {
  assert.deepEqual(strokeRange({ t: 5, hand: 'right', poses: [], duration: 10 }), { start: 4, end: 5.6 });
  assert.deepEqual(strokeRange({ t: 0.5, hand: 'right', poses: [], duration: 0.9 }), { start: 0, end: 0.9 });
  assert.deepEqual(strokeRange({ t: 5, hand: 'right', poses: [], duration: 10, others: [4, 5.8], take: { lo: 0, hi: 5.3 } }), { start: 4.5, end: 5.3 });
});

test('stroke choices: in order, named, and the one at the playhead is proposed', () => {
  const c = strokeChoices({ shots: [{ t: 6, kind: 'backhand', hand: 'right' }, { t: 2, kind: 'forehand', hand: 'right' }], poses: [], duration: 9 });
  assert.deepEqual(c.map((x) => x.label), ['1 · Forehand', '2 · Backhand']);
  assert.equal(strokeNear(c, 6.3)?.n, 2);
  assert.equal(strokeNear(c, 0)?.n, 1);
  assert.equal(strokeNear([], 1), null);
});

test('section check: the coach\'s section wins; a long video needs one', () => {
  assert.deepEqual(checkSection({ start: 1, end: 2.5 }, 60), { ok: true, range: { start: 1, end: 2.5 } });
  assert.deepEqual(checkSection(null, 60), { ok: false, why: 'none' });
  assert.deepEqual(checkSection(null, 3), { ok: true, range: { start: 0, end: 3 } });
  assert.deepEqual(checkSection({ start: 0, end: 0.1 }, 60), { ok: false, why: 'short' });
  assert.deepEqual(checkSection({ start: 0, end: MAX_SECTION_S + 1 }, 60), { ok: false, why: 'long' });
  assert.deepEqual(checkSection(null, 0), { ok: false, why: 'none' });
});

// ── Wiring ───────────────────────────────────────────────────────────────────

test('auto swing path is off for users until the detector is plugged in', () => {
  assert.equal(ENABLE_AUTO_SWING_PATH, false);
  assert.equal(AUTO_SWING_PATH_DEMO, false);
  const page = readFileSync('app/analysis/page.tsx', 'utf8');
  assert.match(page, /onAutoSwingPath:\s+autoSwingOffered \? autoSwingPath\.toggle : undefined/);
});

test('the canvas stores it as the same stroke as the manual path', () => {
  const src = readFileSync('components/Canvas.tsx', 'utf8');
  const fields = (block: string) => [...block.matchAll(/^ {12}(\w+):/gm)].map((m) => m[1]);
  const manual = /const finishManualSwingPath = [\s\S]*?pushHistory\(\);/.exec(src)![0];
  const auto = /addSwingPath: \(videoPts, times\) => \{[\s\S]*?pushHistory\(\);/.exec(src)![0];
  assert.match(auto, /tool: 'manualSwing'/);
  assert.deepEqual(fields(auto), fields(manual));
});
