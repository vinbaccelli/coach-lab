import test from 'node:test'; import assert from 'node:assert/strict'; import { smoothTrack } from '@/lib/ownSkeleton/smooth';
const H = 200; let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
/** One joint: place(i) in pixels, noise in pixels, sureness. */
const run = (n: number, place: (i: number) => [number, number], noise = 0, sure: (i: number) => number = () => 0.8, o: { cuts?: number[]; fps?: number } = {}) => {
  const raw = Array.from({ length: n }, (_, i) => place(i).map((v) => v + noise * rnd())), r = smoothTrack({ n, joints: 1, xy: raw.flat(), sure: raw.map((_, i) => sure(i)), h: new Array(n).fill(H), ...o });
  return { raw, at: (i: number) => [r[2 * i], r[2 * i + 1]], off: (i: number) => Math.hypot(r[2 * i] - place(i)[0], r[2 * i + 1] - place(i)[1]) };
};
const shake = (at: (i: number) => number[], a: number, b: number) => { const v: number[] = []; for (let i = a; i < b; i++) v.push(Math.hypot(...[0, 1].map((k) => at(i - 1)[k] - 2 * at(i)[k] + at(i + 1)[k]))); return v.sort((p, q) => p - q)[v.length >> 1]; };
/** Still, then a swing of 0.25 s over 1.2 heights with a turn at the end, then still. */
const swing = (i: number): [number, number] => { const u = Math.min(1, Math.max(0, (i - 60) / 15)), s = u * u * (3 - 2 * u); return [300 + 1.2 * H * Math.sin(s * 1.9), 400 - 0.8 * H * (1 - Math.cos(s * 1.9))]; };
test('smoothing: a straight walk stays as it is', () => { const r = run(60, (i) => [100 + 2 * i, 300 - i]); for (let i = 0; i < 60; i++) assert.ok(r.off(i) < 0.01); });
test('smoothing: a quiet joint shakes at least five times less', () => { const r = run(120, () => [300, 400], 1.5); assert.ok(shake(r.at, 5, 115) < shake((i) => r.raw[i], 5, 115) / 5); });
test('smoothing: a fast swing is neither late nor cut short', () => {
  const r = run(140, swing, 1.5); for (let i = 0; i < 140; i++) assert.ok(r.off(i) < 0.03 * H, `picture ${i}: ${r.off(i)}`);
  const way = (at: (i: number) => number[]) => Math.hypot(at(75)[0] - at(60)[0], at(75)[1] - at(60)[1]); assert.ok(way(r.at) / way(swing) > 0.97);
  const mid = [68].map((i) => { let best = 0, d = 1e9; for (let k = i - 3; k <= i + 3; k += 0.1) { const q = swing(k), e = Math.hypot(q[0] - r.at(i)[0], q[1] - r.at(i)[1]); if (e < d) { d = e; best = k - i; } } return best; })[0]; assert.ok(Math.abs(mid) < 0.5, `late by ${mid}`);
});
test('smoothing: one wild unsure place does not pull the path', () => { const n = 60, xy = Array.from({ length: n }, (_, i) => (i === 30 ? [420, 300] : [300, 400])).flat(), r = smoothTrack({ n, joints: 1, xy, sure: Array.from({ length: n }, (_, i) => (i === 30 ? 0.13 : 0.8)), h: new Array(n).fill(H) }); assert.ok(Math.hypot(r[60] - 300, r[61] - 400) < 2, `${r[60]} ${r[61]}`); });
test('smoothing: nothing shown stays nothing, and its place is not read', () => { const r = run(60, (i) => (i >= 20 && i < 40 ? [NaN, NaN] : [100 + i, 200]), 0, (i) => (i >= 20 && i < 40 ? 0 : 0.8)); for (let i = 0; i < 60; i++) assert.equal(Number.isNaN(r.at(i)[0]), i >= 20 && i < 40); assert.ok(r.off(19) < 0.05 && r.off(40) < 0.05); });
test('smoothing: a scene cut is not smoothed over', () => { const r = run(60, (i) => (i < 30 ? [100, 100] : [500, 300]), 0, undefined, { cuts: [30] }); for (let i = 0; i < 60; i++) assert.ok(r.off(i) < 0.01); });
test('smoothing: at 30 pictures per second the same swing is kept', () => { const r = run(70, (i) => swing(2 * i), 1.5, undefined, { fps: 30 }); for (let i = 0; i < 70; i++) assert.ok(r.off(i) < 0.04 * H, `picture ${i}: ${r.off(i)}`); });
test('smoothing: very short clips and no pictures', () => { assert.equal(smoothTrack({ n: 0, joints: 17, xy: [], sure: [], h: [] }).length, 0); const r = run(3, (i) => [i, i]); assert.ok(r.off(1) < 1e-9); });
