/**
 * AI Analytics — was this click a racket hit? A tiny model of our own (18 numbers and one constant, logistic), trained from zero on the
 * owner's clips (ml/sound/train.py). It looks at the shape of the click only: how sharp, how loud against the clip, which pitch, how fast it dies.
 */
import { N_BANDS, type Onset } from '@/lib/analytics/sound/onsets';
import { HIT_MODEL } from '@/lib/analytics/sound/hitModel';

export interface HitModel { mean: readonly number[]; std: readonly number[]; w: readonly number[]; b: number }
export interface HeardClick extends Onset { /** 0-1: how surely this is a racket hitting a ball. */ p: number }

export function clickFeatures(all: readonly Onset[]): number[][] {
  if (!all.length) return [];
  const louds = all.map((o) => o.loud).sort((a, b) => b - a), k = Math.min(louds.length, Math.max(3, Math.floor(all.length / 8)));
  const top = louds.slice(0, k).reduce((s, v) => s + v, 0) / k;
  // The clicks near each one are found by walking outwards in time, not by looking at all (a match has thousands).
  const order = all.map((_, i) => i).sort((a, b) => all[a].t - all[b].t), place = new Int32Array(all.length);
  order.forEach((i, r) => { place[i] = r; });
  return all.map((o, i) => {
    const mean = o.bands.reduce((s, v) => s + v, 0) / N_BANDS;
    let next = 0;
    for (const step of [-1, 1]) for (let r = place[i] + step; r >= 0 && r < order.length; r += step) { const q = all[order[r]]; if (!(Math.abs(q.t - o.t) < 0.3)) break; if (q.rise > next) next = q.rise; }
    return [o.rise, o.loud, o.loud - top, ...o.bands.map((b) => b - mean), ...o.decay, Math.min(o.attack, 20), o.crest, next - o.rise];
  });
}
export function hearHits(all: readonly Onset[], m: HitModel = HIT_MODEL): HeardClick[] {
  const f = clickFeatures(all);
  return all.map((o, i) => { const z = f[i].reduce((s, v, j) => s + ((v - m.mean[j]) / m.std[j]) * m.w[j], m.b); return { ...o, p: 1 / (1 + Math.exp(-z)) }; });
}
