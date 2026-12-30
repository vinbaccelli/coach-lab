/**
 * AI Analytics — is this hit OURS, or from the court next door? The hits of one player on one court sound alike: the same distance to the phone
 * gives the same echo behind the hit (measured 28-60 ms after it: a near player's hit is 19-28 dB down, a far one's only 11-18), the same loudness
 * and nearly the same pitch. Another player on another court differs in all three. So the hits we are sure of (the followed player's arm moved)
 * are the pattern, and every other hit is compared with it. Own small model: how much one source varies and how much sources differ
 * (SOURCE_MODEL, ml/sound/source.py, trained from zero on the owner's clips, never on mixed sound).
 */
import { N_BANDS, type Onset } from '@/lib/analytics/sound/onsets';
import { SOURCE_MODEL } from '@/lib/analytics/sound/sourceModel';

/** `T`: rows that turn the 15 numbers into directions in which one source varies by 1; `between`: how much sources differ there (variance). */
export interface SourceModel { mean: readonly number[]; T: readonly (readonly number[])[]; between: readonly number[] }

/** A click seen by the model. */
export function sourcePoint(o: Onset, m: SourceModel = SOURCE_MODEL): number[] {
  const mean = o.bands.reduce((s, v) => s + v, 0) / N_BANDS;
  const f = [...o.bands.map((b) => b - mean), ...o.decay, o.loud, o.crest, Math.min(o.attack, 20)];
  return m.T.map((row) => row.reduce((s, v, i) => s + v * (f[i] - m.mean[i]), 0));
}

/** How different two clicks sound: two of one source are about 1 apart. */
export const apart = (a: readonly number[], b: readonly number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / (2 * a.length);

/**
 * Clicks that are one thing repeated. `clicks` in the order of time, `z`: their points. Gives their places in the list. On some recordings two
 * players' hits sound alike too, so this alone proves nothing.
 */
export function repeated(clicks: readonly { t: number; p: number }[], z: readonly (readonly number[])[]): Set<number> {
  const again = new Set<number>(), ok = clicks.flatMap((c, i) => (c.p > 0.5 ? [i] : []));
  ok.forEach((i, k) => { for (let l = k + 1; l < ok.length && clicks[ok[l]].t - clicks[i].t <= 1.5; l++) if (clicks[ok[l]].t - clicks[i].t >= 0.25 && apart(z[i], z[ok[l]]) < 1.3) { again.add(i); again.add(ok[l]); } });
  return again;
}
/** Nothing heard for this long: whatever was going on is over (s). */
const PAUSE_S = 2.1;
/**
 * The ball bounced before a serve, by ear: after a pause the same sound two or more times, then another one (the serve). Never inside a running
 * exchange: a series has to begin after PAUSE_S of nothing, and it ends at the first sound that differs or is later than a bounce would be.
 */
export function bouncedBefore(clicks: readonly { t: number; p: number }[], z: readonly (readonly number[])[]): Set<number> {
  const out = new Set<number>(), ok = clicks.flatMap((c, i) => (c.p > 0.5 ? [i] : [])), t = (k: number) => clicks[ok[k]].t;
  for (let k = 0; k < ok.length; k++) {
    if (k > 0 && t(k) - t(k - 1) < PAUSE_S) continue;
    let e = k; while (e + 1 < ok.length && t(e + 1) - t(e) <= 1.5 && apart(z[ok[k]], z[ok[e + 1]]) < 1.3) e++;
    if (e > k && e + 1 < ok.length && t(e + 1) - t(e) <= 2.5) for (let j = k; j <= e; j++) out.add(ok[j]);
  }
  return out;
}

/** The pattern of a source: the middle of its hits, without the ones that do not belong. Null: too few that agree. */
export interface Pattern { at: number[]; n: number }
export function patternOf(points: readonly number[][], min = 3): Pattern | null {
  if (points.length < min) return null;
  // The hit most others are close to; two hits of one source are about 1 apart.
  let best = 0, least = Infinity;
  points.forEach((p, i) => { const d = points.reduce((s, q) => s + Math.min(3, apart(p, q)), 0); if (d < least) { least = d; best = i; } });
  const mine = points.filter((q) => apart(points[best], q) < 2.5);
  if (mine.length < min || mine.length < 0.3 * points.length) return null;
  return { at: points[best].map((_, i) => mine.reduce((s, q) => s + q[i], 0) / mine.length), n: mine.length };
}

/** How much likelier the click comes from the pattern's source than from any other (log; 0 = no idea). */
export function likeness(z: readonly number[], p: Pattern, m: SourceModel = SOURCE_MODEL): number {
  let s = 0;
  z.forEach((v, i) => {
    const l = m.between[i], rest = l / (p.n * l + 1), mid = p.n * rest * p.at[i];
    s += -0.5 * (v - mid) ** 2 / (1 + rest) - 0.5 * Math.log(1 + rest) + 0.5 * v ** 2 / (1 + l) + 0.5 * Math.log(1 + l);
  });
  return s;
}

/** One click with how surely it is a hit on OUR court (0-1), and which of our two players it sounds like. */
export interface Ours<T extends Onset> { click: T; ours: number; who: 'near' | 'far' | null }
/** Settings of `oursByEar`, chosen on mixes of the owner's clips (docs/SOUND_HITS_2026-12-24.md, part 4). */
const Q = {
  /** Two hits of one source are at most this far apart; two patterns closer than `same` are one source. */ tol: 1.6, same: 1.2,
  /** Groups looked at, pairs of players tried. */ max: 8, tries: 8,
  /** What makes a source the near player: dB of loudness, dB the echo is down, how many hits; and all of it against the chain. */ loud: 0.25, echo: 0.35, cnt: 1, nearW: 3,
  /** A far hit half way between two near ones, and the spread allowed. */ beat: 1.5, sd: 0.08, pair: 1,
  /** For a hit against its best rival; a source nobody else explains is only this unlikely ours. */ bias: 3, gen: -3, cl: 3,
  /** The same sound again at once (a bouncing ball). */ again: 6,
  /** Being in the chain of turns, or not. */ in: 6, out: 6,
};
/** From the sum to a chance: what was said 0.85 was right 85% of the time on mixes. */
const TRUST = 0.2;

/** Clicks sorted into groups that sound alike, the largest first. */
function groups(points: readonly number[][], max: number): number[][] {
  let left = points.map((_, i) => i); const out: number[][] = [];
  while (left.length >= 3 && out.length < max) {
    let best: number[] = [];
    for (const i of left) { const g = left.filter((j) => apart(points[i], points[j]) < Q.tol); if (g.length > best.length) best = g; }
    if (best.length < 3) break;
    out.push(best); left = left.filter((i) => !best.includes(i));
  }
  return out;
}

/**
 * WITHOUT a skeleton: which of the hits heard are ours? Our near player is the source closest to the phone: loud, with a short echo; our far
 * player is the source that hits in the middle between two hits of the near one. A court next door that is as loud and as near as ours cannot
 * be told apart by ear: then this picks one of the two courts. `clicks`: with `p`, as hearHits gives them.
 */
export function oursByEar<T extends Onset & { p: number }>(clicks: readonly T[], m: SourceModel = SOURCE_MODEL): Ours<T>[] {
  if (!clicks.length) return [];
  const all = [...clicks].sort((a, b) => a.t - b.t), end = all[all.length - 1].t;
  if (end - all[0].t <= 1.5 * WINDOW_S) return earWindow(all, m);
  // A match: players change ends and rackets, so each part is judged with the minute around it.
  const out: Ours<T>[] = [], step = WINDOW_S / 2;
  for (let a = all[0].t; a <= end; a += step) out.push(...earWindow(all.filter((c) => c.t >= a - step / 2 && c.t < a + 1.5 * step), m).filter((o) => o.click.t >= a && o.click.t < a + step));
  return out;
}
const WINDOW_S = 120;
function earWindow<T extends Onset & { p: number }>(clicks: readonly T[], m: SourceModel): Ours<T>[] {
  const all = clicks, z = all.map((c) => sourcePoint(c, m)), sure = all.flatMap((c, i) => (c.p > 0.5 ? [i] : []));
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  const gs = groups(sure.map((i) => z[i]), Q.max).map((g) => g.map((k) => sure[k]));
  if (!gs.length) return all.map((click) => ({ click, ours: 0.5, who: null }));
  const pattern = (g: number[]): Pattern => ({ at: z[0].map((_, k) => mean(g.map((i) => z[i][k]))), n: g.length });
  // Close to the phone = loud and little echo (28 and 60 ms after the hit).
  const close = (g: number[]) => Q.loud * mean(g.map((i) => all[i].loud)) + Q.echo * mean(g.map((i) => (all[i].decay[1] + all[i].decay[2]) / 2)) + Q.cnt * Math.log(g.length);
  const beatOf = (g: number[]) => { const beats = g.map((i) => all[i].t); return (t: number): number | null => { const k = beats.findIndex((b) => b > t + 0.05); if (k < 1) return null; const w = beats[k] - beats[k - 1]; return w < 1.7 || w > 3.6 ? null : Math.abs((t - 0.07 - beats[k - 1]) / w - 0.495) / Q.sd; }; };
  const echo = (g: number[]) => mean(g.map((i) => all[i].decay[1] + all[i].decay[2]));
  const pairs = gs.flatMap((n) => {
    const beat = beatOf(n), c = close(n);
    return [{ n, f: null as number[] | null, c, v: c }, ...gs.filter((f) => f !== n && echo(f) <= echo(n)).map((f) => ({ n, f: f as number[] | null, c, v: c + Q.pair * f.reduce((q, i) => { const o = beat(all[i].t); return q + (o === null ? 0 : Math.max(-1, 1 - 0.5 * o * o)); }, 0) }))];
  }).sort((a, b) => b.v - a.v).slice(0, Q.tries);
  const patterns = new Map(gs.map((g) => [g, pattern(g)])), like = new Map(gs.map((g) => [g, z.map((q) => likeness(q, patterns.get(g)!, m))]));
  const alike = (a: Pattern, b: Pattern) => a.at.reduce((q, v, i) => q + (v - b.at[i]) ** 2, 0) / a.at.length < Q.same;
  const again = bouncedBefore(all, z);
  /** The hits explained by this pair: the best chain of turns through them (both courts cannot take turns at once with our two players' sounds). */
  const explain = ({ n, f, c }: (typeof pairs)[number]) => {
    const onBeat = beatOf(n), pn = patterns.get(n)!, pf = f && patterns.get(f)!, ln = like.get(n)!, lf = f && like.get(f)!;
    const others = gs.filter((g) => g !== n && g !== f && !alike(patterns.get(g)!, pn) && !(pf && alike(patterns.get(g)!, pf))).map((g) => like.get(g)!);
    const cl = (v: number) => Math.max(-10, Math.min(Q.cl, v));
    const said = all.map((click, i) => {
      const o = onBeat(click.t), rival = others.reduce((q, l) => Math.max(q, l[i]), Q.gen);
      return { a: cl(ln[i] - rival + Q.bias), b: cl((lf ? lf[i] : -5) - rival + Q.bias) + (o === null ? 0 : Q.beat * Math.max(-2, 1 - 0.5 * o * o)) };
    });
    const cands = all.flatMap((k, i) => (k.p > 0.2 ? (['near', 'far'] as const).map((who) => ({ i, who, t: k.t - (who === 'far' ? 0.07 : 0), v: (again.has(i) ? -Q.again : 0) + (who === 'near' ? said[i].a : said[i].b) + Math.log(k.p / (1 - Math.min(k.p, 0.98))) * 0.5 })) : [])).sort((p, q) => p.t - q.t);
    const best: number[] = [], from: number[] = [], upTo: number[] = [];
    cands.forEach((k, x) => {
      best[x] = k.v; from[x] = -1;
      let j = x - 1;
      for (; j >= 0 && k.t - cands[j].t <= 4.8; j--) {
        const p = cands[j], g = k.t - p.t;
        if (p.i === k.i) continue;
        const v = best[j] + k.v + (p.who === k.who ? (g < 1.2 ? -Infinity : g < 1.7 ? -3 : -1) : g < 0.55 ? -Infinity : g < 0.85 ? -1.5 : g <= 2.4 ? 1 : -2);
        if (v > best[x]) { best[x] = v; from[x] = j; }
      }
      if (j >= 0 && best[upTo[j]] - 0.5 + k.v > best[x]) { best[x] = best[upTo[j]] - 0.5 + k.v; from[x] = upTo[j]; }
      upTo[x] = x && best[upTo[x - 1]] >= best[x] ? upTo[x - 1] : x;
    });
    const role = new Map<number, 'near' | 'far'>(), end = cands.length ? upTo[cands.length - 1] : -1;
    for (let k = end; k >= 0; k = from[k]) role.set(cands[k].i, cands[k].who);
    return { said, role, total: (end >= 0 ? best[end] : 0) + Q.nearW * c };
  };
  let won: ReturnType<typeof explain> | null = null;
  for (const q of pairs) { const e = explain(q); if (!won || e.total > won.total) won = e; }
  const { said, role } = won!;
  return all.map((click, i) => {
    const r = role.get(i), who = r ?? (said[i].a >= said[i].b ? 'near' : 'far'), v = (who === 'near' ? said[i].a : said[i].b) + (r ? Q.in : -Q.out);
    return { click, ours: 1 / (1 + Math.exp(-TRUST * v)), who };
  });
}
