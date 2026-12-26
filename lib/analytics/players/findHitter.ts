/**
 * AI Analytics, both players: who hit the ball on the far side? The person whose racket and arm move most in the 0.1 s around the hit the
 * sound gave. Checked by eye on 48 hits of four clips: the right person 48 times, with ball kids, a coach and people walking behind them.
 * Needs no skeleton, so it finds a 50 px player that a person finder misses. Pure, unit-tested.
 */
import type { Picture } from '@/lib/analytics/players/clothes';
import type { Rect } from '@/lib/analytics/players/court';

/** A pixel that changed less than this (0-255) in the 0.1 s before or after did not move. */
const MOVED = 12;

const grey = (p: Picture, i: number) => 0.299 * p.rgba[4 * i] + 0.587 * p.rgba[4 * i + 1] + 0.114 * p.rgba[4 * i + 2];

export interface Mover { /** Middle of the movement and its lowest row, video px. */ x: number; bottom: number; /** Movement per pixel of body: about 1-6 for a real stroke, near 0 for somebody standing. */ amount: number; /** How many times more than anybody else. */ lead: number }

/** `body`: a body's height at the far baseline (video px). `hide`: the near player, who may reach into this part of the picture. */
export function findHitter(before: Picture, now: Picture, after: Picture, body: number, hide: Rect | null = null): Mover | null {
  // What changed against BOTH pictures is the racket and arm of this very moment; when that is nothing (a slow push), what changed against either.
  return moverOf(before, now, after, body, hide, Math.min) ?? moverOf(before, now, after, body, hide, Math.max);
}

/** Movement per pixel around a point (radius `r`, video px): whose hand is it that moves? */
export function movementAt(before: Picture, now: Picture, after: Picture, p: { x: number; y: number }, r: number): number {
  let s = 0, n = 0;
  const k = now.scale, x0 = Math.max(0, Math.round((p.x - r - now.x) * k)), x1 = Math.min(now.w - 1, Math.round((p.x + r - now.x) * k)), y0 = Math.max(0, Math.round((p.y - r - now.y) * k)), y1 = Math.min(now.h - 1, Math.round((p.y + r - now.y) * k));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * now.w + x, g = grey(now, i), d = Math.max(Math.abs(g - grey(before, i)), Math.abs(g - grey(after, i))); n++; if (d >= MOVED) s += d; }
  return n ? s / n : 0;
}

/**
 * What moves BESIDE a body at the height of the arms: a racket coming through, not somebody running (their whole body moves, but little of it out there).
 * Per pixel of body height squared, 0-255. 127 real strokes: 0.25-5.6, nine of ten over 0.85; running back or standing ready: half of them under 0.05, nine of ten under 0.9. Null = cannot be told.
 */
export function besideBody(before: Picture, now: Picture, after: Picture, p: { x: number; y: number }, body: number, hide: Rect | null = null): number | null {
  const r = racketAt(before, now, after, p, body, hide);
  return r && r.left + r.right;
}
/** The same, on each side of the picture, and `above` the head. The side the racket moves on was the right one at 99% of 180 strokes; the hands of so small a skeleton at 76%. */
export interface RacketSide { left: number; right: number; above: number }
export function racketAt(before: Picture, now: Picture, after: Picture, p: { x: number; y: number }, body: number, hide: Rect | null = null, others: ReadonlyArray<Pick<Person, 'x' | 'y' | 'body'>> = []): RacketSide | null {
  if (before.w !== now.w || after.w !== now.w || before.h !== now.h || after.h !== now.h) return null;
  const k = now.scale, b = body * k, cx = (p.x - now.x) * k, cy = (p.y - now.y) * k;
  const out: RacketSide = { left: 0, right: 0, above: 0 };
  let n = 0, hidden = 0;
  for (let y = Math.max(0, Math.round(cy - 1.3 * b)); y <= Math.min(now.h - 1, cy + 0.12 * b); y++) for (let x = Math.max(0, Math.round(cx - 0.95 * b)); x <= Math.min(now.w - 1, cx + 0.95 * b); x++) {
    const high = y < cy - 0.62 * b;
    if (!high && Math.abs(x - cx) <= 0.26 * b) continue;
    if (!high) n++;
    if (hide) { const vx = now.x + x / k, vy = now.y + y / k; if (vx >= hide.x && vx <= hide.x + hide.w && vy >= hide.y && vy <= hide.y + hide.h) { if (!high) hidden++; continue; } }
    // Somebody else's own body moving beside them is not their racket.
    if (others.length) { const vx = now.x + x / k, vy = now.y + y / k; if (others.some((o) => Math.abs(vx - o.x) < 0.24 * o.body && Math.abs(vx - o.x) < Math.abs(vx - p.x) && vy > o.y - 0.55 * o.body && vy < o.y + 0.55 * o.body)) { if (!high) hidden++; continue; } }
    const i = y * now.w + x, g = grey(now, i), d = Math.min(Math.abs(g - grey(before, i)), Math.abs(g - grey(after, i)));
    if (d >= MOVED) out[high ? 'above' : x < cx ? 'left' : 'right'] += d / (b * b);
  }
  return hidden > 0.25 * n ? null : out; // the near player is in front: a racket could not be seen
}

function moverOf(before: Picture, now: Picture, after: Picture, body: number, hide: Rect | null, both: (a: number, b: number) => number): Mover | null {
  if (before.w !== now.w || after.w !== now.w || before.h !== now.h || after.h !== now.h) return null;
  const { w, h, scale } = now, col = new Float64Array(w), span = Math.max(3, Math.round(0.8 * body * scale));
  const D = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (hide) { const vx = now.x + x / scale, vy = now.y + y / scale; if (vx >= hide.x && vx <= hide.x + hide.w && vy >= hide.y && vy <= hide.y + hide.h) continue; }
    const g = grey(now, i), d = both(Math.abs(g - grey(before, i)), Math.abs(g - grey(after, i)));
    if (d >= MOVED) { D[i] = d; col[x] += d; }
  }
  const sum = (c: number) => { let s = 0; for (let x = Math.max(0, c - (span >> 1)); x < Math.min(w, c + (span >> 1) + 1); x++) s += col[x]; return s; };
  let best = -1, top = 0;
  const all = new Float64Array(w);
  for (let x = 0; x < w; x++) { all[x] = sum(x); if (all[x] > top) { top = all[x]; best = x; } }
  if (best < 0) return null;
  let other = 0;
  for (let x = 0; x < w; x++) if (Math.abs(x - best) > body * scale) other = Math.max(other, all[x]);
  // The middle of the movement, and the row above which 97% of it is (the feet, or a low racket).
  let mx = 0, m = 0;
  const rows = new Float64Array(h);
  for (let y = 0; y < h; y++) for (let x = Math.max(0, best - (span >> 1)); x < Math.min(w, best + (span >> 1) + 1); x++) { const d = D[y * w + x]; mx += d * x; m += d; rows[y] += d; }
  let low = h - 1, acc = 0;
  for (; low > 0; low--) { acc += rows[low]; if (acc > 0.03 * m) break; }
  return { x: now.x + mx / m / scale, bottom: now.y + low / scale, amount: top / (body * scale) ** 2, lead: top / Math.max(1, other) };
}

/**
 * The ball at the hit: at 35 of 46 far hits of our clips the app's own ball track passes within 0.6 body heights of the hitter's hand; elsewhere it is far off or not
 * seen. So a ball at one person's hand says who hit, and on which side of the body; a ball somewhere else says nothing.
 */
export interface BallAt { t: number; x: number; y: number }
export function ballAtHand(ball: readonly BallAt[], t: number, people: readonly Person[]): { who: number; side: -1 | 0 | 1 } | null {
  let best: { who: number; side: -1 | 0 | 1 } | null = null, near = 0.95, second = Infinity;
  people.forEach((p, who) => {
    let d = Infinity, x = 0;
    for (const b of ball) if (Math.abs(b.t - t) <= 0.07) for (const h of p.hands) { const q = Math.hypot(b.x - h.x, b.y - h.y) / p.body; if (q < d) { d = q; x = b.x; } }
    if (d < near) { if (best) second = near; near = d; const off = (x - p.x) / p.body; best = { who, side: Math.abs(off) < 0.15 ? 0 : off < 0 ? -1 : 1 }; } else second = Math.min(second, d);
  });
  return best && second > near + 0.25 ? best : null; // between two people it does not tell
}
/** Somebody at a hit: middle of the body, height, and both hands (video px). */
export interface Person { x: number; y: number; body: number; hands: Array<{ x: number; y: number }> }
/**
 * Whose racket moves? What changed in this very moment is given, point by point, to the person it belongs to: the one whose hand or body is nearest, in body heights.
 * What lies on a body itself counts little (running, turning), what is out at the hand and beyond counts in full.
 */
export function swingShares(before: Picture, now: Picture, after: Picture, people: readonly Person[], hide: Rect | null = null): number[] {
  const out = people.map(() => 0);
  if (!people.length || before.w !== now.w || after.w !== now.w || before.h !== now.h || after.h !== now.h) return out;
  for (let y = 0, i = 0; y < now.h; y++) for (let x = 0; x < now.w; x++, i++) {
    const vx = now.x + x / now.scale, vy = now.y + y / now.scale;
    if (hide && vx > hide.x && vx < hide.x + hide.w && vy > hide.y && vy < hide.y + hide.h) continue;
    let best = -1, near = 0.75, on = false;
    people.forEach((p, k) => {
      if (Math.abs(vx - p.x) > 1.4 * p.body || Math.abs(vy - p.y) > 1.4 * p.body) return;
      const trunk = Math.hypot(Math.max(0, Math.abs(vx - p.x) - 0.1 * p.body), Math.max(0, Math.abs(vy - p.y) - 0.45 * p.body)) / p.body, hand = Math.min(...p.hands.map((q) => Math.hypot(vx - q.x, vy - q.y))) / p.body;
      const d = Math.min(1.6 * trunk, hand); // the racket goes on from the hand: a hand is asked first
      if (d < near) { near = d; best = k; on = trunk < 0.12; }
    });
    if (best < 0) continue;
    const g = grey(now, i), d = Math.min(Math.abs(g - grey(before, i)), Math.abs(g - grey(after, i)));
    if (d >= MOVED) out[best] += ((on ? 0.2 : 1) * d) / (people[best].body * now.scale) ** 2;
  }
  return out;
}
