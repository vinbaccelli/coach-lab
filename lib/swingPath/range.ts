/**
 * Auto swing path — which part of the video is the stroke.
 *
 * The coach's own section (the timeline's green handles) always wins. When AI Analytics has run, a stroke it found gives a
 * proposal: from the start of the backswing to the end of the follow-through, read from the racket wrist's speed. Pure.
 */
import { wristSpeeds, type Hand, type PoseSample, type StrokeKind } from '@/lib/analytics/shots';

export interface TimeRange { start: number; end: number }

/** A section shorter than this holds no stroke. */
export const MIN_SECTION_S = 0.25;
/** Longer than this is not one stroke, even in slow motion (a 1.5 s stroke filmed 8x slower is 12 s). */
export const MAX_SECTION_S = 15;
/** With no section chosen, a whole video up to this long is taken as one stroke. */
export const MAX_WHOLE_VIDEO_S = 4;

/** Without a clear quiet moment: how far the stroke reaches around contact (real-time seconds; a groundstroke). */
const BEFORE_S = 1.0;
const AFTER_S = 0.6;
/** Never further than this from contact. */
const MAX_BEFORE_S = 1.5;
const MAX_AFTER_S = 1.0;
/** The turn of the backswing is also a quiet moment, short and this close before contact: it is not the stroke's start. */
const TURN_WITHIN_S = 0.45;
/** Nor is a slow hand right after contact the end. */
const FOLLOW_S = 0.2;
/** Quiet: the wrist below this part of the stroke's own top speed, for at least QUIET_S. */
const QUIET_FRAC = 0.2;
const QUIET_S = 0.12;
/** A real swing's top wrist speed (torso lengths/s): below, the clip is slow motion (the same rule as shots.ts). */
const SWING_PEAK = 10;
const REAL_TIME_PEAK = 6;

/** How many times slower than real life the clip runs, from its fastest wrist (1 = real time). */
export function slowFactorOf(speeds: ReadonlyArray<number | null>): number {
  const top = speeds.reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
  return top >= 0.5 && top < REAL_TIME_PEAK ? Math.min(10, SWING_PEAK / top) : 1;
}

export interface StrokeRangeInput {
  /** Contact time (video seconds). */
  t: number;
  hand: Hand;
  poses: readonly PoseSample[];
  duration: number;
  /** Contact times of the other strokes: the proposal never reaches past half way to one. */
  others?: readonly number[];
  /** The take this stroke is in (lib/analytics/cuts.ts takeBounds): never crossed. */
  take?: { lo: number; hi: number };
}

/** The proposed start and end around one stroke. */
export function strokeRange(o: StrokeRangeInput): TimeRange {
  const poses = [...o.poses].sort((a, b) => a.t - b.t);
  const speeds = wristSpeeds(poses, o.hand);
  const k = slowFactorOf(speeds);

  let lo = Math.max(0, o.take?.lo ?? 0, o.t - MAX_BEFORE_S * k);
  let hi = Math.min(o.duration, o.take?.hi ?? Infinity, o.t + MAX_AFTER_S * k);
  for (const u of o.others ?? []) {
    if (u < o.t) lo = Math.max(lo, (u + o.t) / 2);
    if (u > o.t) hi = Math.min(hi, (u + o.t) / 2);
  }

  let peak = 0;
  poses.forEach((p, i) => { const v = speeds[i]; if (v !== null && Math.abs(p.t - o.t) <= 0.35 * k && v > peak) peak = v; });
  let start = o.t - BEFORE_S * k;
  let end = o.t + AFTER_S * k;
  if (peak > 0) {
    // Quiet stretches (runs of slow samples) in the window. A sample that could not be measured ends a run.
    const quiet: TimeRange[] = [];
    let run: TimeRange | null = null;
    poses.forEach((p, i) => {
      const v = speeds[i];
      if (p.t >= lo && p.t <= hi && v !== null && v < QUIET_FRAC * peak) {
        if (run) run.end = p.t; else run = { start: p.t, end: p.t };
      } else if (run) { quiet.push(run); run = null; }
    });
    if (run) quiet.push(run);
    const long = quiet.filter((q) => q.end - q.start >= QUIET_S * k - 1e-6);
    const before = long.filter((q) => q.end <= o.t - TURN_WITHIN_S * k).pop();
    const after = long.find((q) => q.start >= o.t + FOLLOW_S * k);
    if (before) start = before.end;
    if (after) end = after.start;
  }
  start = Math.max(lo, start);
  end = Math.min(hi, end);
  return end - start >= MIN_SECTION_S ? { start, end } : { start: lo, end: hi };
}

export interface StrokeChoice { n: number; t: number; label: string; range: TimeRange }

const KIND_LABEL: Record<StrokeKind, string> = { forehand: 'Forehand', backhand: 'Backhand', overhead: 'Serve / smash', unknown: 'Stroke' };

/** The strokes AI Analytics found, each with its proposed section. */
export function strokeChoices(o: {
  shots: ReadonlyArray<{ t: number; kind: StrokeKind; hand: Hand }>;
  poses: readonly PoseSample[];
  duration: number;
  takeAt?: (t: number) => { lo: number; hi: number };
}): StrokeChoice[] {
  const shots = [...o.shots].sort((a, b) => a.t - b.t);
  return shots.map((s, i) => ({
    n: i + 1,
    t: s.t,
    label: `${i + 1} · ${KIND_LABEL[s.kind]}`,
    range: strokeRange({ t: s.t, hand: s.hand, poses: o.poses, duration: o.duration, others: shots.filter((x) => x !== s).map((x) => x.t), take: o.takeAt?.(s.t) }),
  }));
}

/** The stroke the coach is looking at: the one whose section holds the playhead, else the nearest contact. */
export function strokeNear(choices: readonly StrokeChoice[], playhead: number): StrokeChoice | null {
  let best: StrokeChoice | null = null;
  let bestD = Infinity;
  for (const c of choices) {
    const inside = playhead >= c.range.start && playhead <= c.range.end;
    const d = Math.abs(c.t - playhead) - (inside ? 1e6 : 0);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

export type SectionCheck = { ok: true; range: TimeRange } | { ok: false; why: 'none' | 'short' | 'long' };

/**
 * May the path be looked for in this section? `section` is the coach's selected section (null = the handles still span the
 * whole video): a video short enough to be one stroke needs no selection.
 */
export function checkSection(section: TimeRange | null, duration: number): SectionCheck {
  const range = section ?? { start: 0, end: duration };
  const len = range.end - range.start;
  if (!(duration > 0)) return { ok: false, why: 'none' };
  if (!section && len > MAX_WHOLE_VIDEO_S) return { ok: false, why: 'none' };
  if (len > MAX_SECTION_S) return { ok: false, why: 'long' };
  if (!(len >= MIN_SECTION_S)) return { ok: false, why: 'short' };
  return { ok: true, range };
}

/** "about 40 seconds", "about 3 minutes". */
export function aboutTime(seconds: number): string {
  if (seconds < 90) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} seconds`;
  return `about ${Math.max(2, Math.round(seconds / 60))} minutes`;
}
