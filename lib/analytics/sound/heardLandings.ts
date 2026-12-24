/**
 * AI Analytics — landings the tracker missed, found because the HITS are known (lib/analytics/sound/joinHits.ts).
 *
 * The ball is often lost as it lands: behind the net, against a white line, or because it is hit again 0.1-0.3 s later. The tracker then
 * cannot tell the ground from a racket and stays silent. But between two hits of a rally the ball lands exactly once, and nothing else makes it
 * fall and then rise: so between two hits a fall and a rise that lead to one place are the landing, also when that moment was not seen.
 * A click in the sound at that moment confirms it.
 *
 * RULES: a landing the tracker found is never touched. Never without a flight that reaches it: no path is carried on for more than
 * `REACH_S`. At most one landing between two hits. Pure and unit-tested.
 */
import type { BallEvent, BallFrame, BallSegment, Poly } from '@/lib/analytics/ball/track';
import { derivPoly, evalPoly, fitPoly } from '@/lib/analytics/ball/track';
import { ridesOnBody, type BodyPose } from '@/lib/analytics/ball/ballPieces';
import { ACROSS_S, GROUND_LATER_S, groundDelay, RALLY_GAP_S, type Contact, type GroundClick } from '@/lib/analytics/sound/joinHits';
import type { Onset } from '@/lib/analytics/sound/onsets';
import { hearHits } from '@/lib/analytics/sound/hitSound';
import { GROUND_MODEL } from '@/lib/analytics/sound/hitModel';

export function groundClicks(all: readonly Onset[]): GroundClick[] { return hearHits(all, GROUND_MODEL).map((c) => ({ t: c.t, rise: c.rise, ground: c.p })); }

export interface HeardLanding { t: number; x: number; y: number; /** Which half of the court, from who hits next. */ side: 'near' | 'far'; /** A click in the sound at that moment. */ click: boolean; /** Seen rising after it too (it is always seen falling before it). */ after: boolean; /** 0-1. */ sure: number }

/** A path is never carried on further than this (s). */
export const REACH_S = 0.12;
const L = {
  /** Not this soon after a hit, nor this close before the next one (s). */ afterHit: 0.25, beforeHit: 0.04,
  /** The part of a path that is looked at (s), and how much of it must be seen. */ windowS: 0.2, minPoints: 3, minSpanS: 0.03,
  /** Up or down the picture at least this fast (diagonals per second), this far (diagonals). */ minV: 0.035, minMove: 0.0035,
  /** How close the two paths must come (diagonals): alone, and with a click. */ meet: 0.008, meetClick: 0.014,
  /** A click is at the landing when it is this close (s). */ clickS: 0.03,
  /** With only one path the click itself must sound like the ground (0-1). */ ground: 0.5,
};

type P = { t: number; x: number; y: number; score: number };
interface Side { x: Poly; y: Poly; vx: number; vy: number; end: number; n: number; off: number }

/** Joins the detector's places into short paths: the nearest place to where the path was going, holes up to 0.09 s. */
function paths(frames: readonly BallFrame[], diag: number): P[][] {
  const open: P[][] = [], done: P[][] = [];
  for (const f of frames) {
    for (let i = open.length - 1; i >= 0; i--) if (f.t - open[i][open[i].length - 1].t > 0.09) done.push(...open.splice(i, 1));
    const used = new Set<number>(), pairs: Array<{ p: P[]; j: number; d: number }> = [];
    for (const p of open) {
      const a = p[p.length - 1], b = p[Math.max(0, p.length - 4)], dt = f.t - a.t, k = a.t > b.t ? dt / (a.t - b.t) : 0;
      const x = a.x + (a.x - b.x) * k, y = a.y + (a.y - b.y) * k, gate = p.length < 3 ? 1.2 * diag * dt : 0.006 * diag + 0.45 * diag * dt;
      f.candidates.forEach((c, j) => { const d = Math.hypot(c.x - x, c.y - y); if (c.score >= 0.3 && d <= gate) pairs.push({ p, j, d: d / gate - 0.02 * Math.min(10, p.length) }); });
    }
    const grown = new Set<P[]>();
    for (const q of pairs.sort((a, b) => a.d - b.d)) if (!used.has(q.j) && !grown.has(q.p)) { used.add(q.j); grown.add(q.p); const c = f.candidates[q.j]; q.p.push({ t: f.t, x: c.x, y: c.y, score: c.score }); }
    f.candidates.forEach((c, j) => { if (!used.has(j) && c.score >= 0.3) open.push([{ t: f.t, x: c.x, y: c.y, score: c.score }]); });
  }
  return [...done, ...open];
}

/** y = a line plus a known curve: a falling ball speeds up, and a few places cannot say how much. `g` = pixels per second squared, both ways. */
function fallFit(t: number[], v: number[], g: number): Poly {
  const t0 = t.reduce((a, b) => a + b, 0) / t.length, p = fitPoly(t.map((q) => q - t0), v.map((y, i) => y - (g / 2) * (t[i] - t0) ** 2), 1);
  const c1 = (p.coef[1] ?? 0) / p.s; // back to powers of (t - t0)
  return { coef: [p.coef[0] - c1 * p.t0, c1, g / 2], t0, s: 1 };
}

function sideOf(q: P[], at: number, diag: number, g: number | null = null): Side | null {
  if (q.length < L.minPoints || q[q.length - 1].t - q[0].t < L.minSpanS) return null;
  const t = q.map((p) => p.t), deg = q.length >= 7 ? 2 : 1;
  const x = fitPoly(t, q.map((p) => p.x), 1), y = g !== null ? fallFit(t, q.map((p) => p.y), g) : fitPoly(t, q.map((p) => p.y), deg), line = fitPoly(t, q.map((p) => p.y), 1);
  const off = Math.sqrt(q.reduce((s, p) => s + (evalPoly(x, p.t) - p.x) ** 2 + (evalPoly(y, p.t) - p.y) ** 2, 0) / q.length);
  const vx = derivPoly(x, at), vy = derivPoly(line, at);
  return off > 0.0022 * diag + 0.0025 * Math.hypot(vx, vy) ? null : { x, y, vx, vy, end: at, n: q.length, off };
}

const middle = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

export function heardLandings(input: { frames: readonly BallFrame[]; events: readonly BallEvent[]; contacts: readonly Contact[]; clicks: readonly GroundClick[]; delay: number; diag: number; poses?: readonly BodyPose[] }): HeardLanding[] {
  const { diag, delay } = input, out: HeardLanding[] = [];
  const c = [...input.contacts].sort((a, b) => a.t - b.t);
  const late = groundDelay(input.events, c.filter((k) => k.who === 'near').map((k) => k.t), input.clicks) ?? delay + GROUND_LATER_S;
  /** The paths between two hits, without what rides on the player. */
  const between = (a: Contact, b: Contact) => paths(input.frames.filter((f) => f.t >= a.t + L.afterHit - 0.15 && f.t <= b.t - 0.01), diag)
    .filter((q) => q.length >= L.minPoints && !(input.poses?.length && ridesOnBody({ track: 0, points: q.map((p) => ({ ...p, interpolated: false })) } as unknown as BallSegment, input.poses)));
  const legs = c.slice(1).map((b, i) => ({ a: c[i], b })).filter(({ a, b }) => a.who !== b.who && b.t - a.t <= RALLY_GAP_S && a.sound && b.sound).map((l) => ({ ...l, runs: between(l.a, l.b) }));
  // How fast a fall towards the near player speeds up in this picture, from the falls that are well seen.
  const speedUps: number[] = [];
  for (const l of legs) if (l.b.who === 'near') for (const q of l.runs) {
    const low = q.reduce((m, p, k) => (p.y > q[m].y ? k : m), 0), f = q.slice(0, low + 1).filter((p) => q[low].t - p.t <= 0.3);
    if (f.length < 8 || f[f.length - 1].t - f[0].t < 0.15) continue;
    const y = fitPoly(f.map((p) => p.t), f.map((p) => p.y), 2), v = derivPoly(y, f[f.length - 1].t);
    if (v > 0.3 * diag && y.coef.length === 3) speedUps.push((2 * y.coef[2]) / y.s ** 2);
  }
  const speedUp = speedUps.length >= 3 ? Math.max(0, middle(speedUps)) : null;
  for (const { a, b, runs } of legs) {
    const from = a.t + L.afterHit, to = b.t - L.beforeHit;
    if (to - from < 0.1 || input.events.some((e) => e.kind === 'bounce' && e.t > a.t + 0.1 && e.t < b.t - 0.02)) continue;
    const side = b.who, clicks = input.clicks.map((k) => ({ ...k, at: k.t - late - (side === 'far' ? ACROSS_S : 0) })).filter((k) => k.at >= from && k.at <= to);
    const falls: Side[] = [], rises: Side[] = [];
    for (const q of runs) {
      // A path may go through its lowest place: cut there.
      const low = q.reduce((m, p, k) => (p.y > q[m].y ? k : m), 0);
      const f = q.slice(0, low + 1), r = q.slice(low), lf = f[f.length - 1], fr = r[0];
      const fall = sideOf(f.filter((p) => lf.t - p.t <= L.windowS), lf.t, diag, side === 'near' ? speedUp : null), rise = sideOf(r.filter((p) => p.t - fr.t <= L.windowS), fr.t, diag);
      if (fall && fall.vy >= L.minV * diag && lf.y - f[Math.max(0, f.length - fall.n)].y >= L.minMove * diag) falls.push(fall);
      if (rise && -rise.vy >= L.minV * diag && fr.y - r[Math.min(r.length, rise.n) - 1].y >= L.minMove * diag) rises.push(rise);
    }
    let best: (HeardLanding & { v: number }) | null = null;
    const offer = (h: HeardLanding, v: number) => { if (h.t >= from && h.t <= to && (!best || v > best.v)) best = { ...h, v }; };
    for (const f of falls) for (const r of rises) {
      if (r.end < f.end - 1e-6 || r.end - f.end > 2 * REACH_S) continue;
      if (Math.sign(f.vx) !== Math.sign(r.vx) && Math.max(Math.abs(f.vx), Math.abs(r.vx)) > 0.5 * Math.max(f.vy, -r.vy)) continue; // sent back sideways
      let t = f.end, d = Infinity;
      for (let k = 0; k <= 40; k++) { const q = f.end + ((r.end - f.end) * k) / 40, e = Math.hypot(evalPoly(f.x, q) - evalPoly(r.x, q), evalPoly(f.y, q) - evalPoly(r.y, q)); if (q - f.end <= REACH_S && r.end - q <= REACH_S && e < d) { d = e; t = q; } }
      if (f.n + r.n < 8) continue; // three places on one side are enough only when the other side is well seen
      const near = clicks.filter((k) => Math.abs(k.at - t) <= L.clickS).sort((p, q) => q.rise - p.rise)[0];
      if (d > (near ? L.meetClick : L.meet) * diag) continue;
      offer({ t, x: (evalPoly(f.x, t) + evalPoly(r.x, t)) / 2, y: (evalPoly(f.y, t) + evalPoly(r.y, t)) / 2, side, click: !!near, after: true, sure: near ? 0.95 : 0.85 }, 2 + (near ? 1 : 0) - d / (L.meetClick * diag));
    }
    // The fall alone: it must lead to a sound of the ground. Near side only: far landings are too soft to be told from other sounds. Never the
    // rise alone: a ball that comes into the picture already rising landed outside it.
    if (side === 'near') for (const k of clicks) {
      if (k.ground < L.ground) continue;
      for (const f of falls) if (k.at >= f.end - 0.01 && k.at - f.end <= REACH_S) offer({ t: k.at, x: evalPoly(f.x, k.at), y: evalPoly(f.y, k.at), side, click: true, after: false, sure: 0.6 }, 1 - (k.at - f.end) / REACH_S);
    }
    if (best) { const { v, ...h } = best as HeardLanding & { v: number }; void v; out.push(h); }
  }
  return out;
}

/** A landing the tracker put right on a racket contact that was heard is that contact, not the ground (closer than two or three pictures). */
export function notAtHits(events: readonly BallEvent[], contacts: readonly Contact[]): BallEvent[] {
  return events.map((e) => (e.kind === 'bounce' && !e.manual && contacts.some((c) => c.sound && c.sure > 0.8 && Math.abs(c.t - e.t) <= 0.045) ? { ...e, kind: 'deflection' as const, racket: true } : e));
}
