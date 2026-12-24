/**
 * AI Analytics, both players: which pictures the second skeleton looks at. Around each far hit every picture up to 30 a second; in between as many as
 * this device can afford (all, or 8 a second, which is still enough to follow somebody running). Pure, unit-tested.
 */
export interface Part { /** The far hit this part belongs to. */ hit: number; start: number; end: number; /** Seconds, video time: the pictures wanted, in order. */ dense: [number, number] }

/** Nobody is followed further than this from a hit: between rallies the players only walk (s, real time). */
const REACH_S = 1.8;
/** Every picture this close to the hit (s, real time). */
export const DENSE_S = 0.4;
export const DENSE_HZ = 30, REST_HZ = 8;

/** The section cut half way between the far player's hits; each part is read outwards from its own hit. `others`: moments that must be inside too (the near player's hits). */
export function planParts(hits: readonly number[], start: number, end: number, slow = 1, others: readonly number[] = []): Part[] {
  const h = [...hits].filter((t) => t >= start && t <= end).sort((a, b) => a - b), k = Math.max(1, slow);
  return h.map((t, i) => {
    const lo = i ? (h[i - 1] + t) / 2 : start, hi = i < h.length - 1 ? (t + h[i + 1]) / 2 : end;
    let a = t - REACH_S * k, b = t + REACH_S * k;
    // The far player's place at the near player's hits is wanted too, as long as it is the same rally.
    for (const o of others) { if (o < t && t - o < 2.6 * k) a = Math.min(a, o - 0.2 * k); if (o > t && o - t < 2.6 * k) b = Math.max(b, o + 0.2 * k); }
    return { hit: t, start: Math.max(lo, a), end: Math.min(hi, b), dense: [t - DENSE_S * k, t + DENSE_S * k] };
  });
}

/** Is the picture at `t` wanted, when the last one taken was at `last`? */
export function wantPicture(p: Part, t: number, last: number, restHz: number, slow = 1): boolean {
  if (t < p.start - 1e-3 || t > p.end + 1e-3) return false;
  const hz = (t >= p.dense[0] && t <= p.dense[1] ? DENSE_HZ : restHz) / Math.max(1, slow);
  return t - last >= 1 / hz - 0.004;
}

/** How many looks a plan costs, and whether everything at 30 a second fits in `budgetMs`. */
export function restRate(parts: readonly Part[], msEach: number, budgetMs: number, slow = 1): number {
  const looks = parts.reduce((s, p) => s + (p.end - p.start) / Math.max(1, slow), 0) * DENSE_HZ;
  return looks * msEach <= budgetMs ? DENSE_HZ : REST_HZ;
}
