/**
 * Live skeleton, locked player: never jump to somebody else.
 *
 * The live pose engine returns ONE person per frame (the most salient one, nearest the last crop). When the
 * locked player walks out of the picture, the person left is the one it returns: on a court clip, the coach
 * at the net. The AI Track pass has its own lock (lib/aiTrackLock.ts); the live path had none.
 *
 * With a lock on, each live pose is compared with the last pose we accepted: same body size (within 1.45x) and
 * inside the search area that grows while nobody is accepted (the same rule as the AI Track follower). A pose
 * that fails is NOT drawn (the skeleton hides instead of showing the wrong player). A pose with too few
 * confident joints to outline a body passes untouched (nothing to compare), as does everything before the first
 * accepted pose. After RESET_S seconds without an accepted pose the gate starts over, so it can never stay
 * stuck; the coach can also re-lock (which resets it).
 *
 * Pure: no DOM, no MediaPipe. Coordinates are video pixels, times are video seconds.
 */
import { continues, poseBox, type Box, type TrackKp } from '@/lib/aiTrackLock';

/** The last accepted sighting. */
export interface LiveGateState { box: Box; t: number }

/** Seconds without an accepted pose after which the gate forgets the player and takes the next body. */
export const LIVE_GATE_RESET_S = 4;

export function liveGateStep(
  state: LiveGateState | null,
  kps: readonly TrackKp[] | null | undefined,
  t: number,
): { accept: boolean; state: LiveGateState | null } {
  const box = poseBox(kps);
  if (!box) return { accept: true, state };
  if (!state || Math.abs(t - state.t) > LIVE_GATE_RESET_S) return { accept: true, state: { box, t } };
  if (continues({ box: state.box, lastSeenT: state.t }, box, t)) return { accept: true, state: { box, t } };
  return { accept: false, state };
}
