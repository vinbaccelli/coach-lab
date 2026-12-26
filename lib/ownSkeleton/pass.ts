/**
 * AI Track with our own skeleton (?try=skeleton): walks the section picture by picture and gives back the joined skeleton.
 * It follows the near player by itself. With a locked player it is only used when the one it followed IS the locked one; null = keep today's skeleton.
 */
import { matchAtLock, type LockTarget } from '@/lib/aiTrackLock';
import { createOwnSkeleton, type OwnPose } from './index';

/** Offline, the coach waits: slower than live is fine, but not slower than this per picture (ms). */
const MAX_MS = 400;
/** Fewer pictures with a skeleton than this share: today's skeleton does the section. */
const MIN_FOUND = 0.6;

export type OwnPassResult = { poses: OwnPose[] } | { poses: null; why: string };

/** Pure: may these poses be shown for this lock? */
export function followsLock(poses: readonly OwnPose[], lock: LockTarget | null, frame: { w: number; h: number }): boolean {
  if (!lock) return true;
  let best: OwnPose | null = null;
  for (const p of poses) if (Math.abs(p.t - lock.t) <= 0.1 && (!best || Math.abs(p.t - lock.t) < Math.abs(best.t - lock.t))) best = p;
  return !!best && matchAtLock([best.kps], lock, frame) === 0;
}

export async function ownSkeletonPass(o: {
  video: HTMLVideoElement; start: number; end: number; fps: number; lock: LockTarget | null;
  /** Shows the picture at a time; gives the time to file it under. */
  seek: (t: number) => Promise<number>; stopped: () => boolean; onFrac: (f: number) => void;
}): Promise<OwnPassResult> {
  const { video: v, start, end, fps, lock } = o, frame = { w: v.videoWidth, h: v.videoHeight };
  if (lock && (lock.t < start - 0.05 || lock.t > end + 0.05)) return { poses: null, why: 'the player was locked outside this section' };
  const tf = await import('@tensorflow/tfjs-core'), before = tf.getBackend();
  const slowest = process.env.NODE_ENV === 'production' ? MAX_MS : Infinity;
  const { skeleton, ms } = await createOwnSkeleton(frame.w, frame.h, fps, null, slowest);
  if (!skeleton) return { poses: null, why: ms === null ? 'not available on this device' : `too slow on this device (${Math.round(ms)} ms per picture)` };
  try {
    const n = Math.max(1, Math.ceil((end - start) * fps));
    for (let k = 0; k <= n; k++) {
      if (o.stopped()) return { poses: null, why: 'stopped' };
      await skeleton.push(v, await o.seek(Math.min(end, start + k / fps)));
      o.onFrac((k + 1) / (n + 1));
    }
    const poses = await skeleton.finish();
    if (poses.length < MIN_FOUND * (n + 1)) return { poses: null, why: 'the player was not found' };
    return followsLock(poses, lock, frame) ? { poses } : { poses: null, why: 'your locked player is somebody else' };
  } finally { skeleton.dispose(); if (before && tf.getBackend() !== before) await tf.setBackend(before).catch(() => false); }
}
