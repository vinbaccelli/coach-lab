import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFormattedPoint, isMatchOver, MATCH_PRESETS, type FormattedBoard, type MatchFormatConfig } from '@/lib/tennis/matchFormat';
import { derivePointSignificance } from '@/lib/tennis/pointSignificance';
import { currentServer, serveOrigin } from '@/lib/tennis/serving';
import { defaultStartingScore, seedBoardFromScore } from '@/lib/tennis/startingScore';
import { bucketRallyLength } from '@/lib/tennis/compileManualReport';
import { replay, type Format } from '@/lib/match/score';

// docs/KNOWN_ISSUES.md 163: No-Ad games ended one point early and four of the nine formats did not do what their button says.
// Checked against the Match page's own scoring engine, which was compared with an independent one.

const same: Record<string, Format> = Object.fromEntries(([
  ['1 Set', 1, 6, false, 'set'], ['1 Set No-Ad', 1, 6, true, 'set'], ['2 Sets + Supertiebreak', 3, 6, false, 'tiebreak'], ['Best of 3', 3, 6, false, 'set'],
  ['Best of 3 No-Ad', 3, 6, true, 'set'], ['Best of 5', 5, 6, false, 'long'], ['Pro Set (8 games)', 1, 8, false, 'set'], ['Short Set (4 games)', 1, 4, false, 'set'], ['Match Tiebreak Only', 1, 0, false, 'tiebreak'],
] as const).map(([name, sets, games, noAd, last]) => [name, { sets, games, tiebreakAt: games || null, tiebreakTo: 7, noAd, last, lastTo: 10 }]));
const start = (cfg: MatchFormatConfig) => { const s = seedBoardFromScore(defaultStartingScore(), cfg); assert.ok(s.ok); return s.board; };
/** A fixed sequence of random numbers, so a failure can be repeated. */
function random(seed: number) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; }; }

test('every ready-made format: sets, games, points, server and winner are right after every point', () => {
  assert.deepEqual(MATCH_PRESETS.map((p) => p.label).sort(), Object.keys(same).sort());
  for (const { label, cfg } of MATCH_PRESETS) {
    const rnd = random(7);
    for (let m = 0; m < 25; m += 1) {
      const level = 0.46 + 0.08 * rnd(), winners: ('A' | 'B')[] = [], boards: FormattedBoard[] = [start(cfg)];
      while (!isMatchOver(boards.at(-1)!, cfg)) { const w = rnd() < level ? 'A' : 'B'; winners.push(w); boards.push(applyFormattedPoint(boards.at(-1)!, w === 'A' ? 'player' : 'opponent', cfg)); assert.ok(winners.length < 2000, label); }
      const { points, now } = replay(same[label], 'A', winners);
      boards.forEach((b, i) => {
        const r = i < points.length ? points[i].before : now, at = `${label}, match ${m}, after ${i} points`;
        assert.deepEqual(b.sets, r.sets.map((s) => s.games), at);
        assert.equal(isMatchOver(b, cfg), r.winner !== null, at);
        if (r.winner) return;
        assert.deepEqual(b.games, r.games, at);
        assert.equal(b.phase !== 'regular', r.tiebreak !== null, at);
        assert.deepEqual(b.phase === 'regular' ? [b.ip, b.io] : [b.tbIp, b.tbIo], r.points, at);
        assert.equal(currentServer(serveOrigin('player'), b), r.server === 'A' ? 'player' : 'opponent', at);
      });
    }
  }
});

test('no-ad: 40-40 is played, can be started from, and decides for both', () => {
  const cfg = MATCH_PRESETS.find((p) => p.label === '1 Set No-Ad')!.cfg;
  const s = seedBoardFromScore({ ...defaultStartingScore(), pointsPlayer: '40', pointsOpponent: '40' }, cfg);
  assert.ok(s.ok);
  assert.deepEqual(applyFormattedPoint(s.board, 'opponent', cfg).games, [0, 1]);
  assert.deepEqual(derivePointSignificance(s.board, cfg, 'player'), [{ side: 'opponent', kind: 'break' }]);
  const down = seedBoardFromScore({ ...defaultStartingScore(), pointsPlayer: '40', pointsOpponent: '30' }, cfg);
  assert.ok(down.ok);
  assert.deepEqual(derivePointSignificance(down.board, cfg, 'player'), [], '30-40 down is not a break point');
});

test('a rally of exactly five shots is not "more than five"', () => {
  assert.deepEqual(([1, 2, 3, 4, 5, 6, 25, '5+'] as const).map(bucketRallyLength), ['2', '2', '3', '4', '5', '5+', '5+', '5+']);
});
