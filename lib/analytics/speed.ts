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
import { groundScaleAt, type Calibration } from '@/lib/analytics/calibration/court';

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

  // Image y grows downward, so gravity is a POSITIVE y acceleration.
  const ay = secondDerivPoly(seg.fitY, t);
  if (!(ay > 50)) return unavailable('The flight does not curve downward as a free-flying ball must (not enough arc to measure).', t);
  const gravityScale = GRAVITY / ay;

  const vx = derivPoly(seg.fitX, t);
  const vy = derivPoly(seg.fitY, t);
  const vpx = Math.hypot(vx, vy);

  let courtScale: number | null = null;
  if (o.calibration) {
    courtScale = groundScaleAt(o.calibration, { x: evalPoly(seg.fitX, t), y: evalPoly(seg.fitY, t) }, { x: vx, y: vy });
  }
  const disagreement = courtScale ? Math.abs(gravityScale / courtScale - 1) : null;

  const kmh = vpx * gravityScale * 3.6;
  if (!(kmh > 5 && kmh < 300)) return unavailable(`The computed speed (${kmh.toFixed(0)} km/h) is not physically plausible for a tennis ball.`, t);

  let tier: SpeedTier = 'estimate';
  let why = 'Estimated from the ball’s own fall under gravity; assumes a side-on view.';
  // Phones record "60 fps" as 59.94, and measured frame timing wobbles a little below that.
  if (o.fps < MIN_MEASURED_FPS) {
    why = `Estimate only: at ${o.fps.toFixed(0)} fps there are too few positions per flight for a measured speed (60 fps or more needed).`;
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
