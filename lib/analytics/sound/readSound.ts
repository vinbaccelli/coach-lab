/**
 * AI Analytics — the clip's sound as 16 kHz mono, for the section analysed. Reads the LOCAL file only (a blob: address): never a network
 * request, never the video element. Any failure = null, and the analysis goes on exactly as without sound.
 *
 * Memory: MP4 / MOV: the sound's own bytes, decoded in pieces of 20 s and turned to 16 kHz mono at once (5 minutes = 19 MB kept, about
 * 8 MB more while a piece is decoded). Other files (WebM): the whole file is decoded at once, only when it is small.
 */
import { adtsOf, readAacTrack, type AacTrack, type Bytes } from '@/lib/analytics/sound/mp4Audio';
import { SOUND_RATE } from '@/lib/analytics/sound/onsets';

export interface Sound { /** Mono, SOUND_RATE. */ x: Float32Array; /** Video time (s) of x[0]. */ start: number }
interface Decoded { numberOfChannels: number; sampleRate: number; length: number; getChannelData(c: number): Float32Array }
export type Decode = (data: ArrayBuffer) => Promise<Decoded>;

const PIECE_S = 20;
/** AAC frames decoded before the first wanted one (each frame needs the one before it). */
const RUN_IN = 4;
/** A file this reader cannot open piece by piece is decoded whole only up to this size. */
const WHOLE_MAX = 60 * 1024 * 1024;
/** Longer sections are left without sound (30 minutes = 115 MB). */
const MAX_S = 1800;

function mono(d: Decoded): Float32Array {
  const a = new Float32Array(d.length);
  for (let c = 0; c < d.numberOfChannels; c++) { const ch = d.getChannelData(c); for (let i = 0; i < a.length; i++) a[i] += ch[i] / d.numberOfChannels; }
  if (d.sampleRate === SOUND_RATE) return a;
  // The browser could not resample for us: a short average, then steps.
  const k = d.sampleRate / SOUND_RATE, out = new Float32Array(Math.floor(a.length / k));
  for (let i = 0; i < out.length; i++) { const p = Math.floor(i * k), q = Math.max(p + 1, Math.floor((i + 1) * k)); let s = 0; for (let j = p; j < q; j++) s += a[j] ?? 0; out[i] = s / (q - p); }
  return out;
}

async function fromTrack(file: Bytes, t: AacTrack, start: number, end: number, decode: Decode, signal?: AbortSignal): Promise<Sound | null> {
  const n = t.sizes.length, sec = t.frame / t.rate;
  const a = Math.max(0, Math.floor((start - t.start) / sec)), b = Math.min(n, Math.ceil((end - t.start) / sec));
  if (b - a < 10) return null;
  const x = new Float32Array(Math.ceil((b - a) * sec * SOUND_RATE)), per = Math.round(PIECE_S / sec);
  for (let i = a; i < b; i += per) {
    if (signal?.aborted) return null;
    const j = Math.min(b, i + per), from = Math.max(0, i - RUN_IN);
    const bytes = await adtsOf(file, t, from, j);
    const got = mono(await decode(bytes.buffer as ArrayBuffer));
    // A decoder may drop the run-in itself: what is missing is missing at the front.
    const lost = Math.max(0, (j - from) * sec * SOUND_RATE - got.length);
    const skip = Math.round((i - from) * sec * SOUND_RATE - (lost < 0.08 * SOUND_RATE ? lost : 0));
    x.set(got.subarray(Math.max(0, skip), Math.max(0, skip) + Math.round((j - i) * sec * SOUND_RATE)).subarray(0, x.length - Math.round((i - a) * sec * SOUND_RATE)), Math.round((i - a) * sec * SOUND_RATE));
  }
  return { x, start: t.start + a * sec };
}

export async function soundOf(file: Bytes, start: number, end: number, decode: Decode, signal?: AbortSignal): Promise<Sound | null> {
  if (!(end - start > 0.5) || end - start > MAX_S) return null;
  const track = await readAacTrack(file);
  if (track) return fromTrack(file, track, start, end, decode, signal);
  if (file.size > WHOLE_MAX) return null;
  const all = mono(await decode(await file.slice(0, file.size).arrayBuffer()));
  const a = Math.max(0, Math.floor(start * SOUND_RATE)), b = Math.min(all.length, Math.ceil(end * SOUND_RATE));
  return b - a > 0.5 * SOUND_RATE ? { x: all.slice(a, b), start: a / SOUND_RATE } : null;
}

/** In the browser. Null: no sound, or it could not be read. Never throws. */
export async function readSound(src: string, start: number, end: number, signal?: AbortSignal): Promise<Sound | null> {
  try {
    if (!src.startsWith('blob:') || typeof OfflineAudioContext === 'undefined') return null;
    const file = await (await fetch(src)).blob();
    let ctx: OfflineAudioContext;
    try { ctx = new OfflineAudioContext(1, 1, SOUND_RATE); } catch { ctx = new OfflineAudioContext(1, 1, 44100); }
    return await soundOf(file, start, end, (d) => ctx.decodeAudioData(d), signal);
  } catch { return null; }
}
