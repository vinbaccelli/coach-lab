/**
 * AI Analytics: which person is the player (plan item 3a follow-up).
 *
 * AI Track's follow (lib/aiTrackLock.ts) keeps the SAME person from frame to frame, starting from a first sighting.
 * AI Track lets the coach tap the player; here the biggest person at the first sighting is taken. When every video
 * frame is read, that first sighting can be a player only partly in view (walking into the frame): as the box grows
 * it no longer matches the first box, the follow never matches again and the clip has no skeleton until that exact
 * size comes back (measured: no skeleton from 1 s to 8 s on a clip that the coarser reading handled by luck).
 * So when nobody matches for REACQUIRE_SEC, the biggest person is taken again, as at the first sighting.
 */
import { followStep, poseBox, startFollow, type Box, type FollowState, type TrackKp } from '@/lib/aiTrackLock';

/** Without a match for this long, pick the player again. AI Track keeps "others" for 1 s, so this is a real loss. */
export const REACQUIRE_SEC = 1;

export interface PlayerPick { follow: FollowState | null; lostSince: number | null }
export const NO_PLAYER: PlayerPick = { follow: null, lostSince: null };

function biggest(people: ReadonlyArray<ReadonlyArray<TrackKp>>, t: number): { index: number; follow: FollowState } | null {
  let best = -1, bestH = 0;
  people.forEach((k, i) => { const b = poseBox(k); if (b && b.y1 - b.y0 > bestH) { bestH = b.y1 - b.y0; best = i; } });
  if (best < 0) return null;
  const others = people.filter((_, j) => j !== best).map((k) => poseBox(k)).filter((b): b is Box => !!b);
  return { index: best, follow: startFollow(poseBox(people[best])!, t, others) };
}

/** The person whose box holds `p`, else the one whose box centre is nearest to it (the coach tapped this player). */
function nearestTo(people: ReadonlyArray<ReadonlyArray<TrackKp>>, t: number, p: { x: number; y: number }, maxDist = Infinity): { index: number; follow: FollowState } | null {
  let best = -1, bestD = Infinity;
  people.forEach((k, i) => {
    const b = poseBox(k); if (!b) return;
    const inside = p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
    const d = inside ? -1 / Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0)) : Math.hypot((b.x0 + b.x1) / 2 - p.x, (b.y0 + b.y1) / 2 - p.y);
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best < 0 || bestD > maxDist) return null;
  const others = people.filter((_, j) => j !== best).map((k) => poseBox(k)).filter((b): b is Box => !!b);
  return { index: best, follow: startFollow(poseBox(people[best])!, t, others) };
}

/** A tapped player lost for a while is looked for within this many of their body heights of where they were last seen. */
export const TAPPED_REACQUIRE_HEIGHTS = 3;

/** Which of `people` (one frame's detections) is the player at time t. Returns the index (-1 = not in view) and the new state. */
export function pickPlayer(st: PlayerPick, people: ReadonlyArray<ReadonlyArray<TrackKp>>, t: number, seed: { x: number; y: number } | null = null): { index: number; state: PlayerPick } {
  // `seed`: the coach tapped the player (2026-12-16). The first sighting takes the person at the tap instead of the biggest,
  // and after a loss the person nearest to where the player was last seen (not the biggest, who may be someone else).
  if (!st.follow) {
    const first = seed ? nearestTo(people, t, seed) : biggest(people, t);
    return first ? { index: first.index, state: { follow: first.follow, lostSince: null } } : { index: -1, state: st };
  }
  const step = followStep(st.follow, people, t);
  if (step.index >= 0) return { index: step.index, state: { follow: step.state, lostSince: null } };
  const lostSince = st.lostSince ?? t;
  if (t - lostSince >= REACQUIRE_SEC) {
    const b = st.follow.box;
    // Someone else far away (the big person near the camera) is never taken for the tapped player.
    const again = seed ? nearestTo(people, t, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, TAPPED_REACQUIRE_HEIGHTS * Math.max(1, b.y1 - b.y0)) : biggest(people, t);
    if (again) return { index: again.index, state: { follow: again.follow, lostSince: null } };
  }
  return { index: -1, state: { follow: step.state, lostSince } };
}
