/**
 * AI Analytics, before a skeleton pass: which person is the player? Pure (no DOM): the pick and the lock handed to AI Track.
 * Coordinates are video pixels.
 */
import { matchAtLock, poseBox, type LockTarget, type TrackKp } from '@/lib/aiTrackLock';

type Frame = { w: number; h: number };
export type Point = { x: number; y: number };

/** The tapped person; without a tap, the biggest one (nearest the camera). -1 = nobody. */
export function pickPerson(people: ReadonlyArray<readonly TrackKp[]>, tap: Point | null, frame: Frame): number {
  if (tap) return matchAtLock(people, { t: 0, point: { x: tap.x / frame.w, y: tap.y / frame.h }, box: null, kps: null }, frame);
  let best = -1, size = 0;
  people.forEach((p, i) => {
    const b = poseBox(p);
    if (b && b.y1 - b.y0 > size) { size = b.y1 - b.y0; best = i; }
  });
  return best;
}

/** What AI Track is told to follow once the coach has said yes. */
export function lockFor(kps: TrackKp[], t: number, tap: Point | null, frame: Frame): LockTarget {
  return { t, point: tap ? { x: tap.x / frame.w, y: tap.y / frame.h } : null, box: poseBox(kps), kps };
}
