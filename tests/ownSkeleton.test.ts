import test from 'node:test'; import assert from 'node:assert/strict';
import { joinSkeleton } from '@/lib/ownSkeleton/join'; import { PLACES } from '@/lib/ownSkeleton/maps'; import { shares } from '@/lib/ownSkeleton/picture'; import { bodySure, PlayerFollower, quantile, type PlayerFinder, type Three } from '@/lib/ownSkeleton/follow';
import { followsLock } from '@/lib/ownSkeleton/pass'; import type { OwnPose } from '@/lib/ownSkeleton'; import { JOINTS } from '@/lib/ownSkeleton/net';
const BODY: Array<[number, number]> = [[0, -88], [-2, -90], [2, -90], [-5, -88], [5, -88], [-10, -73], [10, -73], [-20, -54], [20, -54], [-24, -36], [24, -36], [-7, -45 + 38], [7, -45 + 38], [-8, 16], [8, 16], [-9, 42], [9, 42]].map(([x, y]) => [x * 2 + 300, y * 2 + 300]);
const H = 270;
/** n pictures of a body walking right; `edit` may change a picture's places. */
function track(n: number, edit: (i: number, set: (j: number, k: number, x: number, y: number, w: number) => void) => void = () => {}) {
  const xy = new Float32Array(n * 17 * PLACES * 2), w = new Float32Array(n * 17 * PLACES);
  for (let i = 0; i < n; i++) {
    const set = (j: number, k: number, x: number, y: number, v: number) => { const o = (i * 17 + j) * PLACES + k; xy[2 * o] = x; xy[2 * o + 1] = y; w[o] = v; };
    BODY.forEach(([x, y], j) => { for (let k = 0; k < PLACES; k++) set(j, k, x + i, y, k ? 0 : 0.8); }); edit(i, set);
  }
  return { n, xy, w, h: new Array(n).fill(H) };
}
const off = (r: { xy: Float64Array }, i: number, j: number) => Math.hypot(r.xy[(i * 17 + j) * 2] - BODY[j][0] - i, r.xy[(i * 17 + j) * 2 + 1] - BODY[j][1]);

test('joining: a clean walk comes out as it went in', () => { const r = joinSkeleton(track(40)); for (let i = 0; i < 40; i++) for (let j = 0; j < 17; j++) assert.ok(off(r, i, j) < 0.01); });
test('joining: knees that trade names for three pictures are put right', () => {
  const r = joinSkeleton(track(40, (i, set) => { if (i >= 18 && i < 21) { const [a, b] = [BODY[13], BODY[14]]; set(13, 0, b[0] + i, b[1], 0.5); set(13, 1, a[0] + i, a[1], 0.4); set(14, 0, a[0] + i, a[1], 0.5); set(14, 1, b[0] + i, b[1], 0.4); } }));
  for (let i = 17; i < 22; i++) for (const j of [13, 14]) assert.ok(off(r, i, j) < 1, `picture ${i} joint ${j}: ${off(r, i, j)}`);
});
test('joining: arms the net names the wrong way round for ten pictures of a swing keep their side', () => {
  const r = joinSkeleton(track(60, (i, set) => { if (i >= 25 && i < 35) for (const [l, q] of [[5, 6], [7, 8], [9, 10]]) { const a = BODY[l], b = BODY[q]; set(l, 0, b[0] + i, b[1], 0.9); set(q, 0, a[0] + i, a[1], 0.9); } }));
  for (let i = 0; i < 60; i++) for (let j = 5; j < 11; j++) assert.ok(off(r, i, j) < 2, `${i} ${j} ${off(r, i, j)}`);
});
test('joining: a gap of 5 pictures is bridged, one of 12 stays empty', () => {
  const hole = (len: number) => joinSkeleton(track(60, (i, set) => { if (i >= 20 && i < 20 + len) for (let k = 0; k < PLACES; k++) set(9, k, BODY[9][0] + i, BODY[9][1], 0.01); }));
  assert.ok(off(hole(5), 22, 9) < 1); assert.ok(Number.isNaN(hole(12).xy[(26 * 17 + 9) * 2]));
});
test('joining: a lone jump is not shown where it jumped to', () => { const r = joinSkeleton(track(40, (i, set) => { if (i === 20) set(16, 0, BODY[16][0] + 150, BODY[16][1] - 60, 0.8); })); const d = off(r, 20, 16); assert.ok(Number.isNaN(d) || d < 3, String(d)); });
test('joining: nothing is smoothed or bridged across a scene cut', () => {
  const t = track(40); for (let i = 20; i < 40; i++) for (let o = i * 17 * PLACES; o < (i + 1) * 17 * PLACES; o++) t.xy[2 * o] += 400;
  const r = joinSkeleton({ ...t, cuts: [20] }); for (const j of [0, 9, 15]) { assert.ok(off(r, 19, j) < 0.5); assert.ok(Math.abs(off(r, 20, j) - 400) < 0.5); }
});
test('joining: no pictures', () => assert.equal(joinSkeleton({ n: 0, xy: [], w: [], h: [] }).xy.length, 0));
test('box shares: sum 1 inside, nothing outside, never thinner than a pixel', () => {
  for (const s of [0.3, 0.7, 1, 1.8]) for (const q of shares(200, 100, s, 20)) { let t = 0; for (let j = 1; j < q.length; j += 2) t += q[j]; assert.ok(Math.abs(t - 1) < 1e-9); }
  assert.equal(shares(200, -100, 1, 20)[0].length, 0);
});
test('sureness: a body that does not fit its window counts a third', () => { const w = new Float32Array(17 * PLACES).fill(0.9); assert.ok(bodySure(BODY, w, H) > 0.85); assert.ok(bodySure(BODY, w, H * 3) < 0.3); });
test('quantile', () => { assert.equal(quantile([1, 2, 3, 4, 5], 0.75), 4); assert.equal(quantile([1, 2], 0.75), 1.75); });

/** A net that sees the body when `there(i)`; finds with the given sureness. */
function fake(there: (i: number) => boolean, found: (i: number) => number) {
  let i = -1; const f = { find: async () => ({ win: { x: 300 + i + 1, y: 300, h: H }, sure: found(i + 1) }), look: async (_: Three, [win]: Array<{ x: number; y: number; h: number }>) => { i = F.pictures - 1; const s = there(i) ? 0.9 : 0.05, w = new Float32Array(17 * PLACES).fill(s); return [{ places: { xy: new Float32Array(17 * PLACES * 2), w }, y: BODY.map(([x, y]) => [x + i, y]), win, sure: s }]; } };
  const F = new PlayerFollower(f as unknown as PlayerFinder); return { F, run: async (n: number) => { const g: boolean[] = []; for (let k = 0; k < n; k++) { i = k - 1; g.push(await F.step([] as unknown as Three)); } return g; } };
}
test('following: the window goes along; four unsure pictures are a loss, found again at the next sure search', async () => {
  const { F, run } = fake((i) => i < 30 || i >= 45, (i) => (i < 45 && i > 0 ? 0.5 : 0.8)), g = await run(80);
  assert.deepEqual(F.losses, [33]); assert.deepEqual(F.searches, [0, 34, 44, 54]); assert.ok(g[29] && !g[40] && g[60]); assert.ok(Math.abs(F.window!.x - 379) < 3, String(F.window!.x));
});
test('following: 60% is enough only after five unsure searches', async () => { const { F, run } = fake(() => true, () => 0.65); await run(70); assert.deepEqual(F.searches, [0, 10, 20, 30, 40, 50]); });
test('following: after a scene cut the player is looked for at once and the stretches are joined apart', async () => {
  const { F, run } = fake(() => true, () => 0.9); await run(20); F.restart(); await run(20); assert.deepEqual(F.searches, [0, 20]); assert.deepEqual(F.losses, []); assert.ok(F.join().sure[19 * 17 + 9] >= 0 && F.pictures === 40);
});

const stand = (t: number, x: number): OwnPose => ({ t, kps: BODY.map(([a, b], j) => ({ name: JOINTS[j], x: a - 300 + x, y: b, score: 0.9 })) });
test('AI Track: with a locked player our skeleton is used only when it follows that player', () => {
  const frame = { w: 1000, h: 600 }, poses = [stand(1, 300), stand(1.02, 302)], at = (x: number) => ({ t: 1, point: { x: x / 1000, y: 0.5 }, box: null, kps: null });
  assert.equal(followsLock(poses, null, frame), true);
  assert.equal(followsLock(poses, at(300), frame), true);
  assert.equal(followsLock(poses, at(800), frame), false, 'somebody else was locked');
  assert.equal(followsLock(poses, { ...at(300), t: 3 }, frame), false, 'no picture at the moment of the lock');
});
