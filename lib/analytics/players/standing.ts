/**
 * AI Analytics, both players: the people who stand still behind the player (line judges, ball kids, a coach at the wall). On an unseen court the second
 * skeleton jumped to a line judge when the player hit right beside him (KNOWN_ISSUES 135).
 *
 * Whoever stands still is in what every pixel shows MOST OFTEN over many pictures of the clip; whoever plays is not. So they are looked for once in that picture, and
 * then painted over with the wall and floor beside them in every picture: only where the picture shows them, so a player in front of them stays.
 * The skeleton engine then has nobody else to jump to. Pure (the engine is handed in), unit-tested.
 */
import { applyH, COURT_LENGTH, SINGLES_WIDTH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { Kp } from '@/lib/analytics/shots';
import { bodyPx, type Rect } from '@/lib/analytics/players/court';
import type { Picture } from '@/lib/analytics/players/clothes';
import type { DetectPose, Look } from '@/lib/analytics/players/follow';

/** Somebody who stands still. `box`: what is painted over, video px. */
export interface Standing { hip: Pt; body: number; box: Rect; range: Range }
/** Per pixel of the box: the colours it takes when they are to be seen (`lo` to `hi`), and whether it is a pixel of theirs at all. */
interface Range { lo: Uint8Array; hi: Uint8Array; own: Uint8Array }
/** The clip without anything that moves, and who stands in it. */
export interface StillView { still: Picture; empty: Picture; people: Standing[] }

/**
 * Pictures a still view needs. A line judge is there again in at least a quarter of them (the player may be in front in all others), pixel for pixel the same;
 * and the bare wall is never seen in their place. A player who waited there for a serve goes away: then the wall shows.
 */
const MIN_PICS = 5, STAYS = 0.25, SAME_BODY = 0.72, GONE = 0.6;
/** Half the width that is painted over, and how far over the head and under the feet (body heights). */
const HALF = 0.36, OVER = 1.12, UNDER = 0.06;
/** A pixel differs from the still picture (0-255, the most different colour): below the first it is the same, above the second something is in front. */
const SAME = 16, OTHER = 34;
/** A place whose pixels differ from the wall beside it by less than this has nobody in it. */
const EMPTY = 7;

const sameSize = (a: Picture, b: Picture) => a.w === b.w && a.h === b.h && a.x === b.x && a.y === b.y;

/** What every pixel shows most often. Null with too few pictures, or when they are all one frozen picture. */
export function stillPicture(pics: readonly Picture[]): Picture | null {
  const p = pics.filter((q) => sameSize(q, pics[0])), n = p.length;
  if (n < MIN_PICS) return null;
  let moved = 0;
  for (let j = 0; j < p[0].rgba.length; j += 404) moved += Math.abs(p[0].rgba[j] - p[n >> 1].rgba[j]);
  if (!moved) return null;
  const { w, h } = p[0], rgba = new Uint8ClampedArray(w * h * 4), l = new Float32Array(n), who = new Uint8Array(n), k = Math.max(3, Math.ceil(0.35 * n));
  for (let i = 0; i < rgba.length; i += 4) {
    // Sorted by brightness, the closest `k` together: what was seen most often there. The plain middle value fails where the player is in front half of the time.
    for (let q = 0; q < n; q++) { const d = p[q].rgba, g = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; let j = q; for (; j > 0 && l[j - 1] > g; j--) { l[j] = l[j - 1]; who[j] = who[j - 1]; } l[j] = g; who[j] = q; }
    let from = 0;
    for (let q = 1; q + k <= n; q++) if (l[q + k - 1] - l[q] < l[from + k - 1] - l[from]) from = q;
    let r = 0, g = 0, b = 0;
    for (let q = from; q < from + k; q++) { const d = p[who[q]].rgba; r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    rgba[i] = r / k; rgba[i + 1] = g / k; rgba[i + 2] = b / k; rgba[i + 3] = 255;
  }
  return { ...p[0], rgba };
}

const off = (a: Picture, i: number, r: number, g: number, b: number) => Math.max(Math.abs(a.rgba[i] - r), Math.abs(a.rgba[i + 1] - g), Math.abs(a.rgba[i + 2] - b));
/** Columns and rows of a box inside a picture. */
function cells(p: Picture, b: Rect) {
  const at = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
  return { x0: at((b.x - p.x) * p.scale, p.w - 1), x1: at((b.x + b.w - p.x) * p.scale, p.w - 1), y0: at((b.y - p.y) * p.scale, p.h - 1), y1: at((b.y + b.h - p.y) * p.scale, p.h - 1) };
}
export const boxOf = (hip: Pt, feetY: number, body: number): Rect => ({ x: hip.x - HALF * body, y: feetY - OVER * body, w: 2 * HALF * body, h: (OVER + UNDER) * body });

/** What a box would show without the person in it: every row runs from the pixel on its left to the one on its right. */
function wallAt(p: Picture, x0: number, x1: number, y: number, x: number, c: number): number {
  const edge = (e: number, s: number) => { let q = 0, n = 0; for (let k = 0; k < 3; k++) { const u = e + s * k; if (u >= 0 && u < p.w) { q += p.rgba[4 * (y * p.w + u) + c]; n++; } } return n ? q / n : null; };
  const a = edge(x0, -1), b = edge(x1, 1), u = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
  return a === null ? b ?? 0 : b === null ? a : a + (b - a) * u;
}
/** How much a box differs from the wall and floor beside it: 0 = nobody there. */
function standsOut(p: Picture, b: Rect): number {
  const { x0, x1, y0, y1 } = cells(p, b); let s = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { s += off(p, 4 * (y * p.w + x), wallAt(p, x0, x1, y, x, 0), wallAt(p, x0, x1, y, x, 1), wallAt(p, x0, x1, y, x, 2)); n++; }
  return n ? s / n : 0;
}
/** Share of a body's trunk and thighs that looks the same in two pictures. */
export function sameShare(a: Picture, b: Picture, hip: Pt, body: number): number {
  const { x0, x1, y0, y1 } = cells(a, { x: hip.x - 0.1 * body, y: hip.y - 0.28 * body, w: 0.2 * body, h: 0.45 * body }); let s = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = 4 * (y * a.w + x); n++; if (off(a, i, b.rgba[i], b.rgba[i + 1], b.rgba[i + 2]) < SAME + 6) s++; }
  return n ? s / n : 0;
}

/** Share of the pixels that make up a person in `still` (all that differ from the wall beside them: head, arms and legs too) that `p` shows the same, and that show the bare wall instead. */
export function samePerson(p: Picture, still: Picture, b: Rect): { same: number; wall: number } {
  const { x0, x1, y0, y1 } = cells(still, b); let s = 0, n = 0, bare = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = 4 * (y * still.w + x), r = still.rgba[i], g = still.rgba[i + 1], c = still.rgba[i + 2];
    if (off(still, i, wallAt(still, x0, x1, y, x, 0), wallAt(still, x0, x1, y, x, 1), wallAt(still, x0, x1, y, x, 2)) < 25) continue;
    n++;
    if (off(p, i, r, g, c) < SAME + 6) s++;
    else if (off(p, i, wallAt(p, x0, x1, y, x, 0), wallAt(p, x0, x1, y, x, 1), wallAt(p, x0, x1, y, x, 2)) < SAME + 6) bare++;
  }
  return n ? { same: s / n, wall: bare / n } : { same: 0, wall: 0 };
}

/**
 * Everybody who stands still on the far side. `judge` says whether a skeleton is a person of the right size there (follow.ts). Bare wall is not looked at,
 * so on most clips this costs a handful of looks.
 */
export async function findStanding(cal: Calibration, pics: readonly Picture[], detect: DetectPose, judge: (pic: Picture, pose: readonly Kp[] | null) => Look, signal?: AbortSignal): Promise<StillView | null> {
  const still = stillPicture(pics);
  if (!still) return null;
  const people: Standing[] = [];
  for (const y of [COURT_LENGTH + 1.5, COURT_LENGTH + 5]) {
    const line = [-3.5, SINGLES_WIDTH + 3.5].map((x) => applyH(cal.toImage, { x, y })), mid = applyH(cal.toImage, { x: SINGLES_WIDTH / 2, y }), b = mid && bodyPx(cal, mid);
    if (!line[0] || !line[1] || !mid || !b) continue;
    for (let x = line[0].x; x <= line[1].x; x += 0.4 * b) {
      if (signal?.aborted) return null;
      const feet = line[0].y + ((x - line[0].x) / Math.max(1, line[1].x - line[0].x)) * (line[1].y - line[0].y), hip = { x, y: feet - 0.5 * b };
      if (people.some((q) => Math.abs(q.hip.x - x) < 0.35 * b) || standsOut(still, boxOf(hip, feet, b)) < EMPTY) continue;
      const one = judge(still, await detect(still, { cx: x, cy: hip.y, side: 1.6 * b }, true));
      if (!one.ok) continue;
      const two = judge(still, await detect(still, { cx: one.hip!.x, cy: one.hip!.y, side: 1.6 * one.body! }, true)), f = two.ok ? two : null;
      if (!f || Math.abs(f.hip!.x - one.hip!.x) > 0.15 * b || people.some((q) => Math.abs(q.hip.x - f.hip!.x) < 0.3 * b)) continue;
      const box = boxOf(f.hip!, f.feet!.y, f.body!);
      if (standsOut(still, box) < EMPTY) continue;
      const seen = pics.map((p) => samePerson(p, still, box));
      if (seen.filter((q) => q.same >= SAME_BODY).length < Math.max(3, STAYS * pics.length) || seen.filter((q) => q.wall >= GONE).length >= 2) continue;
      people.push({ hip: f.hip!, body: f.body!, box, range: rangeOf(still, box) });
    }
  }
  const empty: Picture = { ...still, rgba: new Uint8ClampedArray(still.rgba) };
  for (const q of people) paintOver(empty, still, q);
  return { still, empty, people };
}

/** The lowest and highest value of every pixel and its eight neighbours: at an outline compression moves a colour by one pixel from picture to picture. */
function rangeOf(p: Picture, b: Rect): Range {
  const { x0, x1, y0, y1 } = cells(p, b), w = x1 - x0 + 1, lo = new Uint8Array(3 * w * (y1 - y0 + 1)).fill(255), hi = new Uint8Array(lo.length);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let v = Math.max(0, y - 1); v <= Math.min(p.h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(p.w - 1, x + 1); u++) for (let c = 0; c < 3; c++) {
    const o = 3 * ((y - y0) * w + x - x0) + c, q = p.rgba[4 * (v * p.w + u) + c];
    if (q < lo[o]) lo[o] = q;
    if (q > hi[o]) hi[o] = q;
  }
  // Half way there: the whole way would also rub out a player whose colour lies between two of theirs.
  for (let y = y0, o = 0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let c = 0; c < 3; c++, o++) { const q = p.rgba[4 * (y * p.w + x) + c]; lo[o] = (lo[o] + q) >> 1; hi[o] = (hi[o] + q + 1) >> 1; }
  // Their own pixels, and one around: the wall beside them needs no paint, and a dark player before a dark wall would lose half of themselves to it.
  const h = y1 - y0 + 1, out = new Uint8Array(w * h), own = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (off(p, 4 * ((y + y0) * p.w + x + x0), wallAt(p, x0, x1, y + y0, x + x0, 0), wallAt(p, x0, x1, y + y0, x + x0, 1), wallAt(p, x0, x1, y + y0, x + x0, 2)) > 11) out[y * w + x] = 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) if (out[v * w + u]) own[y * w + x] = 1;
  return { lo, hi, own };
}

/** Paints the wall over one person in `pic`, wherever `pic` still shows what `still` shows. */
function paintOver(pic: Picture, still: Picture, q: Standing): void {
  const { x0, x1, y0, y1 } = cells(still, q.box), w = x1 - x0 + 1, h = y1 - y0 + 1, { lo, hi, own } = q.range, keep = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 4 * ((y + y0) * pic.w + x + x0), o = 3 * (y * w + x);
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, lo[o + c] - pic.rgba[i + c], pic.rgba[i + c] - hi[o + c]);
    keep[y * w + x] = Math.max(0, Math.min(1, (d - SAME) / (OTHER - SAME)));
  }
  for (let y = 0; y < h; y++) {
    const ends = [0, 1, 2].map((c) => [wallAt(still, x0, x1, y + y0, x0, c), wallAt(still, x0, x1, y + y0, x1, c)]);
    for (let x = 0; x < w; x++) {
      let k = keep[y * w + x], friends = 0;
      // A single pixel on its own is the picture's noise, not somebody in front. (At the box's edge the player may go on outside.)
      if (k > 0 && x > 0 && y > 0 && x < w - 1 && y < h - 1) { for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if ((u || v) && keep[(y + v) * w + x + u] > 0.3) friends++; if (friends < 2) k = 0; }
      if (k >= 1 || !own[y * w + x]) continue;
      const i = 4 * ((y + y0) * pic.w + x + x0), u = w > 1 ? x / (w - 1) : 0;
      for (let c = 0; c < 3; c++) pic.rgba[i + c] = k * pic.rgba[i + c] + (1 - k) * (ends[c][0] + (ends[c][1] - ends[c][0]) * u);
    }
  }
}
/** A copy of the picture without the people who stand still. The player in front of them stays. */
export function withoutStanding(pic: Picture, view: StillView): Picture {
  if (!view.people.length || !sameSize(pic, view.still)) return pic;
  const out: Picture = { ...pic, rgba: new Uint8ClampedArray(pic.rgba) };
  for (const q of view.people) paintOver(out, view.still, q);
  return out;
}
const beside = (view: StillView, hip: Pt, reach: number) => view.people.some((q) => Math.abs(q.hip.x - hip.x) < reach * q.body);
/** Does somebody stand still within a body's height of here? */
export const standingNear = (view: StillView, hip: Pt): boolean => beside(view, hip, 0.8);
/** Is this body only what is always there: the wall, a person painted over, or, in a picture as filmed, the one who stands still? Asked only near one of them. */
export function alwaysThere(pic: Picture, view: StillView, hip: Pt, body: number): boolean {
  return sameSize(pic, view.still) && beside(view, hip, 0.45) && (sameShare(pic, view.empty, hip, body) > 0.5 || sameShare(pic, view.still, hip, body) > 0.5);
}

/**
 * Where somebody moves near `hip`: the middles of the places that differ most from the still view, the strongest first (two at most, a body's width apart).
 * A player lost for a moment is looked for there first. `reach`: how far away, video px.
 */
export function moversNear(pic: Picture, view: StillView, hip: Pt, reach: number, body: number): number[] {
  if (!sameSize(pic, view.still)) return [];
  const { x0, x1, y0, y1 } = cells(pic, { x: hip.x - reach, y: hip.y - 0.55 * body, w: 2 * reach, h: 1.1 * body }), n = x1 - x0 + 1, col = new Float32Array(n), half = Math.max(1, Math.round(0.18 * body * pic.scale));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = 4 * (y * pic.w + x), v = view.still.rgba; if (off(pic, i, v[i], v[i + 1], v[i + 2]) > SAME + 6) col[x - x0]++; }
  const sum = Array.from(col, (_, c) => { let s = 0; for (let k = Math.max(0, c - half); k <= Math.min(n - 1, c + half); k++) s += col[k]; return s; }), out: number[] = [];
  for (let k = 0; k < 2; k++) {
    let best = -1;
    for (let c = 0; c < n; c++) if ((best < 0 || sum[c] > sum[best]) && out.every((q) => Math.abs(q - c) > 0.5 * body * pic.scale)) best = c;
    // A fifth of a body's own box at least: less is a ball, a racket or noise.
    if (best < 0 || sum[best] < 0.2 * (2 * half + 1) * (y1 - y0 + 1)) break;
    let m = 0, w = 0; // the middle of it
    for (let c = Math.max(0, best - half); c <= Math.min(n - 1, best + half); c++) { m += c * col[c]; w += col[c]; }
    out.push(w ? m / w : best);
  }
  return out.map((c) => pic.x + (x0 + c) / pic.scale);
}

/** Everybody who moves in a picture, from what differs from the still view: where, and how low their feet are (video px). Up to `most`, the biggest first. */
export function moversIn(pic: Picture, view: StillView, body: number, hide: Rect | null = null, most = 5): Array<{ x: number; feet: number }> {
  if (!sameSize(pic, view.still)) return [];
  const { w, h, scale } = pic, on = new Uint8Array(w * h), col = new Float32Array(w), v = view.still.rgba, half = Math.max(1, Math.round(0.18 * body * scale));
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (hide) { const vx = pic.x + x / scale, vy = pic.y + y / scale; if (vx > hide.x && vx < hide.x + hide.w && vy > hide.y && vy < hide.y + hide.h) continue; }
    if (off(pic, 4 * i, v[4 * i], v[4 * i + 1], v[4 * i + 2]) > SAME + 6) { on[i] = 1; col[x]++; }
  }
  const sum = Array.from(col, (_, c) => { let s = 0; for (let k = Math.max(0, c - half); k <= Math.min(w - 1, c + half); k++) s += col[k]; return s; }), at: number[] = [], out: Array<{ x: number; feet: number }> = [];
  while (at.length < most) {
    let best = -1;
    for (let c = 0; c < w; c++) if ((best < 0 || sum[c] > sum[best]) && at.every((q) => Math.abs(q - c) > 0.45 * body * scale)) best = c;
    if (best < 0 || sum[best] < 0.16 * (2 * half + 1) * body * scale) break;
    at.push(best);
    let low = -1;
    for (let y = h - 1; y >= 0 && low < 0; y--) { let n = 0; for (let x = Math.max(0, best - half); x <= Math.min(w - 1, best + half); x++) n += on[y * w + x] + (y > 0 ? on[(y - 1) * w + x] : 0); if (n >= Math.max(3, 0.25 * half)) low = y; }
    if (low > 0) out.push({ x: pic.x + best / scale, feet: pic.y + low / scale });
  }
  return out;
}
/** Is somebody else who moves right beside this body (0.35-1 body heights, shoulders to knees)? An arm with a racket is thinner than that. */
export function company(pic: Picture, view: StillView, hip: Pt, body: number): boolean {
  if (!sameSize(pic, view.still)) return false;
  const { x0, x1, y0, y1 } = cells(pic, { x: hip.x - body, y: hip.y - 0.32 * body, w: 2 * body, h: 0.6 * body }), v = view.still.rgba, cx = (hip.x - pic.x) * pic.scale, b = body * pic.scale, side = [0, 0];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (Math.abs(x - cx) < 0.35 * b) continue; const i = 4 * (y * pic.w + x); if (off(pic, i, v[i], v[i + 1], v[i + 2]) > SAME + 6) side[x < cx ? 0 : 1]++; }
  return Math.max(...side) > 0.1 * b * b;
}
