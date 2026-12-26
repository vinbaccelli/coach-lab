/**
 * A made-up racket head, for the unit tests and for trying the button in a browser. Never used by the real app (source.ts loads it
 * only in development, with NEXT_PUBLIC_AUTO_SWING_PATH=demo). scripts/swing-path/make-clip.ts draws the matching clip: the
 * same function moves the drawn head, so the path must lie on it.
 */
import type { RacketHeadSource, RacketHeadTrack, RacketHeadVideo } from '@/lib/swingPath/source';
import type { TimeRange } from '@/lib/swingPath/range';

/** The made-up stroke, seconds after its start: backswing, turn, contact, follow-through; still before and after. */
export const FAKE_STROKE = { turn: 0.6, contact: 0.9, end: 1.4 };
/** The made-up clip holds two strokes. */
export const FAKE_CLIP = { width: 720, height: 1280, fps: 30, duration: 6, strokes: [1, 3.8] };

const ease = (u: number) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };

/**
 * Head position `s` seconds into a stroke, as parts of the picture's width and height. The angle goes back, turns, and comes
 * through fastest at contact; the turn is lower going forward than back (the loop of a forehand).
 */
export function fakeHeadInStroke(s: number): { x: number; y: number } {
  const { turn, end } = FAKE_STROKE;
  const back = ease(s / turn), fwd = ease((s - turn) / (end - turn));
  const angle = 0.6 - 2.6 * back + 4.4 * fwd; // radians, 0 = right of the player, clockwise on the picture
  const drop = 0.07 * Math.sin(Math.PI * fwd) - 0.05 * Math.sin(Math.PI * back);
  return { x: 0.5 - 0.34 * Math.cos(angle + 1.2), y: 0.5 - 0.17 * Math.sin(angle + 1.2) + drop };
}

/** Head position at video time `t` of the made-up clip (parts of the picture). */
export function fakeHeadAt(t: number): { x: number; y: number } {
  const start = [...FAKE_CLIP.strokes].reverse().find((s) => t >= s) ?? FAKE_CLIP.strokes[0];
  // Between two strokes the head goes back to its start.
  const next = FAKE_CLIP.strokes.find((s) => s > t);
  const p = fakeHeadInStroke(t - start);
  if (next === undefined || t < start + FAKE_STROKE.end) return p;
  const k = ease((t - start - FAKE_STROKE.end - 0.2) / (next - start - FAKE_STROKE.end - 0.6)), a = fakeHeadInStroke(0);
  return { x: p.x + (a.x - p.x) * k, y: p.y + (a.y - p.y) * k };
}

/** Repeatable "random" numbers, 0..1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

/** What a detector would give for the made-up clip: a little shake, a blurred head at contact, a few false finds. */
export function fakeTrack(range: TimeRange, video: { width: number; height: number }, fps = FAKE_CLIP.fps): RacketHeadTrack {
  const rnd = seeded(7);
  const out: RacketHeadTrack = [];
  for (let f = Math.ceil(range.start * fps - 1e-6); f / fps <= range.end + 1e-6; f++) {
    const t = f / fps, p = fakeHeadAt(t);
    const shake = () => (rnd() - 0.5) * 0.006 * video.width;
    const atContact = FAKE_CLIP.strokes.some((s) => Math.abs(t - s - FAKE_STROKE.contact) < 0.04);
    if (atContact) out.push({ t, x: 0, y: 0, score: 0 });
    else if (rnd() < 0.05) out.push({ t, x: rnd() * video.width, y: rnd() * video.height, score: 0.5 });
    else out.push({ t, x: p.x * video.width + shake(), y: p.y * video.height + shake(), score: 0.8 });
  }
  return out;
}

export function demoRacketHeadSource(video: RacketHeadVideo): RacketHeadSource {
  return {
    async track(range, signal, onProgress) {
      const steps = 30;
      for (let i = 0; i <= steps; i++) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        onProgress(i / steps);
        await new Promise((r) => setTimeout(r, 60));
      }
      return fakeTrack(range, video);
    },
  };
}
