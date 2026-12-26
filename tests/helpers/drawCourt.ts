/**
 * Drawn courts with a known camera, to test the court finder (lib/analytics/calibration/findCourt.ts) without anybody's picture.
 * Every pixel is a ray: the floor (surface, paint, wear, shadow), the net (tape, mesh, posts), a back wall with writing, stands, people.
 */
import type { Picture } from '@/lib/analytics/calibration/findCourt';

export interface Scene {
  w: number; h: number; f: number; cam: [number, number, number]; look: [number, number, number]; roll: number; bend: number;
  inside: [number, number, number]; outside: [number, number, number]; paint: number; wear: number; shadow: number; texture: number;
  noise: number; blur: number; sticks: boolean; people: number; stands: boolean; seed: number;
  /** Where the lens looks, from the picture's middle (px): not 0 in a clip that was cropped. */
  off: [number, number];
}

export function random(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };

const W = 8.23, L = 23.77, N = L / 2, A = 1.372, POST = 0.914 + A;

function axes(s: Scene): { r: V3; d: V3; f: V3 } {
  const f = unit(sub(s.look, s.cam)), r0 = unit(crs(f, [0, 0, 1])), d0 = crs(f, r0), c = Math.cos(s.roll), n = Math.sin(s.roll);
  return { r: [0, 1, 2].map((i) => r0[i] * c + d0[i] * n) as V3, d: [0, 1, 2].map((i) => d0[i] * c - r0[i] * n) as V3, f };
}

/** Where a court point shows in the picture (null behind the camera). */
export function trueSpot(s: Scene, x: number, y: number, z: number): { x: number; y: number } | null {
  const a = axes(s), v = sub([x, y, z], s.cam), k = dot(v, a.f);
  if (k < 0.05) return null;
  const u = (s.f * dot(v, a.r)) / k, t = (s.f * dot(v, a.d)) / k, S = Math.max(s.w, s.h), b = 1 + (s.bend * (u * u + t * t)) / (S * S);
  return { x: s.w / 2 + s.off[0] + u * b, y: s.h / 2 + s.off[1] + t * b };
}

export function drawCourt(s: Scene): Picture {
  const { w, h } = s, a = axes(s), rnd = random(s.seed), out = new Float32Array(w * h * 3), S = Math.max(w, h);
  const T = 256, tex = new Float32Array(T * T); for (let i = 0; i < T * T; i++) tex[i] = rnd() - 0.5;
  const tx = (x: number, y: number) => tex[((Math.floor(y) & 255) << 8) | (Math.floor(x) & 255)];
  const soft = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), p = x - i, q = y - j; return (tx(i, j) * (1 - p) + tx(i + 1, j) * p) * (1 - q) + (tx(i, j + 1) * (1 - p) + tx(i + 1, j + 1) * p) * q; };
  const inY = (y: number, c0: number, c1: number) => y >= c0 && y <= c1;
  const wide = 0.05 + 0.05 * rnd(), wallY = L + 5 + 3 * rnd(), wallH = 2 + 2 * rnd(), dark = rnd() < 0.7, wallX = 5 + 4 * rnd(), shA = rnd() * 3, shB = (rnd() - 0.5) * 8 + N;
  const folk = Array.from({ length: s.people }, () => ({ x: -2 + rnd() * 12, y: rnd() < 0.6 ? -1 + rnd() * 4 : L - 2 + rnd() * 4, c: [rnd() * 255, rnd() * 255, rnd() * 255] as V3, t: rnd() < 0.5 }));
  const top = (x: number) => { const half = W / 2 + (s.sticks ? 0.914 : POST), d = Math.abs(x - W / 2); return d < half ? 0.914 + (0.156 * d) / half : 1.07 - 0.02 * (d - half); };
  const floor = (x: number, y: number): V3 => {
    const court = x > -A && x < W + A && y > 0 && y < L;
    let c: V3 = [...(court ? s.inside : s.outside)] as V3;
    const g = s.texture * (soft(x * 9, y * 9) * 40 + soft(x * 1.3 + 50, y * 1.3) * 40 + tx(x * 60, y * 60) * 20);
    c = [c[0] + g, c[1] + g, c[2] + g];
    const along = inY(y, 0, L) && (inY(x, -A, -A + 0.05) || inY(x, W + A - 0.05, W + A) || inY(x, 0, 0.05) || inY(x, W - 0.05, W));
    const base = inY(x, -A, W + A) && (inY(y, 0, wide) || inY(y, L - wide, L));
    const serv = inY(x, 0, W) && (inY(y, N - 6.4, N - 6.35) || inY(y, N + 6.35, N + 6.4));
    const mid = inY(x, W / 2 - 0.025, W / 2 + 0.025) && (inY(y, N - 6.4, N + 6.4) || inY(y, 0, 0.1) || inY(y, L - 0.1, L));
    if (along || base || serv || mid) {
      const worn = Math.max(0, Math.min(1, s.wear * (1 + 2.4 * soft(x * 2.2 + 9, y * 2.2) + 1.2 * tx(x * 30, y * 30)))), k = s.paint * (1 - worn);
      c = [c[0] + (238 - c[0]) * k, c[1] + (238 - c[1]) * k, c[2] + (232 - c[2]) * k];
    }
    if (s.shadow && (y + shA * (x - 4) > shB ? 1 : 0) !== (Math.sin(x * 1.7 + shA) + Math.sin(y * 0.9) > 1.35 ? 1 : 0)) { const k = 1 - s.shadow; c = [c[0] * k, c[1] * k, c[2] * k + 6]; }
    return c;
  };
  const ray = (px: number, py: number): V3 => {
    let u = px - w / 2 - s.off[0], t = py - h / 2 - s.off[1];
    // Undo the lens.
    let k = 1; for (let i = 0; i < 4; i++) k = 1 + (s.bend * (u * u + t * t)) / (k * k * S * S); u /= k; t /= k;
    const v: V3 = [0, 1, 2].map((i) => (a.r[i] * u + a.d[i] * t) / s.f + a.f[i]) as V3;
    // Nearest thing first: floor, wall, people, net.
    let best = Infinity, col: V3 = [150, 190, 235];
    if (v[2] < -1e-6) { best = -s.cam[2] / v[2]; const x = s.cam[0] + best * v[0], y = s.cam[1] + best * v[1]; col = floor(x, y); }
    const wall = (q: number, p: number, up: number, hgt: number) => {
      if (q <= 0 || q >= best) return;
      if (up > hgt) { if (!s.stands || up > hgt + 7) return; const seat = tx(p * 2, up * 2.5); best = q; col = seat > 0.1 ? [120 + 400 * tx(p * 5, up * 5), 110 + 300 * tx(p * 5 + 40, up * 5), 120 + 300 * tx(p * 5, up * 5 + 77)] : [30, 50, 90 + 40 * seat]; if (Math.abs(((p % 9) + 9) % 9 - 1) < 0.35) col = [150, 150, 150]; return; }
      if (up < 0) return;
      best = q; col = dark ? [22, 34, 52] : [40, 95, 60];
      const m = ((p % 4) + 4) % 4; if (m > 0.8 && m < 2.6 && up > hgt * 0.45 && up < hgt * 0.75 && tx(p * 6, up * 5) > -0.05) col = [225, 225, 225];
      if (up > hgt - 0.08) col = [205, 205, 205];
    };
    if (v[1] > 1e-6) { const q = (wallY - s.cam[1]) / v[1]; wall(q, s.cam[0] + q * v[0], s.cam[2] + q * v[2], wallH); }
    if (v[1] < -1e-6) { const q = (-9 - s.cam[1]) / v[1]; wall(q, s.cam[0] + q * v[0], s.cam[2] + q * v[2], wallH); }
    for (const X of [-A - wallX, W + A + wallX]) if (Math.abs(v[0]) > 1e-6 && (X - s.cam[0]) * (W / 2 - s.cam[0]) < 0 || Math.abs(X - W / 2) > Math.abs(s.cam[0] - W / 2)) { const q = (X - s.cam[0]) / v[0]; wall(q, s.cam[1] + q * v[1], s.cam[2] + q * v[2], wallH * 0.6); }
    for (const m of folk) {
      const q = (m.y - s.cam[1]) / v[1]; if (q <= 0 || q >= best) continue;
      const x = s.cam[0] + q * v[0] - m.x, z = s.cam[2] + q * v[2]; if (z < 0 || z > 1.85) continue;
      if (z > 1.55 ? Math.hypot(x, z - 1.7) < 0.13 : z > 0.9 ? Math.abs(x) < 0.24 : Math.abs(Math.abs(x) - 0.14) < 0.09) { best = q; col = z > 1.55 ? [200, 160, 130] : z > 0.9 ? m.c : z > 0.5 ? (m.t ? [240, 240, 240] : [30, 30, 40]) : [195, 150, 120]; }
    }
    const q = (N - s.cam[1]) / v[1];
    if (q > 0 && q < best) {
      const x = s.cam[0] + q * v[0], z = s.cam[2] + q * v[2];
      if (z > 0 && z < 1.1 && (Math.abs(x + POST) < 0.05 || Math.abs(x - W - POST) < 0.05)) return [40, 50, 48];
      if (x > -POST && x < W + POST && z > 0 && z < top(x)) {
        if (z > top(x) - 0.058) return [228, 230, 226];
        if (Math.abs(x - W / 2) < 0.025) return [215, 215, 212];
        if (s.sticks && (Math.abs(x + 0.914) < 0.025 || Math.abs(x - W - 0.914) < 0.025)) return [30, 36, 40];
        const m = 0.68; return [col[0] * m + 8, col[1] * m + 8, col[2] * m + 9];
      }
    }
    return col;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    for (const [i, j] of [[0.17, 0.33], [0.5, 0.83], [0.83, 0.17], [0.67, 0.5]]) { const c = ray(x + i, y + j); out[o] += c[0] / 4; out[o + 1] += c[1] / 4; out[o + 2] += c[2] / 4; }
  }
  // A little blur (video), then grain.
  let img = out;
  if (s.blur > 0) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const n = new Float32Array(img.length), b = s.blur;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l = (Math.max(0, y - dy) * w + Math.max(0, x - dx)) * 3, r = (Math.min(h - 1, y + dy) * w + Math.min(w - 1, x + dx)) * 3, o = (y * w + x) * 3; for (let c = 0; c < 3; c++) n[o + c] = (img[o + c] + b * (img[l + c] + img[r + c])) / (1 + 2 * b); }
    img = n;
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const g = s.noise * (rnd() + rnd() - 1) * 2; for (let c = 0; c < 3; c++) data[i * 4 + c] = img[i * 3 + c] + g + s.noise * (rnd() - 0.5); data[i * 4 + 3] = 255; }
  return { data, width: w, height: h };
}

const SURFACES: Array<[V3, V3]> = [[[45, 95, 150], [45, 95, 150]], [[40, 80, 130], [60, 140, 200]], [[70, 120, 80], [70, 120, 80]], [[60, 110, 75], [160, 80, 60]], [[185, 95, 60], [185, 95, 60]], [[170, 80, 50], [175, 85, 52]], [[110, 85, 140], [60, 110, 80]], [[45, 90, 140], [70, 125, 85]], [[95, 130, 70], [100, 135, 72]], [[130, 135, 140], [120, 125, 130]]];

/** A scene of one of the kinds a coach films. */
export function scene(kind: 'back' | 'low' | 'side' | 'corner' | 'near' | 'hard' | 'crop', seed: number): Scene {
  const r = random(seed * 7919 + kind.length * 131 + kind.charCodeAt(0)), tall = r() < 0.4, w = tall ? 540 : 960, h = tall ? 960 : 540;
  const [inside, outside] = SURFACES[Math.floor(r() * SURFACES.length)], b = (lo: number, hi: number) => lo + r() * (hi - lo);
  let cam: V3, look: V3, f = b(0.6, 1.15) * 960;
  if (kind === 'back' || kind === 'hard' || kind === 'crop') { cam = [b(0, 8.2), b(-13, -4), b(2.2, 7)]; look = [W / 2 + b(-1.5, 1.5), b(9, 14), b(0, 1)]; }
  else if (kind === 'low') { cam = [b(1, 7.2), b(-9, -4), b(1.1, 1.9)]; look = [W / 2 + b(-1, 1), b(11, 16), b(0.2, 1)]; }
  else if (kind === 'side') { const s = r() < 0.5; cam = [s ? b(-9, -5) : b(13, 17), b(3, 12), b(2.2, 6)]; look = [W / 2 + b(-1, 1), b(9, 14), 0]; f = b(0.5, 0.8) * 960; }
  else if (kind === 'corner') { const s = r() < 0.5; cam = [s ? b(-7, -3) : b(11, 15), b(-8, -3), b(2.2, 6)]; look = [W / 2 + b(-1, 1), b(8, 13), 0]; }
  else { cam = [b(-1, 9), b(-3.5, -1.5), b(1.6, 3)]; look = [b(1, 7), b(10, 16), b(0, 1)]; }
  const hard = kind === 'hard';
  return { w, h, f, cam, look, roll: b(-0.04, 0.04), bend: r() < 0.5 ? b(0, 0.1) : b(-0.05, 0.02), inside, outside, paint: hard ? b(0.45, 0.8) : b(0.75, 1), wear: hard ? b(0.2, 0.6) : r() < 0.4 ? b(0, 0.25) : 0, shadow: hard ? b(0.2, 0.5) : r() < 0.35 ? b(0.1, 0.4) : 0, texture: hard ? b(0.3, 1) : b(0.05, 0.5), noise: b(0.5, hard ? 5 : 3), blur: b(0, 0.5), sticks: r() < 0.4, people: Math.floor(r() * 5), stands: r() < 0.6, seed, off: kind === 'crop' ? [b(-0.3, 0.3) * w, b(-0.15, 0.15) * h] : [0, 0] };
}
