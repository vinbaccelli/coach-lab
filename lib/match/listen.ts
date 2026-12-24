/**
 * Match page — the racket hits of a whole match from its sound, in the browser, piece by piece (10 minutes each), so the page stays usable and
 * the memory small. Only the local file is read; nothing leaves the device.
 *
 * It reads the FILE itself (soundOf), not its blob: address (readSound): fetching the address copies the whole video once per piece, and after
 * four pieces of a 500 MB video the browser refused (measured: silence after minute 40).
 */
import { soundOf, type Decode, type Sound } from '@/lib/analytics/sound/readSound';
import { findOnsetsSlowly, SOUND_RATE } from '@/lib/analytics/sound/onsets';
import { hearHits } from '@/lib/analytics/sound/hitSound';
import type { Bytes } from '@/lib/analytics/sound/mp4Audio';
import type { Hit } from '@/lib/match/findPoints';

const PIECE_S = 600, OVER_S = 2;
/** Sounds less like a hit than this are not kept. */
const KEEP_P = 0.15;
export interface Listened { hits: Hit[]; /** Stretches that could not be read (s): the user is told. */ unread: Array<[number, number]> }

/**
 * Files made on a computer hold the sound in thousands of tiny pieces close together: each its own read is slow. When the next piece lies just
 * after the last one, 1 MB is read at once. A phone's own video (pieces far apart) is still read piece by piece.
 */
export function readAhead(file: Bytes, window = 1024 * 1024, close = 128 * 1024): Bytes {
  let from = 0, held: Promise<ArrayBuffer> | null = null, upTo = 0, lastEnd = -1;
  return {
    size: file.size,
    slice: (a, b) => ({
      arrayBuffer: async () => {
        const near = lastEnd >= 0 && a >= lastEnd && a - lastEnd < close;
        lastEnd = b;
        if (!(held && a >= from && b <= upTo)) {
          if (!near || b - a > window) return file.slice(a, b).arrayBuffer();
          from = a; upTo = Math.min(file.size, a + window); held = file.slice(from, upTo).arrayBuffer();
          if (b > upTo) return file.slice(a, b).arrayBuffer();
        }
        const start = from;
        return (await held).slice(a - start, b - start);
      },
    }),
  };
}

function browserDecode(): Decode | null {
  if (typeof OfflineAudioContext === 'undefined') return null;
  let ctx: OfflineAudioContext;
  try { ctx = new OfflineAudioContext(1, 1, SOUND_RATE); } catch { ctx = new OfflineAudioContext(1, 1, 44100); }
  return (d) => ctx.decodeAudioData(d);
}

/** Null = cancelled, or no sound that can be read at all. */
export async function listenToMatch(video: Bytes, duration: number, isMp4: boolean, o: { signal?: AbortSignal; onProgress?: (share: number) => void; decode?: Decode } = {}): Promise<Listened | null> {
  const decode = o.decode ?? browserDecode(), file = readAhead(video);
  if (!decode) return null;
  // A WebM is decoded whole for every piece, so it is read in one go (30 minutes at most, soundOf's own limit).
  const piece = isMp4 ? PIECE_S : 1800, hits: Hit[] = [], unread: Array<[number, number]> = [];
  let read = false;
  for (let a = 0; a < duration - 0.5; a += piece) {
    const from = Math.max(0, a - OVER_S), to = Math.min(duration, a + piece);
    let sound: Sound | null = null;
    // A second try: a phone short of memory for a moment.
    for (let k = 0; k < 2 && !sound; k++) { if (o.signal?.aborted) return null; sound = await soundOf(file, from, to, decode, o.signal).catch(() => null); }
    if (o.signal?.aborted) return null;
    // Anything but real samples counts as "could not be read".
    if (sound?.x?.length) {
      const clicks = await findOnsetsSlowly(sound.x, o.signal);
      if (!clicks) return null;
      read = true;
      for (const c of hearHits(clicks)) { const t = c.t + sound.start; if (c.p >= KEEP_P && t >= a && t < a + piece) hits.push({ t, p: c.p, loud: c.loud }); }
    } else if (to - a > 2) unread.push([a, to]);
    o.onProgress?.(Math.min(1, to / duration));
  }
  return read ? { hits, unread } : null;
}
