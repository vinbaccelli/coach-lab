/**
 * AI Analytics — short sharp sounds in the video's own sound track (a racket hit, a bounce, a shoe...). Our own code, plain arithmetic.
 * Input: mono samples. Output: the moment each sound STARTS (to about a millisecond) and the shape of the sound around it, for
 * lib/analytics/sound/hitSound.ts to say what it was. Nothing here reads speech: only loudness per band in the 0.1 s around a click.
 */
export const SOUND_RATE = 16000;
const WIN = 256, HOP = 64; // 16 ms pictures of the sound, every 4 ms
export const HOP_S = HOP / SOUND_RATE;
/** Band edges in Hz. */
export const BANDS = [150, 400, 800, 1300, 2000, 3000, 4500, 6000, 7900] as const;
export const N_BANDS = BANDS.length - 1;

export interface Onset {
  /** When the sound starts (s from the start of the sound track). */
  t: number;
  /** How far it stands above the sound around it (dB, 1-8 kHz). */
  rise: number;
  /** How loud it is against the whole recording's own background (dB). */
  loud: number;
  /** Per band, dB over the band's own background, at the peak. */
  bands: number[];
  /** dB lost (1-8 kHz) 12, 28, 60 and 120 ms after the peak. */
  decay: number[];
  /** ms from the start to the peak. */
  attack: number;
  /** Share of the 60 ms around it that is one short click (peak over mean, dB). */
  crest: number;
}

const cosT = new Float64Array(WIN / 2), sinT = new Float64Array(WIN / 2), hann = new Float64Array(WIN), rev = new Uint16Array(WIN);
for (let i = 0; i < WIN / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / WIN); sinT[i] = Math.sin((2 * Math.PI * i) / WIN); }
for (let i = 0; i < WIN; i++) { hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN); let r = 0; for (let b = 0; b < 8; b++) r |= ((i >> b) & 1) << (7 - b); rev[i] = r; }
function fft(re: Float64Array, im: Float64Array) {
  for (let size = 2; size <= WIN; size <<= 1) {
    const half = size >> 1, step = WIN / size;
    for (let i = 0; i < WIN; i += size) for (let j = i, k = 0; j < i + half; j++, k += step) {
      const a = re[j + half] * cosT[k] + im[j + half] * sinT[k], b = im[j + half] * cosT[k] - re[j + half] * sinT[k];
      re[j + half] = re[j] - a; im[j + half] = im[j] - b; re[j] += a; im[j] += b;
    }
  }
}

const steps = (x: Float32Array) => Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
/** Power per band every 4 ms (`N_BANDS` numbers per step), for the steps a..b-1. */
function bandPower(x: Float32Array, p: Float32Array, a: number, b: number): void {
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  const of = new Int8Array(WIN / 2).fill(-1);
  for (let k = 1; k < WIN / 2; k++) { const f = (k * SOUND_RATE) / WIN; for (let b = 0; b < N_BANDS; b++) if (f >= BANDS[b] && f < BANDS[b + 1]) of[k] = b; }
  for (let i = a; i < b; i++) {
    for (let j = 0; j < WIN; j++) { re[rev[j]] = x[i * HOP + j] * hann[j]; im[j] = 0; }
    fft(re, im);
    for (let k = 1; k < WIN / 2; k++) if (of[k] >= 0) p[i * N_BANDS + of[k]] += re[k] * re[k] + im[k] * im[k];
  }
}

const quantile = (a: Float32Array | number[], q: number) => { const s = Float32Array.from(a).sort(); return s.length ? s[Math.floor(q * (s.length - 1))] : 0; };
const FLOOR = 1e-9;
const db = (p: number) => 10 * Math.log10(p + FLOOR);
/** First band of the 1-8 kHz part. */
const HI = 2;

export interface OnsetOptions { /** dB over the sound around it. */ minRise?: number; /** Two sounds closer than this are one (s). */ gap?: number }

/** Every short sharp sound. `minRise` low = many candidates; the sorting into hits is done later. */
export function findOnsets(x: Float32Array, o: OnsetOptions = {}): Onset[] {
  const p = new Float32Array(steps(x) * N_BANDS);
  bandPower(x, p, 0, steps(x));
  return onsetsIn(x, p, o);
}
/** The same, letting the page breathe every 10 s of sound (about 25 ms of work on a computer). Null when cancelled. */
export async function findOnsetsSlowly(x: Float32Array, signal?: AbortSignal, o: OnsetOptions = {}): Promise<Onset[] | null> {
  const n = steps(x), p = new Float32Array(n * N_BANDS), piece = Math.round(10 / HOP_S);
  for (let a = 0; a < n; a += piece) {
    if (signal?.aborted) return null;
    bandPower(x, p, a, Math.min(n, a + piece));
    await new Promise((r) => setTimeout(r, 0));
  }
  return onsetsIn(x, p, o);
}
function onsetsIn(x: Float32Array, p: Float32Array, o: OnsetOptions): Onset[] {
  const minRise = o.minRise ?? 6, gap = o.gap ?? 0.05, n = steps(x);
  if (n < 30) return [];
  const hi = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let b = HI; b < N_BANDS; b++) s += p[i * N_BANDS + b]; hi[i] = db(s); }
  // The sound around: the middle value over 0.4 s, measured every 40 ms.
  const half = Math.round(0.2 / HOP_S), every = 10, around = new Float32Array(n);
  const marks: number[] = [];
  for (let i = 0; i < n + every; i += every) marks.push(quantile(hi.subarray(Math.max(0, Math.min(n - 1, i) - half), Math.min(n, i + half + 1)), 0.5));
  for (let i = 0; i < n; i++) { const k = Math.floor(i / every), f = (i % every) / every; around[i] = marks[k] * (1 - f) + marks[k + 1] * f; }
  const base = quantile(hi, 0.3), baseBand = Array.from({ length: N_BANDS }, (_, b) => { const s = new Float32Array(n); for (let i = 0; i < n; i++) s[i] = db(p[i * N_BANDS + b]); return quantile(s, 0.3); });

  const out: Onset[] = [], g = Math.round(gap / HOP_S);
  for (let i = 1; i < n - 1; i++) {
    const rise = hi[i] - around[i];
    if (rise < minRise) continue;
    let top = true;
    for (let j = Math.max(0, i - g); j <= Math.min(n - 1, i + g) && top; j++) if (hi[j] > hi[i] || (hi[j] === hi[i] && j < i)) top = false;
    if (!top) continue;
    const t = startOf(x, i * HOP + WIN / 2);
    const at = (ms: number) => hi[Math.min(n - 1, i + Math.round(ms / 1000 / HOP_S))];
    let sum = 0, m = 0; for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 7); j++) { sum += 10 ** (hi[j] / 10); m++; }
    out.push({
      t, rise, loud: hi[i] - base,
      bands: baseBand.map((b, k) => db(p[i * N_BANDS + k]) - b),
      decay: [12, 28, 60, 120].map((ms) => hi[i] - at(ms)),
      attack: Math.max(0, (i * HOP + WIN / 2) / SOUND_RATE - t) * 1000,
      crest: hi[i] - db(sum / m),
    });
  }
  return out;
}

/** The start of a click to about a millisecond: walk back from its loudest millisecond to where it had not begun yet. */
function startOf(x: Float32Array, centre: number): number {
  const MS = SOUND_RATE / 1000;
  const env = (k: number) => { let e = 0; for (let j = k * MS; j < (k + 1) * MS; j++) { const d = (x[j] ?? 0) - 0.9 * (x[j - 1] ?? 0); e += d * d; } return Math.sqrt(e / MS); };
  const c = Math.round(centre / MS), e: number[] = [];
  for (let k = c - 40; k <= c + 14; k++) e.push(k >= 0 ? env(k) : 0);
  let top = 24; for (let k = 24; k < e.length; k++) if (e[k] > e[top]) top = k;
  const quiet = [...e.slice(0, 20)].sort((a, b) => a - b)[10];
  const limit = Math.max(0.15 * e[top], Math.min(0.5 * e[top], 2 * quiet));
  let k = top; while (k > 0 && e[k - 1] > limit) k--;
  return Math.max(0, ((k + c - 40) * MS) / SOUND_RATE);
}
