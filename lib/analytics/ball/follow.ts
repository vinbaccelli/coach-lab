/**
 * AI Analytics: follow the ball from a point the user clicked (the user is in control).
 *
 * The user stops the video where the ball track is wrong and clicks the ball. From that click the app tracks the ball by
 * itself, frame by frame, forward or backward in time, until it loses it (then the user clicks again). This is the pure
 * rule: given the candidate balls the finder saw in each following frame, keep the one that continues the motion.
 * Candidates come from lib/analytics/ball/motionDetect.ts; the frames come from the dialog's own video.
 */
export interface FollowCandidate { x: number; y: number; score: number }
export interface FollowFrame { t: number; candidates: FollowCandidate[] }
export interface FollowPoint { t: number; x: number; y: number }

export interface FollowOptions {
  /** Picture diagonal in pixels (sets how far the ball may jump between frames). */
  frameDiagPx: number;
  /** Frames in a row without a fitting candidate before it gives up. Default 3. */
  maxMissed?: number;
  /** Most points returned. Default 400. */
  maxPoints?: number;
}

/**
 * Follow from `start` through `frames` (in the order they will be visited: increasing time to follow forward,
 * decreasing time to follow backward). A candidate fits when it is within a radius of where the ball should be
 * (the last position plus the last velocity); the radius grows with the speed. The nearest fitting candidate wins.
 * When none fits (a hit or a bounce turned the ball), the area around the last position is searched too.
 */
export function followBall(start: FollowPoint, frames: FollowFrame[], o: FollowOptions): FollowPoint[] {
  const maxMissed = o.maxMissed ?? 3;
  const maxPoints = o.maxPoints ?? 400;
  const baseR = Math.max(12, 0.025 * o.frameDiagPx);
  const out: FollowPoint[] = [];
  let last: FollowPoint = start;
  let vx = 0, vy = 0; // px per second, along the visiting order of time
  let missed = 0;
  for (const f of frames) {
    const dt = f.t - last.t;
    if (dt === 0) continue;
    const px = last.x + vx * dt, py = last.y + vy * dt;
    // No velocity yet (the first pick after the click): the ball may have moved a good way since the click, in any direction.
    const r = out.length ? baseR + 0.5 * Math.hypot(vx * dt, vy * dt) : baseR + 0.25 * o.frameDiagPx * Math.abs(dt);
    let best: FollowCandidate | null = null, bd = Infinity;
    for (const c of f.candidates) {
      const d = Math.hypot(c.x - px, c.y - py);
      if (d <= r && d - 0.5 * c.score < bd) { best = c; bd = d - 0.5 * c.score; }
    }
    // A hit or a bounce turns the ball: nothing is near where the straight line put it. Look around where it WAS, as far as it
    // could have travelled, and if it is found there take the new direction as it is (no smoothing with the old one).
    let turned = false;
    if (!best && out.length) {
      const r2 = baseR + 0.4 * Math.hypot(vx, vy) * Math.abs(dt);
      for (const c of f.candidates) {
        const d = Math.hypot(c.x - last.x, c.y - last.y);
        if (d <= r2 && d - 0.5 * c.score < bd) { best = c; bd = d - 0.5 * c.score; turned = true; }
      }
    }
    if (!best) { if (++missed >= maxMissed) break; continue; }
    missed = 0;
    // Smooth the velocity a little: one wrong pick must not fling the prediction away.
    const nvx = (best.x - last.x) / dt, nvy = (best.y - last.y) / dt;
    vx = out.length && !turned ? 0.6 * nvx + 0.4 * vx : nvx; vy = out.length && !turned ? 0.6 * nvy + 0.4 * vy : nvy;
    last = { t: f.t, x: best.x, y: best.y };
    out.push(last);
    if (out.length >= maxPoints) break;
  }
  return out;
}
