/**
 * Live skeleton drawn for the PICTURE ON SCREEN (AI Track off; behind `?try=live`, KNOWN_ISSUES 131).
 *
 * Every live result describes a picture that has already left the screen: it is one detection old when it arrives and two when
 * the next one lands. lib/liveDisplay.ts continues the motion by wall time from the ARRIVAL, so the detection delay itself stays
 * visible. Here each result is stored under the media time of the picture it was made from, and the drawing asks for the media time
 * of the picture that is on screen now: a known picture is answered exactly (or between two neighbours), a new one by a short,
 * damped prediction. Everything is counted in media time, so the same rules hold at 1x, 0.5x, 0.25x and 0.1x, and a passage that
 * was seen once (at any speed) is known when it is played again.
 *
 * It also keeps the drawing calm: a joint fades instead of blinking, left and right keep their places, a single wrong place is
 * ignored, a still player shakes less, and nothing from before a jump is continued after it.
 *
 * Pure: no DOM. Coordinates are video pixels, media times are seconds, wall times are milliseconds.
 */
export interface LiveJoint { x: number; y: number; score: number; name: string; /** Strength of the drawing, 0..1; absent = 1. */ a?: number }

export interface LiveTrackRules {
  /** Prediction fades with these time constants (s): the furthest a joint is carried is speed x tau. Hands are fastest and turn soonest. */
  tauBody: number;
  tauLimb: number;
  tauHand: number;
  /** After a change of speed the prediction is cut by this much per unit of relative change (no overshoot when the player stops or turns). */
  turnCut: number;
  /** No prediction further than this (s). */
  maxAhead: number;
  /** Steps below this share of the body height are the detector's noise, not movement. */
  noise: number;
  /** Weight of a new place inside the noise. */
  calm: number;
  /** A predicted step counts fully only well above this many times the noise. */
  sure: number;
  /** A small correction by a new result is spread over this time constant (ms, wall time); 0 = at once. */
  easeMs: number;
  /** Corrections up to this share of the body height are spread; larger ones are made at once. */
  easeMax: number;
}
export const LIVE_RULES: LiveTrackRules = { tauBody: 0.15, tauLimb: 0.12, tauHand: 0.07, turnCut: 1, maxAhead: 0.3, noise: 0.008, calm: 0.6, sure: 2, easeMs: 45, easeMax: 0.03 };

/** Not drawn when the newest result of this run is further than this (s) from the picture on screen, or than three of this device's own steps up to FAR_MAX_S. */
export const FAR_S = 1;
export const FAR_MAX_S = 1.6;
/** Pictures known from an earlier run are only carried on this far (s). */
export const OLD_RUN_S = 0.15;
/** Two known pictures this close (s) answer for all pictures between them: a place between two seen ones beats any prediction. */
export const KNOWN_GAP_S = 0.8;
const KNOWN_MAX = 3000;
/** Neighbours further apart than this (s) say nothing about speed, sides or wrong places. */
const JOIN_S = 0.7;
const SPEED_SPAN_S = 0.03;
const SAME_S = 0.002;
/** The drawing's own limit (drawSkeletonOverlay). */
const SEEN = 0.2;
const FADE_IN_MS = 90;
const FADE_OUT_MS = 220;
/** A missing joint is carried along with the body this long (ms), or one and a half results of a slow detector, before it fades. */
const HOLD_MS = 160;

const TORSO = [5, 6, 11, 12];
/** Left/right pairs that change sides together. */
const CHAINS = [[5, 7, 9], [11, 13, 15]];
const isHand = (j: number) => j === 9 || j === 10;
/** Fastest believable speed in body heights per second. */
const fastest = (j: number) => (isHand(j) ? 9 : j === 7 || j === 8 || j >= 13 ? 6 : 3.5);

/**
 * The media time of the picture on screen. `shown` is what requestVideoFrameCallback last reported; currentTime runs on while a picture
 * stays (66 ms at 0.25x for 60 pictures a second), so it is only used where the browser reports nothing.
 */
export function pictureOnScreen(shown: number | null, video: { currentTime: number; seeking: boolean }): number {
  if (shown === null || !Number.isFinite(shown)) return video.currentTime;
  return video.seeking || Math.abs(video.currentTime - shown) <= 0.35 ? shown : video.currentTime;
}

interface Spot { x: number; y: number; score: number; vx: number; vy: number; turn: number; ok: boolean }
interface Known { t: number; run: number; names: string[]; spots: Spot[]; bvx: number; bvy: number }
interface XY { x: number; y: number }

export function bodyHeight(kps: readonly LiveJoint[]): number {
  let lo = Infinity, hi = -Infinity, n = 0;
  for (const k of kps) if (k.score >= SEEN) { lo = Math.min(lo, k.y); hi = Math.max(hi, k.y); n++; }
  return n >= 6 ? hi - lo : 0;
}

export class LiveTrack {
  private known: Known[] = [];
  private run = 0;
  private height = 0;
  private doubt = new Map<number, XY & { t: number }>();
  private flippedAt: Array<number | null> = [null, null];
  private alpha: number[] = [];
  private seenWall: number[] = [];
  private lastWall = 0;
  private shown: XY[] = [];
  private held: XY[] = [];
  private from: Known | null = null;
  private fromWall = 0;
  private pace = 0; // wall time between two results (ms)
  /** Was the last answer a known picture (not a prediction)? */
  lastRecalled = false;
  /** Counters for the debug panel and the tests. */
  stats = { swaps: 0, lone: 0, recalled: 0, predicted: 0 };

  constructor(private r: LiveTrackRules = LIVE_RULES) {}

  get size(): number { return this.known.length; }

  /** Another video or another player: forget everything. */
  clear(): void { this.jump(); this.known = []; this.list = null; this.height = 0; }

  /** A seek, a cut, another start: nothing is continued across it. Pictures already seen stay known. */
  jump(): void {
    this.run++; this.doubt.clear(); this.flippedAt = [null, null]; this.alpha = []; this.seenWall = []; this.lastWall = 0;
    this.shown = []; this.held = []; this.from = null; this.fromWall = 0; this.pace = 0;
  }

  /** Index of the first known picture at or after `t`. */
  private place(t: number): number {
    let lo = 0, hi = this.known.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.known[m].t < t - SAME_S) lo = m + 1; else hi = m; }
    return lo;
  }

  /** Is the picture at `t` already known, so that it needs no detection? */
  knows(t: number): boolean { const k = this.known[this.place(t)]; return !!k && Math.abs(k.t - t) <= SAME_S; }

  private list: Array<{ timeSeconds: number; keypoints: LiveJoint[] }> | null = null;
  /** Every known picture with its joints, in time order (for the tools that look up a pose by time). */
  frames(): Array<{ timeSeconds: number; keypoints: LiveJoint[] }> {
    return (this.list ??= this.known.map((k) => ({ timeSeconds: k.t, keypoints: k.spots.map((s, j) => ({ x: s.x, y: s.y, score: s.ok ? s.score : 0, name: k.names[j] })) })));
  }

  /** Is every picture from `t` to `to` answered from known ones, with no gap over 0.1 s? */
  covers(t: number, to: number): boolean {
    let i = this.place(t);
    if (!this.known[i] || this.known[i].t > t + SAME_S) i--;
    if (i < 0) return false;
    for (; this.known[i].t < to - SAME_S; i++) if (!this.known[i + 1] || this.known[i + 1].t - this.known[i].t > 0.1) return false;
    return true;
  }

  /** Which run a detection starts in: a result that arrives after a jump belongs to the run before it. */
  get runId(): number { return this.run; }

  /** Joints known close to `t`, for the detector to look where the player is; null when none. No side effects. */
  near(t: number): LiveJoint[] | null {
    const l = this.newestOfRun(t);
    const i = this.place(t);
    const k = [this.known[i], this.known[i - 1]].filter((x): x is Known => !!x && Math.abs(x.t - t) <= OLD_RUN_S).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    const from = k ?? l;
    if (!from) return null;
    // A slow detector: the player has moved on since the last result, the search moves with the body.
    const dt = k ? 0 : Math.min(0.4, t - from.t), dx = from.bvx * dt, dy = from.bvy * dt;
    return from.spots.map((s, j) => ({ x: s.x + dx, y: s.y + dy, score: s.ok ? s.score : 0, name: from.names[j] }));
  }

  /** The newest result of this run at or before `t`, unless it is too old. */
  private newestOfRun(t: number): Known | null {
    let i = this.place(t + 2 * SAME_S) - 1, n = 0, prev: Known | null = null, a: Known | null = null;
    for (; i >= 0 && n < 400 && t - this.known[i].t <= 2 * FAR_MAX_S; i--, n++) {
      if (this.known[i].run !== this.run) continue;
      if (!a) a = this.known[i]; else { prev = this.known[i]; break; }
    }
    if (!a) return null;
    return t - a.t <= Math.min(FAR_MAX_S, Math.max(FAR_S, prev ? 3 * (a.t - prev.t) : 0)) ? a : null;
  }

  /** Still fading or easing: the drawing needs another refresh although the picture is the same. */
  get settling(): boolean { return this.held.some((o) => Math.abs(o.x) + Math.abs(o.y) > 0.8) || this.alpha.some((v) => v > 0.02 && v < 1); }

  /** A result, stored under the media time of the picture it was made from. */
  push(t: number, input: readonly LiveJoint[] | null | undefined, run = this.run): void {
    if (!input?.length || !Number.isFinite(t)) return;
    const at = this.place(t), again = !!this.known[at] && Math.abs(this.known[at].t - t) <= SAME_S;
    const before = this.known[at - 1], last = before && t - before.t <= JOIN_S && before.spots.length === input.length ? before : null;
    let kps: LiveJoint[] = input.map((k) => ({ x: k.x, y: k.y, score: k.score, name: k.name }));
    const h0 = bodyHeight(kps);
    if (h0 > 0) this.height = this.height ? this.height + (h0 - this.height) * 0.1 : h0;
    const h = this.height || 300;
    if (last) kps = this.keepSides(kps, last, t, h);
    const spots = kps.map((k, j) => this.judge(k, j, t, last, at, h));
    let bvx = 0, bvy = 0, n = 0;
    for (const j of TORSO) if (spots[j]?.ok) { bvx += spots[j].vx; bvy += spots[j].vy; n++; }
    if (n) { bvx /= n; bvy /= n; } else if (last) { bvx = last.bvx; bvy = last.bvy; }
    this.list = null;
    this.known.splice(at, again ? 1 : 0, { t, run, names: kps.map((k) => k.name), spots, bvx, bvy });
    if (this.known.length > KNOWN_MAX) this.known.splice(at > KNOWN_MAX / 2 ? 0 : KNOWN_MAX, 1); // forget the far end
  }

  /** One joint of a new result: where it is kept, and how fast it goes. */
  private judge(k: LiveJoint, j: number, t: number, last: Known | null, at: number, h: number): Spot {
    const p = last?.spots[j], dt = last ? t - last.t : 0;
    const carried = (ok: boolean): Spot => ({ x: p!.x + last!.bvx * dt, y: p!.y + last!.bvy * dt, score: p!.score, vx: last!.bvx, vy: last!.bvy, turn: 0, ok });
    const fresh = (ok: boolean): Spot => ({ x: k.x, y: k.y, score: k.score, vx: last?.bvx ?? 0, vy: last?.bvy ?? 0, turn: 0, ok });
    if (k.score < SEEN || !Number.isFinite(k.x + k.y)) return p ? { ...carried(false), score: 0 } : fresh(false);
    if (!last || !p?.ok) return fresh(true);
    const ex = p.x + p.vx * dt, ey = p.y + p.vy * dt;
    const off = Math.min(Math.hypot(k.x - ex, k.y - ey), Math.hypot(k.x - p.x, k.y - p.y));
    if (off > (0.1 + fastest(j) * dt) * h) {
      // Too far for a body: believed only when the next result agrees.
      const d = this.doubt.get(j);
      if (d && t > d.t && t - d.t < JOIN_S && Math.hypot(k.x - d.x, k.y - d.y) <= (0.1 + fastest(j) * (t - d.t)) * h) { this.doubt.delete(j); return fresh(true); }
      this.doubt.set(j, { x: k.x, y: k.y, t }); this.stats.lone++;
      return carried(true);
    }
    this.doubt.delete(j);
    const n = this.r.noise * h, w = Math.min(1, this.r.calm + (1 - this.r.calm) * Math.max(0, off - n * 0.5) / n);
    const x = ex + (k.x - ex) * w, y = ey + (k.y - ey) * w;
    // Speed over at least SPEED_SPAN_S, from the kept places.
    let q: XY = p, qt = last.t;
    for (let i = at - 2; i >= 0 && t - qt < SPEED_SPAN_S && t - this.known[i].t < 0.1 && this.known[i].spots[j]?.ok; i--) { q = this.known[i].spots[j]; qt = this.known[i].t; }
    const vx = (x - q.x) / (t - qt), vy = (y - q.y) / (t - qt);
    const big = Math.max(Math.hypot(vx, vy), Math.hypot(p.vx, p.vy), 0.15 * h);
    return { x, y, score: k.score, vx, vy, turn: Math.min(2, Math.hypot(vx - p.vx, vy - p.vy) / big), ok: true };
  }

  /** Left and right keep their places: an arm or leg pair that fits clearly better the other way round is turned back. */
  private keepSides(kps: LiveJoint[], last: Known, t: number, h: number): LiveJoint[] {
    const dt = t - last.t;
    if (dt > 0.2) return kps;
    CHAINS.forEach((chain, c) => {
      let same = 0, other = 0, n = 0;
      const to = (s: Spot, k: LiveJoint) => Math.hypot(k.x - s.x - s.vx * dt, k.y - s.y - s.vy * dt);
      for (const j of chain) {
        const a = last.spots[j], b = last.spots[j + 1], p = kps[j], q = kps[j + 1];
        if (!a?.ok || !b?.ok || !p || !q || p.score < SEEN || q.score < SEEN) continue;
        same += to(a, p) + to(b, q); other += to(a, q) + to(b, p); n++;
      }
      if (n < 2 || !(same - other > 0.1 * h * n && other < 0.5 * same)) { this.flippedAt[c] = null; return; }
      if (this.flippedAt[c] === null) { this.flippedAt[c] = t; this.stats.swaps++; }
      // At most 0.4 s: a detector that insists is right (the first picture was the wrong one).
      if (Math.abs(t - this.flippedAt[c]!) > 0.4) return;
      for (const j of chain) { const p = kps[j], q = kps[j + 1]; if (!p || !q) continue; kps[j] = { ...q, name: p.name }; kps[j + 1] = { ...p, name: q.name }; }
    });
    return kps;
  }

  /** The skeleton for the picture with media time `t`, or null when nothing near it is known. `wallMs` drives fading and easing. */
  poseAt(t: number, wallMs: number): LiveJoint[] | null {
    if (!Number.isFinite(t)) return null;
    const i = this.place(t), b = this.known[i];
    const exact = !!b && Math.abs(b.t - t) <= SAME_S;
    let a: Known | undefined = exact ? b : this.known[i - 1];
    let out: LiveJoint[] | null = null, from: Known | null = null;
    this.lastRecalled = !!a && (exact || this.joins(a, b));
    if (a && (exact || this.joins(a, b))) { out = this.between(a, b, t); this.stats.recalled++; }
    else {
      // Continue from the newest result: of any run when it is very near, else of this run.
      if (a && (a.run === this.run || t - a.t > OLD_RUN_S)) a = this.newestOfRun(t) ?? undefined;
      from = a ?? null;
    }
    if (!out && a) { out = this.ahead(a, Math.min(this.r.maxAhead, t - a.t)); this.stats.predicted++; }
    if (!out) { this.shown = []; this.held = []; this.from = null; this.alpha = []; this.lastWall = 0; return null; }
    const step = this.lastWall ? Math.max(0, wallMs - this.lastWall) : 1e9; // the first drawing appears at once
    this.lastWall = wallMs;
    if (from && from !== this.from) { if (this.from && this.fromWall) this.pace = Math.min(700, wallMs - this.fromWall); this.fromWall = wallMs; }
    const hold = Math.max(HOLD_MS, 1.5 * this.pace);
    this.ease(out, from, step);
    out.forEach((k, j) => {
      const seen = k.score >= SEEN;
      if (seen) this.seenWall[j] = wallMs;
      const want = seen || (this.seenWall[j] !== undefined && wallMs - this.seenWall[j] < hold);
      const now = this.alpha[j] ?? 0, al = want ? Math.min(1, now + step / FADE_IN_MS) : Math.max(0, now - step / FADE_OUT_MS);
      this.alpha[j] = al;
      k.a = al;
      // The drawing and every reader hide a joint by its score: keep it readable while it fades, hidden when it is gone.
      k.score = al > 0.02 ? Math.max(k.score, SEEN) : Math.min(k.score, 0.1);
    });
    return out;
  }

  /** Do two known pictures belong to one movement (no cut, no other player between them)? */
  private joins(a: Known, b: Known | undefined): b is Known {
    if (!b || b.t - a.t > KNOWN_GAP_S || b.spots.length !== a.spots.length) return false;
    let d = 0, n = 0;
    for (const j of TORSO) if (a.spots[j]?.ok && b.spots[j]?.ok) { d += Math.hypot(b.spots[j].x - a.spots[j].x, b.spots[j].y - a.spots[j].y); n++; }
    return !n || d / n <= (0.1 + 3.5 * (b.t - a.t)) * (this.height || 300);
  }

  private between(a: Known, b: Known, t: number): LiveJoint[] {
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    return a.spots.map((p, j) => {
      const q = b.spots[j], name = a.names[j];
      if (p.ok === q.ok) return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, score: p.ok ? Math.min(p.score, q.score) : 0, name };
      const s = p.ok ? p : q;
      return { x: s.x, y: s.y, score: s.score, name };
    });
  }

  /** The newest known places carried `h` seconds on: the body by its own speed, arms and legs relative to it with a shorter memory, hands shortest. */
  private ahead(l: Known, h: number): LiveJoint[] {
    const r = this.r, reach = (tau: number) => tau * (1 - Math.exp(-h / tau)), body = reach(r.tauBody);
    const n = (r.sure * r.noise * (this.height || 300)) ** 2;
    return l.spots.map((s, j) => {
      const own = reach(isHand(j) ? r.tauHand : TORSO.includes(j) ? r.tauBody : r.tauLimb) / (1 + r.turnCut * s.turn);
      const dx = l.bvx * body + (s.vx - l.bvx) * own, dy = l.bvy * body + (s.vy - l.bvy) * own;
      const m = dx * dx + dy * dy, g = m > 0 ? m / (m + n) : 0; // a step no larger than the noise is no movement
      return { x: s.x + dx * g, y: s.y + dy * g, score: s.ok ? s.score : 0, name: l.names[j] };
    });
  }

  /** A new result moves the joints a little: spread small corrections, make large ones at once. */
  private ease(out: LiveJoint[], from: Known | null, stepMs: number): void {
    const { easeMs, easeMax } = this.r, h = this.height || 300;
    if (from !== this.from && this.shown.length === out.length) {
      out.forEach((k, j) => {
        const ox = this.shown[j].x - k.x, oy = this.shown[j].y - k.y, g = Math.max(0, 1 - Math.hypot(ox, oy) / h / easeMax);
        this.held[j] = { x: ox * g, y: oy * g };
      });
    }
    this.from = from;
    const keep = easeMs > 0 ? Math.exp(-Math.min(stepMs, 1e4) / easeMs) : 0;
    out.forEach((k, j) => {
      const o = this.held[j];
      if (o) { o.x *= keep; o.y *= keep; k.x += o.x; k.y += o.y; }
      this.shown[j] = { x: k.x, y: k.y };
    });
  }
}

/**
 * The drawing must not cost the video its pictures: where the browser drops some, the skeleton is redrawn at most 30 times a second for a
 * while. `heavy`: so many are lost that the second video (look-ahead) has to go. Fed with getVideoPlaybackQuality() while the video plays.
 */
export class DrawPace {
  private from: { dropped: number; total: number; at: number } | null = null;
  private calmUntil = 0;
  private bad = 0;
  /** Two windows in a row with more than 15% lost. */
  heavy = false;

  restart(): void { this.from = null; this.bad = 0; this.heavy = false; }

  /** The least time between two drawings (ms). */
  gapMs(q: { droppedVideoFrames: number; totalVideoFrames: number } | undefined, now: number): number {
    if (q) {
      const f = this.from;
      if (!f || q.totalVideoFrames < f.total) this.from = { dropped: q.droppedVideoFrames, total: q.totalVideoFrames, at: now };
      else if (now - f.at >= 500) {
        const n = q.totalVideoFrames - f.total, lost = q.droppedVideoFrames - f.dropped, share = n > 0 ? lost / n : 0;
        if (share > 0.02) this.calmUntil = now + 10_000;
        this.bad = share > 0.15 ? this.bad + 1 : 0;
        if (this.bad >= 2) this.heavy = true;
        this.from = { dropped: q.droppedVideoFrames, total: q.totalVideoFrames, at: now };
      }
    }
    return now < this.calmUntil ? 30 : 0;
  }
}
