import type { Point2D } from './types';

/**
 * The ruler's own space (docs/KNOWN_ISSUES.md 172): a point as a part of the PICTURE, in thousandths of its width.
 * Calibration, measurements and saved lines are kept in it, so zooming, panning, resizing the window or turning the phone
 * between the calibration and a measurement changes nothing. (They were kept in screen pixels: a racket calibrated at 100%
 * measured twice its length at 200%.)
 */
export type PictureBox = { x: number; y: number; w: number };
export const UNITS_PER_WIDTH = 1000;
/** Without a picture on screen yet, screen px are used as they are. */
export const toPicture = (p: Point2D, b: PictureBox | null): Point2D => (b && b.w > 0 ? { x: ((p.x - b.x) / b.w) * UNITS_PER_WIDTH, y: ((p.y - b.y) / b.w) * UNITS_PER_WIDTH } : p);
export const fromPicture = (p: Point2D, b: PictureBox | null): Point2D => (b && b.w > 0 ? { x: b.x + (p.x / UNITS_PER_WIDTH) * b.w, y: b.y + (p.y / UNITS_PER_WIDTH) * b.w } : p);
/** Screen px per ruler unit now: for the limits that are about what a finger can point at, and for showing the scale. */
export const pxPerUnit = (b: PictureBox | null) => (b && b.w > 0 ? b.w / UNITS_PER_WIDTH : 1);

/** Where the picture is on the screen: fitted into w by h, then zoomed about the middle and moved. */
export function pictureBox(v: { zoom: number; panX: number; panY: number; w: number; h: number }, videoW: number, videoH: number): PictureBox | null {
  if (!(v.w > 0 && v.h > 0 && videoW > 0 && videoH > 0 && v.zoom > 0)) return null;
  const s = Math.min(v.w / videoW, v.h / videoH), cw = videoW * s, ch = videoH * s;
  return { x: v.w / 2 + v.panX - (cw / 2) * v.zoom, y: v.h / 2 + v.panY - (ch / 2) * v.zoom, w: cw * v.zoom };
}
