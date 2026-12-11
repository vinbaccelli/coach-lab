/**
 * AI Analytics — the effects drawn over the video (plan item I3): skeleton, ball trail, bounces, numbered
 * contact rings. ONE drawing function serves three places so they always look the same:
 *  - the analysis page canvas (components/Canvas.tsx calls it read-only from its render loop),
 *  - the AI Analytics Generate render (lib/cropExport.ts drawOverlay, full output frame),
 *  - the lab page.
 * It draws in VIDEO pixel coordinates through a mapping (offset + scale), so each caller only says where the
 * video sits. Read-only: it never writes a pose or any shared state.
 */
import { evalPoly } from '@/lib/analytics/ball/track';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { Shot } from '@/lib/analytics/shots';
import { estimateSpeed } from '@/lib/analytics/speed';
import { ballTail, playerRing } from '@/lib/analytics/effects';
import { courtLines, type CameraCalibration } from '@/lib/analytics/calibration/camera';

/** Where the video frame sits in the target canvas: canvas = (d + video * s). */
export interface AiOverlayMap {
  dx: number; dy: number; sx: number; sy: number;
  /**
   * Draws a skeleton the way the app's AI Track skeleton looks (colours, foot lines, the coach's skeleton
   * settings). Called in the caller's own canvas space (not video pixels). Without it the overlay falls back to
   * a plain blue skeleton (lab page).
   */
  skeleton?: (ctx: CanvasRenderingContext2D, kps: Array<{ x: number; y: number; score: number; name: string }>) => void;
}
export type AiOverlayDraw = (ctx: CanvasRenderingContext2D, mediaTime: number, map: AiOverlayMap) => void;

export interface AiOverlayOptions {
  skeleton: boolean;
  trail: boolean;
  shots: boolean;
  bounces: boolean;
  /** Rough speed (km/h) next to the shot number. */
  speeds: boolean;
  /** The circle on the floor under the player's feet. */
  playerRing: boolean;
  /** The marked court and net drawn over the video, to check the marks by eye. */
  courtLines: boolean;
  /** Skeleton-only swings (no ball seen) as dashed rings. */
  unconfirmed: boolean;
  /** Raw ball candidates (debug). */
  raw: boolean;
}

export const DEFAULT_AI_OVERLAY: AiOverlayOptions = { skeleton: true, trail: true, shots: true, bounces: true, speeds: true, playerRing: true, courtLines: false, unconfirmed: false, raw: false };

/**
 * The effects list the panel shows, one checkbox each. `ready: false` = planned: shown disabled with the reason, so the list
 * grows one effect at a time. `needs` says what an effect needs that the clip may not have.
 */
export interface EffectInfo { key: keyof AiOverlayOptions | null; label: string; ready: boolean; note?: string }
export const EFFECTS: EffectInfo[] = [
  { key: 'skeleton', label: 'Skeleton', ready: true },
  { key: 'playerRing', label: 'Circle under the player', ready: true },
  { key: 'trail', label: 'Ball tail', ready: true },
  { key: 'shots', label: 'Contact circle + shot number', ready: true },
  { key: 'bounces', label: 'Bounce circle', ready: true },
  { key: 'speeds', label: 'Speed next to the shot', ready: true, note: 'rough estimate' },
  { key: null, label: 'Net clearance (cm above the net)', ready: false, note: 'coming: needs the court marked' },
  { key: null, label: 'Stats panel (strokes, forehand / backhand, speeds)', ready: false, note: 'coming' },
  { key: null, label: 'Ball placement map', ready: false, note: 'coming: needs the court marked' },
  { key: 'courtLines', label: 'Court and net lines (to check the marks)', ready: true, note: 'needs the court marked' },
  { key: 'unconfirmed', label: 'Swings without the ball', ready: true },
];

const TRAIL_SEC = 1.2;
const MARK_SEC = 1.5;
const BONES: Array<[string, string]> = [
  ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'], ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'], ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
];
export const KIND_SHORT: Record<Shot['kind'], string> = { forehand: 'FH', backhand: 'BH', overhead: 'OH', unknown: '?' };

/** The analysed player's pose at t (nearest sample within 0.1 s), or null. Same keypoint format as AI Track's baked track. */
export function analyticsPoseAt(a: AnalyticsResult, t: number) { return poseNear(a, t)?.kps ?? null; }

/** Nearest pose sample to t (binary search; poses are in time order). */
function poseNear(a: AnalyticsResult, t: number) {
  const p = a.poses;
  if (!p.length) return null;
  let lo = 0, hi = p.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (p[m].t < t) lo = m + 1; else hi = m; }
  const best = lo > 0 && Math.abs(p[lo - 1].t - t) < Math.abs(p[lo].t - t) ? p[lo - 1] : p[lo];
  return Math.abs(best.t - t) <= 0.1 ? best : null;
}

/** Rough speed of the flight leaving each confirmed shot, as text ("~84 km/h"), or null. Side views only (gravity). */
export function shotSpeedLabels(a: AnalyticsResult): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of a.shots) {
    if (!s.n) continue;
    const f = a.ball.segments.find((g) => g.start >= s.t - 0.05 && g.start <= s.t + 0.3);
    if (!f) continue;
    const sp = estimateSpeed(f, { fps: a.fps });
    if (sp.kmh !== null && sp.tier !== 'unavailable') out.set(s.n, `~${sp.kmh.toFixed(0)} km/h`);
  }
  return out;
}

/** Only the marked court and net, over the video (before any analysis exists), to check the marks by eye. */
export function makeCourtOverlay(court: CameraCalibration): AiOverlayDraw {
  const lines = courtLines(court);
  return (ctx, _t, map) => {
    const px = 1 / Math.max(1e-6, map.sx);
    ctx.save();
    ctx.translate(map.dx, map.dy); ctx.scale(map.sx, map.sy);
    ctx.strokeStyle = 'rgba(52,199,89,0.9)'; ctx.lineWidth = 2 * px; ctx.lineCap = 'round';
    for (const [p, q] of lines) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    ctx.restore();
  };
}

export function makeAnalyticsOverlay(a: AnalyticsResult, o: AiOverlayOptions = DEFAULT_AI_OVERLAY, court: CameraCalibration | null = null): AiOverlayDraw {
  const lines = o.courtLines && court ? courtLines(court) : [];
  const speedText = o.speeds ? shotSpeedLabels(a) : new Map<number, string>();
  return (ctx, t, map) => {
    if (t < a.start - 0.05 || t > a.end + MARK_SEC) return;
    // One screen pixel in video pixels, so lines and text keep their on-screen size at any zoom / output size.
    const px = 1 / Math.max(1e-6, map.sx);
    if (o.skeleton && map.skeleton) {
      const p = poseNear(a, t);
      if (p?.kps) { try { map.skeleton(ctx, p.kps); } catch { /* the rest still draws */ } }
    }
    ctx.save();
    ctx.translate(map.dx, map.dy);
    ctx.scale(map.sx, map.sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (o.skeleton && !map.skeleton) {
      const p = poseNear(a, t);
      if (p?.kps) {
        const by = new Map(p.kps.map((k) => [k.name, k]));
        ctx.strokeStyle = 'rgba(10,132,255,0.92)';
        ctx.lineWidth = 3 * px;
        for (const [m, n] of BONES) {
          const q = by.get(m), r = by.get(n);
          if (!q || !r || q.score < 0.3 || r.score < 0.3) continue;
          ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(r.x, r.y); ctx.stroke();
        }
      }
    }

    if (o.raw) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      for (const f of a.frames) {
        if (f.t > t || f.t < t - TRAIL_SEC) continue;
        for (const c of f.candidates) { ctx.beginPath(); ctx.arc(c.x, c.y, 3 * px, 0, Math.PI * 2); ctx.fill(); }
      }
    }

    if (lines.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(52,199,89,0.9)'; ctx.lineWidth = 2 * px; ctx.setLineDash([]);
      for (const [p, q] of lines) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
      ctx.restore();
    }

    if (o.playerRing) {
      const r = playerRing(poseNear(a, t)?.kps);
      if (r) {
        ctx.save();
        ctx.shadowColor = 'rgba(190,100,255,0.9)'; ctx.shadowBlur = 12 * px;
        ctx.strokeStyle = 'rgba(205,130,255,0.95)'; ctx.lineWidth = 3 * px;
        ctx.fillStyle = 'rgba(190,100,255,0.14)';
        ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 2 * px;
        ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx * 0.6, r.ry * 0.6, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    if (o.trail) {
      const tail = ballTail(a.ball.segments, t, a.w);
      if (tail.length) {
        const first = tail[0].t, span = Math.max(1e-6, t - first);
        ctx.lineWidth = 3 * px;
        for (let i = 1; i < tail.length; i++) {
          ctx.strokeStyle = `rgba(255,214,10,${Math.max(0.15, 1 - (t - tail[i].t) / span)})`;
          ctx.beginPath(); ctx.moveTo(tail[i - 1].x, tail[i - 1].y); ctx.lineTo(tail[i].x, tail[i].y); ctx.stroke();
        }
        // The ball itself: a dot and a ring, so it is clear which object is being tracked.
        const head = tail[tail.length - 1];
        ctx.fillStyle = '#ffd60a';
        ctx.beginPath(); ctx.arc(head.x, head.y, 5 * px, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,214,10,0.95)'; ctx.lineWidth = 2.5 * px;
        ctx.beginPath(); ctx.arc(head.x, head.y, 13 * px, 0, Math.PI * 2); ctx.stroke();
      }
    }

    if (o.bounces) {
      ctx.strokeStyle = '#30d158'; ctx.lineWidth = 3 * px;
      for (const e of a.ball.events) {
        if (e.kind !== 'bounce' || e.t > t || e.t < t - MARK_SEC) continue;
        ctx.beginPath(); ctx.ellipse(e.x, e.y, 16 * px, 8 * px, 0, 0, Math.PI * 2); ctx.stroke();
      }
    }

    if (o.shots) {
      ctx.font = `700 ${15 * px}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      for (const s of a.shots) {
        if (s.t > t || s.t < t - MARK_SEC) continue;
        if (!s.n && !o.unconfirmed) continue;
        ctx.strokeStyle = s.n ? '#ffffff' : 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 3 * px;
        ctx.setLineDash(s.n ? [] : [5 * px, 5 * px]);
        ctx.beginPath(); ctx.arc(s.contact.x, s.contact.y, 18 * px, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        const sp = s.n ? speedText.get(s.n) : undefined;
        const label = s.n ? `#${s.n} ${KIND_SHORT[s.kind]}${sp ? ` ${sp}` : ''}` : `swing? ${KIND_SHORT[s.kind]}`;
        const x = s.contact.x + 22 * px, y = s.contact.y - 10 * px;
        ctx.lineWidth = 4 * px; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(label, x, y);
        ctx.fillStyle = '#ffffff'; ctx.fillText(label, x, y);
      }
    }
    ctx.restore();
  };
}
