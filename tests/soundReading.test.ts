// AI Analytics: reading a clip's sound without loading its video, the reasons when it cannot be read, cancelling, and long recordings heard in
// pieces (lib/analytics/sound/readSound.ts, mp4Audio.ts, onsets.ts, lib/localFiles.ts). Made-up files and sounds only.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { findOnsets, findOnsetsSlowly, OnsetFinder, SOUND_RATE, type Onset } from '@/lib/analytics/sound/onsets';
import { findAacTrack, type Bytes } from '@/lib/analytics/sound/mp4Audio';
import { listenTo, openLocal, soundOf, WHY, type Decode } from '@/lib/analytics/sound/readSound';
import { clickFeatures } from '@/lib/analytics/sound/hitSound';
import { localFile, rememberLocalFile } from '@/lib/localFiles';

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1; };
const clicksAt = (sec: number, at: number[]) => { const x = Float32Array.from({ length: Math.round(sec * SOUND_RATE) }, () => rnd() * 0.004); for (const t of at) for (let j = 0; j < 600; j++) x[Math.round(t * SOUND_RATE) + j] += 0.5 * rnd() * Math.exp(-j / 120); return x; };
const all = (f: OnsetFinder): Onset[] => { const g = f.finish(); for (;;) { const s = g.next(); if (s.done) return s.value; } };

test('the clicks are the same whatever the pieces the sound comes in', async () => {
  const x = clicksAt(23.7, [0.02, 1, 3.33, 9.999, 10.001, 10.4, 19.99, 23.6]), whole = findOnsets(x);
  assert.ok(whole.length >= 6);
  for (const piece of [97, 4096, 160000]) { const f = new OnsetFinder(); for (let a = 0; a < x.length; a += piece) f.push(x.subarray(a, a + piece)); assert.deepEqual(all(f), whole); }
  assert.deepEqual(await findOnsetsSlowly(x), whole);
  for (const n of [0, 100, 300, 2000]) assert.deepEqual(findOnsets(x.subarray(0, n)), []);
});

test('the loudest neighbour of a click is found also when the list is not in order', () => {
  const o = (t: number, rise: number): Onset => ({ t, rise, loud: 10, bands: Array(8).fill(0), decay: [0, 0, 0, 0], attack: 2, crest: 5 });
  const last = (a: Onset[]) => clickFeatures(a).map((f) => f[f.length - 1]);
  assert.deepEqual(last([o(1, 10), o(1.2, 14), o(1.45, 30), o(5, 9)]), [4, 16, -16, -9]);
  assert.deepEqual(last([o(5, 9), o(1.45, 30), o(1, 10), o(1.2, 14)]), [-9, -16, 4, 16]);
});

// A made-up phone video: a picture track with a large index, a sound track, and much picture data between the slices of sound.
const b32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (t: string, ...b: number[][]) => { const f = b.flat(); return [...b32(f.length + 8), ...str(t), ...f]; }, full = (t: string, ...b: number[][]) => box(t, [0, 0, 0, 0], ...b);
const CHUNK = 20, FRAME = 30, GAP = 20000;
function film(o: { chunks?: number; codec?: string; sound?: boolean; moov?: boolean; fragments?: boolean; cut?: number } = {}) {
  const { chunks = 200, codec = 'mp4a', sound = true, moov = true, fragments = false } = o, N = chunks * CHUNK;
  const ftyp = box('ftyp', str('isom'), b32(0)), base = ftyp.length + 8, mdat = new Uint8Array(chunks * (CHUNK * FRAME + GAP));
  const places = Array.from({ length: chunks }, (_, c) => c * (CHUNK * FRAME + GAP));
  places.forEach((p, c) => mdat.fill(1 + (c % 200), p, p + CHUNK * FRAME));
  const esds = full('esds', [3, 25, 0, 1, 0], [4, 17, 0x40, 0x15, 0, 0, 0, ...b32(0), ...b32(0)], [5, 2, 0x11, 0x90], [6, 1, 2]);
  const track = (kind: string, stbl: number[]) => box('trak', box('mdia', full('mdhd', b32(0), b32(0), b32(48000), b32(N * 1024)), full('hdlr', b32(0), str(kind)), box('minf', stbl)));
  const picture = track('vide', box('stbl', full('stsz', b32(0), b32(1), Array(50000).fill(3))));
  const ear = track('soun', box('stbl', full('stsd', b32(1), box(codec, Array(28).fill(0), esds)), full('stts', b32(1), b32(N), b32(1024)), full('stsc', b32(1), b32(1), b32(CHUNK), b32(1)), full('stsz', b32(FRAME), b32(N)), full('stco', b32(chunks), places.flatMap((p) => b32(base + p)))));
  const tail = moov ? box('moov', full('mvhd', b32(0), b32(0), b32(1000)), picture, sound ? ear : [], fragments ? box('mvex', b32(0)) : []) : fragments ? box('moof', b32(0)) : [];
  const head = [...ftyp, ...b32(mdat.length + 8), ...str('mdat')], u = new Uint8Array(head.length + mdat.length + tail.length);
  u.set(head); u.set(mdat, head.length); u.set(tail, head.length + mdat.length);
  const all = o.cut ? u.subarray(0, o.cut) : u, reads: number[] = [];
  const file: Bytes = { size: u.length, slice: (a, b) => ({ arrayBuffer: async () => { reads.push(b - a); return all.slice(a, b).buffer as ArrayBuffer; } }) };
  return { file, reads, size: u.length, seconds: (N * 1024) / 48000 };
}
/** Every frame of FRAME bytes becomes 1024/3 samples of quiet noise. */
const decode: Decode = async (d) => { const n = Math.floor((d.byteLength / (FRAME + 7)) * (1024 / 3)), f = Float32Array.from({ length: n }, () => rnd() * 0.01); return { numberOfChannels: 1, sampleRate: SOUND_RATE, length: n, getChannelData: () => f }; };

test('only the sound is read: not the pictures, nor their index, and never much at once', async () => {
  const f = film(), r = await listenTo(f.file, 0, f.seconds, decode);
  assert.ok('clicks' in r);
  const read = f.reads.reduce((a, b) => a + b, 0), sound = 200 * CHUNK * FRAME;
  assert.ok(read < 1.3 * sound, `${read} read for ${sound} of sound, in a file of ${f.size}`);
  assert.ok(Math.max(...f.reads) <= 20000);
  f.reads.length = 0;
  await listenTo(f.file, 10, 20, decode);
  assert.ok(f.reads.reduce((a, b) => a + b, 0) < 0.4 * sound, 'a short section reads its own part');
});

test('a section longer than half an hour is heard; the samples themselves are only handed out up to that', async () => {
  const f = film({ chunks: 4500 }); // 32 minutes
  const r = await listenTo(f.file, 0, f.seconds, decode);
  assert.ok('clicks' in r && r.start === 0);
  assert.equal(await soundOf(f.file, 0, f.seconds, decode), null);
});

test('no sound comes with its reason', async () => {
  const why = async (f: Bytes, a = 0, b = 20, d: Decode = decode) => { const r = await listenTo(f, a, b, d); return 'why' in r ? r.why : 'heard'; };
  const fails: Decode = async () => { throw new Error('no'); };
  assert.equal(await why(film().file), 'heard');
  assert.equal(await why(film({ sound: false }).file), 'no-track');
  assert.equal(await why(film({ codec: 'apac' }).file, 0, 20, fails), 'codec');
  assert.equal(await why(film({ sound: true, codec: 'xxxx', fragments: true }).file, 0, 20, fails), 'fragmented');
  assert.equal(await why(film({ moov: false, fragments: true }).file, 0, 20, fails), 'fragmented');
  assert.equal(await why(film({ moov: false }).file, 0, 20, fails), 'broken');
  assert.equal(await why(film().file, 0, 20, fails), 'decoder');
  assert.equal(await why(film().file, 5000, 5020), 'outside');
  assert.equal(await why(film().file, 3, 3.2), 'too-short');
  const lost: Bytes = { size: 1e9, slice: () => ({ arrayBuffer: async () => { throw new Error('gone'); } }) };
  assert.equal(await why(lost), 'unreadable');
  const webm: Bytes = { size: 1e9, slice: () => ({ arrayBuffer: async () => Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer }) };
  assert.equal(await why(webm), 'too-big');
  for (const s of Object.values(WHY)) assert.match(s, /^[A-Z].*\.$/);
});

test('a file that ends too early is not taken for silence', async () => {
  const f = film(), { file } = f, short: Bytes = { size: file.size, slice: (a, b) => ({ arrayBuffer: async () => { const d = await file.slice(a, b).arrayBuffer(); return a > 1e6 && b - a === CHUNK * FRAME ? d.slice(0, 100) : d; } }) };
  const r = await listenTo(short, 0, f.seconds, decode);
  assert.deepEqual(r, { why: 'unreadable' });
});

test('cancelling stops the reading at once, also while the browser is decoding', async () => {
  const f = film({ chunks: 1000 }), stop = new AbortController(); let n = 0;
  const slow: Decode = (d) => (++n === 2 ? new Promise(() => { setTimeout(() => stop.abort(), 5); }) : decode(d));
  assert.deepEqual(await listenTo(f.file, 0, f.seconds, slow, stop.signal), { why: 'cancelled' });
  assert.equal(n, 2);
  const before = f.reads.length; await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.reads.length, before);
});

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('a blob address is never read whole: its known file, else ranges; the network is never asked', async () => {
  const calls: (string | null)[] = [], data = new Uint8Array(1000).map((_, i) => i % 251);
  let ranges = true, stopped = false, length = 1000;
  globalThis.fetch = (async (_: string, init?: RequestInit) => {
    const r = new Headers(init?.headers).get('range'); calls.push(r);
    const m = /bytes=(\d+)-(\d+)/.exec(r ?? '');
    if (ranges && m) return new Response(data.slice(+m[1], +m[2] + 1), { status: 206, headers: { 'content-range': `bytes ${m[1]}-${m[2]}/1000` } });
    return new Response(new ReadableStream({ cancel() { stopped = true; } }), { status: 200, headers: { 'content-length': String(length) } });
  }) as typeof fetch;
  assert.equal(await openLocal('https://example.com/a.mp4'), 'not-local');
  assert.equal(calls.length, 0);
  const file = new Blob(['x']); rememberLocalFile('blob:a', file);
  assert.equal(await openLocal('blob:a'), file);
  assert.equal(calls.length, 0);
  const f = await openLocal('blob:b');
  assert.ok(typeof f !== 'string' && f.size === 1000);
  assert.deepEqual([...new Uint8Array(await f.slice(500, 510).arrayBuffer())], [...data.slice(500, 510)]);
  assert.deepEqual(calls, ['bytes=0-15', 'bytes=500-509']);
  // A browser that ignores the range: a large file is stopped before it arrives.
  ranges = false; length = 3e9;
  assert.equal(await openLocal('blob:c'), 'too-big');
  assert.equal(stopped, true);
});

test('only the last few files are remembered', () => {
  const files = Array.from({ length: 6 }, (_, i) => new Blob([String(i)]));
  files.forEach((f, i) => rememberLocalFile(`blob:m${i}`, f));
  assert.equal(localFile('blob:m0'), null); assert.equal(localFile('blob:m5'), files[5]);
});
