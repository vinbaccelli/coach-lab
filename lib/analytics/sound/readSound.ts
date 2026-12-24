/**
 * AI Analytics — the clip's sound as 16 kHz mono, for the section analysed. Reads the LOCAL file only (a blob: address): never a network
 * request, never the video element. Any failure = no sound with a reason (WHY), and the analysis goes on exactly as without sound.
 *
 * Memory: MP4 / MOV: the video is NEVER loaded. Only the box headers, the sound's part of the index and the sound's own bytes are read, 20 s at a
 * time; `listen` turns each piece into clicks and lets it go, so a whole match needs about 50 MB. Other files (WebM) have to be decoded whole:
 * only when they are small.
 */
import { adtsOf, findAacTrack, type AacTrack, type Bytes, type NoTrack } from '@/lib/analytics/sound/mp4Audio';
import { breathe, finishSlowly, OnsetFinder, SOUND_RATE, type Onset } from '@/lib/analytics/sound/onsets';
import { localFile } from '@/lib/localFiles';

export interface Sound { /** Mono, SOUND_RATE. */ x: Float32Array; /** Video time (s) of x[0]. */ start: number }
interface Decoded { numberOfChannels: number; sampleRate: number; length: number; getChannelData(c: number): Float32Array }
export type Decode = (data: ArrayBuffer) => Promise<Decoded>;

/** Why there is no sound. */
export type NoSound = Exclude<NoTrack, 'other'> | 'not-local' | 'browser' | 'too-big' | 'too-long' | 'too-short' | 'outside' | 'decoder' | 'unreadable' | 'cancelled';
export const WHY: Record<NoSound, string> = {
  'no-track': 'The video has no sound.',
  codec: 'The video’s sound is stored in a format this page can’t read.',
  fragmented: 'The video is stored in fragments, so its sound can’t be read.',
  broken: 'The video file’s index could not be read, so its sound can’t be used.',
  'not-local': 'The sound can only be read from a video opened from this device.',
  browser: 'This browser can’t decode sound for the analysis.',
  'too-big': 'This kind of file has to be read whole, and it is too big for that. An MP4 or MOV works at any size.',
  'too-long': 'The section is longer than 3 hours, so its sound was not used.',
  'too-short': 'The section is too short to listen to.',
  outside: 'There is no sound in this section of the video.',
  decoder: 'The browser found no sound it can decode in this video.',
  unreadable: 'The video file could not be read again. Open it once more and retry.',
  cancelled: 'Cancelled.',
};
class No extends Error { constructor(readonly why: NoSound) { super(why); } }

const PIECE_S = 20;
/** AAC frames decoded before the first wanted one (each frame needs the one before it). */
const RUN_IN = 4;
/** A file this reader cannot open piece by piece is decoded whole only up to this size. */
const WHOLE_MAX = 60 * 1024 * 1024;
/** `soundOf` keeps every sample: longer sections are refused (30 minutes = 115 MB). `listen` keeps none. */
const MAX_S = 1800, LISTEN_MAX_S = 3 * 3600;

function mono(d: Decoded): Float32Array {
  const a = new Float32Array(d.length);
  for (let c = 0; c < d.numberOfChannels; c++) { const ch = d.getChannelData(c); for (let i = 0; i < a.length; i++) a[i] += ch[i] / d.numberOfChannels; }
  if (d.sampleRate === SOUND_RATE) return a;
  // The browser could not resample for us: a short average, then steps.
  const k = d.sampleRate / SOUND_RATE, out = new Float32Array(Math.floor(a.length / k));
  for (let i = 0; i < out.length; i++) { const p = Math.floor(i * k), q = Math.max(p + 1, Math.floor((i + 1) * k)); let s = 0; for (let j = p; j < q; j++) s += a[j] ?? 0; out[i] = s / (q - p); }
  return out;
}

/** The browser's decoder cannot be stopped, but we need not wait for it. */
function decoded(data: ArrayBuffer, decode: Decode, signal?: AbortSignal): Promise<Decoded> {
  return new Promise((ok, no) => {
    const stop = () => no(new No('cancelled'));
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    const over = () => signal?.removeEventListener('abort', stop);
    decode(data).then((d) => { over(); ok(d); }, () => { over(); no(new No('decoder')); });
  });
}
/** Frames a..b of a track, for the wanted section. */
function framesOf(t: AacTrack, start: number, end: number): { a: number; b: number; sec: number; samples: number } | null {
  const sec = t.frame / t.rate;
  const a = Math.max(0, Math.floor((start - t.start) / sec)), b = Math.min(t.sizes.length, Math.ceil((end - t.start) / sec));
  return b - a < 10 ? null : { a, b, sec, samples: Math.ceil((b - a) * sec * SOUND_RATE) };
}
/** The section's samples, one piece after the other without a gap. */
async function* piecesOf(file: Bytes, t: AacTrack, f: { a: number; b: number; sec: number; samples: number }, decode: Decode, signal?: AbortSignal): AsyncGenerator<Float32Array> {
  const { a, b, sec, samples } = f, per = Math.round(PIECE_S / sec), place = (i: number) => (i >= b ? samples : Math.round((i - a) * sec * SOUND_RATE));
  for (let i = a; i < b; i += per) {
    if (signal?.aborted) throw new No('cancelled');
    const j = Math.min(b, i + per), from = Math.max(0, i - RUN_IN);
    let bytes: Uint8Array;
    try { bytes = await adtsOf(file, t, from, j); } catch { throw new No('unreadable'); }
    if (signal?.aborted) throw new No('cancelled');
    let got: Float32Array;
    got = mono(await decoded(bytes.buffer as ArrayBuffer, decode, signal));
    // A decoder may drop the run-in itself: what is missing is missing at the front.
    const lost = Math.max(0, (j - from) * sec * SOUND_RATE - got.length);
    const skip = Math.max(0, Math.round((i - from) * sec * SOUND_RATE - (lost < 0.08 * SOUND_RATE ? lost : 0)));
    const out = new Float32Array(place(j) - place(i));
    out.set(got.subarray(skip, skip + Math.min(out.length, Math.round((j - i) * sec * SOUND_RATE))));
    yield out;
  }
}
/** A file that is not an MP4 / MOV (WebM): decoded whole when it is small. */
async function wholeOf(file: Bytes, start: number, end: number, decode: Decode, signal?: AbortSignal): Promise<Sound> {
  if (file.size > WHOLE_MAX) throw new No('too-big');
  let data: ArrayBuffer, all: Float32Array;
  try { data = await file.slice(0, file.size).arrayBuffer(); } catch { throw new No('unreadable'); }
  all = mono(await decoded(data, decode, signal));
  const a = Math.max(0, Math.floor(start * SOUND_RATE)), b = Math.min(all.length, Math.ceil(end * SOUND_RATE));
  if (!(b - a > 0.5 * SOUND_RATE)) throw new No('outside');
  return { x: all.slice(a, b), start: a / SOUND_RATE };
}
/** Files this reader has no pieces for go to the browser whole, as long as they are small. */
const wholeWorks = (t: NoTrack) => t !== 'no-track';

/** All the samples of a section (up to 30 minutes). Null: no sound, or it could not be read. */
export async function soundOf(file: Bytes, start: number, end: number, decode: Decode, signal?: AbortSignal): Promise<Sound | null> {
  if (!(end - start > 0.5) || end - start > MAX_S) return null;
  try {
    const track = await findAacTrack(file, signal);
    if (typeof track === 'string') return wholeWorks(track) ? await wholeOf(file, start, end, decode, signal) : null;
    const f = framesOf(track, start, end);
    if (!f) return null;
    const x = new Float32Array(f.samples); let o = 0;
    for await (const p of piecesOf(file, track, f, decode, signal)) { x.set(p, o); o += p.length; }
    return { x, start: track.start + f.a * f.sec };
  } catch (e) { if (e instanceof No) return null; throw e; }
}

export type Listened = { clicks: Onset[]; /** Video time (s) the clicks' `t` counts from. */ start: number } | { why: NoSound };
/** Every short sharp sound of a section, without ever holding more than a piece of its sound. Never throws. */
export async function listenTo(file: Bytes, start: number, end: number, decode: Decode, signal?: AbortSignal, onProgress?: (frac: number) => void): Promise<Listened> {
  try {
    if (!(end - start > 0.5)) throw new No('too-short');
    let track: AacTrack | NoTrack;
    try { track = await findAacTrack(file, signal); } catch { throw new No('unreadable'); }
    if (signal?.aborted) throw new No('cancelled');
    let finder: OnsetFinder, from: number;
    if (typeof track === 'string') {
      if (!wholeWorks(track)) throw new No('no-track');
      let s: Sound;
      // What is really wrong with an MP4 says more than "too big" or "could not decode".
      try { s = await wholeOf(file, start, end, decode, signal); } catch (e) { throw e instanceof No && track !== 'other' && (e.why === 'too-big' || e.why === 'decoder') ? new No(track) : e; }
      finder = new OnsetFinder(s.x.length); from = s.start;
      for (let a = 0; a < s.x.length; a += 10 * SOUND_RATE) { if (signal?.aborted) throw new No('cancelled'); finder.push(s.x.subarray(a, a + 10 * SOUND_RATE)); await breathe(); }
    } else {
      const f = framesOf(track, start, end);
      if (!f) throw new No('outside');
      if ((f.b - f.a) * f.sec > LISTEN_MAX_S) throw new No('too-long');
      finder = new OnsetFinder(f.samples); from = track.start + f.a * f.sec;
      let done = 0;
      for await (const p of piecesOf(file, track, f, decode, signal)) {
        for (let a = 0; a < p.length; a += 10 * SOUND_RATE) { finder.push(p.subarray(a, a + 10 * SOUND_RATE)); await breathe(); }
        onProgress?.((done += p.length) / f.samples);
      }
    }
    const clicks = await finishSlowly(finder, signal);
    if (!clicks) throw new No('cancelled');
    return { clicks, start: from };
  } catch (e) { return { why: signal?.aborted ? 'cancelled' : e instanceof No ? e.why : 'unreadable' }; }
}

/**
 * The file behind a blob: address, WITHOUT loading it: the file itself when the page that opened it told us (lib/localFiles.ts), else the
 * address read in ranges. A browser that ignores the range is stopped before the file arrives; then only small files are taken whole.
 */
export async function openLocal(src: string, signal?: AbortSignal): Promise<Bytes | NoSound> {
  if (!src.startsWith('blob:')) return 'not-local';
  const known = localFile(src);
  if (known) return known;
  const range = async (a: number, b: number) => fetch(src, { headers: { Range: `bytes=${a}-${b - 1}` }, signal });
  try {
    const first = await range(0, 16), size = Number(/\/(\d+)$/.exec(first.headers.get('content-range') ?? '')?.[1]);
    if (first.status === 206 && size > 0 && (await first.arrayBuffer()).byteLength === Math.min(16, size)) {
      return { size, slice: (a: number, b: number) => ({ arrayBuffer: async () => { if (b <= a) return new ArrayBuffer(0); const r = await range(a, b), d = await r.arrayBuffer(); if (r.status !== 206 || d.byteLength !== Math.min(b, size) - a) throw new Error('range'); return d; } }) };
    }
    const length = Number(first.headers.get('content-length'));
    if (first.status !== 200 || !(length > 0) || length > WHOLE_MAX) { await first.body?.cancel().catch(() => {}); return first.status === 200 ? 'too-big' : 'unreadable'; }
    return await first.blob();
  } catch { return signal?.aborted ? 'cancelled' : 'unreadable'; }
}

/** In the browser: the clicks of a section, or why there are none. `file`: the video itself, when the caller has it. Never throws. */
export async function listen(src: string, start: number, end: number, o: { signal?: AbortSignal; file?: Blob; onProgress?: (frac: number) => void } = {}): Promise<Listened> {
  const file = o.file ?? (await openLocal(src, o.signal)), decode = decoder();
  if (typeof file === 'string') return { why: file };
  return decode ? listenTo(file, start, end, decode, o.signal, o.onProgress) : { why: 'browser' };
}
/** In the browser: the samples themselves (up to 30 minutes). Prefer `listen`. Null: no sound, or it could not be read. Never throws. */
export async function readSound(src: string, start: number, end: number, signal?: AbortSignal, blob?: Blob): Promise<Sound | null> {
  try { const file = blob ?? (await openLocal(src, signal)), decode = decoder(); return typeof file === 'string' || !decode ? null : await soundOf(file, start, end, decode, signal); } catch { return null; }
}
const decoder = (): Decode | null => { for (const rate of [SOUND_RATE, 44100]) try { const c = new OfflineAudioContext(1, 1, rate); return (d) => c.decodeAudioData(d); } catch { /* next */ } return null; };
