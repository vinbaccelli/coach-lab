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

/** Which band each of the FFT's lines belongs to; -1: none. */
const bandOf = new Int8Array(WIN / 2).fill(-1);
for (let k = 1; k < WIN / 2; k++) { const f = (k * SOUND_RATE) / WIN; for (let b = 0; b < N_BANDS; b++) if (f >= BANDS[b] && f < BANDS[b + 1]) bandOf[k] = b; }

const quantile = (a: Float32Array | number[], q: number) => { const s = Float32Array.from(a).sort(); return s.length ? s[Math.floor(q * (s.length - 1))] : 0; };
/** The same number without sorting everything: a match has over a million steps. Reorders `a`. */
function pick(a: Float32Array, q: number): number {
  if (!a.length) return 0;
  const k = Math.floor(q * (a.length - 1));
  for (let lo = 0, hi = a.length - 1; lo < hi;) {
    const v = a[(lo + hi) >> 1]; let i = lo, j = hi;
    while (i <= j) { while (a[i] < v) i++; while (a[j] > v) j--; if (i <= j) { const s = a[i]; a[i++] = a[j]; a[j--] = s; } }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return a[k];
}
const FLOOR = 1e-9;
const db = (p: number) => 10 * Math.log10(p + FLOOR);
/** First band of the 1-8 kHz part. */
const HI = 2;

export interface OnsetOptions { /** dB over the sound around it. */ minRise?: number; /** Two sounds closer than this are one (s). */ gap?: number }

/** Middle value over +-0.2 s, measured every 40 ms: the sound around. */
const HALF = Math.round(0.2 / HOP_S), EVERY = 10;
/** A step is only judged when this many steps after it are known. */
const AHEAD = HALF + 3 * EVERY;

/**
 * Finds the clicks while the sound arrives in pieces of any length, so a whole match never has to be in memory: of the samples only the last
 * part is kept, of each 4 ms step 9 numbers (90 minutes: about 50 MB). The answer is the same whatever the pieces are.
 */
export class OnsetFinder {
  private readonly minRise: number;
  private readonly g: number;
  /** Samples not needed any more are dropped: x[0] is sample `x0`. */
  private x = new Float32Array(0); private x0 = 0;
  private p: Float32Array; private hi: Float32Array; private n = 0;
  private marks: number[] = [];
  /** Next step to judge. */
  private at = 1;
  private found: { i: number; rise: number; t: number }[] = [];
  /** `samples`: how many are expected (saves copying; more or fewer is fine). */
  constructor(samples = 0, o: OnsetOptions = {}) {
    this.minRise = o.minRise ?? 6; this.g = Math.round((o.gap ?? 0.05) / HOP_S);
    const n = Math.max(64, Math.floor(samples / HOP) + 1);
    this.p = new Float32Array(n * N_BANDS); this.hi = new Float32Array(n);
  }

  push(piece: Float32Array): void {
    const x = new Float32Array(this.x.length + piece.length); x.set(this.x); x.set(piece, this.x.length); this.x = x;
    const n = Math.max(0, Math.floor((this.x0 + x.length - WIN) / HOP) + 1);
    if (n > this.hi.length) { const m = Math.max(n, Math.ceil(this.hi.length * 1.5)), p = new Float32Array(m * N_BANDS), hi = new Float32Array(m); p.set(this.p); hi.set(this.hi); this.p = p; this.hi = hi; }
    const re = new Float64Array(WIN), im = new Float64Array(WIN), p = this.p;
    for (let i = this.n; i < n; i++) {
      const o = i * HOP - this.x0;
      for (let j = 0; j < WIN; j++) { re[rev[j]] = x[o + j] * hann[j]; im[j] = 0; }
      fft(re, im);
      for (let k = 1; k < WIN / 2; k++) if (bandOf[k] >= 0) p[i * N_BANDS + bandOf[k]] += re[k] * re[k] + im[k] * im[k];
      let s = 0; for (let b = HI; b < N_BANDS; b++) s += p[i * N_BANDS + b];
      this.hi[i] = db(s);
    }
    this.n = n;
    this.judge(n - AHEAD);
    // What a click still to be judged needs: 40 ms before it (startOf), and the next step's own samples.
    const keep = Math.max(this.x0, Math.min(n, Math.max(0, this.at - 20)) * HOP);
    if (keep > this.x0) { this.x = this.x.slice(keep - this.x0); this.x0 = keep; }
  }

  private judge(end: number): void {
    const { hi, n, g } = this;
    for (let i = this.at; i < end; i++) {
      const k = Math.floor(i / EVERY), f = (i % EVERY) / EVERY;
      while (this.marks.length < k + 2) { const c = Math.min(n - 1, this.marks.length * EVERY); this.marks.push(quantile(hi.subarray(Math.max(0, c - HALF), Math.min(n, this.marks.length * EVERY + HALF + 1)), 0.5)); }
      const rise = hi[i] - Math.fround(this.marks[k] * (1 - f) + this.marks[k + 1] * f);
      if (rise >= this.minRise) {
        let top = true;
        for (let j = Math.max(0, i - g); j <= Math.min(n - 1, i + g) && top; j++) if (hi[j] > hi[i] || (hi[j] === hi[i] && j < i)) top = false;
        if (top) this.found.push({ i, rise, t: startOf(this.x, i * HOP + WIN / 2, this.x0) });
      }
      this.at = i + 1;
    }
  }

  /** The end of the sound: judges the rest and compares every click with the whole recording. Stops for a moment at each `yield`. */
  *finish(): Generator<void, Onset[]> {
    const { hi, p } = this, n = this.n;
    if (n < 30) return [];
    this.judge(n - 1);
    yield;
    const base = pick(hi.slice(0, n), 0.3), baseBand: number[] = [];
    for (let b = 0; b < N_BANDS; b++) { const s = new Float32Array(n); for (let i = 0; i < n; i++) { s[i] = db(p[i * N_BANDS + b]); if (i % 300000 === 0) yield; } yield; baseBand.push(pick(s, 0.3)); }
    return this.found.map(({ i, rise, t }) => {
      const at = (ms: number) => hi[Math.min(n - 1, i + Math.round(ms / 1000 / HOP_S))];
      let sum = 0, m = 0; for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 7); j++) { sum += 10 ** (hi[j] / 10); m++; }
      return {
        t, rise, loud: hi[i] - base,
        bands: baseBand.map((b, k) => db(p[i * N_BANDS + k]) - b),
        decay: [12, 28, 60, 120].map((ms) => hi[i] - at(ms)),
        attack: Math.max(0, (i * HOP + WIN / 2) / SOUND_RATE - t) * 1000,
        crest: hi[i] - db(sum / m),
      };
    });
  }
}

/** Lets the page breathe. */
export const breathe = () => new Promise<void>((r) => setTimeout(r, 0));
/** The rest of the work with a breath at each stop. Null when cancelled. */
export async function finishSlowly(f: OnsetFinder, signal?: AbortSignal): Promise<Onset[] | null> {
  const g = f.finish();
  for (;;) { if (signal?.aborted) return null; const s = g.next(); if (s.done) return s.value; await breathe(); }
}

/** Every short sharp sound. `minRise` low = many candidates; the sorting into hits is done later. */
export function findOnsets(x: Float32Array, o: OnsetOptions = {}): Onset[] {
  const f = new OnsetFinder(x.length, o); f.push(x);
  const g = f.finish(); for (;;) { const s = g.next(); if (s.done) return s.value; }
}
/** The same, letting the page breathe every 10 s of sound (about 25 ms of work on a computer). Null when cancelled. */
export async function findOnsetsSlowly(x: Float32Array, signal?: AbortSignal, o: OnsetOptions = {}): Promise<Onset[] | null> {
  const f = new OnsetFinder(x.length, o), piece = 10 * SOUND_RATE;
  for (let a = 0; a < x.length; a += piece) {
    if (signal?.aborted) return null;
    f.push(x.subarray(a, a + piece));
    await breathe();
  }
  return finishSlowly(f, signal);
}

/** The start of a click to about a millisecond (x[0] is sample `x0`): walk back from its loudest millisecond to where it had not begun yet. */
function startOf(x: Float32Array, centre: number, x0: number): number {
  const MS = SOUND_RATE / 1000;
  const env = (k: number) => { let e = 0; for (let j = k * MS; j < (k + 1) * MS; j++) { const d = (x[j - x0] ?? 0) - 0.9 * (x[j - x0 - 1] ?? 0); e += d * d; } return Math.sqrt(e / MS); };
  const c = Math.round(centre / MS), e: number[] = [];
  for (let k = c - 40; k <= c + 14; k++) e.push(k >= 0 ? env(k) : 0);
  let top = 24; for (let k = 24; k < e.length; k++) if (e[k] > e[top]) top = k;
  const quiet = [...e.slice(0, 20)].sort((a, b) => a - b)[10];
  const limit = Math.max(0.15 * e[top], Math.min(0.5 * e[top], 2 * quiet));
  let k = top; while (k > 0 && e[k - 1] > limit) k--;
  return Math.max(0, ((k + c - 40) * MS) / SOUND_RATE);
}
