// AI Analytics: strokes read from the ball when the racket wrist is hidden (lib/analytics/shots.ts ballHits, KNOWN_ISSUES 113), and whose
// bounce is a shot's landing (lib/analytics/rally.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectShots, type PoseSample } from '@/lib/analytics/shots';
import type { BallEvent, BallSegment, BallTrackResult } from '@/lib/analytics/ball/track';

const FPS = 30;
/** A player seen from behind at x = 640 (torso 70 px), standing: the wrists are not seen. `swap`: the skeleton swaps the shoulders. */
function player(o: { from?: number; to?: number; gap?: [number, number]; swap?: [number, number] } = {}): PoseSample[] {
  const out: PoseSample[] = [];
  for (let i = Math.round((o.from ?? 0) * FPS); i <= (o.to ?? 8) * FPS; i++) {
    const t = i / FPS;
    if (o.gap && t > o.gap[0] && t < o.gap[1]) continue;
    const s = o.swap && t >= o.swap[0] && t <= o.swap[1] ? -1 : 1;
    const k = (name: string, x: number, y: number, score = 0.9) => ({ name, x, y, score });
    // The left wrist swings a little so that the clip is not taken for slow motion.
    const swing = Math.abs(t - 0.5) < 0.12 ? (t - 0.5) * 900 : 0;
    out.push({ t, kps: [k('nose', 640, 400), k('left_shoulder', 640 - 20 * s, 430), k('right_shoulder', 640 + 20 * s, 430), k('left_hip', 628, 500), k('right_hip', 652, 500), k('right_wrist', 660 + swing, 480, t < 1 ? 0.9 : 0.05), k('left_ankle', 625, 600), k('right_ankle', 655, 600)] });
  }
  return out;
}
const hit = (t: number, x: number, y = 480): BallEvent => ({ kind: 'deflection', t, x, y, angleDeg: 150, racket: true });
/** A flight starting at (x, y) at t, moving `up` px/s up the picture. */
const flight = (t: number, x: number, y: number, up: number): BallSegment => ({ track: 1, start: t, end: t + 0.5, rmsPx: 1, confidence: 0.9, fitX: { coef: [x], t0: t, s: 1 }, fitY: { coef: [y], t0: t, s: 1 },
  points: Array.from({ length: 16 }, (_, i) => ({ t: t + i / FPS, x, y: y - (up * i) / FPS, score: 0.9, interpolated: false })) });
const ball = (events: BallEvent[], segments: BallSegment[] = []): BallTrackResult => ({ events, segments });
const strokes = (p: PoseSample[], b: BallTrackResult) => detectShots(p, b).filter((s) => s.ballConfirmed).map((s) => [+s.t.toFixed(2), s.kind]);

test('from behind with the wrist hidden: the ball off the racket is a stroke, forehand right of the body, backhand left of it', () => {
  assert.deepEqual(strokes(player(), ball([hit(3, 750), hit(5.5, 530)])), [[3, 'forehand'], [5.5, 'backhand']]);
});

test('the ball lost on the racket: a fast flight that starts beside the player is the hit; a slow one, a bounce, or a far one is not', () => {
  assert.deepEqual(strokes(player(), ball([], [flight(3, 540, 480, 850)])), [[3, 'backhand']]);
  assert.deepEqual(strokes(player(), ball([], [flight(3, 540, 480, 300)])), [], 'rising off the ground');
  assert.deepEqual(strokes(player(), ball([{ kind: 'bounce', t: 3, x: 540, y: 480, angleDeg: 120 }], [flight(3, 540, 480, 850)])), [], 'it starts at a bounce');
  assert.deepEqual(strokes(player(), ball([hit(3, 640, 250)], [flight(4, 900, 480, 850)])), [], 'the other player, or too far away');
});

test('one hit is one stroke, also when both signs show it', () => {
  assert.equal(strokes(player(), ball([hit(3, 750)], [flight(3.05, 745, 470, 850)])).length, 1);
});

test('a second without a skeleton, or swapped shoulders, does not lose the stroke or its side', () => {
  assert.deepEqual(strokes(player({ gap: [2.6, 3.5] }), ball([hit(3, 750)])), [[3, 'forehand']]);
  assert.deepEqual(strokes(player({ swap: [2, 4.6] }), ball([hit(3, 750)])), [[3, 'forehand']], 'IMG_6768 at 15.1 s');
  assert.deepEqual(strokes(player({ to: 2 }), ball([hit(6, 750)])), [], 'no player there at all');
});

test('the bounce just before the hit is not a stroke of its own', () => {
  // As on IMG_3904: the racket hand moves fast twice, 0.75 s apart, first as the ball bounces beside it, then at the hit.
  const p = player();
  for (const q of p) { const w = q.kps!.find((k) => k.name === 'right_wrist')!; w.score = 0.9; for (const at of [2.6, 3.35]) if (Math.abs(q.t - at) < 0.12) w.x += (q.t - at) * 900; }
  const incoming = { ...flight(2.1, 700, 300, -300), end: 2.6 };
  incoming.points = incoming.points.filter((q) => q.t <= 2.6 + 1e-6);
  const b = ball([{ kind: 'bounce', t: 2.6, x: 700, y: 450, angleDeg: 120 }, hit(3.35, 750)], [incoming]);
  assert.deepEqual(strokes(p, b).filter(([t]) => (t as number) > 2), [[3.35, 'forehand']]);
});
