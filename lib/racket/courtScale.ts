/** Metres per video pixel across the picture at a place on the ground, from the court marked in AI Analytics. */
import { asFloorCalibration, calibrateCamera, type Mark } from '@/lib/analytics/calibration/camera';
import { isStale } from '@/lib/analytics/calibration/clipCourt';
import { groundScaleAt } from '@/lib/analytics/calibration/court';

/** Undefined without a court marked for this video: then no km/h is said. */
export function courtScale(marks: Mark[], src: string | null): ((foot: { x: number; y: number }) => number | null) | undefined {
  const cam = marks.length >= 4 && !isStale(marks, src) ? calibrateCamera(marks) : null;
  if (!cam) return undefined;
  const floor = asFloorCalibration(cam);
  return (p) => groundScaleAt(floor, p, { x: 1, y: 0 });
}
