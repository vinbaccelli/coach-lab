/**
 * AI Analytics — only the SOUND of an MP4 / MOV, without loading the video (a 5 minute phone clip is up to 2 GB; its sound is about 5 MB).
 * Our own small reader: it walks the box headers, reads the index (`moov`) and then only the bytes of the AAC sound. The sound comes back as
 * short pieces the browser's decodeAudioData accepts (AAC with ADTS headers). Anything unusual (fragmented files, other codecs) = no track, with the reason.
 */
import { mp4BoxHeader } from '@/lib/exportSpeed';

/** What is needed of a File: tests use a plain one. */
export interface Bytes { size: number; slice(a: number, b: number): { arrayBuffer(): Promise<ArrayBuffer> } }
export interface AacTrack {
  rate: number; channels: number;
  /** ADTS fields. */
  profile: number; freqIndex: number;
  /** Per AAC frame: place in the file, size. */
  offsets: Float64Array; sizes: Uint32Array;
  /** Samples per frame at `rate` (1024). */
  frame: number;
  /** Video time (s) of the first sample of frame 0. */
  start: number;
}
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const MAX_MOOV = 64 * 1024 * 1024;

type Box = { type: string; body: Uint8Array };
function boxes(b: Uint8Array): Box[] {
  const out: Box[] = [];
  for (let o = 0; o + 8 <= b.length;) {
    const h = mp4BoxHeader(b.subarray(o, o + 16));
    if (!h) break;
    const size = h.size === 0 ? b.length - o : h.size;
    if (size < h.header || o + size > b.length) break;
    out.push({ type: h.type, body: b.subarray(o + h.header, o + size) });
    o += size;
  }
  return out;
}
const child = (b: Uint8Array, ...path: string[]): Uint8Array | null => { let at: Uint8Array | null = b; for (const p of path) at = at ? boxes(at).find((x) => x.type === p)?.body ?? null : null; return at; };
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const i32 = (b: Uint8Array, o: number) => u32(b, o) | 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) * 4294967296 + u32(b, o + 4);

/** The AAC settings inside `stsd` (plain, or QuickTime's inside a `wave` box): the DecoderSpecificInfo of `esds`. */
function aacConfig(stsd: Uint8Array): { profile: number; freqIndex: number; channels: number } | null {
  if (String.fromCharCode(...stsd.subarray(12, 16)) !== 'mp4a') return null;
  let at = -1;
  for (let i = 16; i + 8 < stsd.length; i++) if (stsd[i] === 0x65 && stsd[i + 1] === 0x73 && stsd[i + 2] === 0x64 && stsd[i + 3] === 0x73) { at = i + 8; break; }
  if (at < 0) return null;
  let o = at;
  const tag = () => { const id = stsd[o++]; let len = 0; for (let k = 0; k < 4; k++) { const c = stsd[o++]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return { id, len }; };
  const es = tag(); if (es.id !== 3) return null;
  const flags = stsd[o + 2]; o += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x20 ? 2 : 0); if (flags & 0x40) o += 1 + stsd[o];
  const dc = tag(); if (dc.id !== 4) return null; o += 13;
  const si = tag(); if (si.id !== 5 || si.len < 2) return null;
  const type = stsd[o] >> 3, freqIndex = ((stsd[o] & 7) << 1) | (stsd[o + 1] >> 7), channels = (stsd[o + 1] >> 3) & 15;
  if (freqIndex >= RATES.length || channels < 1 || channels > 7) return null;
  // Types above 4 (HE-AAC) hold a plain low-complexity part that is enough here.
  return { profile: type >= 1 && type <= 4 ? type - 1 : 1, freqIndex, channels };
}

export function parseMoov(moov: Uint8Array): AacTrack | null {
  const mvhd = child(moov, 'mvhd');
  const movieScale = mvhd ? u32(mvhd, mvhd[0] === 1 ? 20 : 12) : 0;
  for (const trak of boxes(moov).filter((b) => b.type === 'trak').map((b) => b.body)) {
    const hdlr = child(trak, 'mdia', 'hdlr');
    if (!hdlr || String.fromCharCode(...hdlr.subarray(8, 12)) !== 'soun') continue;
    const mdhd = child(trak, 'mdia', 'mdhd'), stbl = child(trak, 'mdia', 'minf', 'stbl');
    if (!mdhd || !stbl) continue;
    const get = (t: string) => child(stbl, t);
    const stsd = get('stsd'), stts = get('stts'), stsc = get('stsc'), stsz = get('stsz'), stco = get('stco'), co64 = get('co64');
    if (!stsd || !stts || !stsc || !stsz || !(stco || co64)) continue;
    const cfg = aacConfig(stsd);
    if (!cfg) continue;
    const scale = u32(mdhd, mdhd[0] === 1 ? 20 : 12), n = u32(stsz, 8), same = u32(stsz, 4);
    if (!scale || !n || n > 5e6) continue;
    const sizes = new Uint32Array(n), offsets = new Float64Array(n);
    for (let i = 0; i < n; i++) sizes[i] = same || u32(stsz, 12 + 4 * i);
    const chunks = u32((co64 ?? stco)!, 4), runs = u32(stsc, 4);
    let s = 0;
    for (let r = 0; r < runs; r++) {
      const first = u32(stsc, 8 + 12 * r), per = u32(stsc, 12 + 12 * r), last = r + 1 < runs ? u32(stsc, 20 + 12 * r) - 1 : chunks;
      for (let c = first; c <= last && s < n; c++) { let at = co64 ? u64(co64, 8 + 8 * (c - 1)) : u32(stco!, 8 + 4 * (c - 1)); for (let k = 0; k < per && s < n; k++) { offsets[s] = at; at += sizes[s]; s++; } }
    }
    if (s < n) continue;
    // Edits: an empty one delays the sound, `media_time` cuts its start (the encoder's run-in).
    const elst = child(trak, 'edts', 'elst');
    let start = 0;
    if (elst) {
      const v1 = elst[0] === 1, step = v1 ? 20 : 12;
      for (let e = 0; e < u32(elst, 4); e++) {
        const o = 8 + e * step, dur = v1 ? u64(elst, o) : u32(elst, o), media = v1 ? i32(elst, o + 8) * 4294967296 + u32(elst, o + 12) : i32(elst, o + 4);
        if (media < 0) { if (movieScale) start += dur / movieScale; continue; }
        start -= media / scale; break;
      }
    }
    const rate = RATES[cfg.freqIndex], frame = Math.round((u32(stts, 12) / scale) * rate) || 1024;
    return { rate, channels: cfg.channels, profile: cfg.profile, freqIndex: cfg.freqIndex, offsets, sizes, frame, start };
  }
  return null;
}

/** Why there is no AAC sound track to read. `other`: not an MP4 / MOV at all. */
export type NoTrack = 'no-track' | 'codec' | 'fragmented' | 'broken' | 'other';
type Head = { type: string; at: number; from: number; to: number };
/** The box headers between two places of the file (16 bytes read for each). Null: this is not a row of boxes. */
async function heads(file: Bytes, from: number, to: number, stop?: string): Promise<Head[] | null> {
  const out: Head[] = [];
  for (let at = from; at + 8 <= to && out.length < 20000;) {
    const h = mp4BoxHeader(new Uint8Array(await file.slice(at, Math.min(to, at + 16)).arrayBuffer()));
    if (!h) return out.length ? out : null;
    const size = h.size === 0 ? to - at : h.size;
    if (size < h.header || at + size > to) return out.length ? out : null;
    out.push({ type: h.type, at, from: at + h.header, to: at + size });
    if (h.type === stop) break;
    at += size;
  }
  return out;
}
const TOP = ['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'moof', 'styp', 'sidx', 'uuid', 'pnot', 'udta', 'meta'];

/**
 * Finds and reads the index of an MP4 / MOV: of the index only the film's own header and the sound tracks, not the picture's (the larger part).
 * A word instead of a track says why there is none.
 */
export async function findAacTrack(file: Bytes, signal?: AbortSignal): Promise<AacTrack | NoTrack> {
  const top = await heads(file, 0, file.size, 'moov');
  if (!top?.length || !TOP.includes(top[0].type)) return 'other';
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return top.some((b) => b.type === 'moof') ? 'fragmented' : 'broken';
  const parts: Uint8Array[] = []; let sound = false, fragmented = false, total = 0;
  for (const b of (await heads(file, moov.from, moov.to)) ?? []) {
    if (signal?.aborted) return 'broken';
    if (b.type === 'mvex') fragmented = true;
    if (b.type === 'trak') {
      const mdia = (await heads(file, b.from, b.to, 'mdia'))?.find((c) => c.type === 'mdia'), hdlr = mdia && (await heads(file, mdia.from, mdia.to, 'hdlr'))?.find((c) => c.type === 'hdlr');
      if (!hdlr || String.fromCharCode(...new Uint8Array(await file.slice(hdlr.from + 8, hdlr.from + 12).arrayBuffer())) !== 'soun') continue;
      sound = true;
    } else if (b.type !== 'mvhd') continue;
    if ((total += b.to - b.at) > MAX_MOOV) return 'broken';
    parts.push(new Uint8Array(await file.slice(b.at, b.to).arrayBuffer()));
  }
  if (!sound) return 'no-track';
  const index = new Uint8Array(total); let o = 0; for (const q of parts) { index.set(q, o); o += q.length; }
  return parseMoov(index) ?? (fragmented ? 'fragmented' : 'codec');
}
/** The same; null when there is no AAC sound this reader understands. */
export async function readAacTrack(file: Bytes): Promise<AacTrack | null> { const t = await findAacTrack(file); return typeof t === 'string' ? null : t; }

/** Reads at the same time: a phone's video has a slice of sound every half second, each its own small read. */
const TOGETHER = 8;
/** Frames a..b-1 as an ADTS stream. Neighbouring frames are read together. */
export async function adtsOf(file: Bytes, t: AacTrack, a: number, b: number): Promise<Uint8Array> {
  const runs: { i: number; j: number; o: number }[] = [];
  let total = 0;
  for (let i = a; i < b;) {
    let j = i + 1, len = t.sizes[i] + 7; while (j < b && t.offsets[j] === t.offsets[j - 1] + t.sizes[j - 1]) len += t.sizes[j++] + 7;
    runs.push({ i, j, o: total }); total += len; i = j;
  }
  const out = new Uint8Array(total);
  let next = 0;
  const reader = async () => {
    while (next < runs.length) {
      const { i: from, j, o: place } = runs[next++], end = t.offsets[j - 1] + t.sizes[j - 1];
      const data = new Uint8Array(await file.slice(t.offsets[from], end).arrayBuffer());
      if (data.length < end - t.offsets[from]) throw new Error('The file ends before its sound does.');
      for (let i = from, o = place, p = 0; i < j; i++) {
        const len = t.sizes[i] + 7;
        out.set([0xff, 0xf1, (t.profile << 6) | (t.freqIndex << 2) | (t.channels >> 2), ((t.channels & 3) << 6) | (len >> 11), (len >> 3) & 0xff, ((len & 7) << 5) | 0x1f, 0xfc], o);
        out.set(data.subarray(p, p + t.sizes[i]), o + 7);
        p += t.sizes[i]; o += len;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(TOGETHER, runs.length) }, reader));
  return out;
}
