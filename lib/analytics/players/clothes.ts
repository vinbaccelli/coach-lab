/**
 * AI Analytics, both players: what a person wears, as nine numbers (shirt, shorts and lower legs: brightness and two colour differences each).
 * Tells the player from a ball kid, a coach, a line judge or somebody walking behind them; compared part by part, so a body put together from two people shows. Never leaves the device and is not kept. Pure, unit-tested.
 */
import type { Kp } from '@/lib/analytics/shots';

/** One picture, or the part of it that was kept: video px = x + column / scale. */
export interface Picture { t: number; x: number; y: number; scale: number; w: number; h: number; rgba: Uint8ClampedArray }
/** Shirt, shorts, and lower legs when they were seen (long trousers or bare). */
export type Clothes = number[];

/** Closer than this = the same clothes; further than OTHER_CLOTHES = somebody else. Measured on four clips (docs/BOTH_PLAYERS_2026-12-24.md). */
export const SAME_CLOTHES = 30, OTHER_CLOTHES = 45;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

function patch(pic: Picture, pts: Array<[number, number]>): [number, number, number] | null {
  const Y: number[] = [], B: number[] = [], R: number[] = [];
  for (const [vx, vy] of pts) {
    const x = Math.round((vx - pic.x) * pic.scale), y = Math.round((vy - pic.y) * pic.scale);
    if (x < 0 || y < 0 || x >= pic.w || y >= pic.h) continue;
    const i = 4 * (y * pic.w + x), r = pic.rgba[i], g = pic.rgba[i + 1], b = pic.rgba[i + 2], l = 0.299 * r + 0.587 * g + 0.114 * b;
    Y.push(l); B.push(0.564 * (b - l)); R.push(0.713 * (r - l));
  }
  return Y.length >= 6 ? [median(Y), median(B), median(R)] : null;
}

export function clothesOf(pic: Picture, kps: readonly Kp[]): Clothes | null {
  const k = (n: string) => kps.find((q) => q.name === n) ?? null;
  const ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip'), lk = k('left_knee'), rk = k('right_knee');
  if (!ls || !rs || !lh || !rh || !lk || !rk) return null;
  const at = (a: Kp, b: Kp, u: number): [number, number] => [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
  const shirt: Array<[number, number]> = [], shorts: Array<[number, number]> = [];
  for (const u of [0.2, 0.35, 0.5, 0.65, 0.8]) { const p = at(ls, lh, u), q = at(rs, rh, u); for (const v of [0.15, 0.4, 0.6, 0.85]) shirt.push([p[0] + (q[0] - p[0]) * v, p[1] + (q[1] - p[1]) * v]); }
  for (const u of [0.05, 0.15, 0.25, 0.35, 0.45]) for (const [a, b] of [[lh, lk], [rh, rk]] as const) { const p = at(a, b, u); shorts.push(p, [p[0] + 1 / pic.scale, p[1]]); }
  const la = k('left_ankle'), ra = k('right_ankle'), legs: Array<[number, number]> = [];
  if (la && ra) for (const u of [0.15, 0.3, 0.45, 0.6, 0.75]) legs.push(at(lk, la, u), at(rk, ra, u));
  const a = patch(pic, shirt), b = patch(pic, shorts), c = patch(pic, legs);
  return a && b ? [...a, ...b, ...(c ?? [])] : null;
}

/** Shirt and shorts of the left and of the right half of a body, as `clothesOf`: two people in one skeleton differ here first, the middle value of the whole hides it. */
export function halvesOf(pic: Picture, kps: readonly Kp[]): Clothes[] {
  const k = (n: string) => kps.find((q) => q.name === n) ?? null, out: Clothes[] = [];
  const mid = (a: Kp, b: Kp) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const ls = k('left_shoulder'), rs = k('right_shoulder'), lh = k('left_hip'), rh = k('right_hip');
  if (!ls || !rs || !lh || !rh) return out;
  const top = mid(ls, rs), low = mid(lh, rh), px = 1 / pic.scale;
  for (const [s, h, n] of [[ls, lh, k('left_knee')], [rs, rh, k('right_knee')]] as const) {
    if (!n) continue;
    const shirt: Array<[number, number]> = [], shorts: Array<[number, number]> = [];
    for (const u of [0.2, 0.35, 0.5, 0.65, 0.8]) for (const v of [0.35, 0.65, 0.9]) { const x = s.x + (h.x - s.x) * u, y = s.y + (h.y - s.y) * u, mx = top.x + (low.x - top.x) * u, my = top.y + (low.y - top.y) * u; shirt.push([mx + (x - mx) * v, my + (y - my) * v]); }
    for (const u of [0.05, 0.15, 0.25, 0.35, 0.45]) for (const d of [-0.5, 0.5]) shorts.push([h.x + (n.x - h.x) * u + d * px, h.y + (n.y - h.y) * u]);
    const a = patch(pic, shirt), b = patch(pic, shorts);
    if (a && b) out.push([...a, ...b]);
  }
  return out;
}

/** Shirt, shorts and legs, each on its own: 0 = the same. A part that was not seen counts as the same. */
export function partsDiff(a: Clothes, b: Clothes): [number, number, number] {
  const d = (i: number) => (i + 2 < a.length && i + 2 < b.length ? Math.sqrt((0.5 * (a[i] - b[i])) ** 2 + 1.5 * ((a[i + 1] - b[i + 1]) ** 2 + (a[i + 2] - b[i + 2]) ** 2)) : 0);
  return [d(0), d(3), d(6)];
}

/** Difference between two people's clothes. Brightness counts half: sun, shade and the camera change it. */
export function clothesDiff(a: Clothes, b: Clothes): number {
  const d = (i: number, w: number) => (w * (a[i] - b[i])) ** 2;
  return Math.sqrt((d(0, 0.5) + 1.5 * (d(1, 1) + d(2, 1)) + d(3, 0.5) + 1.5 * (d(4, 1) + d(5, 1))));
}

export function usualClothes(all: readonly Clothes[]): Clothes | null {
  return all.length ? ((all.some((c) => c.length > 6) ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0, 1, 2, 3, 4, 5]).map((i) => median(all.flatMap((c) => (i < c.length ? [c[i]] : []))))) : null;
}

/** How far two people's clothes are apart as one number: shirt and shorts, legs half. For "nearer to whom?", not for "the same?". */
export function apartness(a: Clothes, b: Clothes): number {
  const [s, h, l] = partsDiff(a, b);
  return Math.sqrt(s * s + h * h + 0.25 * l * l);
}
/** Do these clothes fit one of the `rivals` (other people seen in this rally) better than the player? A tie is the player's. */
export function ratherSomebodyElse(c: Clothes, wear: Clothes, rivals: readonly Clothes[], margin = 0.15): boolean {
  const own = apartness(wear, c);
  return rivals.some((r) => { const gap = apartness(wear, r); return gap >= TELLS && apartness(r, c) < own - margin * gap; });
}
/** Two people whose clothes are nearer to each other than this cannot be told apart by them (the same man differs from himself by 10 in the middle, 21 in one of ten). */
export const TELLS = 12;
/** Somebody seen at one hit only has to differ this much: an arm across the chest alone makes the player himself look 20-30 different at a hit. */
export const TELLS_ONCE = 35;
