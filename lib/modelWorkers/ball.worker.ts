/// <reference lib="webworker" />
/** Our own ball detector (the same code and weights as in the page) in its own worker. See client.ts. */
import { answerCalls, dropGraphics, GRAPHICS_LOST } from '@/lib/modelWorkers/client';
import { HeatBallFinder } from '@/lib/analytics/ball/heatBall';

let finder: HeatBallFinder | null = null;
answerCalls(async (m: { op: 'open' | 'warm' | 'step'; w: number; h: number; lag: number; picture: ImageBitmap }) => {
  if (m.op === 'open') {
    finder = await HeatBallFinder.create(m.w, m.h);
    if (!finder) throw new Error('no graphics in workers here');
    return { value: finder.middle };
  }
  if (m.op === 'warm') return { value: await finder!.warmUp() };
  try {
    const value = await finder!.step(m.picture, m.lag);
    if (finder!.graphics()?.isContextLost()) throw new Error(GRAPHICS_LOST);
    return { value };
  } finally { m.picture.close(); }
}, () => { const gl = finder?.graphics() ?? null; finder?.dispose(); dropGraphics(gl); });
