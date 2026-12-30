// AI Analytics E5: marking the court AND the net (lib/analytics/calibration/camera.ts), with a made-up camera behind the baseline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asFloorCalibration, DOUBLES_POST_OFFSET, NET_POST_OFFSET, backProject, calibrateCamera, courtLines, markWorld, netHeightAt, projectPoint, type Mark, type MarkName, type Mat34 } from '@/lib/analytics/calibration/camera';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; }; }

// A real pinhole camera: 7 m behind the near baseline, 2.2 m high, looking at the far court; 1280x720, f = 1100 px.
const C = [4.1, -7, 2.2], target = [4.1, 14, 0.8], f = 1100;
const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
const fwd = unit(sub(target, C)), right = unit(cross(fwd, [0, 0, 1])), up = cross(right, fwd);
const R = [right, up.map((x) => -x), fwd];
const Rt = R.map((row) => [...row, -dot(row, C)]);
const K = [[f, 0, 640], [0, f, 360], [0, 0, 1]];
const TRUE_P: Mat34 = K.map((kr) => [0, 1, 2, 3].map((c) => kr[0] * Rt[0][c] + kr[1] * Rt[1][c] + kr[2] * Rt[2][c]));

const ALL: MarkName[] = ['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'far_center_service', 'net_left_base', 'net_right_base', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_centre_top', 'near_left_service', 'near_right_service'];
function marks(names: MarkName[], noise = 0, seed = 1): Mark[] {
  const r = rng(seed);
  return names.map((name) => { const q = projectPoint(TRUE_P, markWorld(name))!; return { name, image: { x: q.x + noise * r(), y: q.y + noise * r() } }; });
}

test('camera: exact marks recover the whole camera (any 3D point, and back from a pixel at a height)', () => {
  const c = calibrateCamera(marks(ALL))!;
  assert.ok(c.P && c.rmsPx < 1e-6 && c.raisedRmsPx! < 1e-6, `rms ${c.rmsPx} / ${c.raisedRmsPx}`);
  for (const w of [{ x: 3, y: 5, z: 1.2 }, { x: 6, y: 18, z: 0.4 }, { x: 4, y: 11.885, z: 1.5 }]) {
    const a = projectPoint(c.P!, w)!, b = projectPoint(TRUE_P, w)!;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.01, `projection off by ${Math.hypot(a.x - b.x, a.y - b.y)} px`);
    const back = backProject(c.P!, b, w.z)!;
    assert.ok(Math.hypot(back.x - w.x, back.y - w.y) < 0.005, 'a pixel and its height give the point back');
  }
});

test('camera: marks off by 1.5 px keep a 3D point within ~1 px (median) and ~2.4 px (90%), measured', () => {
  const errs: number[] = [];
  for (let seed = 1; seed <= 60; seed++) {
    const c = calibrateCamera(marks(ALL, 1.5, seed))!;
    for (const w of [{ x: 3, y: 5, z: 1.2 }, { x: 6, y: 16, z: 0.8 }, { x: 4, y: 11.885, z: 1.3 }]) {
      const a = projectPoint(c.P!, w)!, b = projectPoint(TRUE_P, w)!;
      errs.push(Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  errs.sort((x, y) => x - y);
  assert.ok(errs[Math.floor(errs.length / 2)] < 2, `median ${errs[Math.floor(errs.length / 2)].toFixed(1)} px`);
  assert.ok(errs[Math.floor(errs.length * 0.9)] < 5, `90% ${errs[Math.floor(errs.length * 0.9)].toFixed(1)} px`);
});

test('camera: floor marks alone give the court map but no camera; fewer than 4 floor marks give nothing', () => {
  const floorOnly = calibrateCamera(marks(['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'net_left_base']))!;
  assert.equal(floorOnly.P, null);
  assert.equal(floorOnly.raisedMarks, 0);
  assert.ok(asFloorCalibration(floorOnly).toCourt.length === 9);
  assert.equal(calibrateCamera(marks(['far_left_baseline', 'far_right_baseline', 'far_left_service'])), null);
  // one raised mark is not enough to fix the height direction
  assert.equal(calibrateCamera(marks(['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service', 'net_centre_top']))!.P, null);
});

test('camera: with 6+ floor marks the badly placed one is named', () => {
  const m = marks(ALL.filter((n) => markWorld(n).z === 0), 0.5, 3);
  m[2] = { ...m[2], image: { x: m[2].image.x + 30, y: m[2].image.y - 20 } };
  const c = calibrateCamera(m)!;
  assert.equal(c.worst.name, m[2].name);
  assert.ok(c.worst.px > 10);
});

test('camera: net height is 0.914 m at the centre and 1.07 m at the posts', () => {
  assert.ok(Math.abs(netHeightAt(4.115) - 0.914) < 1e-9);
  assert.ok(Math.abs(netHeightAt(-0.914) - 1.07) < 1e-9 && Math.abs(netHeightAt(9.144) - 1.07) < 1e-9);
  assert.ok(netHeightAt(2) > 0.914 && netHeightAt(2) < 1.07);
});

test('camera: the court lines to draw over the video (8 on the floor, plus the net top once the height is known)', () => {
  assert.equal(courtLines(calibrateCamera(marks(['far_left_baseline', 'far_right_baseline', 'far_left_service', 'far_right_service']))!).length, 8);
  const full = courtLines(calibrateCamera(marks(ALL))!);
  assert.equal(full.length, 10);
  const trueTop = projectPoint(TRUE_P, markWorld('net_centre_top'))!;
  assert.ok(full.some(([a, b]) => [a, b].some((p) => Math.hypot(p.x - trueTop.x, p.y - trueTop.y) < 0.01)), 'the net top passes through the centre mark');
});

test('net posts: the big outer posts or the thin singles sticks, whichever was marked, give the right court (KNOWN_ISSUES 117)', () => {
  // Places read by eye from the user's own back-view clip (IMG_6768), whose net has both kinds.
  const base: Array<[MarkName, number, number]> = [['near_left_baseline', 199, 562.5], ['near_right_baseline', 1079, 541.5], ['near_left_service', 306, 463], ['near_right_service', 915, 451], ['near_center_service', 616, 457],
    ['far_left_service', 403, 370], ['far_right_service', 754, 365], ['far_center_service', 586, 368], ['far_left_baseline', 421, 352], ['far_right_baseline', 730, 349.5], ['net_centre_base', 597, 400], ['net_centre_top', 596, 351]];
  const outer: typeof base = [['net_left_base', 233, 406], ['net_right_base', 943, 396], ['net_left_top', 233, 348], ['net_right_top', 944, 339]];
  const sticks: typeof base = [['net_left_base', 312, 405], ['net_right_base', 868, 396], ['net_left_top', 310, 346], ['net_right_top', 869, 340]];
  for (const [posts, offset] of [[outer, DOUBLES_POST_OFFSET], [sticks, NET_POST_OFFSET]] as const) {
    const c = calibrateCamera([...base, ...posts].map(([name, x, y]) => ({ name, image: { x, y } })))!;
    assert.equal(c.postOffset, offset);
    assert.ok(c.rmsPx < 4, `floor error ${c.rmsPx} px`);
    const [a] = courtLines(c)[2]; // the left sideline starts at the near left corner
    assert.ok(Math.hypot(a.x - 199, a.y - 562.5) < 5, `left corner drawn at ${a.x}, ${a.y}`);
  }
});
