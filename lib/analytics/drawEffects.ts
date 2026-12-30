/**
 * AI Analytics — how each effect looks (plan items B1-B5). Called by lib/analytics/overlay.ts with the context already in
 * VIDEO pixels; `px` is one screen pixel in video pixels (so strokes keep their on-screen size), `vw`/`vh` the video size
 * (panels are sized from it, so a generated 1080p video and the phone screen look the same).
 *
 * Styles are deliberately few and named for what they look like, so choosing one is a single tap that cycles.
 */
import type { TailPoint, PlayerRing } from '@/lib/analytics/effects';
import type { RallyStats, ShotInsight } from '@/lib/analytics/rally';
import { COURT_LENGTH, SINGLES_WIDTH, DOUBLES_WIDTH, SERVICE_LINE_FROM_NET, type Pt } from '@/lib/analytics/calibration/court';

export const TAIL_STYLES = ['comet', 'neon', 'dots', 'fire'] as const;
export type TailStyle = (typeof TAIL_STYLES)[number];
export const TAIL_STYLE_LABELS: Record<TailStyle, string> = { comet: 'Comet', neon: 'Neon line', dots: 'Ghost balls', fire: 'Fire' };

export const RING_STYLES = ['halo', 'spotlight', 'target'] as const;
export type RingStyle = (typeof RING_STYLES)[number];
export const RING_STYLE_LABELS: Record<RingStyle, string> = { halo: 'Halo', spotlight: 'Spotlight', target: 'Target' };

export const nextStyle = <T extends string>(list: readonly T[], cur: T): T => list[(list.indexOf(cur) + 1) % list.length];

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const YELLOW = '#ffd60a';
const FH_COLOR = '#0a84ff';
const BH_COLOR = '#ff9f0a';
const OTHER_COLOR = '#bf5af2';

// ── B1: ball tail ────────────────────────────────────────────────────────────

/**
 * The ball's tail (2026-12-19: the user found it far too thick; it covered the ball). Thin: up to 3 px at the ball, little glow.
 * `faint` (the analysis screen, while the coach checks and fixes the ball): 40% opacity, no glow and no dot on the ball, only a
 * thin ring around it, so the ball itself stays visible to tap. The generated video draws it normally.
 */
export function drawTail(ctx: CanvasRenderingContext2D, tail: readonly TailPoint[], t: number, style: TailStyle, px: number, faint = false): void {
  if (!tail.length) return;
  const first = tail[0].t, span = Math.max(1e-6, t - first);
  const age = (p: TailPoint) => Math.max(0, Math.min(1, (t - p.t) / span)); // 0 = now, 1 = oldest
  const head = tail[tail.length - 1];
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (faint) ctx.globalAlpha = 0.4;
  if (style === 'dots') {
    // Ghost balls: the ball where it was, fading out, evenly spaced in time (a strobe picture).
    const every = Math.max(1, Math.round(tail.length / 14));
    for (let i = tail.length - 1; i >= 0; i -= every) {
      const p = tail[i], a = 1 - age(p);
      ctx.fillStyle = `rgba(255,214,10,${0.15 + 0.75 * a})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, (1.5 + 1.5 * a) * px, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    const glow = faint ? 0 : style === 'neon' ? 6 : style === 'fire' ? 4 : 3;
    for (let i = 1; i < tail.length; i++) {
      const a = 1 - age(tail[i]);
      let color: string;
      if (style === 'fire') {
        // Red at the old end, through orange, to yellow-white at the ball.
        const g = Math.round(60 + 170 * a), b = Math.round(40 * a * a);
        color = `rgba(255,${g},${b},${0.2 + 0.8 * a})`;
      } else if (style === 'neon') {
        color = `rgba(120,255,200,${0.25 + 0.75 * a})`;
      } else {
        color = `rgba(255,214,10,${0.1 + 0.9 * a})`;
      }
      const width = style === 'neon' ? 1.5 : style === 'fire' ? 0.8 + 2.4 * a : 0.6 + 2 * a;
      ctx.shadowColor = color; ctx.shadowBlur = glow * px;
      ctx.strokeStyle = color; ctx.lineWidth = width * px;
      ctx.beginPath(); ctx.moveTo(tail[i - 1].x, tail[i - 1].y); ctx.lineTo(tail[i].x, tail[i].y); ctx.stroke();
    }
  }
  // The ball itself: a thin ring (and, in the video, a small dot), so it is clear which object is tracked without hiding it.
  ctx.shadowBlur = 0;
  if (!faint) {
    ctx.fillStyle = style === 'neon' ? '#9dffd9' : YELLOW;
    ctx.beginPath(); ctx.arc(head.x, head.y, 2.5 * px, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = style === 'neon' ? 'rgba(120,255,200,0.95)' : 'rgba(255,214,10,0.95)'; ctx.lineWidth = 1.5 * px;
  ctx.beginPath(); ctx.arc(head.x, head.y, 10 * px, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

// ── B2: circle under the player ──────────────────────────────────────────────

export function drawRing(ctx: CanvasRenderingContext2D, r: PlayerRing, t: number, style: RingStyle, px: number): void {
  ctx.save();
  if (style === 'spotlight') {
    // A white circle on the floor under the player (2026-12-16: the earlier soft glow could not be seen on a light court):
    // a light white fill, a solid white ring with a dark edge so it shows on any court colour, and a thin inner ring.
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 4 * px;
    ctx.strokeStyle = 'rgba(255,255,255,0.98)'; ctx.lineWidth = 4 * px;
    ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0; ctx.lineWidth = 1.5 * px; ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx * 0.62, r.ry * 0.62, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    return;
  }
  if (style === 'target') {
    // A turning segmented ring (like a lock-on marker) with a solid inner ring.
    const turn = (t * 1.2) % (Math.PI * 2);
    // White like every player circle (2026-12-16, the user asked for a white circle).
    ctx.strokeStyle = 'rgba(255,255,255,0.97)'; ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 6 * px;
    ctx.lineWidth = 4 * px;
    for (let i = 0; i < 4; i++) {
      const a0 = turn + (i * Math.PI) / 2;
      ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, a0, a0 + Math.PI / 3.2); ctx.stroke();
    }
    ctx.lineWidth = 2 * px;
    ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx * 0.55, r.ry * 0.55, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    return;
  }
  // Halo: a glowing double ring with a soft fill. White (2026-12-16; was purple), with a white glow.
  ctx.shadowColor = 'rgba(255,255,255,0.9)'; ctx.shadowBlur = 12 * px;
  ctx.strokeStyle = 'rgba(255,255,255,0.97)'; ctx.lineWidth = 3 * px;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.lineWidth = 2 * px;
  ctx.beginPath(); ctx.ellipse(r.cx, r.cy, r.rx * 0.6, r.ry * 0.6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

// ── shared drawing helpers ───────────────────────────────────────────────────

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr); ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr); ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function glass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = 'rgba(12,14,20,0.72)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = Math.max(1, r / 8); ctx.stroke();
}

const kindColor = (k: ShotInsight['kind']) => (k === 'forehand' ? FH_COLOR : k === 'backhand' ? BH_COLOR : OTHER_COLOR);
const kindShort = (k: ShotInsight['kind']) => (k === 'forehand' ? 'FH' : k === 'backhand' ? 'BH' : k === 'overhead' ? 'OH' : '?');

// ── B3: net clearance ────────────────────────────────────────────────────────

/** "↑ 42 cm" where the ball crossed the net, shown for `holdSec` after the crossing. */
export function drawNetClearance(ctx: CanvasRenderingContext2D, s: ShotInsight, t: number, holdSec: number, px: number): void {
  if (s.clearanceCm === null || !s.crossing || t < s.crossing.t || t > s.crossing.t + holdSec) return;
  const { x, y } = s.crossing.image;
  const into = s.clearanceCm < 0;
  const text = into ? (s.clearanceApprox ? '≈ NET' : 'NET') : `${s.clearanceApprox ? '≈ ' : ''}↑ ${Math.round(s.clearanceCm)} cm`;
  ctx.save();
  ctx.font = `800 ${14 * px}px ${FONT}`;
  const tw = ctx.measureText(text).width, padX = 8 * px, h = 22 * px;
  const bx = x - tw / 2 - padX, by = y - 34 * px - h;
  // A short drop line from the pill to the crossing point, and a tick on the net there.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([3 * px, 3 * px]);
  ctx.beginPath(); ctx.moveTo(x, by + h); ctx.lineTo(x, y - 6 * px); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = into ? 'rgba(255,69,58,0.95)' : 'rgba(10,132,255,0.95)';
  roundRect(ctx, bx, by, tw + 2 * padX, h, h / 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX, by + h / 2 + 0.5 * px);
  ctx.beginPath(); ctx.arc(x, y, 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
}

// ── B3b: highest point ───────────────────────────────────────────────────────

/** "↑ 2.3 m" at a crossing's highest point, for `holdSec` after the ball got there (rally.ts crossings). */
export function drawHeightPill(ctx: CanvasRenderingContext2D, apexM: number, apex: { t: number; image: { x: number; y: number } }, t: number, holdSec: number, px: number): void {
  if (t < apex.t || t > apex.t + holdSec) return;
  const { x, y } = apex.image;
  const text = `↑ ${apexM.toFixed(1)} m`;
  ctx.save();
  ctx.font = `800 ${14 * px}px ${FONT}`;
  const tw = ctx.measureText(text).width, padX = 8 * px, h = 22 * px;
  const bx = x - tw / 2 - padX, by = y - 30 * px - h;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([3 * px, 3 * px]);
  ctx.beginPath(); ctx.moveTo(x, by + h); ctx.lineTo(x, y - 6 * px); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(175,82,222,0.95)';
  roundRect(ctx, bx, by, tw + 2 * padX, h, h / 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX, by + h / 2 + 0.5 * px);
  ctx.beginPath(); ctx.arc(x, y, 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
}

// ── B4: ball placement map ───────────────────────────────────────────────────

/**
 * A small court seen from above, top-right of the video, with a dot where each shot so far landed (blue = forehand,
 * orange = backhand; the newest one pulses). Far side at the top, as the camera sees it from behind.
 */
export function drawPlacementMap(ctx: CanvasRenderingContext2D, stats: RallyStats, t: number, vw: number, vh: number): void {
  const landed = stats.shots.filter((s) => s.landing?.court && s.landing.t <= t);
  const { x: x0, y: y0, w: W, h: H } = placementMapRect(vw, vh);
  const u = H / (COURT_LENGTH + 2); // px per metre
  const cx = (x: number) => x0 + (x + (DOUBLES_WIDTH - SINGLES_WIDTH) / 2 + 1) * u;
  const cy = (y: number) => y0 + (COURT_LENGTH - y + 1) * u; // far baseline (y = L) at the top
  ctx.save();
  glass(ctx, x0, y0, W, H, 10 * u / 4);
  ctx.fillStyle = 'rgba(40,110,200,0.35)';
  ctx.fillRect(cx(-(DOUBLES_WIDTH - SINGLES_WIDTH) / 2), cy(COURT_LENGTH), DOUBLES_WIDTH * u, COURT_LENGTH * u);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(1, u * 0.12);
  const line = (a: Pt, b: Pt) => { ctx.beginPath(); ctx.moveTo(cx(a.x), cy(a.y)); ctx.lineTo(cx(b.x), cy(b.y)); ctx.stroke(); };
  const L = COURT_LENGTH, Wd = SINGLES_WIDTH, net = L / 2, dx = (DOUBLES_WIDTH - SINGLES_WIDTH) / 2;
  ctx.strokeRect(cx(-dx), cy(L), DOUBLES_WIDTH * u, L * u);
  line({ x: 0, y: 0 }, { x: 0, y: L }); line({ x: Wd, y: 0 }, { x: Wd, y: L });
  line({ x: 0, y: net - SERVICE_LINE_FROM_NET }, { x: Wd, y: net - SERVICE_LINE_FROM_NET });
  line({ x: 0, y: net + SERVICE_LINE_FROM_NET }, { x: Wd, y: net + SERVICE_LINE_FROM_NET });
  line({ x: Wd / 2, y: net - SERVICE_LINE_FROM_NET }, { x: Wd / 2, y: net + SERVICE_LINE_FROM_NET });
  ctx.strokeStyle = 'rgba(255,255,255,1)'; ctx.lineWidth = Math.max(1.5, u * 0.22);
  line({ x: -dx - 0.4, y: net }, { x: Wd + dx + 0.4, y: net });
  // Bounces of no shot of this player (the other player's balls): white dots under the coloured ones, dark edge so they read on the court.
  for (const b of stats.otherBounces) {
    if (b.t > t) continue;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(cx(b.court.x), cy(b.court.y), u * 0.55, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = Math.max(1, u * 0.12); ctx.stroke();
  }
  const newest = landed[landed.length - 1];
  for (const s of landed) {
    const c = s.landing!.court!;
    const X = cx(Math.max(-dx - 0.8, Math.min(DOUBLES_WIDTH, c.x))), Y = cy(Math.max(-0.8, Math.min(L + 0.8, c.y)));
    const r = u * 0.7;
    ctx.fillStyle = kindColor(s.kind);
    ctx.beginPath(); ctx.arc(X, Y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = s.landing!.inside === false ? 'rgba(255,69,58,1)' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1, u * 0.12); ctx.stroke();
    if (s === newest && t - s.landing!.t < 1.2) {
      const k = (t - s.landing!.t) / 1.2;
      ctx.strokeStyle = `rgba(255,255,255,${1 - k})`; ctx.lineWidth = Math.max(1, u * 0.1);
      ctx.beginPath(); ctx.arc(X, Y, r * (1.5 + 2.5 * k), 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();
}

// ── B5: stats card ───────────────────────────────────────────────────────────

/** Where the placement map is drawn (px of a vw x vh picture): the data column keeps clear of it. */
export function placementMapRect(vw: number, vh: number): { x: number; y: number; w: number; h: number } {
  const h = Math.min(vh * 0.42, vw * 0.5), w = h * (DOUBLES_WIDTH + 2) / (COURT_LENGTH + 2), m = Math.round(vh * 0.025);
  return { x: vw - w - m, y: m, w, h };
}

/** Width the placement map takes at the top right (so the stats card can leave room for it). */
export function placementMapWidth(vw: number, vh: number): number {
  return vw - placementMapRect(vw, vh).x;
}

/** The stats card at its widest in this clip (px of a vw x vh picture), for the data column to keep clear of. Null `stats`: not analysed yet, the usual card. */
export function statsCardRect(stats: RallyStats | null, vw: number, vh: number, rightReserve = 0, speeds = true): { x: number; y: number; w: number; h: number } {
  const u = Math.min(vh, vw * 1.2) / 100, m = 2 * u;
  const n = !stats ? 3 : 2 + (speeds && stats.topKmh !== null ? 2 : 0) + (stats.crossings.length ? 1 : 0) + (stats.shots.some((s) => s.clearanceCm !== null && s.clearanceCm >= 0) ? 1 : 0);
  const w = Math.min(vw - 2 * m - rightReserve, 4 * u + n * 12.5 * u + Math.min(30 * u, Math.max(14 * u, (stats?.shots.length ?? 5) * 4 * u)));
  return w < 20 * u ? { x: m, y: m, w: 0, h: 0 } : { x: m, y: m, w, h: 13 * u };
}

/**
 * A broadcast-style card that fills in as the rally plays: strokes, forehand / backhand split, top and average speed,
 * net clearance, a bar per shot (height = speed, colour = side) and the shot sequence. Along the TOP of the video: filmed
 * from behind, the player stands in the bottom third, and the top shows the far fence. `rightReserve` leaves room for
 * the placement map.
 */
export function drawStatsCard(ctx: CanvasRenderingContext2D, stats: RallyStats, t: number, vw: number, vh: number, rightReserve = 0, speeds = true): void {
  const so = stats.shots.filter((s) => s.t <= t);
  // Sized from the video HEIGHT (about 13% of it), so a 16:9 clip and a phone's 9:16 clip get the same card.
  const u = Math.min(vh, vw * 1.2) / 100;
  const m = 2 * u, H = 13 * u;
  const fh = so.filter((s) => s.kind === 'forehand').length, bh = so.filter((s) => s.kind === 'backhand').length;
  const speedOf = (s: ShotInsight) => (speeds ? s.speedKmh : null); // speeds off: no numbers and no bars of them
  const sp = so.map(speedOf).filter((v): v is number => v !== null);
  const cl = so.map((s) => s.clearanceCm).filter((v): v is number => v !== null && v >= 0);
  const top = sp.length ? Math.max(...sp) : null, avg = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : null;
  const cards: Array<[string, string, string?]> = [['STROKES', String(so.length)], ['FH · BH', `${fh} · ${bh}`]];
  if (top !== null) cards.push(['TOP', `${Math.round(top)}`, 'km/h'], ['AVG', `${Math.round(avg!)}`, 'km/h']);
  // The same heights the video shows: one per crossing, once the ball has been there.
  const hs = stats.crossings.filter((c) => c.apex.t <= t).map((c) => c.apexM);
  if (hs.length) cards.push(['HIGHEST', Math.max(...hs).toFixed(1), 'm']);
  if (cl.length) cards.push(['OVER NET', `${Math.round(cl.reduce((a, b) => a + b, 0) / cl.length)}`, 'cm']);
  const colW = 12.5 * u, pad = 2 * u;
  const histW = Math.min(30 * u, Math.max(14 * u, stats.shots.length * 4 * u));
  const W = Math.min(vw - 2 * m - rightReserve, pad + cards.length * colW + histW + pad);
  if (W < 20 * u) return; // no room (a very narrow video with the map on)
  const x0 = m, y0 = m;
  ctx.save();
  glass(ctx, x0, y0, W, H, 2 * u);
  // A text in `font` px, shrunk until it fits `maxW`.
  const fit = (text: string, weight: number, size: number, maxW: number) => {
    let f = size;
    ctx.font = `${weight} ${f}px ${FONT}`;
    while (f > size * 0.5 && ctx.measureText(text).width > maxW) { f *= 0.9; ctx.font = `${weight} ${f}px ${FONT}`; }
    return f;
  };
  ctx.textBaseline = 'alphabetic';
  const numbersW = Math.min(cards.length * colW, W - 2 * pad - (W > pad * 2 + cards.length * colW + 10 * u ? histW : 0));
  const cw = numbersW / cards.length;
  cards.forEach(([label, value, unit], i) => {
    const x = x0 + pad + i * cw, maxW = cw - 1.2 * u;
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; fit(label, 700, 1.8 * u, maxW);
    ctx.fillText(label, x, y0 + 4 * u);
    ctx.fillStyle = '#fff';
    const unitW = unit ? (ctx.font = `700 ${1.6 * u}px ${FONT}`, ctx.measureText(unit).width + 0.5 * u) : 0;
    fit(value, 800, 4.6 * u, maxW - unitW);
    ctx.fillText(value, x, y0 + 9 * u);
    if (unit) { const vwid = ctx.measureText(value).width; ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = `700 ${1.6 * u}px ${FONT}`; ctx.fillText(unit, x + vwid + 0.5 * u, y0 + 9 * u); }
  });
  // FH / BH split bar under the numbers.
  const barY = y0 + 10.6 * u, barW = numbersW - 1.2 * u, bx = x0 + pad;
  roundRect(ctx, bx, barY, barW, 1 * u, 0.5 * u); ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fill();
  if (fh + bh > 0) {
    roundRect(ctx, bx, barY, barW * (fh / (fh + bh)), 1 * u, 0.5 * u); ctx.fillStyle = FH_COLOR; ctx.fill();
    if (bh) { roundRect(ctx, bx + barW * (fh / (fh + bh)), barY, barW * (bh / (fh + bh)), 1 * u, 0.5 * u); ctx.fillStyle = BH_COLOR; ctx.fill(); }
  }
  // Right block (when there is room): a bar per shot, height = speed, with the side under it.
  const rx = x0 + pad + numbersW + 0.8 * u, rw = x0 + W - pad - rx;
  if (rw >= 8 * u) {
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; fit(sp.length ? 'SPEED PER SHOT' : 'SHOTS', 700, 1.8 * u, rw);
    ctx.fillText(sp.length ? 'SPEED PER SHOT' : 'SHOTS', rx, y0 + 4 * u);
    const all = stats.shots.length || 1;
    const slot = Math.min(rw / all, 4 * u), bw = Math.max(0.8 * u, slot * 0.6);
    const base = y0 + H - 3.4 * u, maxBar = H - 8.6 * u;
    const vmax = Math.max(60, ...stats.shots.map((s) => speedOf(s) ?? 0));
    so.forEach((s, i) => {
      const x = rx + i * slot;
      const v = speedOf(s), h = v !== null ? Math.max(0.8 * u, (v / vmax) * maxBar) : 0.8 * u;
      const isNow = i === so.length - 1 && t - s.t < 1.5;
      ctx.fillStyle = kindColor(s.kind);
      ctx.globalAlpha = isNow ? 1 : 0.8;
      roundRect(ctx, x, base - h, bw, h, Math.min(bw / 2, 0.6 * u)); ctx.fill();
      ctx.globalAlpha = 1;
      if (isNow && v !== null) { ctx.fillStyle = '#fff'; ctx.font = `800 ${1.8 * u}px ${FONT}`; ctx.fillText(`${Math.round(v)}`, x, base - h - 0.6 * u); }
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = `700 ${1.5 * u}px ${FONT}`;
      ctx.fillText(kindShort(s.kind), x, base + 2.2 * u);
    });
  }
  ctx.restore();
}
