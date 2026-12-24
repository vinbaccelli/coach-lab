/**
 * Finding the court in the clip that is open (?try=court): the picture on screen first; when that is not enough, the middle value of
 * pictures spread over the clip, where the players are gone (only a still camera gives a sharp one: a moving one ends in "not sure").
 * Reads the clip with its own hidden <video>, so the one on screen does not move.
 */
import { cameraPlace, findCourt, followCourt, medianPicture, type FoundCourt, type Picture } from '@/lib/analytics/calibration/findCourt';
import type { CourtAt, CourtTrack } from '@/lib/analytics/calibration/steadyCourt';
import type { Mat3 } from '@/lib/analytics/calibration/court';
import type { Mark } from '@/lib/analytics/calibration/camera';

const SIZE = 960, PICTURES = 15, SEEK_MS = 2500, TOTAL_MS = 15000;

/** A picture source drawn at most SIZE px large. */
function toPicture(src: CanvasImageSource, w: number, h: number): Picture | null {
  const k = Math.min(1, SIZE / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.imageSmoothingQuality = 'high'; // thin far lines survive the shrinking
  try { g.drawImage(src, 0, 0, c.width, c.height); return g.getImageData(0, 0, c.width, c.height); } catch { return null; }
}

const paint = () => new Promise<void>((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });

/** The marks of a picture as marks of the video. */
export function marksInVideo(found: FoundCourt, pic: { width: number; height: number }, videoW: number, videoH: number): Mark[] {
  return found.marks.map((m) => ({ name: m.name, image: { x: (m.image.x * videoW) / pic.width, y: (m.image.y * videoH) / pic.height } }));
}

/** Pictures of the clip at these places (0..1 of the part from `start` to `end`), read with a hidden <video>. */
async function readPictures(src: string, at: number[], signal: AbortSignal, start = 0, end: number | null = null): Promise<{ pics: Picture[]; w: number; h: number }> {
  const v = document.createElement('video'), t0 = performance.now(), pics: Picture[] = [];
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const event = (name: string) => new Promise<boolean>((res) => {
    const end = (ok: boolean) => { clearTimeout(timer); v.removeEventListener(name, yes); v.removeEventListener('error', no); signal.removeEventListener('abort', no); res(ok); };
    const yes = () => end(true), no = () => end(false), timer = setTimeout(no, SEEK_MS);
    v.addEventListener(name, yes); v.addEventListener('error', no); signal.addEventListener('abort', no);
  });
  try {
    const ready = event('loadeddata'); v.src = src;
    if (!(await ready) || !v.videoWidth || !Number.isFinite(v.duration)) return { pics, w: 0, h: 0 };
    const e = Math.min(v.duration, end ?? v.duration), s = Math.max(0, Math.min(start, e));
    for (const k of at) {
      if (signal.aborted || performance.now() - t0 > TOTAL_MS) break;
      const done = event('seeked'); v.currentTime = s + k * (e - s);
      if (!(await done)) continue;
      const p = toPicture(v, v.videoWidth, v.videoHeight); if (p) pics.push(p);
    }
    return { pics, w: v.videoWidth, h: v.videoHeight };
  } finally { v.removeAttribute('src'); v.load(); }
}

async function clipMedian(src: string, signal: AbortSignal): Promise<Picture | null> {
  const { pics } = await readPictures(src, Array.from({ length: PICTURES }, (_, i) => (i + 0.5) / PICTURES), signal);
  return !signal.aborted && pics.length >= 5 ? medianPicture(pics) : null;
}

/** How far (picture px) a mark may be apart between two pictures of a camera that stands still. */
const STILL_PX = 3;
/** Pure: the court all sure pictures agree on (at least 3 of them), or null. A camera that moves, or one odd picture, gives null. */
export function agreedCourt(found: FoundCourt[]): FoundCourt | null {
  const sure = found.filter((f) => f.sure);
  if (sure.length < 3) return null;
  const best = sure.reduce((a, b) => (b.info.score > a.info.score ? b : a));
  for (const f of sure) {
    let same = 0;
    for (const m of f.marks) {
      // The net's marks can be the posts in one picture and the singles sticks in another.
      if (m.name.startsWith('net_left') || m.name.startsWith('net_right')) continue;
      const o = best.marks.find((q) => q.name === m.name);
      if (!o) continue;
      if (Math.hypot(o.image.x - m.image.x, o.image.y - m.image.y) > STILL_PX) return null;
      same++;
    }
    if (same < 4) return null;
  }
  return best;
}

/** A camera that moves shows the court at least this far apart (picture px, the middle mark) in two sure pictures: cameras that stand still give 0.15 at most. */
const MOVED_PX = 2;
/** Pure: at least three sure pictures, and the court clearly not in one place. */
export function cameraMoved(found: FoundCourt[]): boolean {
  const sure = found.filter((f) => f.sure);
  if (sure.length < 3) return false;
  return sure.some((f) => sure.some((g) => {
    const d = f.marks.flatMap((m) => { const o = m.name.startsWith('net_') ? undefined : g.marks.find((q) => q.name === m.name); return o ? [Math.hypot(o.image.x - m.image.x, o.image.y - m.image.y)] : []; }).sort((a, b) => a - b);
    return d.length >= 4 && d[d.length >> 1] > MOVED_PX;
  }));
}

/** For the start of an analysis: the marks of a clip whose camera stands still, only when they are very sure; `moves`: the camera is held by hand. */
export async function courtOfClip(src: string, section: { start?: number | null; end?: number | null }, signal: AbortSignal): Promise<{ marks: Mark[] | null; moves: boolean }> {
  const { pics, w, h } = await readPictures(src, [0.05, 0.28, 0.5, 0.72, 0.95], signal, section.start ?? 0, section.end ?? null), found: FoundCourt[] = [];
  for (const p of pics) { if (signal.aborted) return { marks: null, moves: false }; found.push(findCourt(p)); await paint(); }
  const c = agreedCourt(found);
  return { marks: c && marksInVideo(c, pics[0], w, h), moves: !c && cameraMoved(found) };
}

/** A phone in the hand turns, but does not zoom or walk far: a court seen from elsewhere (m) or with another lens is a wrong one. */
const WALK_M = 1.5, ZOOM = 0.1;
/** Pure: takes out the courts whose camera does not agree with the others'. */
export function sameCamera(list: Array<{ found: FoundCourt | null; w: number; h: number }>): boolean[] {
  const cams = list.map((l) => l.found && cameraPlace(l.found, l.w, l.h)), known = cams.filter((c): c is NonNullable<typeof c> => !!c);
  const mid = (k: 'f' | 'x' | 'y' | 'z') => known.map((c) => c[k]).sort((a, b) => a - b)[known.length >> 1];
  if (known.length < 3) return cams.map(() => false);
  const m = { f: mid('f'), x: mid('x'), y: mid('y'), z: mid('z') };
  return cams.map((c) => !!c && Math.abs(c.f / m.f - 1) < ZOOM && Math.hypot(c.x - m.x, c.y - m.y, c.z - m.z) < WALK_M);
}

/** Pictures this far apart (s) are enough: between them the court is where the two say (measured: docs/COURT_FINDER_2026-12-24.md). */
const STEP_S = 0.25;

/**
 * The court on pictures all through a clip filmed by hand, and exactly on the moments in `moments` (bounces, hits). It follows the lines from
 * picture to picture and looks anew where it lost them. Stops at `signal` or after `maxMs`: later moments then have no court, so no place.
 */
export async function followCourtInClip(src: string, from: number, to: number, moments: number[], maxMs: number, signal: AbortSignal, onProgress: (frac: number) => void): Promise<CourtTrack | null> {
  const ts = moments.filter((t) => t >= from && t <= to), v = document.createElement('video'), t0 = performance.now();
  for (let t = from; t <= to; t += STEP_S) ts.push(t);
  ts.sort((a, b) => a - b);
  const times = ts.filter((t, i) => i === 0 || t - ts[i - 1] > 0.001), list: Array<{ t: number; found: FoundCourt | null; w: number; h: number }> = [];
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const event = (name: string) => new Promise<boolean>((res) => {
    const end = (ok: boolean) => { clearTimeout(timer); v.removeEventListener(name, yes); v.removeEventListener('error', no); signal.removeEventListener('abort', no); res(ok); };
    const yes = () => end(true), no = () => end(false), timer = setTimeout(no, SEEK_MS);
    v.addEventListener(name, yes); v.addEventListener('error', no); signal.addEventListener('abort', no);
  });
  try {
    const ready = event('loadeddata'); v.src = src;
    if (!(await ready) || !v.videoWidth) return null;
    let last: FoundCourt | null = null, lastT = -9;
    for (const t of times) {
      if (signal.aborted) return null;
      if (performance.now() - t0 > maxMs) break;
      const done = event('seeked'); v.currentTime = Math.min(t, v.duration || t);
      const pic: Picture | null = (await done) ? toPicture(v, v.videoWidth, v.videoHeight) : null;
      let found: FoundCourt | null = null;
      if (pic) {
        if (last && t - lastT < 1) found = followCourt(pic, last);
        if (!found) { const n = findCourt(pic); found = n.sure ? n : null; }
        if (found) { last = found; lastT = t; }
      }
      list.push({ t, found, w: pic?.width ?? 1, h: pic?.height ?? 1 });
      onProgress((t - from) / Math.max(0.1, to - from));
    }
    const ok = sameCamera(list);
    const at: CourtAt[] = list.map((l, i) => { const H = ok[i] ? l.found?.toImage : null, k = v.videoWidth / l.w; return { t: l.t, H: H ? ([...H.slice(0, 6).map((x) => x * k), ...H.slice(6)] as Mat3) : null, bend: l.found?.bend ?? 0 }; });
    return at.some((c) => c.H) ? { w: v.videoWidth, h: v.videoHeight, at } : null;
  } finally { v.removeAttribute('src'); v.load(); }
}

/** A guess that is not sure is only shown when it has a net: without one it is mostly wrong, and moving 15 wrong dots is slower than placing them. */
export const worthShowing = (f: FoundCourt): boolean => f.sure || (f.info.tape > 0.7 && f.info.support > 0.45);

/** The court of the picture on screen (video pixels). `src`: the clip, for the second try. Null when stopped or nothing could be read. */
export async function findCourtInClip(frame: { canvas: HTMLCanvasElement; nativeW: number; nativeH: number }, src: string | null, signal: AbortSignal): Promise<{ marks: Mark[]; sure: boolean } | null> {
  await paint(); // let "Looking for the court" show first
  const pic = toPicture(frame.canvas, frame.canvas.width, frame.canvas.height);
  if (!pic || signal.aborted) return null;
  const one = findCourt(pic);
  if (one.sure || !src) return { marks: worthShowing(one) ? marksInVideo(one, pic, frame.nativeW, frame.nativeH) : [], sure: one.sure };
  const mid = await clipMedian(src, signal);
  if (signal.aborted) return null;
  const all = mid && findCourt(mid);
  if (mid && all?.sure) return { marks: marksInVideo(all, mid, frame.nativeW, frame.nativeH), sure: true };
  return { marks: worthShowing(one) ? marksInVideo(one, pic, frame.nativeW, frame.nativeH) : [], sure: false };
}

/** The marks the app placed by itself at the start of an analysis, and the clip they belong to. A coach's own marks stay for the next clip; these do not. */
let placed: { marks: Mark[]; src: string } | null = null;
export function rememberPlaced(marks: Mark[], src: string): void { placed = { marks, src }; }
/** These marks are the app's own (untouched since). */
export const isPlaced = (marks: Mark[]): boolean => placed?.marks === marks;
/** They are the app's own, of another clip: to be taken away. */
export const isStale = (marks: Mark[], src: string | null): boolean => !!placed && placed.marks === marks && placed.src !== src;
