/**
 * AI Analytics - our own skeleton (docs/OWN_SKELETON). The one place that names the version of the weights.
 * OFF by default; the caller decides. Nothing is downloaded before `createOwnSkeleton` is called.
 */
import { joinSkeleton } from './join';
import { PlayerFinder, PlayerFollower } from './follow';
import { JOINTS, SkeletonNet, type NetSpec } from './net';
import { CanvasPicture } from './picture';

export { joinSkeleton };
export const OWN_SKELETON_VERSION = 'r6';
const file = (e: string) => `/models/own-skeleton/skel_${OWN_SKELETON_VERSION}.${e}`;
/** Slower than this per picture (ms) the device keeps the other skeleton. */
export const OWN_SKELETON_MAX_MS = 100;

export interface OwnPose { t: number; kps: Array<{ name: string; x: number; y: number; score: number }> }

export class OwnSkeleton {
  private readonly kept: Array<{ t: number; pic: CanvasPicture }> = []; private readonly spare: HTMLCanvasElement[] = []; private readonly times: number[] = [];
  private follower: PlayerFollower;
  constructor(private readonly finder: PlayerFinder, private readonly net: SkeletonNet, private readonly w: number, private readonly h: number, private readonly scale: number, private readonly fps: number, tapped?: { x: number; y: number } | null) {
    this.follower = new PlayerFollower(finder, { fps, tapped: tapped ? { x: tapped.x / scale, y: tapped.y / scale } : null });
  }
  private get lag(): number { return Math.max(1, Math.round(this.fps / 30)); }

  /** One video picture in, in order. The skeleton runs `lag` pictures behind. `cut`: the first picture after a scene cut (the player is looked for anew). */
  async push(source: CanvasImageSource, t: number, cut = false): Promise<void> {
    if (cut && this.kept.length) { await this.flush(); while (this.kept.length) this.spare.push(this.kept.shift()!.pic.canvas); this.follower.restart(); }
    const c = this.spare.pop() ?? document.createElement('canvas');
    if (c.width !== this.w || c.height !== this.h) { c.width = this.w; c.height = this.h; }
    c.getContext('2d')!.drawImage(source, 0, 0, this.w, this.h);
    this.kept.push({ t, pic: new CanvasPicture(c) });
    if (this.kept.length > this.lag) await this.work(this.kept.length - 1 - this.lag);
    while (this.kept.length > 2 * this.lag) this.spare.push(this.kept.shift()!.pic.canvas);
    this.spare.length = Math.min(this.spare.length, 1);
  }
  private async work(i: number): Promise<void> {
    const at = (k: number) => this.kept[Math.min(this.kept.length - 1, Math.max(0, k))].pic;
    this.times.push(this.kept[i].t); await this.follower.step([at(i - this.lag), at(i), at(i + this.lag)]);
  }
  /** The pictures still waiting for a later one: nothing later comes in this scene. */
  private async flush(): Promise<void> {
    const done = this.times.length ? this.kept.findIndex((q) => q.t === this.times[this.times.length - 1]) : -1;
    for (let i = done + 1; i < this.kept.length; i++) await this.work(i);
  }
  /** After the last picture: the joined skeleton, video pixels, only the joints it is sure of. */
  async finish(): Promise<OwnPose[]> {
    await this.flush();
    const { xy, sure } = this.follower.join(), out: OwnPose[] = [];
    this.times.forEach((t, i) => {
      const kps = JOINTS.flatMap((name, j) => (sure[i * 17 + j] > 0 ? [{ name, x: xy[(i * 17 + j) * 2] * this.scale, y: xy[(i * 17 + j) * 2 + 1] * this.scale, score: Math.min(1, sure[i * 17 + j]) }] : []));
      if (kps.length) out.push({ t, kps });
    });
    return out;
  }
  get losses(): number { return this.follower.losses.length; }
  dispose(): void { this.net.dispose(); for (const c of [...this.kept.map((q) => q.pic.canvas), ...this.spare]) { c.width = 0; c.height = 0; } this.kept.length = 0; this.spare.length = 0; }
}

/** Null when this device cannot run it (no WebGL, too slow, files missing): the caller keeps its own skeleton. `ms` = time per picture. */
export async function createOwnSkeleton(videoW: number, videoH: number, fps: number, tapped?: { x: number; y: number } | null, maxMs = OWN_SKELETON_MAX_MS): Promise<{ skeleton: OwnSkeleton | null; ms: number | null }> {
  try {
    const [tf] = await Promise.all([import('@tensorflow/tfjs-core'), import('@tensorflow/tfjs-backend-webgl')]);
    if (tf.getBackend() !== 'webgl' && !(await tf.setBackend('webgl'))) return { skeleton: null, ms: null };
    await tf.ready();
    const get = async (e: string) => { const r = await fetch(file(e)); if (!r.ok) throw new Error(`${file(e)}: ${r.status}`); return r; };
    const [spec, bin] = await Promise.all([get('json').then((r) => r.json() as Promise<NetSpec>), get('bin').then((r) => r.arrayBuffer())]);
    const net = new SkeletonNet(tf, spec, bin), finder = new PlayerFinder(tf, net), k = Math.max(1, Math.max(videoW, videoH) / 1920), w = Math.round(videoW / k), h = Math.round(videoH / k);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.fillRect(0, 0, w, h);
    const p = new CanvasPicture(c), ms: number[] = [];
    for (let i = 0; i < 6; i++) { const t0 = performance.now(); await finder.look([p, p, p], [{ x: w / 2, y: h / 2, h: h / 5 }]); if (i > 2) ms.push(performance.now() - t0); }
    c.width = 0; const each = ms.sort((a, b) => a - b)[1];
    if (each > maxMs) { net.dispose(); return { skeleton: null, ms: each }; }
    return { skeleton: new OwnSkeleton(finder, net, w, h, videoW / w, fps, tapped), ms: each };
  } catch { return { skeleton: null, ms: null }; }
}
