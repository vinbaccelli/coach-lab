'use client';

/**
 * AI Analytics, both players: the app's own skeleton engine (MediaPipe Pose Landmarker, heavy) on a body only 45-90 px tall.
 *
 * The engine works in two steps: a person finder, then the joints inside the place found. On three of four real clips the FINDER does not see so small a
 * player, however close the crop (15 of 48 hits), while the joint step reads them well. In video mode the engine skips the finder and
 * goes on from the last body. So it is first shown a body it does find (the followed near player, from this same clip), then the far player
 * in the same place and size of the square: 48 of 48 (docs/BOTH_PLAYERS_2026-12-24.md). Its own instance; nothing else in the app is touched.
 */
import { landmarksToKeypoints, type PoseModel } from '@/lib/mediapipePose';
import type { Box, DetectPose } from '@/lib/analytics/players/follow';
import type { Kp } from '@/lib/analytics/shots';

/** The engine looks at 256 px inside; a far body is 25-130 px of video. 512 found not one body more. */
const PX = 320;
/** Far apart in the engine's own clock: its smoothing between pictures must not pull one body towards the last one. */
const STEP_MS = 1000;
/** Slower than this on the graphics chip: the processor is tried too. */
const SLOW_MS = 90;

/** A picture (or part of one) as a canvas: video px = x + column / scale. */
export interface SeedBody { image: HTMLCanvasElement; box: Box }

/** Is there a graphics chip, or does the browser only pretend (then the processor is faster, and trying costs seconds and memory)? Not told = yes. */
function realGpu(): boolean {
  try {
    const c = document.createElement('canvas'); c.width = 1; c.height = 1;
    const g = c.getContext('webgl2') ?? c.getContext('webgl');
    if (!g) return false;
    const d = g.getExtension('WEBGL_debug_renderer_info'), name = String(g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    g.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch { return true; }
}

export class SeededPose {
  private clock = 1;
  private stats = { looks: 0, ms: 0, seeds: 0 };
  private constructor(private lm: import('@mediapipe/tasks-vision').PoseLandmarker, private square: HTMLCanvasElement, private strip: HTMLCanvasElement, private seed: SeedBody) {}

  static async create(seed: SeedBody, model: PoseModel = 'heavy'): Promise<SeededPose | null> {
    try {
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks('/mediapipe-wasm');
      const make = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `/models/pose_landmarker_${model}.task`, delegate }, runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.1, minTrackingConfidence: 0.1,
      });
      const square = document.createElement('canvas'); square.width = PX; square.height = PX;
      const on = (lm: import('@mediapipe/tasks-vision').PoseLandmarker) => new SeededPose(lm, square, document.createElement('canvas'), seed);
      const gpu = realGpu() ? await make('GPU').then(on, () => null) : null;
      if (!gpu) return on(await make('CPU'));
      const slow = gpu.timeOne();
      if (slow <= SLOW_MS) return gpu;
      // No real graphics chip (measured: 700 ms a look, 175 on the processor): the faster of the two is kept. One at a time: two together take too much memory.
      gpu.lm.close();
      const cpu = await make('CPU').then(on, () => null);
      if (cpu && cpu.timeOne() < slow) return cpu;
      cpu?.lm.close();
      return on(await make('GPU'));
    } catch (e) { console.warn('[players] skeleton engine unavailable:', e); return null; }
  }

  private draw(src: HTMLCanvasElement, sx: number, sy: number, side: number): boolean {
    const g = this.square.getContext('2d');
    if (!g || !(side > 0)) return false;
    const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(src.width, sx + side), y1 = Math.min(src.height, sy + side), z = PX / side;
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    g.fillStyle = '#000'; g.fillRect(0, 0, PX, PX); g.imageSmoothingQuality = 'high';
    g.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * z, (y0 - sy) * z, (x1 - x0) * z, (y1 - y0) * z);
    return true;
  }
  private run() { return this.lm.detectForVideo(this.square, (this.clock += STEP_MS)).landmarks?.[0]; }

  /** Another body to start from. */
  startOn(seed: SeedBody): void { this.seed = seed; }

  /** Milliseconds one look takes here, once warm. */
  private timeOne(): number { this.ready(); const t0 = performance.now(); this.run(); return performance.now() - t0; }

  /** Does the engine see the seed body at all? (Else this clip cannot be read.) */
  ready(): boolean { const b = this.seed.box; return this.draw(this.seed.image, b.cx - b.side / 2, b.cy - b.side / 2, b.side) && !!this.run(); }

  detect: DetectPose = async (pic, box, fresh) => {
    const t0 = performance.now();
    if (fresh) { const b = this.seed.box; if (this.draw(this.seed.image, b.cx - b.side / 2, b.cy - b.side / 2, b.side)) { this.run(); this.stats.seeds++; } }
    if (this.strip.width !== pic.w) this.strip.width = pic.w;
    if (this.strip.height !== pic.h) this.strip.height = pic.h;
    const g = this.strip.getContext('2d');
    if (!g) return null;
    g.putImageData(new ImageData(pic.rgba as Uint8ClampedArray<ArrayBuffer>, pic.w, pic.h), 0, 0);
    const x0 = box.cx - box.side / 2, y0 = box.cy - box.side / 2;
    if (!this.draw(this.strip, (x0 - pic.x) * pic.scale, (y0 - pic.y) * pic.scale, box.side * pic.scale)) return null;
    const pts = this.run();
    this.stats.looks++; this.stats.ms += performance.now() - t0;
    // Positions in the square (0-1) back to video px.
    return landmarksToKeypoints(pts?.map((p) => ({ x: x0 + p.x * box.side, y: y0 + p.y * box.side, visibility: p.visibility })), 1, 1, false) as Kp[] | null;
  };

  /** Milliseconds a look took on average, and how many. */
  cost(): { looks: number; msEach: number; seeds: number } { return { looks: this.stats.looks, msEach: this.stats.looks ? this.stats.ms / this.stats.looks : 0, seeds: this.stats.seeds }; }
  close(): void { try { this.lm.close(); } catch { /* already closed */ } this.strip.width = 0; this.square.width = 0; }
}
