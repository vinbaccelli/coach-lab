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
import { applyH, COURT_LENGTH, SERVICE_LINE_FROM_NET, SINGLES_WIDTH, type Pt } from '@/lib/analytics/calibration/court';
import { asFloorCalibration, projectPoint, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import { flightBelievable, flightFromHit, flightToLanding, pathNetCrossing } from '@/lib/analytics/flightLanding';
import { arcAt, arcSpeedKmh, fitFlight, netCrossing, NET_Y, type PixelObs } from '@/lib/analytics/flight3d';
import { estimateSpeed, hitToBounceSpeed } from '@/lib/analytics/speed';
import { contactHeightM, maxHeightFromFlightTime } from '@/lib/analytics/maxHeight';
import { crossingHeights, flightPixels, SKIP_AFTER_CONTACT, type CrossingHeight } from '@/lib/analytics/crossings';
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
  /** The highest point of any crossing (m): the same numbers the video shows (crossings below). */
  topHeightM: number | null;
  landed: number;
  landedIn: number;
  /**
   * One height per crossing (2026-12-21): from one change of direction (a hit, by either player) to the next, the highest point
   * of the ball (lib/analytics/crossings.ts). It replaced the flight-by-flight heights (bounce to bounce) of 2026-12-19.
   */
  crossings: CrossingHeight[];
  /** Bounces on the court that belong to no shot of the followed player (the other player's balls, or a hit nobody saw), for the map. */
  otherBounces: Array<{ t: number; court: Pt }>;
}

/** A side-view speed below this is a back view read as a side view, not a shot (see rallyInsights). */
export const MIN_SIDE_KMH = 30;
/** How far the fitted flight may miss the ball's places (px rms): 3 px in a 1280 px picture. */
const flightMissPx = (a: AnalyticsResult) => Math.max(2, (3 * Math.max(a.w, a.h)) / 1280);
/** A flight is looked at for at most this long (real seconds): see shotWindow in lib/analytics/manualBall.ts. */
const MAX_FLIGHT = 2.6;
/** How far a worked-out bounce can be off along the court (m, measured against SwingVision's). */
const PLACED_DEPTH_M = 2.5;
/** How far past the service line a seen bounce must be to call the serve out (2 px on the far side of the court). */
const SERVE_DEPTH_M = 0.6;
/** An overhead hit from behind this line (m into the court) is a serve, not a smash. */
const SERVED_FROM = 1.5;
/** A "bounce" this close to a hit (real seconds) is the racket. */
const HIT_NOT_BOUNCE_S = 0.12;
/** A bounce placed further than this outside the singles court (m) is a wrong place, not shown on the map. */
const OUT_M = 2.5;
/** A bounce on the hitter's own side later than this (real seconds) is not this shot in the net: it is the other player's ball. */
const OWN_SIDE_S = 1.2;
/** The followed player hits again within this (real seconds): the ball came back, so the shot before was in. */
const CAME_BACK_S = 4;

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
    // Which side the hitter is on: their feet on the court, else the near side (filmed from behind).
    const feetOnCourt = s.feet && floor ? applyH(floor.toCourt, s.feet) : null;
    const hitterNear = feetOnCourt ? feetOnCourt.y < NET_Y : true;
    const othersBall = (b: { t: number; x: number; y: number }) => {
      const c = floor && b.t - s.t > OWN_SIDE_S * k ? applyH(floor.toCourt, { x: b.x, y: b.y }) : null;
      return !!c && (c.y < NET_Y) === hitterNear;
    };
    const first = bounces.find((b) => b.t > s.t + 0.08 * k && b.t < limit) ?? null;
    const bounce = tapped ? { t: tapped.t, x: tapped.x, y: tapped.y } : saidNoBounce(manual, s.t, k) ? null : first && !othersBall(first) ? first : null;
    const flightEnd = bounce ? bounce.t : limit;
    const obs = flightPixels(a, s.t + SKIP_AFTER_CONTACT * k, flightEnd);

    let speedKmh: number | null = null, speedSource: SpeedSource | null = null;
    let clearanceCm: number | null = null, crossing: ShotInsight['crossing'] = null, clearanceApprox = false;
    // A real camera and a bounce on the court: the flight is tied to its landing (flightLanding.ts). The free fit below is only for a camera without a size.
    if (cal?.P && cal.real) {
      const ground = bounce && floor ? applyH(floor.toCourt, { x: bounce.x, y: bounce.y }) : null;
      // Where it was struck: the player's feet and body (the ball is hit a little in front of them).
      const hitAt = feetOnCourt ? { x: feetOnCourt.x, y: feetOnCourt.y + (hitterNear ? 0.4 : -0.4), z: contactHeightM(s.contactHeight) } : null;
      const fl = ground ? flightToLanding(cal.P, obs, { t: bounce!.t, x: ground.x, y: ground.y }, s.t, k, flightMissPx(a), hitAt) : null;
      // The landing was not seen, or does not fit: from the hit alone. A serve is tied to the service box then (KNOWN_ISSUES 156).
      const serve = !!hitAt && (s.serve || s.kind === 'overhead') && (hitterNear ? hitAt.y : COURT_LENGTH - hitAt.y) < SERVED_FROM, own = !fl && hitAt ? flightFromHit(cal.P, flightPixels(a, s.t, limit), { t: s.t, ...hitAt }, k, flightMissPx(a), serve) : null;
      const flight = fl && fl.speedKmh > 10 && fl.speedKmh < 260 ? fl : own && flightBelievable(own, serve) ? own : null;
      if (flight) {
        speedKmh = flight.speedKmh; speedSource = '3d';
        const c = pathNetCrossing(flight.path), img = c ? projectPoint(cal.P, { x: c.x, y: NET_Y, z: c.z }) : null;
        if (c && Math.abs(c.clearance) < 6) { clearanceCm = c.clearance * 100; if (img) crossing = { t: c.t, image: img }; }
      }
    } else if (cal?.P && obs.length >= 6) {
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
      // With a real camera only the bounce of THIS shot counts, and nothing slower than a real shot is said ("10 km/h" was the other player's bounce).
      const hb = hitToBounceSpeed(s.t, s.feet, cal?.real ? (bounce ? [bounce] : []) : bounces, floor, MAX_FLIGHT, k);
      if (hb.kmh !== null && (!cal?.real || hb.kmh >= MIN_SIDE_KMH)) { speedKmh = hb.kmh; speedSource = 'bounce'; }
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
        const inX = court.x >= 0 && court.x <= SINGLES_WIDTH;
        const inY = hitterNear ? court.y >= NET_Y && court.y <= COURT_LENGTH : court.y >= 0 && court.y <= NET_Y;
        inside = inX && inY;
        // On the far court 2 px are over half a metre of DEPTH (sideways it is a few centimetres): a ball that looks a little long but was
        // played back was in. A wide ball stays out.
        const next = confirmed[i + 1], cameBack = inX && hitterNear && !!next && next.t - s.t < CAME_BACK_S * k && court.y > NET_Y && court.y < COURT_LENGTH + OUT_M;
        if (!inside && cameBack && court.y > COURT_LENGTH) inside = true;
        // Worked out from the path before and after (bounceBetween.ts), or seen where the path does not agree: up to 2.5 m deep or short. In or out is only
        // said when that cannot change it, or for a seen one when the ball was played back.
        const nearLine = Math.min(Math.abs(court.y - (hitterNear ? COURT_LENGTH : 0)), Math.abs(court.y - NET_Y)) < PLACED_DEPTH_M;
        if (!tapped && first && nearLine && (first.placed || (first.unsure && !cameBack))) inside = null;
        // A serve must land before the service line, not the baseline. In between what the marks can tell, nothing is said.
        if (s.serve && inside) {
          const past = Math.abs(court.y - NET_Y) - SERVICE_LINE_FROM_NET, sure = tapped ? 0 : first?.placed || first?.unsure ? PLACED_DEPTH_M : SERVE_DEPTH_M;
          if (past > sure) inside = false; else if (past > 0) inside = null;
        }
        // Seen far behind the court, and the path does not prove it: from behind that is a ball lost at the net's white tape and found again later.
        if (!tapped && first && a.placedFor && !first.placed && !first.was && hitterNear && court.y > COURT_LENGTH + OUT_M) inside = null;
      }
      landing = { t: bounce.t, image: { x: bounce.x, y: bounce.y }, court, inside };
    }
    return { n: s.n, t: s.t, kind: s.kind, speedKmh, speedSource, clearanceCm, clearanceApprox, crossing, maxHeightM, apex, bounceSource: bounce ? (tapped ? 'you' : 'tracker') : null, landing };
  });

  const crossings = crossingHeights(a, k, { cal, net, manual });
  const otherBounces = floor ? bounces
    .filter((b) => !shots.some((s) => (s.landing && Math.abs(s.landing.t - b.t) < 0.05) || Math.abs(s.t - b.t) < HIT_NOT_BOUNCE_S * k))
    .map((b) => ({ t: b.t, court: applyH(floor.toCourt, { x: b.x, y: b.y }) }))
    .filter((b): b is { t: number; court: Pt } => !!b.court && b.court.x > -OUT_M && b.court.x < SINGLES_WIDTH + OUT_M && b.court.y > -OUT_M && b.court.y < COURT_LENGTH + OUT_M) : [];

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
    topHeightM: crossings.length ? Math.max(...crossings.map((x) => x.apexM)) : null,
    landed: landedCourt.length,
    landedIn: landedCourt.filter((s) => s.landing!.inside).length,
    crossings,
    otherBounces,
  };
}

/** The shot whose moment is "now" for the effects: the last shot at or before t (within `holdSec`). */
export function currentShot(stats: RallyStats, t: number, holdSec: number): ShotInsight | null {
  let best: ShotInsight | null = null;
  for (const s of stats.shots) if (s.t <= t && t - s.t <= holdSec) best = s;
  return best;
}
