/**
 * Made-up matches for the point finder: what the sound reader would give for a whole match, with the truth beside it. The numbers for how often
 * a hit is heard and how sure and loud it is follow docs/SOUND_HITS_2026-12-24.md and the owner's clips; pauses are from general knowledge of
 * amateur matches. No clip, no sound inside.
 */
import type { Hit } from '@/lib/match/findPoints';

export interface SimOptions {
  points?: number; seed?: number;
  /** Middle pause between points (s). */ pause?: number;
  /** Share of the hits not heard: the near player's, the other's. */ deafNear?: number; deafFar?: number;
  /** Other sounds taken for a hit, per minute. */ noise?: number;
  /** A neighbouring court this much softer (dB); null = none. */ neighbour?: number | null;
  /** Rally play before the match (s). */ warmUp?: number;
  /** Chance that a ball is passed to the server after a point. */ passes?: number;
  /** Chance that a faulted serve is knocked back. */ knocked?: number;
}
export interface TruePoint { start: number; end: number; shots: number; faults: number }
export interface Sim { hits: Hit[]; points: TruePoint[]; warmUpEnd: number; length: number }

export function simMatch(o: SimOptions = {}): Sim {
  let seed = (o.seed ?? 1) * 7919 + 13;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const hits: Hit[] = [], points: TruePoint[] = [];
  const near = 1 - (o.deafNear ?? 0.02), far = 1 - (o.deafFar ?? 0.06);
  const sound = (t: number, isNear: boolean, soft = 0) => { if (rnd() < (isNear ? near : far)) hits.push({ t, p: Math.min(1, Math.max(0.05, (soft ? 0.75 : 0.97) - Math.abs(gauss()) * (soft ? 0.25 : 0.1))), loud: (isNear ? 34 : 24) - soft + 2.5 * gauss() }); };
  const bounce = (t: number) => { if (rnd() < 0.05) hits.push({ t, p: 0.3 + 0.5 * rnd(), loud: 22 + 2 * gauss() }); };
  const rally = (t: number, n: number, first: boolean): number => {
    let who = first;
    for (let k = 0; k < n; k++) { sound(t, who); if (k < n - 1) { const g = k === 0 ? 0.95 + 0.12 * gauss() : 1.3 + 0.2 * gauss(); bounce(t + 0.6 * g); t += Math.max(0.6, g); who = !who; } }
    return t;
  };
  let t = 5, serverNear = rnd() < 0.5;
  for (const until = t + (o.warmUp ?? 0); t < until;) t = rally(t, 3 + Math.floor(-Math.log(rnd() + 1e-9) * 7), rnd() < 0.5) + 3 + 5 * rnd();
  const warmUpEnd = t;
  if (o.warmUp) t += 40 + 40 * rnd();
  let inGame = 0, game = 0, need = 4 + Math.floor(rnd() * 5);
  for (let k = 0; k < (o.points ?? 100); k++) {
    // The server bounces the ball: now and then it sounds a little like a hit.
    for (let b = 0; b < 3; b++) if (rnd() < 0.05) hits.push({ t: t - 3 + b * 0.7, p: 0.2 + 0.35 * rnd(), loud: (serverNear ? 20 : 12) + 2 * gauss() });
    const start = t; let faults = 0;
    while (faults < 1 && rnd() < 0.38) { sound(t, serverNear); if (rnd() < (o.knocked ?? 0.35)) sound(t + 1, !serverNear); faults++; t += 7 + 2.5 * rnd() + 1.2 * gauss(); }
    if (rnd() < 0.03) { sound(t, serverNear); t += 7 + 2 * rnd(); }
    const u = rnd(), shots = faults && u < 0.12 ? 1 : u < 0.2 ? 1 : 2 + Math.floor(-Math.log(rnd() + 1e-9) * 3.2);
    const end = rally(t, shots, serverNear);
    points.push({ start, end, shots, faults });
    if (rnd() < (o.passes ?? 0.3)) sound(end + 2.5 + 3 * rnd(), rnd() < 0.5, 5);
    inGame++;
    let rest = Math.max(8, (o.pause ?? 18) * Math.exp(0.25 * gauss()));
    if (inGame === need) { inGame = 0; need = 4 + Math.floor(rnd() * 5); game++; rest = game % 2 ? 75 + 30 * rnd() : 28 + 10 * rnd(); if (game % 4 === 1 || game % 4 === 3) serverNear = game % 4 === 1 ? serverNear : !serverNear; }
    t = end + rest;
  }
  for (let m = 0; m < (t / 60) * (o.noise ?? 0.3); m++) hits.push({ t: t * rnd(), p: 0.5 + 0.4 * rnd(), loud: 16 + 8 * rnd() });
  if (o.neighbour !== undefined && o.neighbour !== null) for (let s = 3; s < t;) { let who = true; for (let k = 2 + Math.floor(rnd() * 8); k > 0; k--) { if (rnd() < 0.8) hits.push({ t: s, p: 0.55 + 0.4 * rnd(), loud: (who ? 34 : 27) - o.neighbour + 2.5 * gauss() }); s += 1.25 + 0.2 * gauss(); who = !who; } s += 8 + 14 * rnd(); }
  hits.sort((a, b) => a.t - b.t);
  return { hits, points, warmUpEnd, length: t };
}

/** Found and false points. A point is found when one proposal covers its serve that counted; two true points in one proposal = one found. */
export function compare(found: ReadonlyArray<{ start: number; end: number }>, truth: readonly TruePoint[]) {
  const pairs: Array<{ s: number; e: number }> = [], used = new Set<number>();
  for (const p of truth) {
    let best = -1, most = 0;
    found.forEach((f, i) => { if (used.has(i)) return; const both = Math.min(f.end, p.end) - Math.max(f.start, p.start) + 0.5; if (both > most) { most = both; best = i; } });
    if (best >= 0) { used.add(best); pairs.push({ s: Math.abs(found[best].start - p.start), e: Math.abs(found[best].end - p.end) }); }
  }
  const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  const good = (k: 's' | 'e') => pairs.filter((q) => q[k] <= 1).length / Math.max(1, pairs.length);
  return { truth: truth.length, found: pairs.length, wrong: found.length - used.size, startMid: mid(pairs.map((q) => q.s)), endMid: mid(pairs.map((q) => q.e)), startOk: good('s'), endOk: good('e') };
}
