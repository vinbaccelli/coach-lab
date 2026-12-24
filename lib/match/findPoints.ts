/**
 * Match page — where the points are, from the racket hits heard in the video's sound (lib/analytics/sound). Pure.
 *
 * It only PROPOSES. What it hears but does not take for a point (warm-up, a ball passed to the server, a rally already going when the video
 * starts) is given back in `leftOut` with the reason, so the user can still take it with one tap.
 *
 * How: hits closer than a few seconds are one rally. Between two points players need time (walk, towel, ball bouncing), so
 *  - a serve alone, or a serve and one more hit, followed soon by another start = a fault (or a let) and the second serve: ONE point;
 *  - a real rally followed soon by another one = not a match being played there: practice;
 *  - one lone hit soon after a rally = a ball sent to the server.
 * "Soon" is measured on the video itself: the middle pause after its longer rallies.
 * What the sound cannot say: whether the ball was in, whose hit it was when a neighbouring court is as loud, and who won.
 */
import { whoHit } from '@/lib/match/whoHit';

export interface Hit { /** Video seconds. */ t: number; /** 0-1: how surely a racket hitting a ball. */ p: number; /** dB over the recording's background. */ loud: number }

export interface FoundPoint {
  /** First serve of the point; the last hit. */
  start: number; end: number;
  /** Hits of the rally itself: the serve that counted and everything after it. */
  hits: Hit[];
  /** Serves before it that did not count (fault or let). */
  faults: number[];
  /** 0-1: how surely this is one whole point. Our own estimate from the rules, not a measured probability. */
  sure: number;
  /** Why it is not surer. Short, for the screen. */
  doubts: string[];
}
export type LeftWhy = 'started before the video' | 'practice' | 'serve practice' | 'a ball passed back' | 'too soft' | 'one hit only';
export interface LeftOut { start: number; end: number; hits: Hit[]; why: LeftWhy }
export interface Found { points: FoundPoint[]; left: LeftOut[]; /** Middle pause between points (s) used for the rules; null = the usual one was taken. */ pause: number | null;
  /** A neighbouring court is heard: soft hits were left out, so shot counts are less sure. */ otherCourt: boolean }

/** Longer than this between two hits: the rally is over (one hit not heard still fits: twice 1.3 s and a bit). */
export const GAP_S = 3.3;
const HIT_P = 0.5;
/** A less sure sound counts inside a rally, where a hit is due. */
const WEAK_P = 0.2;
/** Two hits are never closer: the second is the bounce or an echo. */
const APART_S = 0.45;
/** Usual pause after a rally, and the limits for the measured one. */
const PAUSE_S = 18, PAUSE_MIN_S = 11, PAUSE_MAX_S = 26;
/** This much softer than the video's usual hit (dB) is not one of this court's. */
const SOFT_DB = 11;

const median = (a: readonly number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
interface Chain { hits: Hit[]; start: number; end: number }
const n = (c: Chain) => c.hits.length;
/** A serve and what follows at once (its bounce, the net, the receiver knocking it back): no rally. */
const short = (c: Chain) => n(c) <= 2 || (n(c) === 3 && c.end - c.start < 1.9);

/** Hits joined into rallies. */
export function chainsOf(all: readonly Hit[]): Chain[] {
  const sorted = [...all].filter((h) => h.p >= WEAK_P).sort((a, b) => a.t - b.t);
  const kept: Hit[] = [];
  for (const h of sorted) {
    const last = kept[kept.length - 1];
    if (last && h.t - last.t < APART_S) { if (h.p > last.p && h.loud >= last.loud - 3) kept[kept.length - 1] = h; } else kept.push(h);
  }
  // Weak sounds only where a hit is due: about as far from both neighbours as hits are, and not needed when these are already close.
  const strong = kept.filter((h) => h.p >= HIT_P);
  const use = kept.filter((h) => {
    if (h.p >= HIT_P) return true;
    const a = strong.filter((s) => s.t < h.t).pop(), b = strong.find((s) => s.t > h.t);
    return !!a && !!b && b.t - a.t > 1.9 && b.t - a.t < GAP_S + 1.2 && h.t - a.t > 0.75 && b.t - h.t > 0.75;
  });
  const out: Chain[] = [];
  for (const h of use) {
    const c = out[out.length - 1];
    if (c && h.t - c.end <= GAP_S) { c.hits.push(h); c.end = h.t; } else out.push({ hits: [h], start: h.t, end: h.t });
  }
  return out;
}

/** A rally without the sounds that fit neither player (a bounce taken for a hit): only the less sure ones, and never the first. */
export function cleanRally(hits: readonly Hit[]): Hit[] {
  const who = whoHit(hits);
  return who ? hits.filter((h, i) => i === 0 || who[i] !== 'none' || h.p > 0.85) : [...hits];
}

export interface FindOptions { /** The video starts here (s). */ from?: number; /** Nothing before this moment is a point ("the match starts here"). */ matchStart?: number }

export function findPoints(all: readonly Hit[], o: FindOptions = {}): Found {
  const from = o.from ?? 0, left: LeftOut[] = [];
  const drop = (c: Chain, why: LeftWhy) => { left.push({ start: c.start, end: c.end, hits: c.hits, why }); };
  let chains = chainsOf(all);

  // Another court. Every rally of this court holds hits of the player near the camera, so its loudest hit is loud. Several rallies without one
  // = a neighbour is heard: everything as soft as those is left out (often the far player's hits too, the price of it).
  const louds = chains.flatMap((c) => c.hits.map((h) => h.loud)).sort((a, b) => b - a), usual = louds[Math.floor(louds.length / 8)] ?? 0;
  const top = (c: Chain) => Math.max(...c.hits.map((h) => h.loud));
  const long = chains.filter((c) => n(c) >= 2), soft = long.filter((c) => top(c) < usual - 6);
  const otherCourt = soft.length >= 5 && soft.length >= 0.12 * long.length;
  if (otherCourt) {
    const tops = soft.map(top).sort((a, b) => a - b), cut = Math.min(usual - 4, tops[Math.floor(0.9 * (tops.length - 1))] + 0.5);
    const before = chains;
    chains = chainsOf(all.filter((h) => h.loud >= cut));
    for (const c of before) if (!chains.some((d) => d.start <= c.end && d.end >= c.start)) drop(c, 'too soft');
  }
  // A rally whose loudest hit is far softer than usual: a ball knocked away, a sound taken for a hit, or a neighbour.
  const mid = louds[Math.floor(louds.length / 4)] ?? 0;
  chains = chains.filter((c) => { const quiet = top(c) < mid - SOFT_DB; if (quiet) drop(c, 'too soft'); return !quiet; });
  // A last hit long after the others and less like a hit: the ball knocked away after the point.
  for (const c of chains) {
    const a = c.hits[n(c) - 2], z = c.hits[n(c) - 1];
    if (n(c) >= 2 && z.t - a.t > 2.2 && z.p < median(c.hits.map((h) => h.p)) - 0.08) { c.hits.pop(); c.end = a.t; }
  }

  // The usual pause after a real rally: from its last hit to the next start that is not a ball passed back.
  const pauses: number[] = [];
  for (const c of chains) { c.hits = cleanRally(c.hits); c.end = c.hits[n(c) - 1].t; }
  chains.forEach((c, i) => { if (n(c) < 4) return; const next = chains.slice(i + 1).find((d) => d.start - c.end >= 8); if (next && next.start - c.end < 60) pauses.push(next.start - c.end); });
  const pause = pauses.length >= 5 ? Math.min(PAUSE_MAX_S, Math.max(PAUSE_MIN_S, median(pauses))) : null, usualPause = pause ?? PAUSE_S;
  /** A second serve comes sooner than this; a new point later. */
  const again = 0.68 * usualPause, tooSoon = 0.42 * usualPause;

  if (o.matchStart !== undefined) chains = chains.filter((c) => { const before = c.start < o.matchStart!; if (before) drop(c, 'practice'); return !before; });
  // A rally already going when the video starts: its serve was not seen.
  if (chains.length && chains[0].start - from < 1.5 && n(chains[0]) >= 3) drop(chains.shift()!, 'started before the video');

  // Lone hits soon after a rally: the ball goes back to the server.
  const kept: Chain[] = [];
  chains.forEach((c) => {
    const before = [...kept, ...left].filter((d) => d.end < c.start && d.hits.length >= 3).sort((a, b) => b.end - a.end)[0];
    if (short(c) && before && c.start - before.end < tooSoon) drop(c, 'a ball passed back'); else kept.push(c);
  });

  // Rallies following each other without the pause a server needs: practice. Both sides of such a short pause are marked.
  const soon = kept.map(() => false);
  const rallies = [...kept, ...left.filter((l) => l.why === 'started before the video')].filter((c) => !short(c));
  kept.forEach((c, i) => { if (!short(c) && rallies.some((d) => d !== c && ((d.start > c.end && d.start - c.end < tooSoon) || (c.start > d.end && c.start - d.end < tooSoon)))) soon[i] = true; });
  // Many serves one after the other, with nothing coming back.
  for (let i = 0; i < kept.length;) {
    let j = i;
    while (j < kept.length && short(kept[j]) && (j === i || kept[j].start - kept[j - 1].end < again)) j++;
    if (j - i >= 4) for (let k = i; k < j; k++) soon[k] = true;
    i = Math.max(j, i + 1);
  }
  // A point does not start a few seconds after such a series, nor end just before one.
  const inSeries = (c?: Chain, k = 0) => !!c && soon[k] && short(c);
  kept.forEach((c, i) => { if (!soon[i] && ((inSeries(kept[i - 1], i - 1) && c.start - kept[i - 1].end < tooSoon) || (inSeries(kept[i + 1], i + 1) && kept[i + 1].start - c.end < tooSoon))) soon[i] = true; });

  const points: FoundPoint[] = [];
  let open: Chain[] = [];
  kept.forEach((c, i) => {
    if (soon[i]) { open.forEach((d) => drop(d, 'one hit only')); open = []; drop(c, short(c) || inSeries(kept[i - 1], i - 1) || inSeries(kept[i + 1], i + 1) ? 'serve practice' : 'practice'); return; }
    const next = kept[i + 1];
    // Fault (perhaps knocked back by the receiver) or let, then the serve again.
    if (short(c) && next && !soon[i + 1] && next.start - c.start < again && open.length < 2) { open.push(c); return; }
    const doubts: string[] = [], quiet = c.start - Math.max(from, ...kept.slice(0, i - open.length).map((d) => d.end), ...left.filter((l) => l.end < c.start && l.why !== 'too soft').map((l) => l.end));
    let sure = 0.9;
    if (n(c) === 1 && !open.length) { sure -= 0.3; doubts.push('only one hit heard'); }
    if (n(c) === 2 && !open.length) sure -= 0.1;
    if (open.length === 2) { sure -= 0.25; doubts.push('three serves'); }
    if (!open.length && quiet < tooSoon) { sure -= 0.2; doubts.push('little time before it'); }
    if (open.length && c.start - open[open.length - 1].start > 0.85 * again) { sure -= 0.15; doubts.push('may be two points'); }
    if (!open.length && next && n(c) <= 2 && next.start - c.start < 1.25 * again) { sure -= 0.15; doubts.push('may be a fault'); }
    if (median(c.hits.map((h) => h.p)) < 0.7) { sure -= 0.15; doubts.push('faint sounds'); }
    if (pause === null) sure -= 0.1;
    points.push({ start: open[0]?.start ?? c.start, end: c.end, hits: c.hits, faults: open.map((d) => d.start), sure: Math.max(0.1, sure), doubts });
    open = [];
  });
  left.sort((a, b) => a.start - b.start);
  return { points, left, pause, otherCourt };
}
