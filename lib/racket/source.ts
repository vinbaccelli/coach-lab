/**
 * The racket detector behind "Auto swing path" (lib/swingPath/source.ts): our own model (ml/racket) through a section of the video.
 *
 *   1. the player: AI Track's skeleton when it covers the section, else the app's skeleton model every 1/15 s
 *   2. every picture: the wide net around the player, then the zoom net around up to three places
 *   3. one racket through all pictures (lib/racket/join.ts), each point with its certainty; nothing where none was found or the wide net does not see one
 */
import type * as TF from '@tensorflow/tfjs-core';
import type { RacketHeadSource, RacketHeadTrack, RacketHeadVideo } from '@/lib/swingPath/source';
import { hidden, joinRacket, outOfSight, pictureCandidates, places, VIEW, windowAt, ZOOM, type Cand, type V2 } from '@/lib/racket/join';
import { RACKET_MODEL_URL, RacketNet, readRacketModel, type RacketModel } from '@/lib/racket/net';
import { fitsLock, playerOf, playerTrack, type Joint, type PlayerAt } from '@/lib/racket/player';
import { aborted, PictureReader } from '@/lib/racket/reader';
import { modelWorkersOn } from '@/lib/modelWorkers/client';

/** Points less certain than this are never shown (ml/racket/README.md). */
export const RACKET_MIN = 0.45;
/** The five pictures the model compares, in steps of about 1/60 s. */
const FIVE = [-3, -1, 0, 1, 3];
/** The player is cut out this large (player heights, pixels) before the windows are taken from it. */
const CUT = 3, CUT_PX = 448;
/** Slower than this per picture on the graphics chip (or a drawn-in-software one): try the processor. */
const SLOW_MS = 300;

/** Slower than this per picture (ms), the coach is told before it starts and may choose every second picture. */
export const SLOW_PICTURE_MS = 500;
/** Per picture: one wide window and, on our clips, about this many zoom windows; reading the picture comes on top (ms). */
const ZOOMS = 1.1, READ_MS = 60, PLAYER_MS = 6000;

/** How long a section takes. Pure. */
export function racketTime(length: number, step: number, lookMs: number): { seconds: number; everySecond: number; slow: boolean } {
  const stride = Math.max(1, Math.round(1 / 60 / step)), n = length / (step * stride) + 6, net = (lookMs / 2) * (1 + ZOOMS), read = READ_MS * n + PLAYER_MS;
  return { seconds: (n * net + read) / 1000, everySecond: ((n / 2) * net + read) / 1000, slow: net + READ_MS > SLOW_PICTURE_MS };
}

let model: Promise<RacketModel> | null = null;
function loadModel(): Promise<RacketModel> {
  return (model ??= fetch(RACKET_MODEL_URL).then(async (r) => { if (!r.ok) throw new Error(`racket model: ${r.status}`); return readRacketModel(await r.arrayBuffer()); })
    .catch((e) => { model = null; throw e; }));
}

/** What the last run cost: for the measuring script and the console. */
export interface RacketRunStats { backend: string; pictures: number; step: number; stride: number; poseMs: number; readMs: number; netMs: number; tailMs: number; totalMs: number; peakTensorMB: number; every: number; places: number; tensors: [first: number, last: number]; player: 'AI Track' | 'own' }
export let lastRacketRun: RacketRunStats | null = null;

/** The backend that won on this device: measured once per visit. */
let chosen: string | null = null;
/** One look with each network on it (ms). */
let chosenMs = 0;
/** The last video's time between pictures. */
let stepOf: { src: string; step: number } | null = null;

class Nets {
  private constructor(readonly tf: typeof TF, readonly wide: RacketNet, readonly zoom: RacketNet, readonly ratio: number[]) {}
  private static make(tf: typeof TF, m: RacketModel) { return new Nets(tf, new RacketNet(tf, m.nets.wide), new RacketNet(tf, m.nets.zoom), m.ratio); }

  /** The faster of the graphics chip and the processor on this device. Null: neither works. */
  static async create(signal: AbortSignal): Promise<Nets | null> {
    const [tf, m] = await Promise.all([import('@tensorflow/tfjs-core'), loadModel()]);
    let gl: { n: Nets; ms: number } | null = null;
    const time = async (name: string) => {
      if (tf.getBackend() !== name && !(await tf.setBackend(name))) throw new Error(name);
      await tf.ready();
      const n = Nets.make(tf, m), img = tf.zeros([1, CUT_PX, CUT_PX, 3]) as TF.Tensor4D, five = FIVE.map(() => ({ img, g: 1, ox: 0, oy: 0 })), w = windowAt(224, 224, 300);
      let ms = 0;
      try { for (let i = 0; i < (chosen ? 1 : 2); i++) { if (signal.aborted) throw aborted(); const t0 = performance.now(); await n.wide.look(five, [w]); await n.zoom.look(five, [w]); ms = performance.now() - t0; } } catch (e) { n.dispose(); throw e; } finally { img.dispose(); }
      return { n, ms };
    };
    if (chosen !== 'wasm') try { await import('@tensorflow/tfjs-backend-webgl'); gl = await time('webgl'); if (chosen || gl.ms <= SLOW_MS) { if (!chosen) chosenMs = gl.ms; chosen = 'webgl'; return gl.n; } } catch (e) { if (signal.aborted) throw e; }
    try {
      const wasm = await import('@tensorflow/tfjs-backend-wasm');
      tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false); // its helper threads are broken by the production build's minifier ("a is not defined"): it would never start
      wasm.setWasmPaths(`${window.location.origin}/tfjs-wasm/`);
      const cpu = await time('wasm');
      if (chosen) return cpu.n;
      if (!gl || cpu.ms < gl.ms) { chosenMs = cpu.ms; gl?.n.dispose(); chosen = 'wasm'; return cpu.n; }
      cpu.n.dispose(); await tf.setBackend('webgl');
    } catch (e) { if (signal.aborted) throw e; if (gl) await tf.setBackend('webgl'); }
    if (gl) { chosen = 'webgl'; chosenMs = gl.ms; }
    return gl?.n ?? null;
  }
  dispose(): void { this.wide.dispose(); this.zoom.dispose(); }
}

/** The player's place at each moment: AI Track's skeleton where it has one, else a look of the app's skeleton model. */
async function findPlayer(reader: PictureReader, range: { start: number; end: number }, known: RacketHeadVideo['poseAt'], signal: AbortSignal, onProgress: (f: number) => void) {
  const n = Math.max(3, Math.ceil((range.end - range.start) * 15) + 1), times = Array.from({ length: n }, (_, i) => range.start + ((range.end - range.start) * i) / (n - 1));
  const given = known ? times.map((t) => playerOf(t, known(t))) : [];
  if (given.length && given.filter(Boolean).length >= 0.9 * n) return { track: playerTrack(given), from: 'AI Track' as const };
  const mp = await import('@/lib/mediapipePose'), params = mp.TRACK_QUALITY.fast, tracker = mp.newCropTracker(), found: Array<PlayerAt | null> = [];
  let finder: InstanceType<typeof import('@/lib/rtmpose/engine').PersonFinder> | null = null, looks = 0;
  try {
    for (let i = 0; i < n; i++) {
      const t = await reader.seek(times[i]), look = async () => (await mp.detectPosePreciseTracked(reader.video, params, tracker).catch(() => null)) as Joint[] | null;
      let pose = await look();
      // A small player is often not found in the whole picture (KNOWN_ISSUES 108), but is once the skeleton model looks around them:
      // the live skeleton's person finder says where.
      if (!pose && !tracker.box && looks++ < 4 && !signal.aborted) {
        try {
          if (!finder) { const { PersonFinder } = await import('@/lib/rtmpose/engine'); finder = new PersonFinder(); await finder.init(); }
          const b = await finder.find(reader.video, null, true);
          if (b) { tracker.box = { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }; pose = await look(); }
        } catch (e) { console.warn('[racket] person finder', e); looks = 99; }
      }
      found.push(playerOf(t, pose));
      if (signal.aborted) throw aborted();
      onProgress((i + 1) / n);
    }
  } finally { finder?.dispose(); if (modelWorkersOn()) await mp.releaseTrackModels(); } // phones: before the racket nets are loaded
  return { track: playerTrack(found), from: 'own' as const };
}

export function racketSource(video: RacketHeadVideo): RacketHeadSource {
  return {
    async prepare(range, signal) {
      const reader = new PictureReader(video.src, signal), tf = await import('@tensorflow/tfjs-core'), before = tf.getBackend();
      try {
        if (stepOf?.src !== video.src) { await reader.open(range.start); stepOf = { src: video.src, step: reader.step }; }
        if (!chosen) (await Nets.create(signal))?.dispose();
        return racketTime(range.end - range.start, stepOf!.step, chosenMs);
      } finally { reader.close(); if (before && tf.getBackend() !== before) await tf.setBackend(before).catch(() => false); }
    },
    async track(range, signal, onProgress, every = 1) {
      const t0 = performance.now(), reader = new PictureReader(video.src, signal);
      let nets: Nets | null = null, before: string | undefined;
      const tfOf = await import('@tensorflow/tfjs-core');
      type Pic = { t: number; img: TF.Tensor4D; g: number; ox: number; oy: number };
      let ring: Pic[] = [];
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = CUT_PX;
      try {
        await reader.open(range.start);
        // Pictures closer together than 1/60 s (slow-motion files): the model was made at that pace.
        const stride = Math.max(1, Math.round(1 / 60 / reader.step)), unit = reader.step * stride, pad = 3 * unit;
        const wide = { start: Math.max(0, range.start - pad), end: Math.min(reader.video.duration, range.end + pad) };
        const { track: player, from } = await findPlayer(reader, wide, video.poseAt, signal, (f) => onProgress(0.15 * f));
        const poseMs = performance.now() - t0;
        if (!player) return [];
        // The coach locked somebody and AI Track has no skeleton of them here: never another player's racket.
        if (from === 'own' && !fitsLock(player.h, video.lockedBox?.())) throw Object.assign(new Error('not the locked player'), { name: 'LockedPlayerError' });
        before = tfOf.getBackend();
        nets = await Nets.create(signal);
        if (!nets) throw new Error('no way to run the racket model on this device');
        const { tf, ratio } = nets, h = player.h, found: Array<{ t: number; cs: Cand[]; sight: number | null }> = [];
        const ctx = canvas.getContext('2d', { willReadFrequently: nets.tf.getBackend() !== 'webgl' })!;
        ctx.imageSmoothingQuality = 'high';
        let readMs = 0, netMs = 0, tailMs = 0, peak = 0, seen = 0, looked = 0, zooms = 0, firstTensors = 0, mark = performance.now();
        // How many pictures away the model's neighbours are: 3 pictures at 60 a second; a 30 a second video has only every other one.
        const off = unit > 1 / 45 ? FIVE.map((d) => Math.sign(d) * Math.min(Math.abs(d), 2)) : FIVE;
        const reach = Math.max(...off);
        const lookAt = async (i: number) => {
          // Every second picture: the ones between still help as neighbours, and get their racket from the joining over time.
          if (seen++ % every) { found.push({ t: ring[i].t, cs: [], sight: null }); return; }
          const p = ring[i], five = off.map((d) => ring[Math.min(ring.length - 1, Math.max(0, i + d))]), c = player.at(p.t), mid: V2 = [c.x, c.y];
          const a = performance.now(), win = windowAt(c.x, c.y, VIEW * h), [maps] = await nets!.wide.look(five, [win]);
          const b = performance.now(), wins = places(maps, win, h, mid, ratio).map((q) => windowAt(q[0], q[1], ZOOM * h));
          const d = performance.now(), z = await nets!.zoom.look(five, wins), e = performance.now();
          found.push({ t: p.t, cs: pictureCandidates(z.map((m, k) => ({ maps: m, win: wins[k] })), { maps, win }, mid, h, ratio), sight: outOfSight(maps) });
          netMs += b - a + e - d; tailMs += d - b + performance.now() - e;
          peak = Math.max(peak, tf.memory().numBytes); looked++; zooms += wins.length;
          if (looked === 8) firstTensors = tf.memory().numTensors;
          onProgress(0.15 + 0.85 * Math.min(1, Math.max(0, (p.t - wide.start) / (wide.end - wide.start))));
          if (signal.aborted) throw aborted();
        };
        const inside = (t: number) => t >= wide.start - 1e-4 && t <= wide.end + 1e-4;
        let done = -Infinity; // the time of the last picture looked at
        await reader.each(wide.start - pad, wide.end + pad, stride, async (t) => {
          const side = CUT * h, c = player.at(t), g = CUT_PX / side, x0 = c.x - side / 2, y0 = c.y - side / 2;
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, CUT_PX, CUT_PX);
          ctx.drawImage(reader.video, x0, y0, side, side, 0, 0, CUT_PX, CUT_PX);
          // The model was trained on blue-green-red pictures: with red first the belief on IMG_6705 drops from 0.77 to 0.70.
          // The cut's pixel centres: cut = g * (p + 0.5 - x0) - 0.5
          ring.push({ t, img: tf.tidy(() => tf.expandDims(tf.reverse(tf.browser.fromPixels(canvas), 2), 0) as TF.Tensor4D), g, ox: g * (0.5 - x0) - 0.5, oy: g * (0.5 - y0) - 0.5 });
          readMs += performance.now() - mark;
          const i = ring.length - 1 - reach;
          if (i >= 0 && inside(ring[i].t)) { done = ring[i].t; await lookAt(i); }
          while (ring.length > 2 * reach + 1) ring.shift()!.img.dispose();
          mark = performance.now();
        });
        for (let i = 0; i < ring.length; i++) if (ring[i].t > done && inside(ring[i].t)) await lookAt(i); // the video ends inside the section
        const lastTensors = tf.memory().numTensors;
        const joined = joinRacket(found.map((f) => f.cs), h, found.map((f) => f.t * 60), ratio, true), away = hidden(found.map((f) => f.sight));
        const out: RacketHeadTrack = found.map((f, i) => {
          const r = away[i] ? null : joined[i], c = player.at(f.t), foot = { x: c.x, y: c.y + 0.48 * h };
          return r ? { t: f.t, x: r[3].x, y: r[3].y, score: r[3].c, handle: { x: r[0].x, y: r[0].y, score: r[0].c }, foot } : { t: f.t, x: 0, y: 0, score: 0, foot };
        }).filter((p) => p.t >= range.start - 1e-3 && p.t <= range.end + 1e-3);
        lastRacketRun = { backend: tf.getBackend(), pictures: found.length, step: reader.step, stride, poseMs, readMs, netMs, tailMs, totalMs: performance.now() - t0, peakTensorMB: peak / 1e6, every, places: zooms / looked, tensors: [firstTensors, lastTensors], player: from };
        console.log('[racket]', JSON.stringify(lastRacketRun));
        return out;
      } finally {
        ring.forEach((p) => p.img.dispose()); ring = [];
        nets?.dispose();
        if (before && nets && nets.tf.getBackend() !== before) await nets.tf.setBackend(before).catch(() => false);
        reader.close(); canvas.width = canvas.height = 0;
      }
    },
  };
}
