'use client';

import { captureVideoFrameAtTime } from '@/lib/stroMotionDraft/captureSource';
import {
  MAX_PLATE_MOTION, addRacketToMask, closestPlate, measurePlateMotion, medianPlate, racketFromCourt, steadyHeight,
  type CourtKeypoint, type Pixels,
} from '@/lib/stroMotionDraft/courtRacket';
import type { AlphaMask } from '@/lib/stroMotionDraft/types';

/** Canvas and video side of courtRacket.ts. Loaded only when the switch is on. */
const SAMPLES = 15;
const PARTS = 3;
const LONG_SIDE = 1280;

interface NormKp { x: number; y: number; score: number }
export interface CourtFrame { mask: AlphaMask; frame: ImageBitmap; keypoints: NormKp[] | null | undefined }

function read(src: ImageBitmap, w: number, h: number): Pixels | null {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return null;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, w, h);
  const a = x.getImageData(0, 0, w, h).data, data = new Uint8ClampedArray(w * h * 3);
  for (let i = 0, o = 0; i < a.length; i += 4) { data[o++] = a[i]; data[o++] = a[i + 1]; data[o++] = a[i + 2]; }
  c.width = c.height = 0;       // give the canvas memory back at once
  return { width: w, height: h, ch: 3, data };
}

/** The empty court of this clip: one plate for all of it and one per third. Null when the camera moves or the clip cannot be read. */
export async function buildCourtPlate(video: HTMLVideoElement): Promise<{ plates: Pixels[] | null; reason: string }> {
  const vw = video.videoWidth, vh = video.videoHeight, len = video.duration;
  if (!(vw > 15 && vh > 15) || !Number.isFinite(len) || len <= 0) return { plates: null, reason: 'no readable clip' };
  const s = Math.min(1, LONG_SIDE / Math.max(vw, vh)), w = Math.round(vw * s), h = Math.round(vh * s), frames: Pixels[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    try {
      const bmp = await captureVideoFrameAtTime(video, (len * (i + 0.5)) / SAMPLES, { w, h });
      try { const p = read(bmp, w, h); if (p) frames.push(p); } finally { bmp.close(); }
    } catch { /* one unreadable moment is fine */ }
  }
  if (frames.length < 9) return { plates: null, reason: `only ${frames.length} pictures readable` };
  const plate = medianPlate(frames);
  if (!plate) return { plates: null, reason: 'pictures differ in size' };
  const motion = measurePlateMotion(frames, plate);
  if (motion > MAX_PLATE_MOTION) return { plates: null, reason: `camera moves (${Math.round(motion * 100)}% of the picture changes)` };
  const plates = [plate], part = frames.length / PARTS;
  for (let i = 0; i < PARTS; i++) { const p = medianPlate(frames.slice(Math.round(i * part), Math.round((i + 1) * part))); if (p) plates.push(p); }
  return { plates, reason: `still camera (${Math.round(motion * 100)}% changes)` };
}

const heightOf = (k: NormKp[] | null | undefined, h: number) => {
  const y = (k ?? []).filter((p) => p.score > 0.3).map((p) => p.y * h);
  return y.length > 4 ? Math.max(...y) - Math.min(...y) : 0;
};

/** One frame: returns the mask with the racket added, or null when nothing was added. */
export function addCourtRacket(f: CourtFrame, plates: Pixels[], batch: CourtFrame[]): AlphaMask | null {
  const k = f.keypoints;
  if (!k || k.length < 17) return null;
  const { width: w, height: h } = plates[0], own = heightOf(k, h);
  if (own < 40) return null;
  const H = steadyHeight(own, batch.map((b) => heightOf(b.keypoints, h)));
  const seen = k.filter((p) => p.score > 0.2), hands = [k[9], k[10]].filter((p) => p && p.score > 0);
  const xs = [...seen.map((p) => p.x * w), ...hands.flatMap((p) => [p.x * w - 0.7 * H, p.x * w + 0.7 * H])];
  const ys = [...seen.map((p) => p.y * h), ...hands.flatMap((p) => [p.y * h - 0.7 * H, p.y * h + 0.7 * H])];
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - 0.1 * H)), y0 = Math.max(0, Math.floor(Math.min(...ys) - 0.1 * H));
  const cw = Math.min(w, Math.ceil(Math.max(...xs) + 0.1 * H)) - x0, chh = Math.min(h, Math.ceil(Math.max(...ys) + 0.1 * H)) - y0;
  if (cw < 32 || chh < 32) return null;

  const c = document.createElement('canvas'); c.width = cw; c.height = chh;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return null;
  const sx = f.frame.width / w, sy = f.frame.height / h;
  x.imageSmoothingQuality = 'high';
  x.drawImage(f.frame, x0 * sx, y0 * sy, cw * sx, chh * sy, 0, 0, cw, chh);
  const img: Pixels = { width: cw, height: chh, ch: 4, data: x.getImageData(0, 0, cw, chh).data };
  const cuts: Pixels[] = plates.map((p) => {
    const data = new Uint8ClampedArray(cw * chh * 3);
    for (let yy = 0; yy < chh; yy++) data.set(p.data.subarray(((y0 + yy) * w + x0) * 3, ((y0 + yy) * w + x0 + cw) * 3), yy * cw * 3);
    return { width: cw, height: chh, ch: 3, data };
  });
  const person = new Uint8Array(cw * chh), m = f.mask, ms = m.width / w;
  for (let yy = 0; yy < chh; yy++) for (let xx = 0; xx < cw; xx++) {
    person[yy * cw + xx] = m.data[Math.min(m.height - 1, Math.floor((y0 + yy + 0.5) * ms)) * m.width + Math.min(m.width - 1, Math.floor((x0 + xx + 0.5) * ms))] >= 128 ? 1 : 0;
  }
  const kps: CourtKeypoint[] = k.map((p) => ({ x: p.x * w - x0, y: p.y * h - y0, score: p.score }));
  const r = racketFromCourt(img, closestPlate(img, cuts, H), person, kps, H);
  c.width = c.height = 0;
  return r ? addRacketToMask(m, r, cw, chh, { x: x0 * ms, y: y0 * ms }, ms) : null;
}
