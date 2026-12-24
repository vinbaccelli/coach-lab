/**
 * Match page — what the pictures of one point say about the player near the camera: AI Analytics (lib/analytics/runAnalysis.ts) run on that
 * point only, joined with the hits already heard. Slow, so it is asked for point by point, and what it finds is kept.
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { joinHits, strokesWithSound } from '@/lib/analytics/sound/joinHits';
import type { HeardClick } from '@/lib/analytics/sound/hitSound';
import { strokeAt, type PoseSample, type Shot } from '@/lib/analytics/shots';
import { rallyInsights } from '@/lib/analytics/rally';
import { asFloorCalibration, calibrateCamera, type Mark } from '@/lib/analytics/calibration/camera';
import { applyH, type Pt } from '@/lib/analytics/calibration/court';
import type { Hit } from '@/lib/match/findPoints';

export type SeenKind = 'serve' | 'forehand' | 'backhand' | 'overhead' | 'unknown';
export interface SeenStroke {
  t: number; kind: SeenKind;
  /** Metres on the court (lib/analytics/calibration/court.ts); null = court not marked or not seen. */
  feet: Pt | null; land: Pt | null; inside: boolean | null;
}
export interface PointPictures { strokes: SeenStroke[]; /** The court was marked when it was read. */ court: boolean; /** The sound fitted the pictures. */ sound: boolean; ms: number; /** The slow reading was done too: where the balls landed. */ landings?: boolean; /** From where the player was filmed: forehand and backhand are only sure from behind. */ view?: 'behind' | 'front' | 'side' }

const r1 = (p: Pt | null): Pt | null => (p ? { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 } : null);
/** Feet this far outside the court (m) are a wrong reading. */
const AWAY_M = 6;
const onCourt = (f: Pt | null): Pt | null => (f && f.x > -AWAY_M && f.x < 8.23 + AWAY_M && f.y > -AWAY_M - 2 && f.y < 12 ? f : null);

const med = (a: readonly number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
const joint = (p: PoseSample, n: string) => p.kps?.find((k) => k.name === n && k.score >= 0.3) ?? null;
/** The hands nearer to the middle of the body than this (torso lengths): the side is not clear. The smallest real one measured: 0.45. */
const SIDE_MIN = 0.3;
/** Hips this wide (torso lengths, middle of the point): seen from behind. Measured from behind 0.25-0.30; from the side 0.06 and -0.24. */
const OPEN_MIN = 0.18;
/** A hand this far above the shoulders (torso lengths): a serve or a smash. Measured: serves 0.9-1.4, all other strokes 0.5 at most. */
const OVERHEAD_MIN = 0.7;

/**
 * Pure: the strokes from a few skeletons around each heard hit (lib/match/readStrokes.ts). The side is where the hands are just before the hit,
 * against the middle of the body: 47 of 47 on four clips filmed from behind (8 of them never seen before). From the side it was wrong 7 times in 9:
 * then nothing is said. `hand` = the racket hand, as the user said (right if they did not).
 */
export function strokesFromPoses(poses: readonly PoseSample[], near: readonly Hit[], serves: readonly number[], marks: readonly Mark[], hand: 'right' | 'left', ms: number): PointPictures {
  const cal = marks.length >= 4 ? calibrateCamera([...marks]) : null, floor = cal ? asFloorCalibration(cal) : null;
  const all = poses.flatMap((p) => {
    const a = joint(p, 'left_shoulder'), b = joint(p, 'right_shoulder'), c = joint(p, 'left_hip'), d = joint(p, 'right_hip');
    if (!a || !b || !c || !d) return [];
    const x = (a.x + b.x + c.x + d.x) / 4, len = Math.max(1, Math.hypot((a.x + b.x - c.x - d.x) / 2, (a.y + b.y - c.y - d.y) / 2));
    const hands = [joint(p, 'left_wrist'), joint(p, 'right_wrist')].flatMap((w) => (w ? [(w.x - x) / len] : [])).sort((q, r) => Math.abs(r) - Math.abs(q));
    const l = joint(p, 'left_ankle'), r = joint(p, 'right_ankle');
    const top = Math.min(...[joint(p, 'left_wrist'), joint(p, 'right_wrist')].flatMap((w) => (w ? [w.y] : [])));
    return [{ t: p.t, len, up: ((a.y + b.y) / 2 - top) / len, open: (d.x - c.x) / len, side: hands[0] ?? null, feet: l && r ? { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 } : null }];
  });
  // A squashed skeleton (seen: 13 px between shoulders and hips where the player has 30) says nothing.
  const usual = med(all.map((b) => b.len)), body = all.filter((b) => b.len > 0.6 * usual);
  // Seen from behind the right hip is on the right; from the front it is the other way round (never measured: matchStats.ts does not count it).
  const open = med(body.map((b) => b.open)), view = open >= OPEN_MIN ? 'behind' : open <= -OPEN_MIN ? 'front' : 'side', turned = view === 'front' ? -1 : 1;
  const strokes = near.flatMap((h): SeenStroke[] => {
    const now = body.filter((b) => b.t > h.t - 0.16 && b.t < h.t + 0.03);
    if (!now.length) return [];
    const side = med(now.flatMap((b) => (b.side === null ? [] : [b.side]))) * turned, feet = now.map((b) => b.feet).filter((f): f is Pt => !!f).pop() ?? null;
    const kind: SeenKind = serves.some((v) => Math.abs(v - h.t) < 0.35) ? 'serve' : now.length < 2 ? 'unknown' : med(now.map((b) => b.up).filter(Number.isFinite)) >= OVERHEAD_MIN ? 'overhead' : view === 'side' || Math.abs(side) < SIDE_MIN ? 'unknown' : side > 0 === (hand === 'right') ? 'forehand' : 'backhand';
    return [{ t: Math.round((h.t - LATE_S) * 1000) / 1000, kind, feet: r1(onCourt(floor && feet ? applyH(floor.toCourt, feet) : null)), land: null, inside: null }];
  });
  return { strokes, court: !!floor, sound: true, ms: Math.round(ms), ...(body.length ? { view } : {}) };
}

/** The landings of the slow reading put beside the strokes of the quick one, whose sides are surer. */
export function withLandings(quick: PointPictures, slow: PointPictures): PointPictures {
  return { ...quick, landings: true, strokes: quick.strokes.map((q) => { const s = slow.strokes.find((x) => Math.abs(x.t - q.t) < 0.3); return s ? { ...q, land: s.land, inside: s.inside, feet: q.feet ?? s.feet } : q; }) };
}

/** The near player's hits are heard about this late (s): the sound's way to the camera (soundHits measured 30-40 ms on the owner's clips). */
const LATE_S = 0.035;

/**
 * Pure: one analysed point into the near player's strokes. `near` = their hits as heard: each is a stroke, also where the ball was not seen at the
 * racket. `serves` = when serves were hit.
 */
export function strokesSeen(a: AnalyticsResult, hits: readonly Hit[], near: readonly Hit[], serves: readonly number[], marks: readonly Mark[]): PointPictures {
  const cal = marks.length >= 4 ? calibrateCamera([...marks]) : null, floor = cal ? asFloorCalibration(cal) : null;
  // joinHits reads only the time, the sureness and the loudness of a click.
  const joined = joinHits({ clicks: hits.filter((h) => h.t >= a.start - 0.2 && h.t <= a.end + 0.2) as unknown as HeardClick[], shots: a.shots, poses: a.poses, ball: a.ball });
  const seen = strokesWithSound(a.shots, joined, a.poses, a.ball).filter((s) => s.n > 0), poses = [...a.poses].sort((p, q) => p.t - q.t);
  // Heard and the player in view there: read from the skeleton at that moment. Without any heard hit: what the pictures found.
  const shots = !near.length ? seen : near.flatMap((h, i): Shot[] => {
    const t = h.t - LATE_S, own = seen.find((s) => Math.abs(s.t - t) < 0.3), at = own ? null : strokeAt(poses, t);
    if (own) return [{ ...own, n: i + 1 }];
    if (!at) return [];
    const spot = at.wrist ?? at.feet ?? { x: 0, y: 0 };
    return [{ n: i + 1, t, kind: at.kind, hand: at.hand, wrist: spot, contact: spot, feet: at.feet, ballConfirmed: true, peakWristSpeed: 0, contactHeight: at.contactHeight }];
  });
  const stats = rallyInsights({ ...a, shots }, cal);
  const strokes = shots.map((s, i): SeenStroke => {
    const feet = floor && s.feet ? applyH(floor.toCourt, s.feet) : null, land = stats.shots[i]?.landing ?? null;
    return { t: Math.round(s.t * 1000) / 1000, kind: serves.some((v) => Math.abs(v - s.t) < 0.35) ? 'serve' : s.kind, feet: r1(onCourt(feet)), land: r1(land?.court ?? null), inside: land?.inside ?? null };
  });
  return { strokes, court: !!floor, sound: joined.delay !== null, ms: Math.round(a.ms) };
}
