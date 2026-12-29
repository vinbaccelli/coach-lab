/**
 * Our racket model: from belief maps to ONE racket over time (ml/racket/join.py, the same numbers: tests/racket.test.ts). Pure.
 *
 * A racket is four points: handle end, throat, head centre, tip. Per picture a few likely rackets are read from the maps; over
 * the pictures the best path through them is chosen, then smoothed by a certainty-weighted fit.
 */
export const MAP = 56;          // cells of a map
export const NET_IN = 224;      // pixels of the network's picture
const BIG = 2 * NET_IN;         // the window is sampled at twice that and averaged
export const VIEW = 2.2;        // the wide window, player heights
export const ZOOM = 1.25;       // the zoom window
const TOL = 0.07;               // "found": within this many player heights
const WEIGHTS = [0.8, 0.7, 1.1, 1.1];
/** How much the wide net's opinion counts in the zoom net's candidates, and what an empty picture costs (test3.py). */
export const WIDE_SHARE = 0.15;
const NONE = -9 * (1 + WIDE_SHARE), START = 6;

export type V2 = [number, number];
/** A window: picture place -> place in the 448 px window: w = a * p + (bx, by). */
export interface Win { a: number; bx: number; by: number }
export interface Cand { u: number; q: V2[]; v: number[] }
/** Belief of one window: 4 points x (56 x 56 cells + 'not visible'). */
export type Maps = Float32Array;
/** One point of the joined racket. */
export interface RacketPt { x: number; y: number; c: number }

export function windowAt(cx: number, cy: number, side: number): Win {
  const a = BIG / side;
  return { a, bx: BIG / 2 - 0.5 - a * cx, by: BIG / 2 - 0.5 - a * cy };
}
/** Picture place -> map cells, and back. */
const toCell = (w: Win, p: V2): V2 => [((w.a * p[0] + w.bx + 0.5) * MAP) / BIG - 0.5, ((w.a * p[1] + w.by + 0.5) * MAP) / BIG - 0.5];
const fromCell = (w: Win, c: V2): V2 => [((c[0] + 0.5) * BIG / MAP - 0.5 - w.bx) / w.a, ((c[1] + 0.5) * BIG / MAP - 0.5 - w.by) / w.a];

const GAUSS = (() => { const k = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((d) => Math.exp(-(d * d) / 2)), s = k.reduce((a, b) => a + b, 0); return k.map((v) => v / s); })();
function blur(m: Float32Array): Float32Array {
  const a = new Float32Array(MAP * MAP), b = new Float32Array(MAP * MAP);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    let s = 0;
    for (let d = Math.max(-4, -x); d <= Math.min(4, MAP - 1 - x); d++) s += GAUSS[d + 4] * m[y * MAP + x + d];
    a[y * MAP + x] = s;
  }
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    let s = 0;
    for (let d = Math.max(-4, -y); d <= Math.min(4, MAP - 1 - y); d++) s += GAUSS[d + 4] * a[(y + d) * MAP + x];
    b[y * MAP + x] = s;
  }
  return b;
}

/** The strongest separate places of a map (cells). */
function peaks(m: Float32Array, k = 4): V2[] {
  const b = blur(m), out: V2[] = [];
  for (let n = 0; n < k; n++) {
    let i = 0;
    for (let j = 1; j < b.length; j++) if (b[j] > b[i]) i = j;
    const y = Math.floor(i / MAP), x = i - y * MAP;
    if (b[i] < 2e-3 && out.length) break;
    let t = 1e-9, sx = 0, sy = 0;
    for (let v = Math.max(0, y - 4); v <= Math.min(MAP - 1, y + 4); v++) for (let h = Math.max(0, x - 4); h <= Math.min(MAP - 1, x + 4); h++) {
      const d = (h - x) ** 2 + (v - y) ** 2, w = m[v * MAP + h];
      if (d <= 6.3) { t += w; sx += w * h; sy += w * v; }
      if (d <= 16) b[v * MAP + h] = 0;
    }
    out.push([sx / t, sy / t]);
  }
  return out;
}

/** Per place: how much belief lies inside the tolerance circle around it. */
function discSum(m: Float32Array, view: number): Float32Array {
  const r = ((TOL * MAP) / view) * 1.07, off: V2[] = [];
  for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (Math.hypot(y, x) <= r) off.push([x, y]);
  const out = new Float32Array(MAP * MAP);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    let s = 0;
    for (const [dx, dy] of off) { const h = x + dx, v = y + dy; if (h >= 0 && h < MAP && v >= 0 && v < MAP) s += m[v * MAP + h]; }
    out[y * MAP + x] = Math.min(1, Math.max(0, s));
  }
  return out;
}
function beliefAt(D: Float32Array, p: V2): number {
  if (!(p[0] > -1 && p[0] < MAP && p[1] > -1 && p[1] < MAP)) return 0;
  const x = Math.min(Math.max(p[0], 0), MAP - 1.001), y = Math.min(Math.max(p[1], 0), MAP - 1.001);
  const i = Math.floor(y), j = Math.floor(x), a = y - i, b = x - j;
  return (1 - a) * ((1 - b) * D[i * MAP + j] + b * D[i * MAP + j + 1]) + a * ((1 - b) * D[(i + 1) * MAP + j] + b * D[(i + 1) * MAP + j + 1]);
}
const pointMaps = (maps: Maps): Float32Array[] => [0, 1, 2, 3].map((j) => maps.subarray(j * (MAP * MAP + 1), j * (MAP * MAP + 1) + MAP * MAP));
/**
 * Above this the racket is not drawn in that picture (ml/racket/README.md): out of 27 labelled pictures without a visible racket, 15 still
 * showed one without the rule and 6 with it; visible tips shown and right went from 90.6 to 88.2% on hard court and 86.4 to 83.3% on clay.
 */
export const HIDE_ABOVE = 0.2;
/** How sure the wide net is that head and tip are NOT visible (0..1): the last belief of each point's map. */
export function outOfSight(wide: Maps): number {
  const at = (point: number) => wide[point * (MAP * MAP + 1) + MAP * MAP];
  return (at(2) + at(3)) / 2;
}
/** Which pictures hide the racket. `sight`: outOfSight of each picture; null = not looked at (every second picture), then the mean of its neighbours. */
export function hidden(sight: ReadonlyArray<number | null>): boolean[] {
  return sight.map((v, i) => {
    if (v !== null) return v > HIDE_ABOVE;
    const near = [sight[i - 1], sight[i + 1]].filter((x): x is number => typeof x === 'number');
    return near.length > 0 && near.reduce((a, b) => a + b, 0) / near.length > HIDE_ABOVE;
  });
}
const best = (c: Cand[], k: number): Cand[] => c.sort((a, b) => b.u - a.u).slice(0, k);

/** The likely rackets of one window, best first. */
export function candidates(maps: Maps, win: Win, h: number, keep: number, view: number, ratio: readonly number[]): Cand[] {
  const m = pointMaps(maps), D = m.map((v) => discSum(v, view)), s = (win.a * MAP * h) / BIG; // cells per player height
  const [pH, , pC, pP] = m.map((v, i) => (i === 1 ? [] : peaks(v)));
  const seen = new Map<string, [V2, V2]>(), r2 = (v: number) => Math.round(v * 100) / 100;
  const add = (H: V2, P: V2) => {
    if (Math.hypot(P[0] - H[0], P[1] - H[1]) / s >= 0.52) return;
    const a: V2 = [r2(H[0]), r2(H[1])], b: V2 = [r2(P[0]), r2(P[1])];
    seen.set(`${a},${b}`, [a, b]);
  };
  for (const H of pH) {
    for (const P of pP) add(H, P);
    for (const c of pC) add(H, [H[0] + (c[0] - H[0]) / ratio[2], H[1] + (c[1] - H[1]) / ratio[2]]);
  }
  for (const P of pP) for (const c of pC.slice(0, 2)) add([P[0] + (c[0] - P[0]) / (1 - ratio[2]), P[1] + (c[1] - P[1]) / (1 - ratio[2])], P);
  const out: Cand[] = [];
  for (const [H, P] of seen.values()) {
    const q = ratio.map((r): V2 => [H[0] + (P[0] - H[0]) * r, H[1] + (P[1] - H[1]) * r]);
    const v = q.map((p, j) => beliefAt(D[j], p)), l = Math.hypot(P[0] - H[0], P[1] - H[1]) / s;
    out.push({ u: v.reduce((a, x, j) => a + WEIGHTS[j] * Math.log(x + 0.02), 0) - (Math.max(0, l - 0.42) / 0.03) ** 2, q: q.map((p) => fromCell(win, p)), v });
  }
  return best(out, keep);
}

/** A handle end far below the player's middle is a shoe or a shadow. */
export function notLow(cs: Cand[], mid: V2, h: number, keep = 14): Cand[] {
  return best(cs.map((c) => ({ ...c, u: c.u - 3 * Math.min(Math.max(0, (c.q[0][1] - mid[1]) / h - 0.22) / 0.08, 4) ** 2 })), keep);
}

/** Up to three places where the wide net sees a racket: the zoom net looks there. */
export function places(maps: Maps, win: Win, h: number, mid: V2, ratio: readonly number[]): V2[] {
  const out: V2[] = [];
  for (const { q } of notLow(candidates(maps, win, h, 60, VIEW, ratio), mid, h, 60)) {
    const c: V2 = [(q[0][0] + q[3][0]) / 2, (q[0][1] + q[3][1]) / 2];
    if (out.every((d) => Math.hypot(c[0] - d[0], c[1] - d[1]) > 0.28 * h)) out.push(c);
    if (out.length === 3) break;
  }
  return out.length ? out : [mid];
}

/** The candidates of one picture, from its zoom windows with the wide net's opinion added. */
export function pictureCandidates(zooms: ReadonlyArray<{ maps: Maps; win: Win }>, wide: { maps: Maps; win: Win }, mid: V2, h: number, ratio: readonly number[]): Cand[] {
  const D = pointMaps(wide.maps).map((v) => discSum(v, VIEW));
  const all = zooms.flatMap((z) => candidates(z.maps, z.win, h, 40, ZOOM, ratio)).map((c) => ({
    ...c, u: c.u + WIDE_SHARE * c.q.reduce((a, p, j) => a + WEIGHTS[j] * Math.log(beliefAt(D[j], toCell(wide.win, p)) + 0.03), 0),
  }));
  return notLow(best(all, 40), mid, h);
}

/** Solves A x = b (small, positive definite). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = c + 1; r < n; r++) { const f = m[r][c] / m[c][c]; for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = m[r][n]; for (let k = r + 1; k < n; k++) s -= m[r][k] * x[k]; x[r] = s / m[r][r]; }
  return x;
}

/**
 * One racket through the pictures, or null where nothing is to be shown.
 * `at`: the time of each picture in sixtieths of a second (the pace the model was made at), increasing.
 * `calm`: the handle end is smoothed over a longer time than direction and length, because a hand moves more smoothly than a racket head
 * (41 unseen hard-court swings: tip right at contact 35 -> 37 of 38, swings without a wrong tip 23 -> 25; ml/racket/README.md).
 */
export function joinRacket(cs: ReadonlyArray<readonly Cand[]>, h: number, at: readonly number[], ratio: readonly number[], calm = false): Array<RacketPt[] | null> {
  const n = cs.length, G = 6, win = 3, out = new Array<RacketPt[] | null>(n).fill(null);
  type Back = { i: number; a: number; fresh: boolean } | null;
  const score: number[][] = [], back: Back[][] = [];
  let top = -1e9, topAt: Back = null;
  for (let i = 0; i < n; i++) {
    const b: number[] = [], k: Back[] = [];
    for (const { u: u0, q } of cs[i]) {
      const u = u0 - NONE;
      let bb = u - START, kk: Back = null;
      if (top + u - START > bb) { bb = top + u - START; kk = topAt; }
      for (let j = i - 1; j >= 0 && at[i] - at[j] <= G + 1 + 1e-6; j--) {
        const dt = at[i] - at[j];
        cs[j].forEach(({ q: q2 }, a) => {
          const dh = Math.hypot(q[0][0] - q2[0][0], q[0][1] - q2[0][1]) / h / dt;
          const dv = Math.hypot(q[3][0] - q[0][0] - q2[3][0] + q2[0][0], q[3][1] - q[0][1] - q2[3][1] + q2[0][1]) / h / dt;
          const t = score[j][a] + u - (dh / 0.045) ** 2 * 0.5 - Math.min((dv / 0.1) ** 2 * 0.5, 9) - (dh > 0.2 ? 9 : 0);
          if (t > bb) { bb = t; kk = { i: j, a, fresh: false }; }
        });
      }
      b.push(bb); k.push(kk);
    }
    score.push(b); back.push(k);
    b.forEach((v, a) => { if (v > top) { top = v; topAt = { i, a, fresh: true }; } });
  }
  if (!topAt || top <= 0) return out;

  const chains: Array<Array<{ i: number; a: number }>> = [[]];
  for (let p: Back = topAt; p;) {
    chains[chains.length - 1].push({ i: p.i, a: p.a });
    p = back[p.i][p.a];
    if (p?.fresh) chains.push([]);
  }
  for (const chain of chains) {
    chain.reverse();
    const t = chain.map((c) => at[c.i]), C = chain.map((c) => cs[c.i][c.a]);
    const w = C.map(({ v }) => Math.min(1, Math.max(0.02, (v[0] + v[2] + v[3]) / 3)) ** 2);
    const ang: number[] = [], len: number[] = [];
    C.forEach(({ q }, i) => {
      let a = Math.atan2(q[3][1] - q[0][1], q[3][0] - q[0][0]);
      if (i) a = ang[i - 1] + Math.atan2(Math.sin(a - ang[i - 1]), Math.cos(a - ang[i - 1]));
      ang.push(a); len.push(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]));
    });
    for (let i = chain[0].i; i <= chain[chain.length - 1].i; i++) {
      const d = t.map((x) => at[i] - x), near = Math.min(...d.map(Math.abs));
      const before = Math.min(99, ...d.filter((x) => x > 0)), after = Math.min(99, ...d.filter((x) => x < 0).map((x) => -x));
      if (near > 1e-6 && before + after > G + 1 + 1e-6) continue;
      const use = d.map((x, j) => j).filter((j) => Math.abs(d[j]) <= win + near + 1e-6), ww = d.map((x, j) => w[j] * Math.exp(-((x / (0.75 + 0.55 * near)) ** 2) / 2));
      const total = use.reduce((a, j) => a + ww[j], 0), deg = Math.min(2, use.length - 1);
      const slow = calm ? d.map((x, j) => Math.min(1, Math.max(0.02, C[j].v[0])) ** 2 * Math.exp(-((x / (1.5 + 0.55 * near)) ** 2) / 2)) : ww, slowTotal = use.reduce((a, j) => a + slow[j], 0);
      const fit = (y: (j: number) => number, ww: readonly number[], total: number): number => {
        const A = Array.from({ length: deg + 1 }, (_, r) => Array.from({ length: deg + 1 }, (_c, c) => (r === c && r < deg ? 1e-4 * total : 0))), b = new Array<number>(deg + 1).fill(0);
        for (const j of use) {
          const row = Array.from({ length: deg + 1 }, (_, c) => (-d[j]) ** (deg - c)), k = ww[j] + 1e-6;
          for (let r = 0; r <= deg; r++) { b[r] += k * row[r] * y(j); for (let c = 0; c <= deg; c++) A[r][c] += k * row[r] * row[c]; }
        }
        return solve(A, b)[deg];
      };
      const hx = fit((j) => C[j].q[0][0], slow, slowTotal), hy = fit((j) => C[j].q[0][1], slow, slowTotal), th = fit((j) => ang[j], ww, total), l = Math.min(0.47 * h, Math.max(0, fit((j) => len[j], ww, total)));
      const k = chain.findIndex((c) => c.i === i);
      out[i] = ratio.map((r, p) => {
        const x = hx + r * Math.cos(th) * l, y = hy + r * Math.sin(th) * l;
        const nb = use.reduce((a, j) => a + C[j].v[p] * ww[j], 0) / (total + 1e-9);
        const own = k < 0 ? nb * 0.7 : C[k].v[p] * Math.exp(-((Math.hypot(x - C[k].q[p][0], y - C[k].q[p][1]) / h / TOL) ** 2) * 0.7);
        return { x, y, c: 0.6 * own + 0.4 * nb };
      });
    }
  }
  return out;
}
