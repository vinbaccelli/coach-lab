import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_MANUAL, bestPieceAt, placePoint, pruneTracker, rejectPiece, sanitizeManual, startOver, withManualBall } from '@/lib/analytics/manualBall';
import { isEmptyManual } from '@/lib/analytics/persist';

const seg = (track: number, start: number, end: number, confidence: number, n = 10) => ({
  track, start, end, confidence,
  points: Array.from({ length: n }, (_, i) => ({ t: start + (end - start) * (i / Math.max(1, n - 1)), x: 100 + 10 * track, y: 100 + i, score: 1, interpolated: false })),
  fitX: { coef: [0], t0: 0, s: 1 }, fitY: { coef: [0], t0: 0, s: 1 }, rmsPx: 0,
});
const result = (segments: ReturnType<typeof seg>[]) => ({
  start: 0, end: 10, frames: [], poses: [], fps: 30, w: 1280, h: 720, ms: 0, rate: 1, cameraMoves: 0, poseMs: 0, stoppedEarly: false, shots: [],
  ball: { segments, events: [] },
}) as never;

test('best piece: the one trustworthy piece alive at the time; the user\'s own pieces and far-away pieces are not candidates', () => {
  const segs = [seg(1, 1, 3, 0.9), seg(2, 1, 3, 0.2), seg(3, 7, 9, 0.9), seg(100000, 1, 3, 1)];
  assert.equal(bestPieceAt(segs, 2, 0.6)?.track, 1, 'highest confidence x points among those alive at t');
  assert.equal(bestPieceAt(segs, 5, 0.6), null, 'nothing alive at 5 s');
  assert.equal(bestPieceAt(segs, 3.4, 0.6)?.track, 1, 'a piece that ended a moment ago still counts (the trail)');
  assert.equal(bestPieceAt([seg(100000, 1, 3, 1)], 2, 0.6), null, 'a user piece is never a guess');
});

test('reject a guess: that piece leaves the result everywhere, the others stay; rejecting twice is one rejection', () => {
  const a = result([seg(1, 1, 3, 0.9), seg(2, 4, 6, 0.8)]);
  let m = rejectPiece(EMPTY_MANUAL, { track: 1, start: 1 });
  m = rejectPiece(m, { track: 1, start: 1 });
  assert.equal(m.rejected?.length, 1);
  const shown = withManualBall(a, m, 1);
  assert.deepEqual(shown.ball.segments.map((g) => g.track), [2]);
  assert.equal(isEmptyManual(m), false, 'a rejection is work worth saving');
});

test('start over: the tracker is ignored, the user\'s own clicks still make a path, contacts and bounces are kept', () => {
  const a = result([seg(1, 1, 3, 0.9), seg(2, 4, 6, 0.8)]);
  let m = { ...EMPTY_MANUAL, bounces: [{ t: 2, x: 1, y: 1 }] };
  m = startOver(placePoint(placePoint(m, { t: 1, x: 5, y: 5 }), { t: 1.2, x: 6, y: 6 }));
  const cleared = startOver(m);
  assert.equal(cleared.points.length, 0); assert.equal(cleared.bounces.length, 1, 'bounces stay'); assert.equal(cleared.ignoreTracker, true);
  assert.equal(pruneTracker(a, cleared).ball.segments.length, 0, 'no tracker piece counts');
  const mine = withManualBall(a, placePoint(placePoint(cleared, { t: 5, x: 9, y: 9 }), { t: 5.1, x: 9, y: 10 }), 1);
  assert.ok(mine.ball.segments.length >= 1 && mine.ball.segments.every((g) => g.track >= 100000), 'only the user\'s piece is left');
});

test('reject and start over survive saving and loading', () => {
  const m = startOver(rejectPiece(EMPTY_MANUAL, { track: 7, start: 2.5 }));
  const back = sanitizeManual(JSON.parse(JSON.stringify(rejectPiece({ ...EMPTY_MANUAL }, { track: 7, start: 2.5 }))));
  assert.deepEqual(back.rejected, [{ track: 7, start: 2.5 }]);
  assert.equal(sanitizeManual(JSON.parse(JSON.stringify(m))).ignoreTracker, true);
  assert.equal(sanitizeManual({ ignoreTracker: 'yes' }).ignoreTracker, undefined, 'only a real true counts');
  assert.deepEqual(sanitizeManual({ rejected: [{ track: 'x', start: 1 }, null] }).rejected, undefined);
});
