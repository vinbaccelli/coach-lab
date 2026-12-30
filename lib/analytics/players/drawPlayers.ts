/**
 * AI Analytics, both players: the card with two rows, the map of the landings and the map of where each player stood when they hit. The generated video
 * and the panel draw the same thing. Two colours that stay apart for colour-blind people (checked: worst difference 24, 8 is enough), and
 * never the colour alone: player A is a circle, player B a diamond. Filled = in, hollow = out.
 */
import { COURT_LENGTH, DOUBLES_WIDTH, SERVICE_LINE_FROM_NET, SINGLES_WIDTH } from '@/lib/analytics/calibration/court';
import type { Rect } from '@/lib/analytics/players/court';
import type { PlayerId, PlayerRow, TwoPlayers } from '@/lib/analytics/players/match';
import type { Kp, PoseSample } from '@/lib/analytics/shots';

export const PLAYER_COLOR: Record<PlayerId, string> = { A: '#c98500', B: '#3987e5' };
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const INK = '#fff', SOFT = 'rgba(255,255,255,0.72)', SURFACE = 'rgba(16,20,27,0.86)';
/** The floor shown on a map: the court and this much round it (m), so that a player behind the baseline is on it. */
const BEHIND = 5, ASIDE = 1.6;
const MAP_W = DOUBLES_WIDTH + 2 * ASIDE, MAP_H = COURT_LENGTH + 2 * BEHIND;

export interface PlayersLayout { card: Rect; landings: Rect; stands: Rect; /** Text size (px). */ font: number }

/**
 * Where the three pieces go on a w x h picture. Wide: card top left, maps top right. Tall: card across the top, a map at each edge under it, or in the
 * lower corners. `bodies` (shares of the picture, 0-1): where the two players were; the first place that hides them least is taken.
 */
export function playersLayout(w: number, h: number, bodies: readonly Rect[] = []): PlayersLayout {
  const m = Math.round(0.02 * Math.min(w, h)), tall = h > w, font = Math.max(9, (tall ? 0.026 * w : 0.0235 * h)), cardH = 6.4 * font;
  const full = tall ? Math.min(0.27 * h, ((w - 3 * m) / 2) * (MAP_H / MAP_W)) : 0.44 * h;
  type Place = { cost: number; landings: Rect; stands: Rect };
  let best: Place | null = null;
  // A little smaller maps only when that uncovers a player.
  for (const size of [1, 0.8]) {
    const mapH = size * full, mapW = (mapH * MAP_W) / MAP_H, boxH = mapH + 2 * font, left = m, right = w - m - mapW, beside = right - m - mapW, up = tall ? m + cardH + m : m, low = h - m - boxH;
    const at: Array<[number, number, number, number]> = tall ? [[left, up, right, up], [left, low, right, low], [left, up, left, low], [right, up, right, low]] : [[beside, up, right, up], [left, low, right, low], [left, low, left + mapW + m, low], [beside, low, right, low]];
    for (const [ax, ay, bx, by] of at) {
      const landings = { x: ax, y: ay, w: mapW, h: boxH }, stands = { x: bx, y: by, w: mapW, h: boxH };
      const cost = bodies.reduce((sum, b) => sum + covered(b, landings, w, h) + covered(b, stands, w, h), 0) / Math.max(1, bodies.length) + (size < 1 ? 0.01 : 0);
      if (!best || cost < best.cost - 1e-9) best = { cost, landings, stands };
    }
  }
  return { card: { x: m, y: m, w: tall ? w - 2 * m : Math.min(w - m - 2 * ((full * MAP_W) / MAP_H + m) - m, 36 * font), h: cardH }, landings: best!.landings, stands: best!.stands, font };
}
/** The share of a body (shares of the picture) that a rectangle (px) hides. */
function covered(b: Rect, r: Rect, w: number, h: number): number {
  const x = Math.min((b.x + b.w) * w, r.x + r.w) - Math.max(b.x * w, r.x), y = Math.min((b.y + b.h) * h, r.y + r.h) - Math.max(b.y * h, r.y);
  return x > 0 && y > 0 ? (x * y) / Math.max(1, b.w * w * b.h * h) : 0;
}
/** The same three pieces for a panel `w` px wide: the card, then the maps side by side. `h` = the height they need. */
export function panelLayout(w: number): PlayersLayout & { h: number } {
  const gap = 8, font = 11, title = 2 * font, mapW = Math.min(170, (w - gap) / 2), mapH = (mapW * MAP_H) / MAP_W, card = { x: 0, y: 0, w, h: 6.4 * font };
  const y = card.h + gap, x = (w - 2 * mapW - gap) / 2;
  return { card, landings: { x, y, w: mapW, h: mapH + title }, stands: { x: x + mapW + gap, y, w: mapW, h: mapH + title }, font, h: y + mapH + title };
}
export const layoutRects = (l: PlayersLayout): Rect[] => [l.card, l.landings, l.stands];

function box(g: CanvasRenderingContext2D, r: Rect, rad: number): void {
  const q = Math.min(rad, r.w / 2, r.h / 2);
  g.beginPath(); g.moveTo(r.x + q, r.y);
  g.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, q); g.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, q); g.arcTo(r.x, r.y + r.h, r.x, r.y, q); g.arcTo(r.x, r.y, r.x + r.w, r.y, q);
  g.closePath(); g.fillStyle = SURFACE; g.fill();
}

/** A player's mark: A a circle, B a diamond; hollow when the ball was out. */
export function drawMark(g: CanvasRenderingContext2D, who: PlayerId, x: number, y: number, r: number, filled = true): void {
  const path = (s: number) => { g.beginPath(); if (who === 'A') g.arc(x, y, s, 0, Math.PI * 2); else { const d = s * 1.25; g.moveTo(x, y - d); g.lineTo(x + d, y); g.lineTo(x, y + d); g.lineTo(x - d, y); g.closePath(); } };
  path(r + Math.max(1, 0.3 * r)); g.fillStyle = 'rgba(16,20,27,0.95)'; g.fill();
  path(r); if (filled) { g.fillStyle = PLAYER_COLOR[who]; g.fill(); }
  g.strokeStyle = filled ? 'rgba(255,255,255,0.9)' : PLAYER_COLOR[who]; g.lineWidth = filled ? Math.max(1, 0.18 * r) : Math.max(1.5, 0.42 * r); g.stroke();
}

function court(g: CanvasRenderingContext2D, r: Rect, font: number, title: string): (x: number, y: number) => { x: number; y: number } {
  box(g, r, font * 0.6);
  g.fillStyle = SOFT; g.textBaseline = 'middle'; g.textAlign = 'center'; let f = font * 0.95;
  g.font = `700 ${f}px ${FONT}`; while (f > 6 && g.measureText(title).width > r.w - font * 0.8) { f *= 0.94; g.font = `700 ${f}px ${FONT}`; }
  g.fillText(title, r.x + r.w / 2, r.y + 1.15 * font);
  const top = r.y + 2 * font, u = (r.h - 2 * font) / MAP_H, dx = (DOUBLES_WIDTH - SINGLES_WIDTH) / 2, L = COURT_LENGTH, W = SINGLES_WIDTH, net = L / 2, left = r.x + (r.w - DOUBLES_WIDTH * u) / 2;
  const at = (x: number, y: number) => ({ x: left + (x + dx) * u, y: top + (L - y + BEHIND) * u });
  const line = (a: [number, number], b: [number, number]) => { const p = at(...a), q = at(...b); g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); };
  g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = Math.max(1, 0.1 * u);
  for (const x of [-dx, 0, W, W + dx]) line([x, 0], [x, L]);
  for (const y of [0, L]) line([-dx, y], [W + dx, y]);
  for (const y of [net - SERVICE_LINE_FROM_NET, net + SERVICE_LINE_FROM_NET]) line([0, y], [W, y]);
  line([W / 2, net - SERVICE_LINE_FROM_NET], [W / 2, net + SERVICE_LINE_FROM_NET]);
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = Math.max(1.5, 0.2 * u);
  line([-dx - 0.5, net], [W + dx + 0.5, net]);
  // Never outside its own box, however far off a place is.
  return (x, y) => at(Math.max(-dx - ASIDE + 0.7, Math.min(W + dx + ASIDE - 0.7, x)), Math.max(-BEHIND + 0.7, Math.min(L + BEHIND - 0.7, y)));
}

/** The rows as they stand at time t: only what has happened by then. */
export function rowsAt(two: TwoPlayers, t: number): [PlayerRow, PlayerRow] {
  if (!Number.isFinite(t)) return two.rows;
  const one = (r: PlayerRow): PlayerRow => { const h = two.hits.filter((x) => x.player === r.player && x.t <= t), l = two.landings.filter((x) => x.player === r.player && x.t <= t); return { ...r, hits: h.length, forehands: h.filter((x) => x.kind === 'forehand').length, backhands: h.filter((x) => x.kind === 'backhand').length, landed: l.length, landedIn: l.filter((x) => x.inside).length }; };
  return [one(two.rows[0]), one(two.rows[1])];
}

const NAMES: Record<PlayerId, string> = { A: 'Near player', B: 'Far player' }, NAMES_ENDS: Record<PlayerId, string> = { A: 'Started near', B: 'Started far' };
export const playerName = (p: PlayerId, ends: readonly number[] = []) => (ends.length ? NAMES_ENDS : NAMES)[p];

/** Draws the card and both maps as they stand at video time `t` (Infinity = the whole section). */
export function drawPlayers(g: CanvasRenderingContext2D, two: TwoPlayers, t: number, l: PlayersLayout, ends: readonly number[] = []): void {
  g.save();
  const { card, font: f } = l;
  box(g, card, f * 0.6);
  const nameW = Math.min(0.36 * card.w, 10 * f), cols = ['HITS', 'FH', 'BH', 'IN'], cw = (card.w - nameW - 1.2 * f) / cols.length;
  g.textBaseline = 'middle';
  cols.forEach((c, i) => { g.textAlign = 'center'; g.fillStyle = SOFT; g.font = `700 ${0.8 * f}px ${FONT}`; g.fillText(c, card.x + nameW + (i + 0.5) * cw, card.y + 1.1 * f); });
  rowsAt(two, t).forEach((r, i) => {
    const y = card.y + (2.65 + 2.25 * i) * f;
    drawMark(g, r.player, card.x + 1.15 * f, y, 0.48 * f);
    g.textAlign = 'left'; g.fillStyle = INK; let s = f; const name = playerName(r.player, ends);
    g.font = `600 ${s}px ${FONT}`; while (s > 6 && g.measureText(name).width > nameW - 2.1 * f) { s *= 0.94; g.font = `600 ${s}px ${FONT}`; }
    g.fillText(name, card.x + 2.1 * f, y);
    g.textAlign = 'center'; g.font = `800 ${1.45 * f}px ${FONT}`;
    [String(r.hits), String(r.forehands), String(r.backhands), r.landed ? `${r.landedIn}/${r.landed}` : '–'].forEach((v, c) => g.fillText(v, card.x + nameW + (c + 0.5) * cw, y));
  });
  const u = (l.landings.h - 2 * f) / MAP_H, r = Math.max(2.5, 0.5 * u);
  const ball = court(g, l.landings, f, 'Ball landed');
  for (const b of two.landings) if (b.t <= t) { const p = ball(b.court.x, b.court.y); drawMark(g, b.player, p.x, p.y, r, b.inside); }
  const floor = court(g, l.stands, f, 'Stood at the hit');
  const shown = two.hits.filter((h) => h.t <= t && h.stand);
  for (const h of shown) { const p = floor(h.stand!.court.x, h.stand!.court.y); drawMark(g, h.player, p.x, p.y, r); }
  g.restore();
}

const BONES: Array<[string, string]> = [
  ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'], ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'],
  ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'], ['left_hip', 'right_hip'], ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
  ['left_ankle', 'left_foot_index'], ['right_ankle', 'right_foot_index'],
];

/** The far player's pose at t: between two samples at most 0.2 s apart, else nothing (a hole stays a hole). */
export function farPoseAt(poses: readonly PoseSample[], t: number, slow = 1): Kp[] | null {
  let lo = 0, hi = poses.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (poses[m].t < t) lo = m + 1; else hi = m; }
  const b = poses[lo], a = poses[lo - 1];
  if (b?.kps && b.t - t < 0.012) return b.kps;
  if (a?.kps && t - a.t < 0.012) return a.kps;
  if (!a?.kps || !b?.kps || b.t - a.t > 0.2 * Math.max(1, slow)) return null;
  const u = (t - a.t) / (b.t - a.t), by = new Map(b.kps.map((k) => [k.name, k]));
  return a.kps.map((k) => { const q = by.get(k.name); return q ? { name: k.name, x: k.x + (q.x - k.x) * u, y: k.y + (q.y - k.y) * u, score: Math.min(k.score, q.score) } : k; });
}

/** The second skeleton, in its player's colour with a dark edge, as thin as the player is small. Video px. */
export function drawFarSkeleton(g: CanvasRenderingContext2D, kps: readonly Kp[], who: PlayerId, px: number): void {
  const by = new Map(kps.map((k) => [k.name, k])), ys = kps.filter((k) => k.score >= 0.1).map((k) => k.y);
  if (ys.length < 6) return;
  const w = Math.max(1 * px, Math.min(3 * px, (Math.max(...ys) - Math.min(...ys)) / 34));
  g.save(); g.lineCap = 'round';
  for (const [color, width] of [['rgba(0,0,0,0.6)', 2.2 * w], [PLAYER_COLOR[who], w]] as const) {
    g.strokeStyle = color; g.lineWidth = width; g.beginPath();
    for (const [a, b] of BONES) { const p = by.get(a), q = by.get(b); if (!p || !q || p.score < 0.1 || q.score < 0.1) continue; g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); }
    g.stroke();
  }
  g.restore();
}
