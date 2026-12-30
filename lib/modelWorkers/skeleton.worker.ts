/// <reference lib="webworker" />
/** The AI Track skeleton models (the same files, the same settings as in the page) in their own worker. See client.ts. */
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { answerCalls, dropGraphics, GRAPHICS_LOST } from '@/lib/modelWorkers/client';
import { packLandmarks } from '@/lib/modelWorkers/landmarks';

const open = new Map<string, PoseLandmarker>();
const canvases: OffscreenCanvas[] = []; // ours, so that their graphics memory can be handed back
answerCalls(async (m: { op: 'open' | 'detect'; key: string; asset: string; numPoses: number; picture: ImageBitmap }) => {
  if (m.op === 'open') {
    if (!new OffscreenCanvas(1, 1).getContext('webgl2')) throw new Error('no graphics in workers here');
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe-wasm');
    const canvas = new OffscreenCanvas(1, 1);
    canvases.push(canvas);
    const make = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(fileset, { canvas, baseOptions: { modelAssetPath: m.asset, delegate }, runningMode: 'IMAGE', numPoses: m.numPoses });
    let delegate = 'GPU';
    open.set(m.key, await make('GPU').catch(() => { delegate = 'CPU'; return make('CPU'); }));
    return { value: delegate };
  }
  try {
    const value = packLandmarks(open.get(m.key)!.detect(m.picture).landmarks);
    if (canvases.some((c) => c.getContext('webgl2')?.isContextLost())) throw new Error(GRAPHICS_LOST);
    return { value, transfer: [value.buffer] };
  } finally { m.picture.close(); }
}, () => {
  for (const lm of open.values()) try { lm.close(); } catch { /* already closed */ }
  for (const c of canvases) dropGraphics(c.getContext('webgl2'));
});
