/**
 * AI Analytics, both players: what a person wears, as six numbers (shirt and shorts: brightness and two colour differences). Tells the player
 * from a ball kid, a coach or somebody walking behind them. Never leaves the device and is not kept. Pure, unit-tested.
 */
import type { Kp } from '@/lib/analytics/shots';

/** One picture, or the part of it that was kept: video px = x + column / scale. */
export interface Picture { t: number; x: number; y: number; scale: number; w: number; h: number; rgba: Uint8ClampedArray }
export type Clothes = [number, number, number, number, number, number];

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
  const a = patch(pic, shirt), b = patch(pic, shorts);
  return a && b ? [...a, ...b] : null;
}

/** Difference between two people's clothes. Brightness counts half: sun, shade and the camera change it. */
export function clothesDiff(a: Clothes, b: Clothes): number {
  const d = (i: number, w: number) => (w * (a[i] - b[i])) ** 2;
  return Math.sqrt((d(0, 0.5) + 1.5 * (d(1, 1) + d(2, 1)) + d(3, 0.5) + 1.5 * (d(4, 1) + d(5, 1))));
}

export function usualClothes(all: readonly Clothes[]): Clothes | null {
  return all.length ? ([0, 1, 2, 3, 4, 5].map((i) => median(all.map((c) => c[i]))) as Clothes) : null;
}
