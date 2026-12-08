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

/** Where the video frame sits in the target canvas: canvas = (d + video * s). */
export interface AiOverlayMap { dx: number; dy: number; sx: number; sy: number }
export type AiOverlayDraw = (ctx: CanvasRenderingContext2D, mediaTime: number, map: AiOverlayMap) => void;

export interface AiOverlayOptions {
  skeleton: boolean;
  trail: boolean;
  shots: boolean;
  bounces: boolean;
  /** Skeleton-only swings (no ball seen) as dashed rings. */
  unconfirmed: boolean;
  /** Raw ball candidates (debug). */
  raw: boolean;
}

export const DEFAULT_AI_OVERLAY: AiOverlayOptions = { skeleton: true, trail: true, shots: true, bounces: true, unconfirmed: false, raw: false };

const TRAIL_SEC = 1.2;
const MARK_SEC = 1.5;
const BONES: Array<[string, string]> = [
  ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'], ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'], ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
];
export const KIND_SHORT: Record<Shot['kind'], string> = { forehand: 'FH', backhand: 'BH', overhead: 'OH', unknown: '?' };

/** Nearest pose sample to t (binary search; poses are in time order). */
function poseNear(a: AnalyticsResult, t: number) {
  const p = a.poses;
  if (!p.length) return null;
  let lo = 0, hi = p.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (p[m].t < t) lo = m + 1; else hi = m; }
  const best = lo > 0 && Math.abs(p[lo - 1].t - t) < Math.abs(p[lo].t - t) ? p[lo - 1] : p[lo];
  return Math.abs(best.t - t) <= 0.1 ? best : null;
}

export function makeAnalyticsOverlay(a: AnalyticsResult, o: AiOverlayOptions = DEFAULT_AI_OVERLAY): AiOverlayDraw {
  return (ctx, t, map) => {
    if (t < a.start - 0.05 || t > a.end + MARK_SEC) return;
    // One screen pixel in video pixels, so lines and text keep their on-screen size at any zoom / output size.
    const px = 1 / Math.max(1e-6, map.sx);
    ctx.save();
    ctx.translate(map.dx, map.dy);
    ctx.scale(map.sx, map.sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (o.skeleton) {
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

    if (o.trail) {
      for (const seg of a.ball.segments) {
        if (seg.start > t || seg.end < t - TRAIL_SEC) continue;
        ctx.lineWidth = 3 * px;
        let prev: { x: number; y: number } | null = null;
        for (const p of seg.points) {
          if (p.t > t) break;
          if (prev && p.t >= t - TRAIL_SEC) {
            ctx.strokeStyle = `rgba(255,214,10,${Math.max(0.15, 1 - (t - p.t) / TRAIL_SEC)})`;
            ctx.setLineDash(p.interpolated ? [6 * px, 6 * px] : []);
            ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
          }
          prev = p;
        }
        ctx.setLineDash([]);
        if (t >= seg.start && t <= seg.end) {
          ctx.fillStyle = '#ffd60a';
          ctx.beginPath(); ctx.arc(evalPoly(seg.fitX, t), evalPoly(seg.fitY, t), 6 * px, 0, Math.PI * 2); ctx.fill();
        }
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
        ctx.strokeStyle = s.n ? '#ff453a' : 'rgba(255,69,58,0.55)';
        ctx.lineWidth = 3 * px;
        ctx.setLineDash(s.n ? [] : [5 * px, 5 * px]);
        ctx.beginPath(); ctx.arc(s.contact.x, s.contact.y, 18 * px, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        const label = s.n ? `#${s.n} ${KIND_SHORT[s.kind]}` : `swing? ${KIND_SHORT[s.kind]}`;
        const x = s.contact.x + 22 * px, y = s.contact.y - 10 * px;
        ctx.lineWidth = 4 * px; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.strokeText(label, x, y);
        ctx.fillStyle = '#ff453a'; ctx.fillText(label, x, y);
      }
    }
    ctx.restore();
  };
}
