/**
 * AI Analytics — what each shot did (plan items C1, C2, B3-B5). Pure and unit-tested; the overlay, the stats card, the
 * placement map and the panel all read this ONE result, so their numbers always agree.
 *
 * For every confirmed shot:
 *  - speed: from the 3D flight fit when the court AND net are marked (works from behind); otherwise the side-view
 *    gravity estimate; otherwise the contact-to-bounce average. Always labelled as an estimate (no radar check yet).
 *  - net clearance: how high above the net tape the ball crossed (3D fit; needs the net marked).
 *  - landing: the first bounce after the shot, placed on the court (needs the floor marked), and whether it landed in
 *    the singles court on the other side.
 * Times are VIDEO seconds; `slow` is how many times slower than real life the video plays (1 = normal).
 */
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { StrokeKind } from '@/lib/analytics/shots';
import { applyH, COURT_LENGTH, SINGLES_WIDTH, type Pt } from '@/lib/analytics/calibration/court';
import { asFloorCalibration, projectPoint, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { arcAt, arcSpeedKmh, fitFlight, netCrossing, NET_Y, type PixelObs } from '@/lib/analytics/flight3d';
import { estimateSpeed, hitToBounceSpeed } from '@/lib/analytics/speed';
import { apexBetween, contactHeightM, maxHeightFromFlightTime } from '@/lib/analytics/maxHeight';
import { approxNetClearance, type NetRef } from '@/lib/analytics/netApprox';
import { EMPTY_MANUAL, manualBounceFor, saidNoBounce, shotWindow, type ManualBall } from '@/lib/analytics/manualBall';

export type SpeedSource = '3d' | 'side' | 'bounce';

export interface ShotInsight {
  n: number;
  t: number;
  kind: StrokeKind;
  speedKmh: number | null;
  speedSource: SpeedSource | null;
  /** Height above the net tape where the ball crossed, centimetres (negative = into the net). */
  clearanceCm: number | null;
  /** True when the clearance is the APPROXIMATE one (from the net's centre top and bottom only), not the exact camera fit. */
  clearanceApprox: boolean;
  /** Where the ball crossed the net: video time and picture position (for the label). */
  crossing: { t: number; image: Pt } | null;
  /** Highest point of the shot above the floor (m), from the time to the first bounce; works with no marks. `apex` = when and where in the picture. */
  maxHeightM: number | null;
  apex: { t: number; image: Pt } | null;
  /** Where the bounce came from: the tracker, or the user's tap. */
  bounceSource: 'tracker' | 'you' | null;
  /** First bounce after the shot. `court` needs the floor marked; `inside` = in the singles court on the far side. */
  landing: { t: number; image: Pt; court: Pt | null; inside: boolean | null } | null;
}

export interface RallyStats {
  shots: ShotInsight[];
  strokes: number;
  forehands: number;
  backhands: number;
  topKmh: number | null;
  avgKmh: number | null;
  avgClearanceCm: number | null;
  /** The highest of the shots' peaks (m). */
  topHeightM: number | null;
  landed: number;
  landedIn: number;
  /**
   * The height of every other flight with both ends known (bounce to bounce, bounce to hit, hit to hit): a hit's flight to its
   * first bounce is the shot's own maxHeightM. From the flight time, like maxHeightM (lib/analytics/maxHeight.ts apexBetween).
   */
  arcs?: ArcHeight[];
}
export interface ArcHeight { t0: number; t1: number; from: 'hit' | 'bounce'; to: 'hit' | 'bounce'; apexM: number; apex: { t: number; image: { x: number; y: number } } }

/** Contact is this far in time before the flight we fit (real seconds): the racket and the ball are one blob there. */
const SKIP_AFTER_CONTACT = 0.03;
/** A side-view speed below this is a back view read as a side view, not a shot (see rallyInsights). */
export const MIN_SIDE_KMH = 30;
/** A flight is looked at for at most this long (real seconds): see shotWindow in lib/analytics/manualBall.ts. */
const MAX_FLIGHT = 2.6;

/** The ball's seen positions after a shot, until the first bounce or the next shot. */
function flightPixels(a: AnalyticsResult, from: number, to: number): PixelObs[] {
  const out: PixelObs[] = [];
  for (const s of a.ball.segments) {
    if (s.end < from || s.start > to) continue;
    for (const p of s.points) {
      if (p.t < from || p.t > to || p.interpolated) continue;
      out.push({ t: p.t, x: p.rawX ?? p.x, y: p.rawY ?? p.y });
    }
  }
  out.sort((p, q) => p.t - q.t);
  // Overlapping pieces can repeat a frame: keep one point per time.
  return out.filter((p, i) => i === 0 || p.t - out[i - 1].t > 1e-4);
}

export function rallyInsights(a: AnalyticsResult, cal: CameraCalibration | null, slow = 1, manual: ManualBall = EMPTY_MANUAL, net: NetRef | null = null): RallyStats {
  const k = slow > 0 ? slow : 1;
  const confirmed = a.shots.filter((s) => s.n).sort((p, q) => p.t - q.t);
  const bounces = a.ball.events.filter((e) => e.kind === 'bounce').sort((p, q) => p.t - q.t);
  const floor = cal ? asFloorCalibration(cal) : null;
  const shots: ShotInsight[] = confirmed.map((s, i) => {
    // One window for the tracker's bounce AND the user's tap (lib/analytics/manualBall.ts shotWindow), so the two never disagree.
    const win = shotWindow(s.t, confirmed[i + 1]?.t, k);
    const limit = win[1];
    // What the user said wins over what the tracker found: a tapped bounce, or "no bounce in the video".
    const tapped = manualBounceFor(manual, win);
    const bounce = tapped ? { t: tapped.t, x: tapped.x, y: tapped.y } : saidNoBounce(manual, s.t, k) ? null : bounces.find((b) => b.t > s.t + 0.08 * k && b.t < limit) ?? null;
    const flightEnd = bounce ? bounce.t : limit;
    const obs = flightPixels(a, s.t + SKIP_AFTER_CONTACT * k, flightEnd);

    let speedKmh: number | null = null, speedSource: SpeedSource | null = null;
    let clearanceCm: number | null = null, crossing: ShotInsight['crossing'] = null, clearanceApprox = false;
    if (cal?.P && obs.length >= 6) {
      const fit = fitFlight(cal.P, obs, k);
      if (fit) {
        const kmh = arcSpeedKmh(fit.arc, obs[0].t);
        if (kmh > 10 && kmh < 260) { speedKmh = kmh; speedSource = '3d'; }
        const c = netCrossing(fit.arc, obs[0].t, obs[obs.length - 1].t);
        if (c && Math.abs(c.clearance) < 4) {
          clearanceCm = c.clearance * 100;
          const img = projectPoint(cal.P, arcAt(fit.arc, c.t));
          if (img) crossing = { t: c.t, image: img };
        }
      }
    }
    if (speedKmh === null) {
      const seg = a.ball.segments.find((g) => g.start >= s.t - 0.05 && g.start <= s.t + 0.3 * k);
      const sp = seg ? estimateSpeed(seg, { fps: a.fps, slow: k, calibration: floor }) : null;
      // The side-view estimate assumes a camera at the side; from behind it reads nonsense (measured on real back-view
      // clips: 6-19 km/h for full forehands). No real shot leaves the racket below ~30 km/h, so slower reads are dropped.
      if (sp && sp.kmh !== null && sp.tier !== 'unavailable' && sp.kmh >= MIN_SIDE_KMH) { speedKmh = sp.kmh; speedSource = 'side'; }
    }
    if (speedKmh === null && floor) {
      const hb = hitToBounceSpeed(s.t, s.feet, bounces, floor, MAX_FLIGHT, k);
      if (hb.kmh !== null) { speedKmh = hb.kmh; speedSource = 'bounce'; }
    }

    // No camera fit (the court is not marked) but the net's centre is: the approximate clearance from the flight time.
    if (clearanceCm === null && !cal?.P && net && bounce && obs.length >= 4) {
      const ap = approxNetClearance(net, obs, s.t, k, contactHeightM(s.contactHeight), (bounce.t - s.t) / k);
      if (ap) {
        clearanceCm = ap.clearanceM * 100; clearanceApprox = true;
        const nearest = obs.reduce((b, o) => (Math.abs(o.t - ap.t) < Math.abs(b.t - ap.t) ? o : b), obs[0]);
        crossing = { t: ap.t, image: { x: nearest.x, y: nearest.y } };
      }
    }

    // Highest point: contact -> first bounce time, the slow-motion factor and the contact height from the body. No marks needed.
    let maxHeightM: number | null = null, apex: ShotInsight['apex'] = null;
    if (bounce) {
      const mh = maxHeightFromFlightTime((bounce.t - s.t) / k, contactHeightM(s.contactHeight));
      if (mh) {
        maxHeightM = mh.apexM;
        const tApex = s.t + mh.apexAfterS * k;
        const near = obs.reduce<PixelObs | null>((b, o) => (b === null || Math.abs(o.t - tApex) < Math.abs(b.t - tApex) ? o : b), null);
        if (near && Math.abs(near.t - tApex) <= 0.35 * k) apex = { t: tApex, image: { x: near.x, y: near.y } };
        else if (obs.length >= 2) {
          // No ball seen near the computed time (a slow clip, or the user clicked every few frames): the label goes where the
          // tracked path is highest in the picture, so a number is shown whenever the shot's height is known.
          const top = obs.reduce((b, o) => (o.y < b.y ? o : b), obs[0]);
          apex = { t: top.t, image: { x: top.x, y: top.y } };
        }
      }
    }

    let landing: ShotInsight['landing'] = null;
    if (bounce) {
      const court = floor ? applyH(floor.toCourt, { x: bounce.x, y: bounce.y }) : null;
      let inside: boolean | null = null;
      if (court) {
        // Which side the hitter is on: their feet on the court, else the near side (filmed from behind).
        const feet = s.feet && floor ? applyH(floor.toCourt, s.feet) : null;
        const hitterNear = feet ? feet.y < NET_Y : true;
        const inX = court.x >= 0 && court.x <= SINGLES_WIDTH;
        const inY = hitterNear ? court.y >= NET_Y && court.y <= COURT_LENGTH : court.y >= 0 && court.y <= NET_Y;
        inside = inX && inY;
      }
      landing = { t: bounce.t, image: { x: bounce.x, y: bounce.y }, court, inside };
    }
    return { n: s.n, t: s.t, kind: s.kind, speedKmh, speedSource, clearanceCm, clearanceApprox, crossing, maxHeightM, apex, bounceSource: bounce ? (tapped ? 'you' : 'tracker') : null, landing };
  });

  // Every flight between two known ends that is not a hit's flight to its first bounce (that one is the shot's own height).
  const ends = [
    ...confirmed.map((s) => ({ t: s.t, kind: 'hit' as const, h: contactHeightM(s.contactHeight) })),
    ...bounces.map((b) => ({ t: b.t, kind: 'bounce' as const, h: 0 })),
  ].sort((p, q) => p.t - q.t).filter((e, i, arr) => i === 0 || e.t - arr[i - 1].t > 0.05 * k);
  const arcs: ArcHeight[] = [];
  for (let i = 1; i < ends.length; i++) {
    const A = ends[i - 1], B = ends[i];
    if (A.kind === 'hit' && B.kind === 'bounce') continue;
    const ap = apexBetween((B.t - A.t) / k, A.h, B.h);
    if (!ap) continue;
    const obs = flightPixels(a, A.t + SKIP_AFTER_CONTACT * k, B.t);
    if (obs.length < 2) continue;
    const tApex = A.t + ap.apexAfterS * k;
    const near = obs.reduce((b, o) => (Math.abs(o.t - tApex) < Math.abs(b.t - tApex) ? o : b), obs[0]);
    const pick = Math.abs(near.t - tApex) <= 0.35 * k ? near : obs.reduce((b, o) => (o.y < b.y ? o : b), obs[0]);
    arcs.push({ t0: A.t, t1: B.t, from: A.kind, to: B.kind, apexM: ap.apexM, apex: { t: pick === near ? tApex : pick.t, image: { x: pick.x, y: pick.y } } });
  }

  const speeds = shots.map((s) => s.speedKmh).filter((v): v is number => v !== null);
  const clear = shots.map((s) => s.clearanceCm).filter((v): v is number => v !== null);
  const landedCourt = shots.filter((s) => s.landing?.inside !== null && s.landing?.inside !== undefined);
  return {
    shots,
    strokes: shots.length,
    forehands: shots.filter((s) => s.kind === 'forehand').length,
    backhands: shots.filter((s) => s.kind === 'backhand').length,
    topKmh: speeds.length ? Math.max(...speeds) : null,
    avgKmh: speeds.length ? speeds.reduce((p, q) => p + q, 0) / speeds.length : null,
    avgClearanceCm: clear.length ? clear.reduce((p, q) => p + q, 0) / clear.length : null,
    topHeightM: shots.some((x) => x.maxHeightM !== null) || arcs.length ? Math.max(...shots.map((x) => x.maxHeightM ?? 0), ...arcs.map((x) => x.apexM)) : null,
    landed: landedCourt.length,
    landedIn: landedCourt.filter((s) => s.landing!.inside).length,
    arcs,
  };
}

/** The shot whose moment is "now" for the effects: the last shot at or before t (within `holdSec`). */
export function currentShot(stats: RallyStats, t: number, holdSec: number): ShotInsight | null {
  let best: ShotInsight | null = null;
  for (const s of stats.shots) if (s.t <= t && t - s.t <= holdSec) best = s;
  return best;
}
