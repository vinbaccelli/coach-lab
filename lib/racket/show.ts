/** The racket on the picture: a line from handle to tip, and how quick its head is compared with this clip's quickest moment. */
import type { RacketHeadPoint, RacketHeadTrack } from '@/lib/swingPath/source';

/** One picture of a run: null = not certain enough, nothing is shown. */
export interface ShownRacket { t: number; tip: { x: number; y: number } | null; handle: { x: number; y: number } | null; foot?: { x: number; y: number }; /** Video pixels per second across the picture. */ speed: number | null }
export interface RacketRun { list: ShownRacket[]; step: number }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

/** What may be shown of a run. The speed needs the picture before and after too: never measured across a hole. */
export function racketRun(track: RacketHeadTrack, min: number): RacketRun {
  const p = [...track].sort((a, b) => a.t - b.t), step = p.length > 1 ? median(p.slice(1).map((q, i) => q.t - p[i].t)) : 1 / 60;
  const sure = (q?: RacketHeadPoint) => !!q && q.score >= min;
  return {
    step,
    list: p.map((q, i) => {
      const a = p[i - 1], b = p[i + 1], ok = sure(q) && sure(a) && sure(b) && b.t - a.t < 2.6 * step;
      return {
        t: q.t, foot: q.foot, tip: sure(q) ? { x: q.x, y: q.y } : null, handle: sure(q) && q.handle && q.handle.score >= min ? { x: q.handle.x, y: q.handle.y } : null,
        speed: ok ? Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t) : null,
      };
    }),
  };
}

/** The quickest moment of all runs on this clip; one wild picture does not count (the middle one of three). */
export function topSpeed(runs: readonly RacketRun[]): number | null {
  let top = 0;
  for (const { list } of runs) for (let i = 1; i + 1 < list.length; i++) {
    const v = [list[i - 1].speed, list[i].speed, list[i + 1].speed];
    if (v.every((x) => x !== null)) top = Math.max(top, median(v as number[]));
  }
  return top > 0 ? top : null;
}

/** A full-size racket from handle end to tip (m). */
const RACKET_M = 0.685;
/**
 * Metres per pixel from the racket itself, for a clip without a marked court: somewhere in a stroke it is seen in its full length. The longest tenth is left out
 * (a tip found too far away). Null when it was seen too rarely to say so.
 */
export function racketRuler(run: RacketRun): number | null {
  const l = run.list.flatMap((q) => (q.tip && q.handle ? [Math.hypot(q.tip.x - q.handle.x, q.tip.y - q.handle.y)] : [])).sort((a, b) => a - b);
  const full = l.length >= 20 ? l[Math.floor(0.9 * (l.length - 1))] : 0;
  return full > 10 ? RACKET_M / full : null;
}

/** The picture on screen at `t`: the last one that has begun. Null outside the runs. */
export function racketAt(runs: readonly RacketRun[], t: number): ShownRacket | null {
  for (let r = runs.length - 1; r >= 0; r--) {
    const { list, step } = runs[r];
    let lo = 0, hi = list.length - 1, at = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].t <= t + 1e-3) { at = m; lo = m + 1; } else hi = m - 1; }
    if (at >= 0 && t - list[at].t < 1.3 * step) return list[at];
  }
  return null;
}

/** The words beside the tip. `metresPerPx` only with a marked court: then at least this fast (movement towards the camera is not seen). */
export function speedText(speed: number | null, top: number | null, metresPerPx: number | null, slowFactor = 1, word = 'at least'): string | null {
  if (speed === null || !top) return null;
  const pct = `${Math.min(100, Math.round((100 * speed) / top))}%`;
  if (!metresPerPx) return pct;
  const kmh = Math.floor((speed * metresPerPx * slowFactor * 3.6) / 5) * 5;
  return kmh >= 5 ? `${pct} · ${word} ${kmh} km/h` : pct;
}

export interface RacketDrawing { racket: boolean; speed: boolean; metresPerPx?: (foot: { x: number; y: number }) => number | null; slowFactor?: number }
type Map2 = { dx: number; dy: number; sx: number; sy: number };

export function makeRacketDraw(runs: readonly RacketRun[], o: RacketDrawing): (ctx: CanvasRenderingContext2D, t: number, map: Map2) => void {
  const top = topSpeed(runs), runOf = new Map(runs.flatMap((r) => r.list.map((q) => [q, r] as const))), ruled = new Map(runs.map((r) => [r, racketRuler(r)]));
  return (ctx, t, { dx, dy, sx, sy }) => {
    const r = racketAt(runs, t);
    if (!r?.tip) return;
    const x = dx + r.tip.x * sx, y = dy + r.tip.y * sy;
    ctx.lineCap = 'round';
    if (o.racket && r.handle) {
      const hx = dx + r.handle.x * sx, hy = dy + r.handle.y * sy;
      for (const [w, c] of [[6, 'rgba(0,0,0,0.55)'], [3, '#FFD60A']] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(x, y); ctx.stroke(); }
    }
    if (o.racket) { ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fillStyle = '#FFD60A'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke(); }
    const court = r.foot && o.metresPerPx ? o.metresPerPx(r.foot) : null, run = runOf.get(r);
    const text = o.speed ? speedText(r.speed, top, court ?? (run ? ruled.get(run) ?? null : null), o.slowFactor, court ? undefined : 'about') : null;
    if (text) {
      ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(text).width + 12;
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(x + 10, y - 26, w, 20);
      ctx.fillStyle = '#fff'; ctx.fillText(text, x + 16, y - 16);
    }
  };
}
