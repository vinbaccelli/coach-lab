/**
 * AI Analytics: the court of a clip whose camera MOVES (held by hand), ?try=court. A court is found on several pictures a second
 * (clipCourt.ts followCourtInClip); this file carries the ball, the feet and the user's own marks from the picture they were seen in to
 * ONE steady picture, so that rally.ts and everything after it work exactly as for a camera that stands still. Pure, unit-tested.
 *
 * Where the court was not sure, there is no place: it is left out rather than guessed. Only the FLOOR is carried over (landings, feet):
 * the net's height and the 3D flight are not used for a moving camera. A clip with a still camera never comes here.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { ManualBall } from '@/lib/analytics/manualBall';
import { rallyInsights, type RallyStats } from '@/lib/analytics/rally';
import type { AiOverlayDraw } from '@/lib/analytics/overlay';
import { applyH, solveHomography, type Mat3, type Pt } from '@/lib/analytics/calibration/court';
import { courtLines, NET_POST_OFFSET, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { bendPoint } from '@/lib/analytics/calibration/findCourt';

/** The court of one picture, in video pixels. H = null: not sure there. */
export interface CourtAt { t: number; H: Mat3 | null; bend: number }
export interface CourtTrack { w: number; h: number; at: CourtAt[] }

/** Two courts further apart than this (video seconds) say nothing about the time between them. */
const MAX_GAP_S = 0.6;
const HERE_S = 0.004;

const CORNERS: Pt[] = [{ x: 0, y: 0 }, { x: 8.23, y: 0 }, { x: 8.23, y: 23.77 }, { x: 0, y: 23.77 }];
const mul = (a: Mat3, b: Mat3): Mat3 => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c])) as Mat3;
function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, k = 1 / (a * A + b * B + c * C);
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
}
/** Undoes the lens (bendPoint). */
function straight(p: Pt, bend: number, w: number, h: number): Pt {
  let u = p;
  for (let i = 0; i < 6; i++) { const q = bendPoint(u, bend, w, h); u = { x: u.x - q.x + p.x, y: u.y - q.y + p.y }; }
  return u;
}

/** The courts to use at a time: that picture's own, or the two around it with their weights. Null = not sure there. */
export function courtsAround(track: CourtTrack, t: number): Array<{ c: CourtAt & { H: Mat3 }; k: number }> | null {
  const a = track.at; let hi = 0; while (hi < a.length && a[hi].t < t - HERE_S) hi++;
  const q = a[hi], p = a[hi - 1];
  if (q && Math.abs(q.t - t) <= HERE_S) return q.H ? [{ c: q as CourtAt & { H: Mat3 }, k: 1 }] : null;
  if (!q || !p || !q.H || !p.H || q.t - p.t > MAX_GAP_S) return null;
  const k = (t - p.t) / (q.t - p.t);
  return [{ c: p as CourtAt & { H: Mat3 }, k: 1 - k }, { c: q as CourtAt & { H: Mat3 }, k }];
}

const blend = (cs: Array<{ p: Pt | null; k: number }>): Pt | null => (cs.some((c) => !c.p || !Number.isFinite(c.p.x + c.p.y)) ? null : { x: cs.reduce((s, c) => s + c.k * c.p!.x, 0), y: cs.reduce((s, c) => s + c.k * c.p!.y, 0) });

/** The place on the court (m) of a floor point seen at time t. */
export const placeAt = (track: CourtTrack, t: number, p: Pt): Pt | null => {
  const cs = courtsAround(track, t);
  return cs && blend(cs.map(({ c, k }) => ({ k, p: applyH(invert(c.H), straight(p, c.bend, track.w, track.h)) })));
};

/** The steady picture everything is carried to: the first sure one. */
const refOf = (track: CourtTrack): Mat3 | null => track.at.find((c) => c.H)?.H ?? null;

/** From the picture at time t to the steady one, and back. */
function carry(track: CourtTrack, ref: Mat3, t: number, p: Pt, back: boolean): Pt | null {
  const cs = courtsAround(track, t);
  if (!cs) return null;
  return blend(cs.map(({ c, k }) => {
    if (!back) return { k, p: applyH(mul(ref, invert(c.H)), straight(p, c.bend, track.w, track.h)) };
    const q = applyH(mul(c.H, invert(ref)), p);
    return { k, p: q && bendPoint(q, c.bend, track.w, track.h) };
  }));
}

/** The calibration of the steady picture: the floor only. Null when no picture was sure. */
export function steadyCalibration(track: CourtTrack): CameraCalibration | null {
  const toImage = refOf(track);
  if (!toImage) return null;
  const img = CORNERS.map((c) => applyH(toImage, c));
  const toCourt = img.every((p): p is Pt => !!p) ? solveHomography(img, CORNERS) : null;
  return toCourt && { toImage, toCourt, P: null, floorMarks: 0, raisedMarks: 0, rmsPx: 0, raisedRmsPx: null, worst: { name: 'near_left_baseline', px: 0 }, postOffset: NET_POST_OFFSET };
}

const NOWHERE: Pt = { x: NaN, y: NaN };

/** What each shot did, with a moving camera: rallyInsights on the steady picture, its picture places put back where they were seen. */
export function movingInsights(a: AnalyticsResult, track: CourtTrack, slow: number, manual: ManualBall): RallyStats {
  const ref = refOf(track), cal = steadyCalibration(track);
  if (!ref || !cal) return rallyInsights(a, null, slow, manual);
  const to = <T extends { x: number; y: number }>(t: number, p: T): T => ({ ...p, ...(carry(track, ref, t, p, false) ?? NOWHERE) });
  const feet = (t: number, p: Pt | null) => p && carry(track, ref, t, p, false);
  const steady: AnalyticsResult = {
    ...a,
    ball: {
      events: a.ball.events.map((e) => to(e.t, e)),
      segments: a.ball.segments.map((s) => ({
        ...s,
        points: s.points.flatMap((p) => {
          const q = carry(track, ref, p.t, p, false), raw = p.rawX !== undefined && p.rawY !== undefined ? carry(track, ref, p.t, { x: p.rawX, y: p.rawY }, false) : null;
          return q ? [{ ...p, ...q, ...(raw ? { rawX: raw.x, rawY: raw.y } : {}) }] : [];
        }),
      })),
    },
    shots: a.shots.map((s) => ({ ...s, feet: feet(s.t, s.feet) })),
  };
  const mine: ManualBall = { ...manual, bounces: manual.bounces.map((b) => to(b.t, b)), shots: manual.shots?.map((s) => ({ ...s, feet: feet(s.t, s.feet) })) };
  const r = rallyInsights(steady, cal, slow, mine), home = (t: number, p: Pt): Pt => carry(track, ref, t, p, true) ?? NOWHERE;
  // Where the bounce was seen, whether or not its place on the court is known.
  const seen = (t: number, p: Pt): Pt => { const e = [...manual.bounces, ...a.ball.events].find((q) => Math.abs(q.t - t) < 1e-6); return e ? { x: e.x, y: e.y } : home(t, p); };
  return {
    ...r,
    shots: r.shots.map((s) => ({
      ...s,
      crossing: s.crossing && { ...s.crossing, image: home(s.crossing.t, s.crossing.image) },
      apex: s.apex && { ...s.apex, image: home(s.apex.t, s.apex.image) },
      landing: s.landing && { ...s.landing, image: seen(s.landing.t, s.landing.image) },
    })),
    crossings: r.crossings.map((c) => ({ ...c, apex: { ...c.apex, image: home(c.apex.t, c.apex.image) } })),
  };
}

/** The court's lines, drawn where they are in the picture of this moment (nothing where it is not sure). */
export function makeMovingCourtOverlay(track: CourtTrack): AiOverlayDraw | null {
  const ref = refOf(track), cal = steadyCalibration(track);
  if (!ref || !cal) return null;
  const lines = courtLines(cal);
  return (ctx, t, map) => {
    if (!courtsAround(track, t)) return;
    ctx.save();
    ctx.translate(map.dx, map.dy); ctx.scale(map.sx, map.sy);
    ctx.strokeStyle = 'rgba(52,199,89,0.9)'; ctx.lineWidth = 2 / Math.max(1e-6, map.sx); ctx.lineCap = 'round';
    for (const [p, q] of lines) {
      const a = carry(track, ref, t, p, true), b = carry(track, ref, t, q, true);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    ctx.restore();
  };
}

/** How many of the pictures looked at had a sure court. */
export const sureShare = (track: CourtTrack): number => (track.at.length ? track.at.filter((c) => c.H).length / track.at.length : 0);
