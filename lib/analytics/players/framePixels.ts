/**
 * AI Analytics, both players: the pixels of ONE PIECE of a video picture, without a canvas. Measured in Chromium: every picture drawn from a video to a canvas
 * stays in the browser's own cache as a whole picture (3.7 MB each at 1280x720), 450 MB after a hundred of them. Copying only the piece keeps nothing.
 *
 * Not every device can do it (rotated phone clips, 10-bit colour, older browsers). So the first picture of a clip is also drawn the usual way and compared:
 * only when both are the same is the copy used, else everything is drawn as before.
 */
import type { Rect } from '@/lib/analytics/players/court';

/** Brightness and colour planes to RGBA, the piece `w` x `h` (even numbers) made `scale` times smaller. Pure, unit-tested. */
export function planesToRgba(o: { data: Uint8Array; layout: ReadonlyArray<{ offset: number; stride: number }>; format: 'I420' | 'NV12' | 'RGBA' | 'BGRA' | 'RGBX' | 'BGRX'; w: number; h: number; outW: number; outH: number; matrix: string | null; full: boolean }): Uint8ClampedArray {
  const { data, layout, format, w, h, outW, outH } = o, out = new Uint8ClampedArray(outW * outH * 4), sx = w / outW, sy = h / outH, same = outW === w && outH === h;
  const packed = format !== 'I420' && format !== 'NV12', swap = format === 'BGRA' || format === 'BGRX', bt601 = o.matrix === 'smpte170m' || o.matrix === 'bt470bg';
  const kr = bt601 ? 0.299 : 0.2126, kb = bt601 ? 0.114 : 0.0722, kg = 1 - kr - kb, ys = o.full ? 1 : 255 / 219, cs = o.full ? 1 : 255 / 224, y0 = o.full ? 0 : 16;
  const rv = 2 * (1 - kr) * cs, bu = 2 * (1 - kb) * cs, gu = (bu * kb) / kg, gv = (rv * kr) / kg;
  // A smaller picture is the middle of four places per pixel, so that thin lines do not flicker.
  const taps = same ? [[0, 0]] : [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]], n = taps.length;
  for (let y = 0, i = 0; y < outH; y++) for (let x = 0; x < outW; x++, i += 4) {
    let r = 0, g = 0, b = 0;
    for (const [tx, ty] of taps) {
      const px = Math.min(w - 1, Math.floor((x + tx) * sx)), py = Math.min(h - 1, Math.floor((y + ty) * sy));
      if (packed) { const q = layout[0].offset + py * layout[0].stride + 4 * px; r += data[q + (swap ? 2 : 0)]; g += data[q + 1]; b += data[q + (swap ? 0 : 2)]; continue; }
      const l = (data[layout[0].offset + py * layout[0].stride + px] - y0) * ys, cx = px >> 1, cy = py >> 1;
      const u = (format === 'NV12' ? data[layout[1].offset + cy * layout[1].stride + 2 * cx] : data[layout[1].offset + cy * layout[1].stride + cx]) - 128;
      const v = (format === 'NV12' ? data[layout[1].offset + cy * layout[1].stride + 2 * cx + 1] : data[layout[2].offset + cy * layout[2].stride + cx]) - 128;
      r += l + rv * v; g += l - gu * u - gv * v; b += l + bu * u;
    }
    out[i] = r / n; out[i + 1] = g / n; out[i + 2] = b / n; out[i + 3] = 255;
  }
  return out;
}

const FORMATS = ['I420', 'NV12', 'RGBA', 'BGRA', 'RGBX', 'BGRX'] as const;
type Format = (typeof FORMATS)[number];

/** One reader per clip. `rect` in even video px. */
export class PieceReader {
  private copies: boolean | null = null;
  private canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D | null = null;
  constructor(private v: HTMLVideoElement, readonly rect: Rect, readonly w: number, readonly h: number) {}

  /** The picture the video shows now. Must be called while it shows it; the pixels come a moment later. */
  take(): Promise<Uint8ClampedArray> {
    if (this.copies === false || typeof VideoFrame !== 'function') return Promise.resolve(this.draw());
    let f: VideoFrame;
    try { f = new VideoFrame(this.v); } catch { this.copies = false; return Promise.resolve(this.draw()); }
    // Not sure yet: drawn too, at the same moment.
    const drawn = this.copies === null ? this.draw() : null;
    return this.copy(f).then((c) => {
      if (!drawn) { if (!c) throw new Error('This browser stopped giving video pictures.'); return c; }
      if (this.copies === null) this.copies = !!c && alike(c, drawn);
      return drawn;
    }).finally(() => f.close());
  }
  private async copy(f: VideoFrame): Promise<Uint8ClampedArray | null> {
    try {
      const format = FORMATS.find((q) => q === f.format) as Format | undefined, { x, y, w, h } = this.rect, r = f.visibleRect;
      if (!format || !r || r.width !== this.v.videoWidth || r.height !== this.v.videoHeight) return null;
      const rect = { x: r.x + x, y: r.y + y, width: w, height: h }, data = new Uint8Array(f.allocationSize({ rect })), layout = await f.copyTo(data, { rect });
      return planesToRgba({ data, layout, format, w, h, outW: this.w, outH: this.h, matrix: f.colorSpace?.matrix ?? null, full: !!f.colorSpace?.fullRange });
    } catch { return null; }
  }
  private draw(): Uint8ClampedArray {
    if (!this.g) { this.canvas.width = this.w; this.canvas.height = this.h; this.g = this.canvas.getContext('2d', { willReadFrequently: true }); }
    if (!this.g) throw new Error('No 2D canvas available.');
    const { x, y, w, h } = this.rect;
    this.g.drawImage(this.v, x, y, w, h, 0, 0, this.w, this.h);
    return this.g.getImageData(0, 0, this.w, this.h).data;
  }
  close(): void { this.canvas.width = 0; this.g = null; }
}

/** The same picture, but for rounding? A wrong place, a turned clip or other colours are not. */
export function alike(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length || !a.length) return false;
  let d = 0, n = 0;
  for (let i = 0; i < a.length; i += 12) for (let c = 0; c < 3; c++) { d += Math.abs(a[i + c] - b[i + c]); n++; }
  return d / n < 4;
}
