/**
 * Our ball detector in its own worker (phones: lib/modelWorkers/client.ts), or in the page where that is off or does not work.
 * The worker runs HeatBallFinder itself on the same picture at the same size, so the answers are the same.
 */
import { HeatBallFinder, type BallFinder, type HeatPeak } from '@/lib/analytics/ball/heatBall';
import { GRAPHICS_LOST, modelWorkersOn, openModelWorker, type ModelWorker } from '@/lib/modelWorkers/client';

class WorkerBallFinder implements BallFinder {
  private readonly c = document.createElement('canvas');
  constructor(private readonly worker: ModelWorker, private readonly middle: boolean, w: number, h: number) { this.c.width = w; this.c.height = h; }
  back(lag: number): number { return this.middle ? Math.max(1, lag) : 0; }
  warmUp(): Promise<number> { return this.worker.call<number>({ op: 'warm' }); }
  async step(source: CanvasImageSource, lag: number): Promise<HeatPeak[]> {
    this.c.getContext('2d')!.drawImage(source, 0, 0, this.c.width, this.c.height); // the copy is taken before anything waits
    const picture = await createImageBitmap(this.c);
    return this.worker.call<HeatPeak[]>({ op: 'step', lag, picture }, [picture])
      .catch((e: Error) => { if (e.message === GRAPHICS_LOST) void this.worker.close(); throw e; });
  }
  dispose(): Promise<void> { this.c.width = 0; this.c.height = 0; return this.worker.close(); }
  get dead(): boolean { return this.worker.dead; }
  stop(): void { void this.dispose(); }
}

export async function openBallFinder(w: number, h: number): Promise<BallFinder | null> {
  if (modelWorkersOn()) {
    let worker: ModelWorker | null = null;
    try {
      worker = openModelWorker('ball', () => new Worker(new URL('../../modelWorkers/ball.worker.ts', import.meta.url)));
      const middle = await worker.call<boolean>({ op: 'open', w, h });
      console.log('[AI Analytics] the ball model runs in a worker');
      return new WorkerBallFinder(worker, middle, w, h);
    } catch (e) { worker?.close(); console.warn('[AI Analytics] the ball worker is not usable here, the page runs the model:', e); }
  }
  return HeatBallFinder.create(w, h);
}
