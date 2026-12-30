// AI Analytics: racket contacts of both players from the sound, the skeleton and the ball (lib/analytics/sound). Everything here is made up:
// no clip, no voice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOnsets, findOnsetsSlowly, SOUND_RATE, type Onset } from '@/lib/analytics/sound/onsets';
import { clickFeatures, hearHits, type HeardClick } from '@/lib/analytics/sound/hitSound';
import { HIT_MODEL } from '@/lib/analytics/sound/hitModel';
import { ACROSS_S, joinHits, ralliesOf, soundFits, strokesWithSound } from '@/lib/analytics/sound/joinHits';
import { adtsOf, readAacTrack, type Bytes } from '@/lib/analytics/sound/mp4Audio';
import { soundOf } from '@/lib/analytics/sound/readSound';
import { SOUND_HITS_ON } from '@/lib/analytics/runAnalysis';
import type { PoseSample, Shot } from '@/lib/analytics/shots';

let seed = 1;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1; };
/** Quiet noise with short clicks at the given moments. */
const track = (sec: number, at: number[]) => { const x = Float32Array.from({ length: sec * SOUND_RATE }, () => rnd() * 0.004); for (const t of at) for (let j = 0; j < 600; j++) x[Math.round(t * SOUND_RATE) + j] += 0.5 * rnd() * Math.exp(-j / 120); return x; };

test('the switch is off: the app behaves as before until it is turned on', () => { assert.equal(SOUND_HITS_ON, false); });

test('a click is found at its start, to 2 ms; silence and an empty track give nothing', () => {
  const at = [0.5, 1.234, 2.5, 3.777];
  const big = findOnsets(track(5, at)).filter((o) => o.rise > 20);
  assert.equal(big.length, 4);
  big.forEach((o, i) => assert.ok(Math.abs(o.t - at[i]) < 0.002, `${o.t} vs ${at[i]}`));
  assert.deepEqual(findOnsets(new Float32Array(SOUND_RATE * 3)), []);
  assert.deepEqual(findOnsets(new Float32Array(10)), []);
});

test('listening in pieces gives the same clicks, and stops when cancelled', async () => {
  const x = track(25, [0.7, 9.99, 10.4, 20.01]);
  assert.deepEqual(await findOnsetsSlowly(x), findOnsets(x));
  const ac = new AbortController(); ac.abort();
  assert.equal(await findOnsetsSlowly(x, ac.signal), null);
});

test('the hit model has one weight per number, and always answers between 0 and 1', () => {
  const o = findOnsets(track(5, [1, 2, 3]));
  assert.equal(clickFeatures(o)[0].length, HIT_MODEL.w.length);
  assert.equal(HIT_MODEL.mean.length, HIT_MODEL.std.length);
  for (const h of hearHits(o)) assert.ok(h.p >= 0 && h.p <= 1);
  assert.deepEqual(hearHits([]), []);
});

/** A rally filmed from behind: a right-hander's hand comes from the right of the body and crosses it after the hit (`swings`). */
function player(to: number, swings: number[]): PoseSample[] {
  const out: PoseSample[] = [];
  for (let i = 0; i <= to * 30; i++) {
    const t = i / 30, s = swings.find((v) => Math.abs(t - v) < 0.17), k = (name: string, x: number, y: number) => ({ name, x, y, score: 0.9 });
    out.push({ t, kps: [k('nose', 640, 400), k('left_shoulder', 620, 430), k('right_shoulder', 660, 430), k('left_hip', 628, 500), k('right_hip', 652, 500), k('left_wrist', 630, 480), k('right_wrist', 690 + (s === undefined ? 0 : (s - t) * 700), 480), k('left_ankle', 625, 600), k('right_ankle', 655, 600)] });
  }
  return out;
}
const shot = (t: number, ballConfirmed = true): Shot => ({ n: 1, t, kind: 'forehand', hand: 'right', wrist: { x: 690, y: 480 }, contact: { x: 700, y: 480 }, feet: null, ballConfirmed, peakWristSpeed: 10, contactHeight: 0.5 });
const click = (t: number, p: number, loud = 30): HeardClick => ({ t, p, loud, rise: 25, bands: [], decay: [], attack: 3, crest: 6 } as Onset & { p: number });
const NEAR = [1, 3.6, 6.2, 8.8, 11.4], FAR = [2.3, 4.9, 7.5, 10.1], LATE = 0.04;
const sound = [...NEAR.map((t) => click(t + LATE, 0.95)), ...FAR.map((t) => click(t + LATE + ACROSS_S, 0.9, 25)), click(5.4, 0.1), click(9.3, 0.2)].sort((a, b) => a.t - b.t);
const poses = player(13, NEAR);

test('both players, the right moments, one rally: the stroke today misses is found, the far sound has travelled further', () => {
  const r = joinHits({ clicks: sound, shots: [shot(1.02), shot(3.58), shot(6.21), shot(11.41)], poses, ball: null });
  assert.deepEqual(r.contacts.map((c) => c.who), ['near', 'far', 'near', 'far', 'near', 'far', 'near', 'far', 'near']);
  const truth = [...NEAR, ...FAR].sort((a, b) => a - b);
  r.contacts.forEach((c, i) => assert.ok(Math.abs(c.t - truth[i]) < 0.03, `${c.t} vs ${truth[i]}`));
  assert.deepEqual(r.rallies.map((q) => [q.hits, q.near, q.far]), [[9, 5, 4]]);
  assert.equal(r.contacts.find((c) => Math.abs(c.t - 8.8) < 0.1)?.kind, 'forehand');
});

test('a stroke found today stays when its sound is missing', () => {
  const r = joinHits({ clicks: sound.filter((c) => Math.abs(c.t - 6.24) > 0.01), shots: [shot(1.02), shot(3.58), shot(6.21), shot(8.8), shot(11.41)], poses, ball: null });
  assert.ok(r.contacts.some((c) => c.who === 'near' && c.t === 6.21 && !c.sound));
});

test('a sound alone is no stroke of a player whose arm is seen standing still', () => {
  const shots = NEAR.map((t) => shot(t)), r = joinHits({ clicks: [...sound, click(14.04, 0.9)], shots, poses: player(16, NEAR), ball: null });
  assert.equal(r.contacts.filter((c) => c.who === 'near').length, 5);
});

test('filmed from the side, the side of the stroke stays as read today', () => {
  const side = poses.map((p) => ({ ...p, kps: p.kps!.map((k) => (/hip|shoulder/.test(k.name) ? { ...k, x: 640 + (k.x - 640) * 0.3 } : k)) }));
  const back = NEAR.map((t) => ({ ...shot(t), kind: 'backhand' as const }));
  const kinds = (p: PoseSample[]) => joinHits({ clicks: sound, shots: back, poses: p, ball: null }).contacts.filter((c) => c.who === 'near').map((c) => c.kind);
  assert.ok(kinds(side).every((k) => k === 'backhand'));
  assert.ok(kinds(poses).every((k) => k === 'forehand'), 'from behind the hands are plainly on the forehand side');
});

test('a soft hit nobody heard is still counted when the ball came back', () => {
  const r = joinHits({ clicks: sound.filter((c) => Math.abs(c.t - 7.61) > 0.01), shots: NEAR.map((t) => shot(t)), poses, ball: null });
  const it = r.contacts.find((c) => c.who === 'far' && c.t > 6.5 && c.t < 8.5);
  assert.ok(it && !it.sound);
  assert.equal(r.rallies[0].hits, 9);
});

test('no sound, no hits in it, sound of another video, slow motion: exactly as today', () => {
  const shots = NEAR.map((t) => shot(t + 0.01));
  const same = (clicks: HeardClick[] | null, p = poses) => { const r = joinHits({ clicks, shots, poses: p, ball: null }); assert.equal(r.delay, null); assert.deepEqual(r.contacts.map((c) => c.t), shots.map((s) => s.t)); assert.deepEqual(strokesWithSound(shots, r, p, null), shots); return r.why; };
  assert.equal(same(null), 'no sound');
  assert.equal(same([]), 'no sound');
  assert.equal(same(sound.map((c) => ({ ...c, p: 0.1 }))), 'no hits heard');
  assert.equal(same(sound.map((c) => ({ ...c, t: c.t + 0.35 }))), 'not this video');
  assert.equal(same(sound, poses.map((p) => ({ ...p, t: p.t * 8 }))), 'slow motion');
  assert.equal(soundFits(sound, shots), true);
});

test('strokes with sound are numbered again; a swing without a ball is kept unless it is a hit', () => {
  const shots = [shot(1.02), shot(3.58), shot(6.21), shot(11.41), shot(8.7, false), shot(12.6, false)];
  const out = strokesWithSound(shots, joinHits({ clicks: sound, shots, poses, ball: null }), poses, null);
  assert.deepEqual(out.map((s) => s.n), [1, 2, 3, 4, 5, 0]);
  assert.equal(out[5].t, 12.6);
});

test('rallies: a long pause ends one, and so does a new ball the followed player never hit back', () => {
  const c = (t: number, who: 'near' | 'far') => ({ t, who });
  assert.deepEqual(ralliesOf([c(1, 'near'), c(2.3, 'far'), c(8, 'near')]).map((r) => r.hits), [2, 1]);
  assert.deepEqual(ralliesOf([c(1, 'near'), c(2.3, 'far'), c(4.3, 'far'), c(6, 'near')], () => true).map((r) => r.hits), [2, 2]);
  assert.deepEqual(ralliesOf([c(1, 'near'), c(2.3, 'far'), c(4.3, 'far'), c(6, 'near')]).map((r) => r.hits), [4]);
});

// A tiny MP4 of our own: 40 AAC frames in two chunks, 1024 samples each at 48 kHz, the first 1024 cut by an edit.
const b32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (t: string, ...b: number[][]) => { const f = b.flat(); return [...b32(f.length + 8), ...str(t), ...f]; }, full = (t: string, ...b: number[][]) => box(t, [0, 0, 0, 0], ...b);
function mp4(codec = 'mp4a'): { file: Bytes; read: () => number } {
  const N = 40, sizes = Array.from({ length: N }, (_, i) => 20 + (i % 3)), media = sizes.flatMap((s, i) => Array(s).fill(i));
  const gap = Array(50).fill(255), first = sizes.slice(0, 25).reduce((a, b) => a + b, 0);
  const ftyp = box('ftyp', str('isom'), b32(0)), base = ftyp.length + 8;
  const mdat = box('mdat', media.slice(0, first), gap, media.slice(first));
  const esds = full('esds', [3, 25, 0, 1, 0], [4, 17, 0x40, 0x15, 0, 0, 0, ...b32(0), ...b32(0)], [5, 2, 0x11, 0x90], [6, 1, 2]);
  const stbl = box('stbl', full('stsd', b32(1), box(codec, Array(28).fill(0), esds)), full('stts', b32(1), b32(N), b32(1024)), full('stsc', b32(2), b32(1), b32(25), b32(1), b32(2), b32(15), b32(1)),
    full('stsz', b32(0), b32(N), sizes.flatMap(b32)), full('stco', b32(2), b32(base), b32(base + first + 50)));
  const trak = box('trak', box('edts', full('elst', b32(1), b32(1000), b32(1024), b32(65536))), box('mdia', full('mdhd', b32(0), b32(0), b32(48000), b32(N * 1024)), full('hdlr', b32(0), str('soun')), box('minf', stbl)));
  const all = Uint8Array.from([...ftyp, ...mdat, ...box('moov', full('mvhd', b32(0), b32(0), b32(1000)), trak)]);
  let read = 0;
  return { read: () => read, file: { size: all.length, slice: (a, b) => ({ arrayBuffer: async () => { const u = all.slice(a, b); read += u.length; return u.buffer as ArrayBuffer; } }) } };
}

test('the sound is lifted out of an MP4 without the pictures: right frames, right start', async () => {
  const { file } = mp4(), t = await readAacTrack(file);
  assert.ok(t);
  assert.deepEqual([t.rate, t.channels, t.profile, t.frame, t.sizes.length], [48000, 2, 1, 1024, 40]);
  assert.ok(Math.abs(t.start + 1024 / 48000) < 1e-9);
  const a = await adtsOf(file, t, 23, 27); // across the two chunks
  let o = 0;
  for (let i = 23; i < 27; i++) { assert.equal(a[o], 0xff); const len = ((a[o + 3] & 3) << 11) | (a[o + 4] << 3) | (a[o + 5] >> 5); assert.equal(len, 27 + (i % 3)); assert.ok(a.subarray(o + 7, o + len).every((v) => v === i)); o += len; }
  assert.equal(o, a.length);
  assert.equal(await readAacTrack(mp4('apac').file), null, 'a codec this reader does not know');
  assert.equal(await readAacTrack({ size: 4, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(4) }) }), null);
});

test('pieces of sound land at the right time, also when the decoder drops its run-in', async () => {
  for (const dropped of [0, 700]) {
    // This "decoder" answers every frame with its own number.
    const decode = async (d: ArrayBuffer) => { const u = new Uint8Array(d), v: number[] = []; for (let o = 0; o < u.length;) { const len = ((u[o + 3] & 3) << 11) | (u[o + 4] << 3) | (u[o + 5] >> 5); for (let k = 0; k < 1024 / 3; k++) v.push(u[o + 7]); o += len; } const f = Float32Array.from(v.slice(dropped)); return { numberOfChannels: 1, sampleRate: SOUND_RATE, length: f.length, getChannelData: () => f }; };
    const s = await soundOf(mp4().file, 0.2, 0.75, decode);
    assert.ok(s && Math.abs(s.start - (10 * 1024 - 1024) / 48000) < 1e-6);
    assert.equal(Math.round(s.x[170]), 10); assert.equal(Math.round(s.x[170 + 341 * 9]), 19);
  }
  assert.equal(await soundOf(mp4().file, 0, 0.1, async () => { throw new Error('never'); }), null, 'too short');
});
