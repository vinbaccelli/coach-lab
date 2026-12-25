'use client';

import type * as TF from '@tensorflow/tfjs-core';
import { captureVideoFrameAtTime } from '@/lib/stroMotionDraft/captureSource';
import { CutNet, cutSquare, keepPlayer, type CutKeypoint, type CutModel, type CutSquare } from '@/lib/stroMotionDraft/cutNet';
import { tidyPlayer } from '@/lib/stroMotionDraft/cutNetTidy';
import type { AlphaMask } from '@/lib/stroMotionDraft/types';

/** Canvas, video and graphics side of cutNet.ts. Loaded only when the switch is on. */
export const NEIGHBOUR_SEC = 1 / 12;
/** A loose piece belongs to the player when it is nearer than this part of the player's height. */
const REACH = 0.09;

export class CutNetRunner {
  private constructor(private readonly tf: typeof TF, private readonly net: CutNet) {}

  /** Null when this device cannot run it (no WebGL): the caller keeps today's masks. */
  static async create(model?: CutModel): Promise<CutNetRunner | null> {
    try {
      const [tf] = await Promise.all([import('@tensorflow/tfjs-core'), import('@tensorflow/tfjs-backend-webgl')]);
      if (tf.getBackend() !== 'webgl' && !(await tf.setBackend('webgl'))) return null;
      await tf.ready();
      return new CutNetRunner(tf, new CutNet(tf, model ?? (await import('@/lib/stroMotionDraft/cutNetWeights')).CUT_NET_MODEL));
    } catch { return null; }
  }

  /** Scores 0..1 for the square of the first picture (n x n, n = the network's size). */
  private async scores(pics: ImageBitmap[], q: CutSquare): Promise<Float32Array> {
    const n = this.net.model.size, c = document.createElement('canvas'), x9 = new Float32Array(n * n * 9);
    c.width = c.height = n;
    try {
      const x = c.getContext('2d', { willReadFrequently: true });
      if (!x) throw new Error('no canvas');
      x.imageSmoothingQuality = 'high';
      pics.forEach((p, j) => {
        x.fillStyle = '#000'; x.fillRect(0, 0, n, n);
        const s = n / q.size; x.drawImage(p, -q.x * s, -q.y * s, p.width * s, p.height * s);
        const a = x.getImageData(0, 0, n, n).data;
        for (let i = 0, o = j * 3; i < a.length; i += 4, o += 9) { x9[o] = a[i + 2] / 127.5 - 1; x9[o + 1] = a[i + 1] / 127.5 - 1; x9[o + 2] = a[i] / 127.5 - 1; }
      });
    } finally { c.width = c.height = 0; }
    const z = this.tf.tidy(() => this.tf.sigmoid(this.net.logits(this.tf.tensor4d(x9, [1, n, n, 9]))));
    try { return (await z.data()) as Float32Array; } finally { z.dispose(); }
  }

  /** The player and the racket of this picture as a mask of the picture's size, or null when there is nobody to look for. */
  async cut(now: ImageBitmap, before: ImageBitmap | null, after: ImageBitmap | null, keypoints: readonly CutKeypoint[]): Promise<AlphaMask | null> {
    const W = now.width, H = now.height, q = cutSquare(keypoints.map((k) => ({ x: k.x * W, y: k.y * H, score: k.score })));
    if (!q || q.height < 24) return null;
    const n = this.net.model.size, p = await this.scores([now, before ?? now, after ?? now], q), S = Math.round(q.size), data = new Uint8ClampedArray(W * H);
    // up to the picture's own pixels first, so the edge is smooth there and not in steps of the small picture
    const on = new Uint8Array(S * S), v = new Float32Array(S * S), f = n / S;
    for (let y = 0; y < S; y++) {
      const b = Math.min(n - 1, Math.max(0, (y + 0.5) * f - 0.5)), b0 = Math.floor(b), b1 = Math.min(n - 1, b0 + 1), tb = b - b0;
      for (let x = 0; x < S; x++) {
        const a = Math.min(n - 1, Math.max(0, (x + 0.5) * f - 0.5)), a0 = Math.floor(a), a1 = Math.min(n - 1, a0 + 1), ta = a - a0;
        const u = (p[b0 * n + a0] * (1 - ta) + p[b0 * n + a1] * ta) * (1 - tb) + (p[b1 * n + a0] * (1 - ta) + p[b1 * n + a1] * ta) * tb;
        v[y * S + x] = u; on[y * S + x] = u > 0.5 ? 1 : 0;
      }
    }
    const x0 = Math.round(q.x), y0 = Math.round(q.y), near = keepPlayer(on, S, S, REACH * q.height), look = this.pixels(now, x0, y0, S), keep = look ? tidyPlayer(near, S, S, look, q.height) : near;
    let any = false;
    for (let y = Math.max(0, -y0); y < S && y0 + y < H; y++) for (let x = Math.max(0, -x0); x < S && x0 + x < W; x++) {
      if (keep[y * S + x]) { data[(y0 + y) * W + x0 + x] = 255; any = true; }
    }
    return any ? { width: W, height: H, data } : null;
  }

  /** The square itself in the picture's own pixels (black outside the picture). */
  private pixels(p: ImageBitmap, x0: number, y0: number, S: number): Uint8ClampedArray | null {
    const c = document.createElement('canvas'); c.width = c.height = S;
    try {
      const x = c.getContext('2d', { willReadFrequently: true });
      if (!x) return null;
      x.fillStyle = '#000'; x.fillRect(0, 0, S, S); x.drawImage(p, -x0, -y0);
      return x.getImageData(0, 0, S, S).data;
    } finally { c.width = c.height = 0; }
  }

  dispose(): void { this.net.dispose(); }
}

/** The pictures just before and after `timeSec`; null for one that cannot be read or lies outside the clip. */
export async function neighbours(video: HTMLVideoElement, timeSec: number, size: { w: number; h: number }): Promise<[ImageBitmap | null, ImageBitmap | null]> {
  const out: Array<ImageBitmap | null> = [];
  for (const t of [timeSec - NEIGHBOUR_SEC, timeSec + NEIGHBOUR_SEC]) {
    if (t < 0 || !(t < video.duration)) { out.push(null); continue; }
    try { out.push(await captureVideoFrameAtTime(video, t, size)); } catch { out.push(null); }
  }
  return [out[0], out[1]];
}
