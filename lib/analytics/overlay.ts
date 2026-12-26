/**
 * AI Analytics — the effects drawn over the video (plan item I3): skeleton, ball trail, bounces, numbered
 * contact rings. ONE drawing function serves three places so they always look the same:
 *  - the analysis page canvas (components/Canvas.tsx calls it read-only from its render loop),
 *  - the AI Analytics Generate render (lib/cropExport.ts drawOverlay, full output frame),
 *  - the lab page.
 * It draws in VIDEO pixel coordinates through a mapping (offset + scale), so each caller only says where the
 * video sits. Read-only: it never writes a pose or any shared state.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { Shot } from '@/lib/analytics/shots';
import { ballTail, playerRing } from '@/lib/analytics/effects';
import { bodyCleanSegments } from '@/lib/analytics/bodyFilter';
import { courtLines, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { rallyInsights, type RallyStats } from '@/lib/analytics/rally';
import { drawHeightPill, drawNetClearance, drawPlacementMap, drawRing, drawStatsCard, drawTail, placementMapWidth, type RingStyle, type TailStyle } from '@/lib/analytics/drawEffects';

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
  /** "↑ 2.3 m" at the top of each shot's arc, from the flight time alone (no marks needed). */
  maxHeight: boolean;
  /** "↑ 42 cm" where the ball crosses the net (needs the court and net marked). */
  netClearance: boolean;
  /** Small court map with where each shot landed (needs the court marked). */
  placementMap: boolean;
  /** Broadcast-style stats card along the bottom (strokes, FH / BH, speeds, speed history). */
  statsPanel: boolean;
  tailStyle: TailStyle;
  ringStyle: RingStyle;
}

export type AiEffectKey = { [K in keyof AiOverlayOptions]: AiOverlayOptions[K] extends boolean ? K : never }[keyof AiOverlayOptions];

export const DEFAULT_AI_OVERLAY: AiOverlayOptions = {
  skeleton: true, trail: true, shots: true, bounces: true, speeds: false, playerRing: true, courtLines: false, unconfirmed: false, raw: false,
  maxHeight: true, netClearance: false, placementMap: false, statsPanel: true, tailStyle: 'comet', ringStyle: 'spotlight',
};

/**
 * The effects the toolbar shows, one on/off row each, in this order. `needs`: what the effect needs marked first
 * ('court' = the floor lines, 'net' = the floor AND the net heights); turning it on without that opens the marking.
 */
export interface EffectInfo { key: AiEffectKey; label: string; needs?: 'court' | 'net'; hint?: string }
export const EFFECTS: EffectInfo[] = [
  { key: 'skeleton', label: 'Skeleton' },
  { key: 'playerRing', label: 'Player circle' },
  { key: 'trail', label: 'Ball tail' },
  { key: 'shots', label: 'Contact + shot number' },
  { key: 'bounces', label: 'Bounce circle' },
  { key: 'speeds', label: 'Speed', hint: 'rough estimate' },
  { key: 'maxHeight', label: 'Max height', hint: 'no marks needed' },
  { key: 'netClearance', label: 'Net clearance', needs: 'net' },
  { key: 'placementMap', label: 'Ball placement map', needs: 'court' },
  { key: 'statsPanel', label: 'Stats panel' },
  { key: 'courtLines', label: 'Court lines (check the marks)', needs: 'court' },
  { key: 'unconfirmed', label: 'Swings without the ball' },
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

/** Rough speed of each confirmed shot, as text ("~84 km/h"), from the shared shot insights (lib/analytics/rally.ts). */
export function shotSpeedLabels(stats: RallyStats): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of stats.shots) if (s.speedKmh !== null) out.set(s.n, `~${s.speedKmh.toFixed(0)} km/h`);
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

/**
 * The effects for one analysis. `slow` = how many times slower than real life the clip plays (speeds and the 3D flight
 * need real time). `stats` can be passed when the caller already computed them (the panel shows the same numbers).
 */
export function makeAnalyticsOverlay(
  a: AnalyticsResult, o: AiOverlayOptions = DEFAULT_AI_OVERLAY, court: CameraCalibration | null = null, slow = 1, stats?: RallyStats,
  /**
   * 'screen' (the analysis screen): the ball tail is faint so the ball can be seen and tapped, and the stats panel and placement map
   * are left out (too crowded while fixing; 2026-12-19). 'video' (Generate): everything, drawn normally.
   */
  view: 'screen' | 'video' = 'screen',
): AiOverlayDraw {
  const onScreen = view === 'screen';
  const lines = o.courtLines && court ? courtLines(court) : [];
  const rally = stats ?? rallyInsights(a, court, slow);
  const speedText = o.speeds ? shotSpeedLabels(rally) : new Map<number, string>();
  const hold = MARK_SEC * Math.max(1, Math.min(4, slow / 2));
  // The trail never follows the player: tracker pieces that move with a joint (sock, shoe, wristband, hand) are left out
  // (lib/analytics/bodyFilter.ts), except around a contact, where the real ball is at the hand too.
  // V2/measured 2026-12-16: the racket filter (effects.ts drawableSegments / racketLike) dropped real ball pieces (5/48 sampled
  // frames on the ball vs 13/48 with no filter) and is no longer used here; kept for its tests and a later rework.
  const trailSegments = o.trail ? bodyCleanSegments(a.ball.segments, a.poses, a.shots.map((s) => s.t), slow) : a.ball.segments;
  return (ctx, t, map) => {
    if (t < a.start - 0.05 || t > a.end + MARK_SEC) return;
    // One screen pixel in video pixels, so lines and text keep their on-screen size at any zoom / output size.
    const px = 1 / Math.max(1e-6, map.sx);
    if (o.skeleton && map.skeleton) {
      const p = poseNear(a, t);
      if (p?.kps) {
        // The skeleton is drawn by the app's own drawer in the caller's space; clip it to the picture so legs that leave the
        // frame never draw over the timeline (KNOWN_ISSUES 090). AI Analytics only: AI Track's own drawing is untouched.
        ctx.save();
        ctx.beginPath(); ctx.rect(map.dx, map.dy, a.w * map.sx, a.h * map.sy); ctx.clip();
        try { map.skeleton(ctx, p.kps); } catch { /* the rest still draws */ }
        ctx.restore();
      }
    }
    ctx.save();
    ctx.translate(map.dx, map.dy);
    ctx.scale(map.sx, map.sy);
    // Never draw outside the picture (a player's feet below the frame edge would put the circle over the timeline).
    ctx.beginPath(); ctx.rect(0, 0, a.w, a.h); ctx.clip();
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
      if (r) drawRing(ctx, r, t, o.ringStyle, px);
    }

    if (o.trail) drawTail(ctx, ballTail(trailSegments, t, a.w), t, o.tailStyle, px, onScreen);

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

    // One height per crossing, from one change of direction to the next (lib/analytics/crossings.ts, 2026-12-21).
    if (o.maxHeight) for (const c of rally.crossings) drawHeightPill(ctx, c.apexM, c.apex, t, hold, px);
    if (o.netClearance) for (const s of rally.shots) drawNetClearance(ctx, s, t, hold, px);
    if (!onScreen && o.placementMap && court) drawPlacementMap(ctx, rally, t, a.w, a.h);
    if (!onScreen && o.statsPanel && rally.shots.length) drawStatsCard(ctx, rally, t, a.w, a.h, o.placementMap && court ? placementMapWidth(a.w, a.h) : 0, o.speeds);
    ctx.restore();
  };
}
