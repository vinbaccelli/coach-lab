/**
 * AI Analytics — serves, from the skeleton, with the moment from the sound (2026-12-24). TUNED ON ONE CLIP (CLAY_back, 7 serves): not a blind result.
 *
 * On a serve the wrist is fastest 0.2-0.3 s before the contact and the ball is over the head, so shots.ts finds no confirmed stroke. The body
 * says it plainly: the ball hand goes up straight above the shoulder and stays there while the racket hand is still low; then that hand drops
 * and the racket hand goes up. No groundstroke holds one hand a torso length above the shoulder with the other one low.
 * The skeleton gives the moment to about 0.15 s; the click of the racket in that window gives it to a hundredth.
 */
import type { BallTrackResult } from '@/lib/analytics/ball/track';
import type { Hand, PoseSample, Shot } from '@/lib/analytics/shots';
import { joinHits, soundDelay, soundFits, strokesWithSound, type GroundClick, type JoinResult } from '@/lib/analytics/sound/joinHits';
import type { HeardClick } from '@/lib/analytics/sound/hitSound';

export interface Serve { /** Contact, from the skeleton alone (s). */ t: number; /** The ball hand was up from / until. */ up: number; down: number; hand: Hand; wrist: { x: number; y: number }; feet: { x: number; y: number } | null }

const S = {
  /** The ball hand is up: this far above the shoulders (torso lengths), for this long (s), with holes of at most ... */
  up: 1.0, holdS: 0.2, holeS: 0.2,
  /** ... while the racket hand is this much lower (torso lengths), in this share of the pictures. */
  lower: 0.8, share: 0.7,
  /** The racket hand gets above the shoulders (torso lengths) within this time of the ball hand coming down (s). */
  racketUp: 0.4, withinS: 0.7,
  /** From the ball hand's last moment up to the contact (s), when the racket hand's way up is not seen. */
  usualS: 0.25,
  /** One serve per ... (s). */ apartS: 2,
};
/** The click of the serve is looked for this far on each side of the skeleton's moment (s). */
const WINDOW_S = 0.3;

export function findServes(poses: readonly PoseSample[]): Serve[] {
  type Row = { t: number; left: number | null; right: number | null; p: PoseSample };
  const rows: Row[] = [];
  for (const p of poses) {
    const k = (n: string) => p.kps?.find((q) => q.name === n && q.score >= 0.3) ?? null;
    const a = k('left_shoulder'), b = k('right_shoulder'), c = k('left_hip'), d = k('right_hip');
    if (!a || !b || !c || !d) continue;
    const sy = (a.y + b.y) / 2, len = Math.hypot((a.x + b.x - c.x - d.x) / 2, sy - (c.y + d.y) / 2), h = (n: string) => { const w = k(n); return w && len > 1 ? (sy - w.y) / len : null; };
    rows.push({ t: p.t, left: h('left_wrist'), right: h('right_wrist'), p });
  }
  rows.sort((x, y) => x.t - y.t);
  const out: Serve[] = [];
  for (const [toss, hand] of [['left', 'right'], ['right', 'left']] as const) {
    for (let i = 0; i < rows.length; i++) {
      if ((rows[i][toss] ?? -9) < S.up) continue;
      let j = i, gap = i;
      while (gap + 1 < rows.length && rows[gap + 1].t - rows[j].t <= S.holeS) { gap++; if ((rows[gap][toss] ?? -9) >= S.up) j = gap; }
      const held = rows.slice(i, j + 1), both = held.filter((r) => r[toss] !== null && r[hand] !== null), low = both.filter((r) => r[toss]! - r[hand]! >= S.lower);
      const from = rows[i].t, to = rows[j].t;
      const next = i; i = j;
      if (to - from < S.holdS || both.length < 3) continue;
      // At the end of the toss the racket hand may already be on its way: only the first part must show it low.
      const early = both.filter((r) => r.t <= from + 0.7 * (to - from));
      if (early.length < 3 || low.filter((r) => r.t <= from + 0.7 * (to - from)).length < S.share * early.length) continue;
      const after = rows.filter((r) => r.t > to - 0.15 && r.t <= to + S.withinS);
      const risen = after.filter((r) => (r[hand] ?? -9) >= S.racketUp);
      // Seen all the time and never up: the ball was caught, or only thrown.
      if (!risen.length && after.filter((r) => r[hand] !== null).length > 0.6 * Math.max(6, after.length)) continue;
      const top = risen.length ? risen.reduce((m, r) => (r[hand]! > m[hand]! ? r : m)) : null;
      const t = top && top.t >= to + 0.05 ? Math.min(top.t, to + 2 * S.usualS) : to + S.usualS;
      const at = rows.reduce((m, r) => (Math.abs(r.t - t) < Math.abs(m.t - t) ? r : m), rows[next]).p.kps!, q = (n: string) => at.find((v) => v.name === n && v.score >= 0.3);
      const w = q(`${hand}_wrist`) ?? q('nose') ?? at[0], l = q('left_ankle'), r = q('right_ankle');
      out.push({ t, up: from, down: to, hand, wrist: { x: w.x, y: w.y }, feet: l && r ? { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 } : null });
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out.filter((s, i) => !out.slice(0, i).some((p) => s.t - p.t < S.apartS));
}

/** The click that is this serve: the surest hit near the skeleton's moment. */
export function serveClick(s: Serve, clicks: readonly HeardClick[], delay: number): HeardClick | null {
  return clicks.filter((c) => c.p >= 0.5 && c.t - delay > s.down - 0.05 && Math.abs(c.t - delay - s.t) <= WINDOW_S).sort((a, b) => (b.p - Math.abs(b.t - delay - s.t)) - (a.p - Math.abs(a.t - delay - s.t)))[0] ?? null;
}

/** Do the serves themselves show that the sound belongs to the video? Most of them are heard, far more than by luck at wrong delays. */
export function servesFit(serves: readonly Serve[], clicks: readonly HeardClick[], delay: number): boolean {
  const heard = (d: number) => serves.filter((s) => serveClick(s, clicks, d)).length;
  let luck = 0, n = 0;
  for (let d = delay + 0.8; d < delay + 4; d += 0.05) { luck += heard(d); n++; }
  const h = heard(delay);
  return h >= 2 && h >= 0.6 * serves.length && h >= 1 + (1.5 * luck) / n;
}

/** joinHits.ts with the serves in: they are strokes of the followed player like today's, and a serve and its return are a rally. */
export function joinSound(input: { clicks: readonly HeardClick[] | null; shots: readonly Shot[]; poses: readonly PoseSample[]; ball: BallTrackResult | null; ground?: readonly GroundClick[] }): { shots: Shot[]; joined: JoinResult } {
  const serves = findServes(input.poses), clicks = input.clicks ?? [];
  if (!serves.length) { const joined = joinHits(input); return { joined, shots: strokesWithSound(input.shots, joined, input.poses, input.ball) }; }
  // What today finds around a serve is the arm's swing before the contact, or the follow-through: the same stroke.
  const others = input.shots.filter((x) => !serves.some((s) => x.t > s.up - 0.2 && x.t < s.t + 0.8));
  const delay = soundDelay(clicks, others, input.ball, input.ground);
  const own = serves.map((s): Shot => { const c = serveClick(s, clicks, delay); return { n: 0, t: c ? c.t - delay : s.t, kind: 'overhead', hand: s.hand, wrist: s.wrist, contact: s.wrist, feet: s.feet, ballConfirmed: true, peakWristSpeed: 0, contactHeight: null, serve: true }; });
  let n = 0;
  const shots = [...others, ...own].sort((a, b) => a.t - b.t).map((s) => ({ ...s, n: s.ballConfirmed ? ++n : 0 }));
  const joined = joinHits({ ...input, shots, serves, fits: soundFits(clicks, others) || servesFit(serves, clicks, delay) });
  return { joined, shots: strokesWithSound(shots, joined, input.poses, input.ball) };
}
