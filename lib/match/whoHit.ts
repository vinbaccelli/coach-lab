/**
 * Match page — which hits of one rally are the near player's, which the other's, and which are no hits at all (a bounce taken for one). Pure.
 *
 * The best chain: the two take turns, the near player is louder, and the ball needs about a second to cross. One sound too many then costs only
 * itself; counting "every second hit" would give every later hit to the wrong player.
 */
import type { Hit } from '@/lib/match/findPoints';

export type Who = 'near' | 'far' | 'none';
/** Scatter of one player's hits (dB), and how far apart the two must be to be told apart. */
const SPREAD = 3.5, APART = 4;
/** What each oddity costs: leaving a sound out, the same player twice (one not heard), the ball back too soon, not starting with the server. */
const LEFT_OUT = 3, TWICE = 5, QUICK = 4, NOT_SERVER = 4, QUICK_S = 0.8;
/** Longer than this from one hit to the next (s): there and back, so, with nothing heard in between, the other player's hit was too soft and the same one hits again. */
const TWO_WAYS_S = 2.5;

const median = (a: readonly number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** Null: too few hits, or the two players sound equally loud (camera at the side). */
export function whoHit(hits: readonly Hit[], serverNear: boolean | null = null): Who[] | null {
  const n = hits.length;
  if (n < 4) return null;
  const louds = hits.map((h) => h.loud).sort((a, b) => a - b), k = Math.max(1, Math.floor(n / 3));
  let far = median(louds.slice(0, k + 1)), near = median(louds.slice(-k - 1)), out: Who[] = [];
  for (let round = 0; round < 4; round++) {
    const own = (h: Hit, isNear: boolean) => ((h.loud - (isNear ? near : far)) / SPREAD) ** 2 / 2;
    // cost[i][s]: the best chain whose last real hit is i, by the near (0) or the far (1) player.
    const cost: number[][] = [], from: Array<Array<[number, number] | null>> = [];
    let best: [number, number] = [0, 0], least = Infinity;
    for (let i = 0; i < n; i++) {
      cost.push([0, 0]); from.push([null, null]);
      for (const s of [0, 1]) {
        const first = i * LEFT_OUT * 1.5 + (serverNear !== null && serverNear !== (s === 0) ? NOT_SERVER : 0);
        let c = first, f: [number, number] | null = null;
        for (let j = Math.max(0, i - 4); j < i; j++) for (const q of [0, 1]) {
          const v = cost[j][q] + (i - j - 1) * LEFT_OUT + ((q === s) === (i - j === 1 && hits[i].t - hits[j].t > TWO_WAYS_S) ? 0 : TWICE) + (hits[i].t - hits[j].t < QUICK_S ? QUICK : 0);
          if (v < c) { c = v; f = [j, q]; }
        }
        cost[i][s] = c + own(hits[i], s === 0); from[i][s] = f;
        const total = cost[i][s] + (n - 1 - i) * LEFT_OUT;
        if (total < least) { least = total; best = [i, s]; }
      }
    }
    const next = hits.map((): Who => 'none');
    for (let at: [number, number] | null = best; at; at = from[at[0]][at[1]]) next[at[0]] = at[1] === 0 ? 'near' : 'far';
    out = next;
    const a = hits.filter((_, i) => next[i] === 'near').map((h) => h.loud), b = hits.filter((_, i) => next[i] === 'far').map((h) => h.loud);
    if (!a.length || !b.length) return null;
    near = median(a); far = median(b);
  }
  return near - far >= APART ? out : null;
}
