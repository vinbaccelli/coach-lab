// AI Analytics: landings the tracker missed, found between two hits heard in the sound (lib/analytics/sound/heardLandings.ts). All made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BallEvent, BallFrame } from '@/lib/analytics/ball/track';
import { heardLandings, notAtHits, REACH_S } from '@/lib/analytics/sound/heardLandings';
import { groundDelay, GROUND_LATER_S, type Contact } from '@/lib/analytics/sound/joinHits';

const DIAG = 1469, LATE = 0.04, LAND = 1.9, X = 640, Y = 540;
const contact = (t: number, who: 'near' | 'far', sound = true): Contact => ({ t, who, kind: 'unknown', sound, arm: false, ball: false, sure: 0.9, shot: null });
const HITS = [contact(1, 'far'), contact(2.2, 'near')];
/** The ball comes towards the near player, lands at LAND, and rises; seen at 60 pictures a second except in `hidden`. */
const seen = (hidden: (t: number) => boolean, more: (t: number) => { x: number; y: number }[] = () => []): BallFrame[] => Array.from({ length: 150 }, (_, i) => {
  const t = i / 60, d = t - LAND, ball = t > 1.3 && t < 2.2 && !hidden(t) ? [{ x: X - 120 * d, y: d < 0 ? Y + 800 * d - 300 * d * d : Y - 350 * d + 200 * d * d, score: 0.9 }] : [];
  return { t, candidates: [...ball, ...more(t).map((q) => ({ ...q, score: 0.9 }))] };
});
const click = (t: number, ground = 0.9) => ({ t: t + LATE + GROUND_LATER_S, rise: 15, ground });
const find = (frames: BallFrame[], o: Partial<Parameters<typeof heardLandings>[0]> = {}) => heardLandings({ frames, events: [], contacts: HITS, clicks: [], delay: LATE, diag: DIAG, ...o });

test('a landing hidden for 0.16 s is found where the fall and the rise meet, also without its sound; the sound makes it surer', () => {
  const f = seen((t) => Math.abs(t - LAND) < 0.08), [a] = find(f), [b] = find(f, { clicks: [click(LAND)] });
  for (const q of [a, b]) { assert.ok(q && q.side === 'near' && q.after); assert.ok(Math.abs(q.t - LAND) < 0.02, `${q.t}`); assert.ok(Math.hypot(q.x - X, q.y - Y) < 10, `${q.x} ${q.y}`); }
  assert.ok(!a.click && b.click && b.sure > a.sure);
});

test('only the fall was seen: the landing is given only with a sound of the ground, and never carried on for more than 0.12 s', () => {
  const f = (cut: number) => seen((t) => t > LAND - cut);
  assert.deepEqual(find(f(0.07)), []);
  assert.deepEqual(find(f(0.07), { clicks: [click(LAND, 0.2)] }), [], 'another sound');
  const [q] = find(f(0.07), { clicks: [click(LAND)] });
  assert.ok(q && q.click && !q.after && Math.hypot(q.x - X, q.y - Y) < 15, JSON.stringify(q));
  assert.deepEqual(find(f(REACH_S + 0.04), { clicks: [click(LAND)] }), [], 'too far from the last place seen');
});

test('only the rise was seen: no landing (a ball that comes into the picture already rising landed outside it)', () => {
  assert.deepEqual(find(seen((t) => t < LAND + 0.05), { clicks: [click(LAND)] }), []);
});

test('a landing the tracker has is left alone, and there is never more than one between two hits', () => {
  const f = seen((t) => Math.abs(t - LAND) < 0.05), had: BallEvent = { kind: 'bounce', t: LAND, x: X, y: Y, angleDeg: 90 };
  assert.deepEqual(find(f, { events: [had] }), []);
  assert.equal(find(f, { clicks: [click(LAND), click(LAND - 0.2), click(LAND + 0.1)] }).length, 1);
});

test('no rally around it, no landing: one player twice, a hit that was only guessed, or a pause', () => {
  const f = seen((t) => Math.abs(t - LAND) < 0.05);
  assert.deepEqual(find(f, { contacts: [contact(1, 'near'), contact(2.2, 'near')] }), []);
  assert.deepEqual(find(f, { contacts: [contact(1, 'far', false), contact(2.2, 'near')] }), []);
  assert.deepEqual(find(f, { contacts: [contact(-2, 'far'), contact(2.2, 'near')] }), []);
});

test('marks that do not move and stray finds are no flight', () => {
  const stray = seen(() => true, (t) => [{ x: 300, y: 500 }, { x: 200 + ((t * 977) % 800), y: 300 + ((t * 613) % 300) }]);
  assert.deepEqual(find(stray, { clicks: [click(LAND)] }), []);
});

test('a "landing" right on a racket contact that was heard is the racket; the user\'s own marks stay', () => {
  const at = (t: number, manual = false): BallEvent => ({ kind: 'bounce', t, x: 1, y: 1, angleDeg: 90, ...(manual ? { manual } : {}) });
  const out = notAtHits([at(1.02), at(1.9), at(2.21, true)], HITS);
  assert.deepEqual(out.map((e) => [e.kind, !!e.racket]), [['deflection', true], ['bounce', false], ['bounce', false]]);
  assert.equal(notAtHits([at(1.02)], [contact(1, 'far', false)])[0].kind, 'bounce', 'a guessed hit says nothing');
});

test('how late the ground sounds: from the landings seen just before the hits, at least four', () => {
  const ev = [1, 3, 5, 7].map((t): BallEvent => ({ kind: 'bounce', t, x: 0, y: 0, angleDeg: 90 })), hits = [1.4, 3.3, 5.5, 7.2], g = ev.map((e, i) => ({ t: e.t + 0.05 + 0.002 * i, rise: 12, ground: 0.8 }));
  assert.ok(Math.abs(groundDelay(ev, hits, g)! - 0.054) < 1e-6);
  assert.equal(groundDelay(ev.slice(1), hits, g), null);
  assert.equal(groundDelay(ev, [], g), null, 'no hit after it');
});
