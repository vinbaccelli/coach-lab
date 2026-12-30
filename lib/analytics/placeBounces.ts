/**
 * AI Analytics - after an analysis with the court marked: the bounces the path proves but nobody called (bounceBetween.ts), added to the result, so every
 * number, map and drawing uses them like the seen ones. A bounce that was seen AND is proven by the path is put in the middle of the two: the tracker has it
 * where the ball was last seen or next found, the path where two fitted flights meet, and both are off by up to five picture lines at the far baseline
 * (2 to 3 m), mostly in opposite directions (KNOWN_ISSUES 146). Done again when the marks change. Only with a real camera; else the result stays as it is.
 */
import { KNOWN_S, searchBounces } from '@/lib/analytics/bounceBetween';
import { asFloorCalibration, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { applyH } from '@/lib/analytics/calibration/court';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';

/** A bounce this close to a known hit (real s) is the racket. */
const HIT_S = 0.12;
/** The path's bounce and a seen one are the same this close together (real s); further apart than this on the court (m) neither is sure. */
const SAME_S = 0.2, APART_M = 1;
/** The marks a result's added bounces belong to. */
export const placeKey = (cal: CameraCalibration | null, slow: number): string | null => (cal?.real && cal.P ? [...cal.real.place, cal.real.focal, slow].map((v) => v.toFixed(3)).join(' ') : null);

/** The same analysis, also when bounces were added to one of the two meanwhile: what was read from it (the other player) still belongs to it. */
export const sameAnalysis = (a: Pick<AnalyticsResult, 'frames'> | null | undefined, b: Pick<AnalyticsResult, 'frames'> | null | undefined): boolean => !!a && !!b && a.frames === b.frames;

/** The result with the bounces worked out for this camera, or null when it was stopped. `pause` lets the page breathe between small steps. */
export async function placeBounces(r: AnalyticsResult, cal: CameraCalibration, slow: number, stopped: () => boolean, pause: () => Promise<void>): Promise<AnalyticsResult | null> {
  const key = placeKey(cal, slow); if (!key) return null;
  const floor = asFloorCalibration(cal), seen = r.ball.events.filter((e) => !e.placed).map((e) => { const { was, unsure: _, ...own } = e; return was ? { ...own, ...was } : e; }), hits = [...r.shots.filter((s) => s.n).map((s) => s.t), ...(r.contacts ?? []).map((c) => c.t)];
  const places = r.ball.segments.flatMap((s) => s.points).filter((p) => !p.interpolated).map((p) => ({ t: p.t, x: p.rawX ?? p.x, y: p.rawY ?? p.y }));
  const it = searchBounces(cal.P!, places, [], (p) => applyH(floor.toCourt, p), r.h, slow, Math.max(2, (3 * Math.max(r.w, r.h)) / 1280));
  let last = performance.now();
  for (;;) {
    const s = it.next(); if (stopped()) return null;
    if (s.done) {
      const court = (p: { x: number; y: number }) => applyH(floor.toCourt, p), known = seen.filter((e) => e.kind === 'bounce');
      const own = seen.map((e) => {
        const b = e.kind !== 'bounce' ? null : s.value.filter((q) => Math.abs(q.t - e.t) <= SAME_S * slow).sort((p, q) => Math.abs(p.t - e.t) - Math.abs(q.t - e.t))[0], g = b && court(e);
        if (!b || !g || known.some((o) => o !== e && Math.abs(o.t - b.t) < Math.abs(e.t - b.t))) return e; // the path's bounce belongs to a nearer one
        return { ...e, t: (e.t + b.t) / 2, x: (e.x + b.image.x) / 2, y: (e.y + b.image.y) / 2, was: { t: e.t, x: e.x, y: e.y }, ...(Math.hypot(g.x - b.court.x, g.y - b.court.y) > APART_M ? { unsure: true } : null) };
      });
      const add = s.value.filter((b) => !known.some((e) => Math.abs(e.t - b.t) < KNOWN_S * slow) && !hits.some((t) => Math.abs(t - b.t) < HIT_S * slow)).map((b) => ({ kind: 'bounce' as const, t: b.t, x: b.image.x, y: b.image.y, angleDeg: 0, placed: true }));
      return { ...r, placedFor: key, ball: { ...r.ball, events: [...own, ...add].sort((a, b) => a.t - b.t) } };
    }
    if (performance.now() - last > 12) { await pause(); last = performance.now(); if (stopped()) return null; }
  }
}
