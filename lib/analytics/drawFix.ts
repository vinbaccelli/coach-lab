/**
 * AI Analytics "Fix the ball": what is drawn on the MAIN picture while the user fixes the ball (read-only, video pixels).
 * Green = the tracker, orange = the user. The ball's path of the last 0.6 s (real), a ring on the ball at this moment, the
 * bounce rings and the contact boxes. Drawn through the same map as the other effects (canvas = d + video * s).
 */
import type { AiOverlayMap } from '@/lib/analytics/overlay';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { bestPieceAt, manualContactFor, manualShotAt, type ManualBall } from '@/lib/analytics/manualBall';

const TRAIL_REAL_S = 0.6;

export function drawFixOverlay(ctx: CanvasRenderingContext2D, now: number, map: AiOverlayMap, shown: AnalyticsResult, manual: ManualBall, slow: number, original: AnalyticsResult): void {
  const k = Math.max(1, slow);
  const frame = 1 / Math.max(1, shown.fps);
  const near = (t: number, frames = 1.5) => Math.abs(t - now) <= frame * frames;
  ctx.save();
  // Thin and see-through (2026-12-19): the ball under the line must stay visible to tap.
  ctx.globalAlpha = 0.55;
  ctx.translate(map.dx, map.dy);
  ctx.scale(map.sx, map.sy);
  const u = 1 / Math.max(0.05, map.sx); // one screen pixel in video pixels
  const dash = (on: boolean) => ctx.setLineDash(on ? [6 * u, 5 * u] : []);
  // ONE guess, not every detection: the analysis finds many short pieces (the racket, a shoe, the other player ...), and drawing
  // all of them left the coach with circles all over the picture. The editor shows the user's own path, and where the user
  // has not drawn one at this moment, the app's single most trustworthy guess (the same one the generated trail uses).
  const mineHere = shown.ball.segments.some((g) => g.track >= 100000 && g.start <= now + frame && g.end >= now - TRAIL_REAL_S * k);
  const guess = mineHere ? null : bestPieceAt(shown.ball.segments, now, TRAIL_REAL_S * k, shown.w);
  for (const seg of shown.ball.segments) {
    if (seg.end < now - TRAIL_REAL_S * k || seg.start > now) continue;
    const mine = seg.track >= 100000;
    if (!mine && seg !== guess) continue;
    ctx.strokeStyle = mine ? '#ff9f0a' : '#30d158'; ctx.lineWidth = 1.2 * u; ctx.beginPath();
    let pen = false;
    for (const p of seg.points) {
      if (p.t > now + 1e-6 || p.t < now - TRAIL_REAL_S * k) continue;
      if (!pen) { ctx.moveTo(p.x, p.y); pen = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    const here = seg.points.find((p) => near(p.t, 0.6));
    if (here) { ctx.lineWidth = 1.5 * u; dash(!mine); ctx.beginPath(); ctx.arc(here.x, here.y, 12 * u, 0, Math.PI * 2); ctx.stroke(); dash(false); }
  }
  // Bounces: the tracker's (green, dashed) and the user's (orange; they are events flagged `manual` in `shown`).
  for (const e of shown.ball.events) {
    if (e.kind !== 'bounce' || !near(e.t)) continue;
    ctx.strokeStyle = e.manual ? '#ff9f0a' : '#30d158'; ctx.lineWidth = 3 * u; dash(!e.manual);
    ctx.beginPath(); ctx.ellipse(e.x, e.y, 18 * u, 9 * u, 0, 0, Math.PI * 2); ctx.stroke(); dash(false);
  }
  ctx.font = `${13 * u}px sans-serif`;
  for (const s of shown.shots) {
    if (!s.n || !near(s.t, 3)) continue;
    const origKey = original.shots.find((r) => r.n && (Math.abs(r.t - s.t) < 1e-6 || (manualContactFor(manual, r.t, slow)?.t ?? -1) === s.t))?.t;
    const mine = !!manualShotAt(manual, s.t, 0.01) || (origKey !== undefined && !!manualContactFor(manual, origKey, slow));
    ctx.strokeStyle = mine ? '#ff9f0a' : '#64d2ff'; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 3 * u;
    ctx.beginPath(); ctx.rect(s.contact.x - 14 * u, s.contact.y - 14 * u, 28 * u, 28 * u); ctx.stroke();
    ctx.fillText(`contact #${s.n}`, s.contact.x + 18 * u, s.contact.y - 10 * u);
  }
  ctx.restore();
}
