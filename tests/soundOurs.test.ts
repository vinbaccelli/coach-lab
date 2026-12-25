// AI Analytics: our own hits against the court next door (lib/analytics/sound/ours.ts and its use in joinHits.ts). Made-up sources only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { likeness, oursByEar, patternOf, sourcePoint } from '@/lib/analytics/sound/ours';
import { joinHits, ralliesOf, secondCourt, serveOpens } from '@/lib/analytics/sound/joinHits';
import type { HeardClick } from '@/lib/analytics/sound/hitSound';
import type { PoseSample, Shot } from '@/lib/analytics/shots';

let seed = 3;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1; };
/** Four players: how loud, how far the echo is down after 28 and 60 ms, how much treble. */
const WHO = { near: [35, 25, 2], far: [24, 11, -4], theirNear: [27, 16, 5], theirFar: [20, 9, 1] } as const;
const hit = (t: number, who: keyof typeof WHO): HeardClick => { const [loud, echo, treble] = WHO[who], j = () => rnd() * 1.2; return { t, rise: 20 + j(), loud: loud + j(), bands: [-4, 1, 6, 0, -2, -2, treble - 2, treble].map((b) => loud + b + j()), decay: [15 + j(), echo + j(), echo + 1 + j(), echo + j()], attack: 5 + j(), crest: 8 + j() * 0.3, p: 0.95 }; };
/** A rally from `from`: the near player every 2.6 s, the far one in between (its sound 70 ms later). */
const rally = (from: number, n: number, near: keyof typeof WHO, far: keyof typeof WHO) => Array.from({ length: n }, (_, i) => hit(from + i * 1.3 + (i % 2 ? 0.07 : 0), i % 2 ? far : near));
const both = () => ({ ours: rally(1, 20, 'near', 'far'), theirs: rally(1.55, 19, 'theirNear', 'theirFar') });

test('hits of one player make a pattern; a stranger among them is left out and looks unlike it', () => {
  const own = Array.from({ length: 8 }, () => sourcePoint(hit(0, 'near'))), other = sourcePoint(hit(0, 'theirFar'));
  const p = patternOf([...own, other]);
  assert.ok(p && p.n === 8);
  assert.ok(likeness(sourcePoint(hit(0, 'near')), p) > 0);
  assert.ok(likeness(other, p) < -5);
  assert.equal(patternOf(own.slice(0, 2)), null);
});

test('by ear alone: our rally is kept, the softer one next door is not', () => {
  const { ours, theirs } = both(), r = oursByEar([...ours, ...theirs]);
  const kept = (a: HeardClick[]) => a.filter((c) => r.find((o) => o.click === c)!.ours >= 0.5).length;
  assert.equal(r.length, ours.length + theirs.length);
  assert.ok(kept(ours) >= 19, `${kept(ours)} of ours`);
  assert.ok(kept(theirs) <= 2, `${kept(theirs)} of theirs`);
  assert.equal(r.filter((o) => ours.includes(o.click) && o.who === 'near').length, 10);
  assert.ok(r.every((o) => o.ours >= 0 && o.ours <= 1));
  assert.deepEqual(oursByEar([]), []);
});

test('a long recording is judged in parts: the players may change ends', () => {
  const first = rally(1, 100, 'near', 'far'), second = rally(140, 100, 'theirNear', 'theirFar'), r = oursByEar([...first, ...second]);
  assert.equal(r.length, 200);
  assert.ok(r.filter((o) => o.ours >= 0.5).length >= 190);
});

test('with a skeleton: hits next door that fall into our rally are not counted, every one of ours is, and each says how surely it is ours', () => {
  const { ours, theirs } = both(), at = (c: HeardClick, i: number) => c.t - 0.03 - (i % 2 ? 0.07 : 0);
  // A player seen from behind whose wrist is fast at each of the near hits.
  const nearAt = ours.filter((_, i) => i % 2 === 0).map((c) => c.t - 0.03);
  const poses: PoseSample[] = Array.from({ length: 29 * 60 }, (_, i) => {
    const t = i / 60, d = nearAt.reduce((q, h) => (Math.abs(t - h) < Math.abs(q) ? t - h : q), 9), x = 100 + 90 * Math.tanh(d * 12);
    const k = (name: string, px: number, y: number) => ({ name, x: px, y, score: 0.9 });
    return { t, kps: [k('left_shoulder', 80, 100), k('right_shoulder', 120, 100), k('left_hip', 85, 200), k('right_hip', 115, 200), k('right_wrist', x, 150), k('left_wrist', 80, 180), k('left_ankle', 85, 300), k('right_ankle', 115, 300)] };
  });
  const shots: Shot[] = nearAt.map((t, i) => ({ n: i + 1, t, kind: 'forehand', hand: 'right', wrist: { x: 100, y: 150 }, contact: { x: 110, y: 150 }, feet: null, ballConfirmed: true, peakWristSpeed: 12, contactHeight: null }));
  const r = joinHits({ clicks: [...ours, ...theirs].sort((a, b) => a.t - b.t), shots, poses, ball: null });
  assert.notEqual(r.delay, null);
  ours.forEach((c, i) => assert.ok(r.contacts.some((h) => h.who === (i % 2 ? 'far' : 'near') && Math.abs(h.t - at(c, i)) < 0.05), `hit ${i}`));
  assert.ok(r.contacts.length <= ours.length + 1);
  assert.ok(r.contacts.every((c) => !c.sound || (c.ours !== undefined && c.ours > 0.5)));
});

// The ball bounced before a serve (found on a court none of this was made on).
const still = (from: number, to: number): PoseSample[] => Array.from({ length: Math.round((to - from) * 60) }, (_, i) => {
  const k = (name: string, x: number, y: number) => ({ name, x, y, score: 0.9 });
  return { t: from + i / 60, kps: [k('left_shoulder', 80, 100), k('right_shoulder', 120, 100), k('left_hip', 85, 200), k('right_hip', 115, 200), k('right_wrist', 130, 190), k('left_wrist', 80, 180), k('left_ankle', 85, 300), k('right_ankle', 115, 300)] };
});
const stroke = (t: number, serve = false): Shot => ({ n: 1, t, kind: serve ? 'overhead' : 'forehand', hand: 'right', wrist: { x: 100, y: 150 }, contact: { x: 110, y: 150 }, feet: null, ballConfirmed: true, peakWristSpeed: 12, contactHeight: null, ...(serve ? { serve: true } : null) });
/** Three bounces that sound like hits, a serve at 5 s, then a rally; the followed player hits at 7.6, 10.2, ... */
const served = (bounce: () => keyof typeof WHO) => ({ clicks: [hit(1.5, bounce()), hit(2.55, bounce()), hit(3.7, bounce()), ...rally(5, 10, 'near', 'far')], near: [5, 7.6, 10.2, 12.8, 15.4].map((t) => t - 0.03) });

test('the ball bounced before a serve is not a hit, and the rally starts at the serve', () => {
  const kinds = ['theirNear', 'far', 'near'] as const; let i = 0;
  const { clicks, near } = served(() => kinds[i++]);
  const shots = near.map((t, k) => stroke(t, k === 0));
  const r = joinHits({ clicks, shots, poses: still(0, 18), ball: null, fits: true, serves: [{ up: 4.1, t: near[0] }] });
  assert.equal(r.contacts.filter((c) => c.t < 4.8).length, 0);
  assert.equal(r.rallies.length, 1);
  assert.ok(Math.abs(r.rallies[0].start - near[0]) < 0.02);
  assert.equal(r.rallies[0].hits, 10);
});

test('next to a second court the same sound again within a second and a half is a bouncing ball, also when no serve was seen', () => {
  const { clicks: own, near } = served(() => 'theirNear');
  // The second court: a hit of theirs early in most of our exchanges.
  const clicks = [...own, ...[5, 7.6, 10.2, 12.8].map((t) => hit(t + 0.45, 'theirFar'))].sort((a, b) => a.t - b.t);
  const r = joinHits({ clicks, shots: near.map((t) => stroke(t)), poses: still(0, 18), ball: null, fits: true });
  assert.equal(r.contacts.filter((c) => c.t < 4.8).length, 0);
  assert.equal(r.contacts.length, 10);
});

test('one player cannot hit twice within 0.3 s: two strokes found that close are one', () => {
  const clicks = rally(1, 10, 'near', 'far'), near = [1, 3.6, 6.2, 8.8, 11.4].map((t) => t - 0.03);
  const r = joinHits({ clicks, shots: [...near.map((t) => stroke(t)), stroke(near[2] + 0.29)].sort((a, b) => a.t - b.t), poses: still(0, 14), ball: null, fits: true });
  const c = r.contacts.filter((h) => h.who === 'near').map((h) => h.t);
  assert.equal(c.length, 5);
  assert.ok(c.every((t, i) => Math.abs(t - near[i]) < 0.05));
});

test('a serve always starts a new rally, however soon after the last hit', () => {
  const c = (t: number, who: 'near' | 'far') => ({ t, who });
  assert.deepEqual(ralliesOf([c(1, 'near'), c(2.3, 'far'), c(4.5, 'near'), c(5.7, 'far')], undefined, undefined, [4.5]).map((r) => [r.start, r.hits]), [[1, 2], [4.5, 2]]);
});

test('a second court has to be proved: a rally with its landings is no proof, foreign hits inside the exchanges are', () => {
  const ours = rally(1, 12, 'near', 'far'), landings = ours.slice(1).map((c) => ({ t: c.t - 0.4, p: 0.95 }));
  assert.deepEqual(secondCourt(ours, [...ours, ...landings]), { proof: false, foreign: 0, exchanges: 11 });
  const theirs = ours.slice(0, 5).map((c) => ({ t: c.t + 0.4, p: 0.95 }));
  assert.equal(secondCourt(ours, [...ours, ...landings, ...theirs]).proof, true);
  assert.equal(secondCourt(ours, [...ours, ...theirs.slice(0, 2)]).proof, false);
});

test('without a second court nothing is judged by its sound: two players who sound alike, one hit unlike the others, an answer off the beat', () => {
  // As on the unseen court: near and far sound the same, the third far hit sounds foreign and comes early.
  const clicks = rally(1, 10, 'near', 'near').map((c, i) => (i === 5 ? { ...hit(c.t - 0.35, 'theirFar') } : c)), near = [1, 3.6, 6.2, 8.8, 11.4].map((t) => t - 0.03);
  const r = joinHits({ clicks, shots: near.map((t) => stroke(t)), poses: still(0, 14), ball: null, fits: true });
  assert.equal(r.second?.proof, false);
  assert.equal(r.contacts.length, 10);
  clicks.forEach((c, i) => assert.ok(r.contacts.some((h) => Math.abs(h.t - (c.t - 0.03 - (i % 2 ? 0.07 : 0))) < 0.05), `hit ${i}`));
  assert.ok(r.contacts.every((c) => c.ours === undefined));
});

test('a ball bounced just before the serve is no stroke, even when the pictures took it for one', () => {
  const clicks = [hit(4.1, 'near'), ...rally(5, 10, 'near', 'far')], near = [5, 7.6, 10.2, 12.8, 15.4].map((t) => t - 0.03);
  const shots = [stroke(4.07), ...near.map((t, k) => stroke(t, k === 0))];
  const r = joinHits({ clicks, shots, poses: still(0, 18), ball: null, fits: true, serves: [{ up: 4.4, t: near[0] }] });
  assert.equal(r.contacts.filter((c) => c.t < 4.8).length, 0);
  assert.equal(r.contacts.length, 10);
});

// A short section in which the skeleton missed most strokes (reported from an unseen court): does the sound still belong to the pictures?
test('a serve heard at its moment after a quiet stretch, with hits in turn behind it, proves the sound; the same sound elsewhere does not', () => {
  const clicks = [hit(0.5, 'near'), ...rally(3.46, 12, 'near', 'far')], serves = [{ up: 2.6, t: 3.42 }];
  assert.equal(serveOpens(serves, clicks), true);
  assert.equal(serveOpens(serves, clicks.map((c) => ({ ...c, t: c.t + 0.6 }))), false, 'late');
  assert.equal(serveOpens(serves, [...clicks, hit(2.4, 'far')]), false, 'not quiet before');
  assert.equal(serveOpens(serves, clicks.slice(0, 4)), false, 'nothing follows');
  assert.equal(serveOpens([], clicks), false);
  const shots = [stroke(3.42, true), stroke(6.03)]; // one finished stroke: too few for the old proof
  // One swing the skeleton did see (a player who never moves an arm would be slow motion).
  const poses = still(0, 24).map((q) => (Math.abs(q.t - 6.03) > 0.3 ? q : { ...q, kps: q.kps!.map((k) => (k.name === 'right_wrist' ? { ...k, x: 100 + 90 * Math.tanh((q.t - 6.03) * 12) } : k)) }));
  const r = joinHits({ clicks, shots, poses, ball: null, serves });
  assert.equal(r.why, undefined);
  assert.equal(r.contacts.filter((c) => c.t > 3 && c.sound).length, 12);
  assert.equal(r.contacts.filter((c) => c.t < 3 && !c.sound).length, 0, 'no answer is made up before a serve');
});

test('a fast arm at the hits heard proves the sound when no stroke was finished; sound out of step stays refused', () => {
  const clicks = rally(1, 14, 'near', 'far'), swings = [0.97, 3.57, 6.17, 8.77, 11.37, 13.97, 16.57];
  // The arm swings at irregular moments of its own: only the right delay puts a hit on every swing.
  const late = [0, 0.35, -0.3, 0.2, -0.15, 0.3, -0.35], move = (t: number, i: number) => t + late[i];
  const heard = clicks.map((c, i) => (i % 2 ? c : { ...c, t: move(c.t, i / 2) }));
  const poses: PoseSample[] = Array.from({ length: 19 * 60 }, (_, i) => {
    const t = i / 60, d = swings.map(move).reduce((q, h) => (Math.abs(t - h) < Math.abs(q) ? t - h : q), 9);
    return { t, kps: still(t, t + 1 / 60)[0].kps!.map((k) => (k.name === 'right_wrist' ? { ...k, x: 100 + 90 * Math.tanh(d * 12), y: 150 } : k)) };
  });
  assert.equal(joinHits({ clicks: heard, shots: [], poses, ball: null }).why, undefined);
  assert.equal(joinHits({ clicks: heard.map((c) => ({ ...c, t: c.t + 0.6 })), shots: [], poses, ball: null }).why, 'not this video');
});

test('a serve that was put on its click is no proof of that sound', () => {
  // Hits everywhere: whatever the skeleton calls a serve lies beside one.
  const clicks = Array.from({ length: 40 }, (_, i) => hit(0.4 + i * 0.45, i % 2 ? 'near' : 'far'));
  const shots = [2.2, 7.15, 12.1].map((t) => stroke(t - 0.035, true));
  assert.equal(joinHits({ clicks, shots, poses: still(0, 19), ball: null, serves: shots.map((s) => ({ up: s.t - 1, t: s.t })) }).delay, null);
});
