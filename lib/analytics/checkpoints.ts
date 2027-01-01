/**
 * AI Analytics: every step's results are on the device as they are made, so a page the phone closes carries on where it stopped
 * (docs/IPHONE_MEMORY.md). IndexedDB only, nothing leaves the device, and nothing here ever throws: without storage the analysis
 * simply runs as if it had never been closed.
 *
 *   jobs   one record per video + section + speed: the player that was confirmed, and which steps are finished
 *   parts  the results in small pieces (a crash loses at most the last few seconds), under [job, step, number]
 *   files  the video itself with the drawings and the settings, so it opens again without picking it (phones may hand out another copy)
 *
 * The skeleton step stores what the MODEL answered for each picture, not the finished skeleton. Carrying on runs the same pass again
 * with the stored answers in place of the model, so following the player and smoothing give what an unbroken run would have given.
 */
import type { LockTarget } from '@/lib/aiTrackLock';
import type { BallFrame } from '@/lib/analytics/ball/track';
import type { AiOverlayOptions } from '@/lib/analytics/overlay';
import type { ManualBall } from '@/lib/analytics/manualBall';
import type { Mark } from '@/lib/analytics/calibration/camera';
import { skeletonFits, type SavedPose, type SavedSkeleton } from '@/lib/analytics/lastResult';
import type { PoseSample } from '@/lib/analytics/shots';
import type { Landmark } from '@/lib/modelWorkers/landmarks';
import { packLandmarks, unpackLandmarks } from '@/lib/modelWorkers/landmarks';

/** Changing how a step works makes its stored pieces useless: raise this, and older ones are ignored. */
const VERSION = 1;
const DB = 'anglemotion-checkpoints';
const KEEP_JOBS = 4;

export interface JobSpec { fp: string; start: number; end: number; quality: string; tap: { x: number; y: number } | null }
export interface Job {
  key: string; fp: string; savedAt: number;
  /** The player question was answered (null = "continue without"); missing = not asked yet. */
  lock?: LockTarget | null;
  /** AI Track read a frozen picture here (KNOWN_ISSUES 116): the skeleton is read from the playing video. */
  frozen?: boolean;
  /** Finished steps. */
  skeleton?: true; playback?: true; ball?: true;
  court?: { marks: Mark[] | null; moves: boolean };
}

/** Pure: one name per video, section, speed and chosen player. Any other choice is another job. */
export function jobKey(s: JobSpec): string {
  return [`v${VERSION}`, s.fp, s.start.toFixed(2), s.end.toFixed(2), s.quality, s.tap ? `${Math.round(s.tap.x)},${Math.round(s.tap.y)}` : '-'].join('|');
}

// ── storage ─────────────────────────────────────────────────────────────────
let opened: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  return (opened ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const q = indexedDB.open(DB, 1);
      q.onupgradeneeded = () => { for (const s of ['jobs', 'parts', 'files']) if (!q.result.objectStoreNames.contains(s)) q.result.createObjectStore(s); };
      q.onsuccess = () => { q.result.onclose = q.result.onversionchange = () => { opened = null; }; resolve(q.result); };
      q.onerror = q.onblocked = () => { opened = null; resolve(null); };
    } catch { resolve(null); }
  }));
}

type Store = 'jobs' | 'parts' | 'files';
/** `act` runs inside one transaction; null when anything failed (full, blocked, private window). */
async function run<T>(stores: Store[], mode: IDBTransactionMode, act: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const tx = d.transaction(stores, mode), q = act(tx);
      tx.oncomplete = () => resolve(q ? q.result ?? null : null);
      tx.onabort = tx.onerror = () => resolve(null);
    } catch { opened = null; resolve(null); }
  });
}
const partsOf = (key: string, step?: string) => step === undefined
  ? IDBKeyRange.bound([key], [key, []]) : IDBKeyRange.bound([key, step, 0], [key, step, Infinity]);

// ── jobs ────────────────────────────────────────────────────────────────────
export const loadJob = (key: string): Promise<Job | null> => run<Job>(['jobs'], 'readonly', (tx) => tx.objectStore('jobs').get(key) as IDBRequest<Job>);
export async function noteJob(spec: JobSpec, patch: Partial<Omit<Job, 'key' | 'fp' | 'savedAt'>>): Promise<void> {
  const key = jobKey(spec);
  await run(['jobs'], 'readwrite', (tx) => {
    const s = tx.objectStore('jobs'), q = s.get(key);
    q.onsuccess = () => { s.put({ ...(q.result as Job | undefined), ...patch, key, fp: spec.fp, savedAt: Date.now() }, key); };
  });
  await dropOldJobs();
}
/** Forget a job and its pieces: its analysis is finished and saved whole (lastResult.ts), or the coach starts afresh. */
export async function forgetJob(key: string): Promise<void> {
  await run(['jobs', 'parts'], 'readwrite', (tx) => { tx.objectStore('jobs').delete(key); tx.objectStore('parts').delete(partsOf(key)); });
}
/** Is there an analysis of this video that was not finished? */
export async function unfinishedJob(fp: string): Promise<Job | null> {
  const all = await run<Job[]>(['jobs'], 'readonly', (tx) => tx.objectStore('jobs').getAll() as IDBRequest<Job[]>);
  return (all ?? []).filter((j) => j.fp === fp).sort((a, b) => b.savedAt - a.savedAt)[0] ?? null;
}
async function dropOldJobs(): Promise<void> {
  const all = await run<Job[]>(['jobs'], 'readonly', (tx) => tx.objectStore('jobs').getAll() as IDBRequest<Job[]>);
  for (const j of [...(all ?? [])].sort((a, b) => b.savedAt - a.savedAt).slice(KEEP_JOBS)) await forgetJob(j.key);
}

// ── pieces ──────────────────────────────────────────────────────────────────
async function loadParts<T>(key: string, step: string): Promise<T[]> {
  return (await run<T[]>(['parts'], 'readonly', (tx) => tx.objectStore('parts').getAll(partsOf(key, step)) as IDBRequest<T[]>)) ?? [];
}
const savePart = (key: string, step: string, n: number, part: unknown) => run(['parts'], 'readwrite', (tx) => { tx.objectStore('parts').put(part, [key, step, n]); });

// ── step 1: what the skeleton model answered ────────────────────────────────
interface AnswerPart { names: string[]; people: Uint8Array; numbers: Float32Array }
/** Pure: many answers as one compact piece, and back. */
export function packAnswers(list: ReadonlyArray<[string, Landmark[][]]>): AnswerPart {
  const packed = list.map(([, a]) => packLandmarks(a)), numbers = new Float32Array(packed.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of packed) { numbers.set(p, at); at += p.length; }
  return { names: list.map(([k]) => k), people: Uint8Array.from(list, ([, a]) => a.length), numbers };
}
export function unpackAnswers(p: AnswerPart): Array<[string, Landmark[][]]> {
  let at = 0;
  return p.names.map((k, i) => { const n = p.people[i] * 99, a = unpackLandmarks(p.numbers.subarray(at, at + n)); at += n; return [k, a]; });
}

/** Answers per piece: at 0.1x about 3 seconds of work on a phone. */
const ANSWERS_PER_PART = 24;
/** The model's answers for one job: looked up before the model is asked, kept as they come. */
export class AnswerBook {
  private readonly known = new Map<string, Landmark[][]>();
  private fresh: Array<[string, Landmark[][]]> = [];
  private n = 0;
  private writing: Promise<unknown> = Promise.resolve();
  /** Answers found on the device when this book was opened. */
  before = 0;
  private constructor(private readonly key: string) {}
  static async open(key: string): Promise<AnswerBook> {
    const b = new AnswerBook(key), parts = await loadParts<AnswerPart>(key, 'answers');
    for (const p of parts) for (const [k, a] of unpackAnswers(p)) b.known.set(k, a);
    b.n = parts.length; b.before = b.known.size;
    return b;
  }
  get(name: string): Landmark[][] | undefined { return this.known.get(name); }
  put(name: string, answer: Landmark[][]): void {
    this.fresh.push([name, answer]);
    if (this.fresh.length >= ANSWERS_PER_PART) void this.flush();
  }
  /** One piece after the other: numbers never clash and the phone writes one thing at a time. */
  flush(): Promise<unknown> {
    if (this.fresh.length) { const part = packAnswers(this.fresh), n = this.n++; this.fresh = []; this.writing = this.writing.then(() => savePart(this.key, 'answers', n, part)); }
    return this.writing;
  }
}

/** The finished skeleton: the ball step reads it without any model. The raw answers are not needed any more. */
export async function saveFinishedSkeleton(spec: JobSpec, poses: SavedPose[]): Promise<void> {
  const key = jobKey(spec);
  const whole: SavedSkeleton = { fp: spec.fp, start: spec.start, end: spec.end, quality: spec.quality, poses, savedAt: Date.now() };
  await savePart(key, 'skeleton', 0, whole);
  await noteJob(spec, { skeleton: true });
  await run(['parts'], 'readwrite', (tx) => { tx.objectStore('parts').delete(partsOf(key, 'answers')); });
}
export async function loadFinishedSkeleton(spec: JobSpec): Promise<SavedPose[] | null> {
  const [s] = await loadParts<unknown>(jobKey(spec), 'skeleton');
  return skeletonFits(s, spec.fp, spec.start, spec.end, spec.quality) ? s.poses : null;
}

// ── steps read from the playing video: the ball, and the skeleton when AI Track's picture was frozen ─
export interface PlayedPart<T> { list: T[]; cuts: number[] }
/** Pure: the pieces joined, in time order, each moment once. */
export function joinPlayed<T extends { t: number }>(parts: ReadonlyArray<PlayedPart<T>>): PlayedPart<T> {
  const list: T[] = [];
  for (const p of parts) for (const q of p.list) if (!list.length || q.t > list[list.length - 1].t) list.push(q);
  return { list, cuts: parts.length ? parts[parts.length - 1].cuts : [] };
}
/** Pure: what was saved, then what a resumed reading found after it (its warm-up is dropped). */
export function carryOn<T extends { t: number }>(saved: readonly T[], again: readonly T[]): T[] {
  const last = saved.length ? saved[saved.length - 1].t : -Infinity;
  return [...saved, ...again.filter((q) => q.t > last + 1e-4)];
}
export class PlayedBook<T extends { t: number }> {
  private n = 0;
  private writing: Promise<unknown> = Promise.resolve();
  private constructor(private readonly key: string, private readonly step: 'ball' | 'playback', readonly saved: PlayedPart<T>) {}
  static async open<T extends { t: number }>(key: string, step: 'ball' | 'playback'): Promise<PlayedBook<T>> {
    const parts = await loadParts<PlayedPart<T>>(key, step), b = new PlayedBook<T>(key, step, joinPlayed(parts));
    b.n = parts.length;
    return b;
  }
  add(list: T[], cuts: number[]): Promise<unknown> {
    if (!list.length) return this.writing;
    const n = this.n++, part: PlayedPart<T> = { list, cuts: [...cuts] };
    return (this.writing = this.writing.then(() => savePart(this.key, this.step, n, part)));
  }
}
export type BallBook = PlayedBook<BallFrame>;
export type PlaybackBook = PlayedBook<PoseSample>;

// ── the video, the drawings and the settings ────────────────────────────────
/** What the page looked like: put back as it was when the coach says "Carry on". */
export interface SavedPage { strokes: string; angles: string; section: { start: number; end: number } | null }
/** AI Analytics' own choices and the coach's marks and clicks. */
export interface SavedSettings { speed: string; tap: { x: number; y: number } | null; options: AiOverlayOptions; court: { marks: Mark[]; slowFactor: number }; manual: ManualBall }
export interface OpenWork { fp: string; name: string; file: Blob; page: SavedPage; settings: SavedSettings; savedAt: number; /** The file the coach picked, when this is a smaller copy of it. */ source?: string }
/** Pure: is there something to offer when the page opens with no video? A finished analysis counts, however the page ended. */
export const worthOffering = (unfinished: boolean, finished: boolean, closedByPhone: boolean): boolean => unfinished || finished || closedByPhone;
/** Pure: the kept record with the page as it is now. The speed and the tapped player stay those of the analysis. */
export function withPage<R extends { settings: SavedSettings; page: SavedPage }>(rec: R, page: SavedPage, now: Pick<SavedSettings, 'options' | 'court' | 'manual'>): R {
  return { ...rec, page, settings: { ...rec.settings, ...now } };
}
// A phone opens a smaller copy of a large video; this remembers which picked file each copy came from.
const sources = new WeakMap<Blob, string>();
export const noteSource = (copy: Blob, source: string): void => { sources.set(copy, source); };
/** The kept video whose drawings this page may overwrite: only after it was analysed or carried on here, never one just opened. */
let owned: string | null = null;
export const ownedWork = (): string | null => owned;
export const ownKeptWork = (fp: string | null): void => { owned = fp; };
/** The page changed (a drawing, a ball click): keep it with the video. The video itself is not touched. */
export async function updateKeptPage(fp: string, page: SavedPage, now: Pick<SavedSettings, 'options' | 'court' | 'manual'>): Promise<void> {
  if (fp !== owned) return;
  await run(['files'], 'readwrite', (tx) => {
    const s = tx.objectStore('files'), q = s.get('open');
    q.onsuccess = () => { const rec = q.result as Omit<OpenWork, 'file'> | undefined; if (rec?.fp === fp) s.put({ ...withPage(rec, page, now), savedAt: Date.now() }, 'open'); };
  });
}
/** The coach picked the same original again: its kept copy, when there is work for it (a new smaller copy would not be recognised). */
export async function keptCopyOf(source: string, hasFinished: (fp: string) => Promise<boolean>): Promise<File | null> {
  const w = await loadVideo();
  if (!w || w.source !== source || (!(await unfinishedJob(w.fp)) && !(await hasFinished(w.fp)))) return null;
  return new File([w.file], w.name, { type: w.file.type });
}
/** Larger videos are not copied to the device's storage (the coach picks them again). */
export const KEEP_FILE_MAX = 700 * 1024 * 1024;
/** One video at a time. Resolves false when it could not be kept (too large, storage full). */
export async function keepVideo(w: Omit<OpenWork, 'savedAt'>): Promise<boolean> {
  if (w.file.size > KEEP_FILE_MAX) return false;
  const old = await loadVideo();
  // The same video is not written again, only what changed around it.
  await run(['files'], 'readwrite', (tx) => {
    const s = tx.objectStore('files');
    if (old?.fp !== w.fp) s.put(w.file, 'video');
    s.put({ fp: w.fp, name: w.name, page: w.page, settings: w.settings, source: sources.get(w.file) ?? (old?.fp === w.fp ? old.source : undefined), savedAt: Date.now() }, 'open');
  });
  const kept = (await loadVideo())?.fp === w.fp;
  if (kept) owned = w.fp;
  return kept;
}
export async function loadVideo(): Promise<OpenWork | null> {
  const w = await run<Omit<OpenWork, 'file'>>(['files'], 'readonly', (tx) => tx.objectStore('files').get('open') as IDBRequest<Omit<OpenWork, 'file'>>);
  const file = w && await run<Blob>(['files'], 'readonly', (tx) => tx.objectStore('files').get('video') as IDBRequest<Blob>);
  return w && file ? { ...w, file } : null;
}
export const forgetVideo = (): Promise<unknown> => { owned = null; return run(['files'], 'readwrite', (tx) => { tx.objectStore('files').clear(); }); };
