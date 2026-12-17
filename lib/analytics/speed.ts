/**
 * AI Analytics — ball speed with confidence tiers (docs/RESEARCH_ai_analytics.md §9, plan item A2).
 *
 * THE GRAVITY SCALE. A ball in free flight accelerates downward at g = 9.81 m/s². Fitting its image
 * path gives the vertical acceleration in px/s², so  metres-per-pixel = g / a_y  at the ball's depth,
 * with NO court calibration. Speed = |v_px| × that scale. Assumptions that make it an ESTIMATE:
 * the camera is level-ish and the flight lies near the image plane (side view; motion straight
 * toward/away from the camera is invisible), and air drag is small over the segment.
 *
 * THE COURT CROSS-CHECK. When a court calibration exists, the ground scale near the ball gives a
 * second, independent metres-per-pixel. Agreement between the two raises confidence; a large
 * disagreement lowers it (the ball is high, or the camera is not side-on).
 *
 * TIERS are provisional until validated against a radar (plan step R1). Callers must show
 * `SPEED_TIERS_VALIDATED_AGAINST_RADAR` as a caveat while it is false.
 */
import { derivPoly, evalPoly, type BallSegment, type Poly } from '@/lib/analytics/ball/track';
import { groundScaleAt, imageToCourt, type Calibration } from '@/lib/analytics/calibration/court';

export const GRAVITY = 9.81;
export const SPEED_TIERS_VALIDATED_AGAINST_RADAR = false;
/** Lowest frame rate that counts as "60 fps": 59.94 recordings and timing jitter must pass. */
export const MIN_MEASURED_FPS = 55;

export type SpeedTier = 'measured' | 'estimate' | 'unavailable';

export interface SpeedResult {
  tier: SpeedTier;
  /** km/h at the sampled time, or null when unavailable. */
  kmh: number | null;
  /** Plain-language reason a coach can read. */
  why: string;
  /** Metres per pixel used, and where it came from. */
  metersPerPx: number | null;
  scaleSource: 'gravity' | null;
  /** Court-derived metres per pixel, when a calibration was supplied. */
  courtMetersPerPx: number | null;
  /** |gravity scale / court scale - 1|, when both exist. */
  scaleDisagreement: number | null;
  /** Media time the speed refers to (shortly after the segment starts: just after contact). */
  t: number;
}

export interface SpeedOptions {
  fps: number;
  calibration?: Calibration | null;
  /** Fraction of the segment to skip before sampling, to stay off the noisy start of the fit. Default 0.15. */
  sampleAt?: number;
  /**
   * Filmed in slow motion: how many times slower than real life the video plays (1 = normal). The gravity scale is read
   * in VIDEO seconds, so without it a clip played N times slower reads N times too fast.
   */
  slow?: number;
}

/** Second derivative of a Poly in units per second². */
export function secondDerivPoly(p: Poly, t: number): number {
  const u = (t - p.t0) / p.s;
  let v = 0;
  for (let k = p.coef.length - 1; k >= 2; k--) v = v * u + k * (k - 1) * p.coef[k];
  return v / (p.s * p.s);
}

function unavailable(why: string, t: number): SpeedResult {
  return { tier: 'unavailable', kmh: null, why, metersPerPx: null, scaleSource: null, courtMetersPerPx: null, scaleDisagreement: null, t };
}

export function estimateSpeed(seg: BallSegment, o: SpeedOptions): SpeedResult {
  const dur = seg.end - seg.start;
  const t = seg.start + dur * (o.sampleAt ?? 0.15);
  const detected = seg.points.filter((p) => !p.interpolated).length;
  if (detected < 8) return unavailable(`Only ${detected} detected ball positions in this flight (need 8).`, t);
  if (seg.confidence < 0.3) return unavailable('The ball track here is too uncertain.', t);

  // Image y grows downward, so gravity is a POSITIVE y acceleration. Read per REAL second² (a clip played `slow` times slower
  // shows the same fall slow² times weaker per video second).
  const slow = o.slow && o.slow > 0 ? o.slow : 1;
  const ay = secondDerivPoly(seg.fitY, t);
  if (!(ay * slow * slow > 50)) return unavailable('The flight does not curve downward as a free-flying ball must (not enough arc to measure).', t);
  const gravityScale = GRAVITY / ay;

  const vx = derivPoly(seg.fitX, t);
  const vy = derivPoly(seg.fitY, t);
  const vpx = Math.hypot(vx, vy);

  let courtScale: number | null = null;
  if (o.calibration) {
    courtScale = groundScaleAt(o.calibration, { x: evalPoly(seg.fitX, t), y: evalPoly(seg.fitY, t) }, { x: vx, y: vy });
  }
  const disagreement = courtScale ? Math.abs(gravityScale / courtScale - 1) : null;

  // In video seconds the fall reads g/slow² and the speed v/slow, so the product is slow times too high: divide it out.
  const kmh = (vpx * gravityScale * 3.6) / slow;
  if (!(kmh > 5 && kmh < 300)) return unavailable(`The computed speed (${kmh.toFixed(0)} km/h) is not physically plausible for a tennis ball.`, t);

  let tier: SpeedTier = 'estimate';
  let why = 'Estimated from the ball’s own fall under gravity; assumes a side-on view.';
  // Phones record "60 fps" as 59.94, and measured frame timing wobbles a little below that.
  // The camera's own frame rate: a 30 fps playback of a 240 fps slow-motion clip has 240 positions per real second.
  const captureFps = o.fps * slow;
  if (captureFps < MIN_MEASURED_FPS) {
    why = `Estimate only: at ${captureFps.toFixed(0)} fps there are too few positions per flight for a measured speed (60 fps or more needed).`;
  } else if (disagreement !== null) {
    if (disagreement <= 0.15 && detected >= 10 && seg.confidence >= 0.6) {
      tier = 'measured';
      why = 'Gravity scale and court scale agree within 15%, with a clean flight at 60 fps or more.';
    } else if (disagreement > 0.35) {
      why = 'Estimate: the court scale and the ball’s own scale disagree (ball high above the court, or camera not side-on).';
    } else {
      why = 'Estimate: court and gravity scales agree only roughly.';
    }
  } else {
    why += ' Calibrate the court to cross-check it.';
  }
  return { tier, kmh, why, metersPerPx: gravityScale, scaleSource: 'gravity', courtMetersPerPx: courtScale, scaleDisagreement: disagreement, t };
}

// ── Contact -> bounce average speed (works filmed from behind; needs a court calibration) ──────────

export interface HitBounceSpeed {
  tier: 'estimate' | 'unavailable';
  kmh: number | null;
  /** Metres between the contact ground point and the bounce, and the time between them. */
  meters: number | null;
  seconds: number | null;
  bounceT: number | null;
  why: string;
}

/**
 * Average ball speed from contact to the next bounce: court distance / time. Both points must be on the
 * ground for the court calibration to be valid, so the contact point used is the player's FEET (the ball
 * is above them at contact, about the same spot on the court). An AVERAGE over the flight: lower than the
 * speed off the racket (air drag), and always an estimate.
 */
export function hitToBounceSpeed(
  contactT: number,
  feet: { x: number; y: number } | null,
  bounces: Array<{ t: number; x: number; y: number }>,
  calibration: Calibration | null | undefined,
  maxFlightSec = 2.5,
  /** Filmed in slow motion: how many times slower than real life (1 = normal). Times below are video seconds. */
  slow = 1,
): HitBounceSpeed {
  const k = slow > 0 ? slow : 1;
  const none = (why: string): HitBounceSpeed => ({ tier: 'unavailable', kmh: null, meters: null, seconds: null, bounceT: null, why });
  if (!calibration) return none('Tap the court to get the contact-to-bounce speed.');
  if (!feet) return none('The player’s feet were not found at contact.');
  const b = bounces.filter((e) => e.t > contactT + 0.1 * k && e.t <= contactT + maxFlightSec * k).sort((p, q) => p.t - q.t)[0];
  if (!b) return none('No bounce found after this shot.');
  const p0 = imageToCourt(calibration, feet);
  const p1 = imageToCourt(calibration, { x: b.x, y: b.y });
  if (!p0 || !p1) return none('The court calibration cannot map these points.');
  const meters = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const seconds = (b.t - contactT) / k;
  const kmh = (meters / seconds) * 3.6;
  if (meters < 2 || meters > 32) return { tier: 'unavailable', kmh: null, meters, seconds, bounceT: b.t, why: `The bounce is ${meters.toFixed(1)} m from the player: not a plausible shot (wrong bounce, or the calibration is off).` };
  if (!(kmh > 5 && kmh < 250)) return { tier: 'unavailable', kmh: null, meters, seconds, bounceT: b.t, why: `${kmh.toFixed(0)} km/h is not plausible.` };
  return { tier: 'estimate', kmh, meters, seconds, bounceT: b.t, why: `Average from contact to bounce: ${meters.toFixed(1)} m in ${seconds.toFixed(2)} s (court calibration). Lower than the speed off the racket.` };
}
