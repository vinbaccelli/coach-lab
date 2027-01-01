'use client';

/**
 * AI Analytics "Fix the ball" — the controls under the two toggles. The user is always in control:
 *  - toggle "Fix the ball": the cursor over the main picture becomes a ball marker; the user plays or steps the video with the
 *    app's own controls and clicks the ball on any frame the track is wrong or missing. The app then follows the ball by
 *    itself (useFollowBall) until it loses it; the user's points replace the tracker's in that stretch.
 *  - toggle "Contact and bounce": the user clicks where the racket met the ball (a shot the detector missed is ADDED), or where
 *    the ball bounced. A click near a detected shot corrects that shot.
 * Everything is saved at once (lib/analytics/store.ts manual); Undo steps back. Nothing is required.
 * The picture itself is drawn by the main canvas (Canvas.setAiAnalyticsPicker + lib/analytics/drawFix.ts); this file only
 * receives the clicks. Rules and tests: lib/analytics/manualBall.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import {
  SHOT_REACH_S, addShot, manualContactFor, manualShotAt, markAbsent, markNoBounce, markNoShot, openProblems, placeBounce, placeContact, placePoint,
  removeShot, clearContact, clearShot, shotWindow, setStroke, swapStrokes, applyAuto, userBounds, deleteClick, clearAutoAround, insidePicture, noBallFrom, bestPieceAt, pruneTracker, rejectPiece, startOver, type ManualBall,
} from '@/lib/analytics/manualBall';
import { getAiAnalytics, registerAiUndo, setAiAnalytics } from '@/lib/analytics/store';
import { useFollowBall } from '@/components/aiAnalytics/useFollowBall';
import { chainFromClick } from '@/lib/analytics/ball/chain';
import { takeBounds } from '@/lib/analytics/cuts';

export type FixMode = 'ball' | 'events';
type EventKind = 'contact' | 'bounce';

const svgCursor = (svg: string, hot: number) => `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hot} ${hot}, crosshair`;
/** A yellow ball ring with a dot: the cursor while the user marks the ball. */
const BALL_CURSOR = svgCursor("<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><circle cx='16' cy='16' r='10' fill='none' stroke='black' stroke-width='5'/><circle cx='16' cy='16' r='10' fill='none' stroke='#ffd60a' stroke-width='3'/><circle cx='16' cy='16' r='2' fill='#ffd60a'/></svg>", 16);
/** A cyan cross in a ring: the cursor while the user marks a contact or a bounce. */
const EVENT_CURSOR = svgCursor("<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><path d='M16 3v26M3 16h26' stroke='black' stroke-width='5'/><path d='M16 3v26M3 16h26' stroke='#64d2ff' stroke-width='2.5'/><circle cx='16' cy='16' r='7' fill='none' stroke='#64d2ff' stroke-width='2.5'/></svg>", 16);

export interface FixBallControlsProps {
  mode: FixMode;
  result: AnalyticsResult;
  /** The analysis with the user's say applied (withManualBall). */
  shown: AnalyticsResult;
  videoSrc: string | null;
  slow: number;
  /** What the user has told the app so far (the saved copy). */
  manual: ManualBall;
  getCurrentTime: () => number;
  onSeek: (t: number) => void;
  /** Pauses the main video (pressing "Ball is wrong here" while it plays). */
  onPause?: () => void;
  /** Done on the Fix bar: switch Fix the ball off. */
  onDone?: () => void;
  setPicker: (pick: ((p: { x: number; y: number; time: number }) => void) | null, cursor?: string) => void;
  showLabels: boolean;
  /** Undo history. Kept by the panel, so it survives switching Fix the ball / Contact and bounce off and on. */
  past: ManualBall[];
  setPast: React.Dispatch<React.SetStateAction<ManualBall[]>>;
}

/** How far (real seconds, times the slow-motion factor) from the frame on screen the Delete button looks for a click of yours. */
const DELETE_REACH_S = 1;
// V2/removed 2026-12-16: a click within 3 frames of an older click used to MOVE it (dropClicksNear in manualBall.ts, kept). Clicking
// frame after frame then erased each previous click and the correction never stuck. A click now replaces only a click on the same
// frame; a stray click is prevented by "Ball is wrong here" first, and Undo.

export default function FixBallControls({ mode, result, shown, videoSrc, slow, manual, getCurrentTime, onSeek, onPause, onDone, setPicker, showLabels, past, setPast }: FixBallControlsProps) {
  const [kind, setKind] = useState<EventKind>('contact');
  /** The Fix bar's tool (2026-12-19: the user wants ball, bounces and contacts fixed in one pass, from the bar on the picture). */
  const [tool, setTool] = useState<'ball' | EventKind>('ball');
  /** Forehand or backhand for the contacts placed with the bar (the skeleton's reading got backhands wrong). */
  const [contactKind, setContactKind] = useState<'forehand' | 'backhand'>('forehand');
  // The app always follows the ball from a tap. (An ON/OFF switch for this, 2026-12-17, was removed the same day: "No ball here" now
  // clears the wrong track properly, which is what the switch was a workaround for.)
  const auto = true;
  /** "Ball is wrong here" was pressed: the next tap on the picture is the real ball. Taps do nothing otherwise (no stray clicks
   *  while stepping through the video). */
  const [armed, setArmed] = useState(false);
  /** Where the user dragged the Fix bar (viewport px, its top-left corner); null = the default place, bottom centre. */
  const [barPos, setBarPos] = useState<{ x: number; y: number } | null>(() => {
    try { const v = JSON.parse(localStorage.getItem('aa-fixbar-pos') ?? 'null'); return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null; } catch { return null; }
  });
  const barRef = useRef<HTMLDivElement | null>(null);
  const barDrag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const clampBar = (x: number, y: number) => {
    const el = barRef.current; const w = el?.offsetWidth ?? 300, h = el?.offsetHeight ?? 100;
    return { x: Math.max(0, Math.min(window.innerWidth - w, x)), y: Math.max(0, Math.min(window.innerHeight - h, y)) };
  };
  // A place kept from a bigger screen or the other orientation is pulled back inside the window.
  useEffect(() => {
    const fit = () => setBarPos((p) => (p ? clampBar(p.x, p.y) : p));
    fit(); window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The grip: a finger or the mouse drags the bar anywhere (also with Precision on: the bar is not part of the picture). */
  const gripDown = (e: React.PointerEvent) => {
    const r = barRef.current?.getBoundingClientRect(); if (!r) return;
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    barDrag.current = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
  };
  const gripMove = (e: React.PointerEvent) => {
    const d = barDrag.current; if (!d || d.id !== e.pointerId) return;
    e.preventDefault();
    setBarPos(clampBar(e.clientX - d.dx, e.clientY - d.dy));
  };
  const gripUp = (e: React.PointerEvent) => {
    const d = barDrag.current; if (!d || d.id !== e.pointerId) return;
    barDrag.current = null;
    setBarPos((p) => { try { if (p) localStorage.setItem('aa-fixbar-pos', JSON.stringify(p)); } catch { /* not kept */ } return p; });
  };
  /** The video time, re-read a few times a second in Contact and bounce, so "Shot #n: Forehand / Backhand" follows the video. */
  const [nowT, setNowT] = useState(0);
  useEffect(() => {
    if (mode !== 'events' && tool !== 'contact') return;
    const id = window.setInterval(() => setNowT((p) => { const t = getCurrentTime(); return Math.abs(t - p) > 1e-3 ? t : p; }), 300);
    return () => window.clearInterval(id);
  }, [mode, tool, getCurrentTime]);
  const [msg, setMsg] = useState<string | null>(null);
  const follower = useFollowBall(videoSrc, result);
  const frameDt = 1 / Math.max(1, result.fps);
  const problems = useMemo(() => openProblems(shown, manual, slow), [shown, manual, slow]);

  // Latest values for the click handler (it is registered once per mode, not once per render).
  // The follow started by the latest ball click: a newer click makes the older one abandon its work (and stops its video run).
  const runRef = useRef(0);
  const pendingRef = useRef<Promise<void>>(Promise.resolve());
  // The bar's Bounce / Contact tools work like "Contact and bounce" (the panel's events mode) with that kind.
  const barEvents = mode === 'ball' && tool !== 'ball';
  const effMode: FixMode = barEvents ? 'events' : mode;
  const effKind: EventKind = barEvents ? (tool as EventKind) : kind;
  const live = useRef({ kind: effKind, auto, result, shown, slow, follower, barEvents, contactKind });
  live.current = { kind: effKind, auto, result, shown, slow, follower, barEvents, contactKind };

  /** Every change goes through here: saved at once, and Undo can step back. */
  const commit = useCallback((next: ManualBall) => {
    // The state BEFORE the change is read here, now. It used to be read inside the setPast updater, which React may run later,
    // after setAiAnalytics below: the "undo" snapshot then already held the change, and one Undo seemed to do nothing.
    const before = getAiAnalytics().manual;
    setPast((p) => [...p.slice(-40), before]);
    setAiAnalytics({ manual: next });
  }, [setPast]);

  /**
   * Follow the ball from `clicks` (the user's clicks): the tracker's own pieces first (instant), then the video follow, both
   * limited to the stretch up to the next click or "not in the frame" the user already gave. `dirs` says which way(s) to go.
   * Everything the app adds is `auto` and saved without a new Undo step. A newer call, Undo or Delete abandons this one.
   */
  const startFollow = useCallback((clicks: Array<{ t: number; x: number; y: number }>, dirs: Array<'both' | 'forward' | 'backward'>) => {
    const token = ++runRef.current;
    live.current.follower.stop();
    pendingRef.current = pendingRef.current.then(async () => {
      let total = 0, first = Infinity, last = -Infinity;
      for (let i = 0; i < clicks.length; i++) {
        if (token !== runRef.current) return;
        const click = clicks[i], dir = dirs[i] ?? 'both';
        const R = live.current;
        const tol = 0.5 / Math.max(1, R.result.fps);
        const save = (pts: ReadonlyArray<{ t: number; x: number; y: number }>) => { if (pts.length) setAiAnalytics({ manual: applyAuto(getAiAnalytics().manual, pts, tol) }); };
        // Never past the user's own neighbouring answers, nor into another take (a cut: lib/analytics/cuts.ts).
        const ub = userBounds(getAiAnalytics().manual, click.t), take = takeBounds(R.result.cuts, click.t);
        const lo = Math.max(ub.lo, take.lo), hi = Math.min(ub.hi, take.hi);
        const chained = chainFromClick(pruneTracker(R.result, getAiAnalytics().manual).ball.segments, click, { frameDiagPx: Math.hypot(R.result.w, R.result.h), slow: R.slow })
          .filter((q) => q.t > lo && q.t < hi && (dir === 'both' || (dir === 'forward' ? q.t > click.t : q.t < click.t)));
        if (token !== runRef.current) return; // "No ball here", Undo or a newer tap came in meanwhile
        save(chained);
        const ahead = chained.filter((q) => q.t > click.t), behind = chained.filter((q) => q.t < click.t);
        let fwd: Array<{ t: number; x: number; y: number }> = [], back: Array<{ t: number; x: number; y: number }> = [];
        if (dir !== 'backward') {
          if (token !== runRef.current) return;
          fwd = await R.follower.run(ahead.length ? ahead[ahead.length - 1] : click, 1, R.slow, (f) => { if (token === runRef.current) save(f); }, hi);
          if (token !== runRef.current) return;
          save(fwd);
          if (R.follower.stopped()) { setMsg('Stopped. Your clicks and what the app followed so far are kept.'); return; }
        }
        if (dir !== 'forward') {
          if (token !== runRef.current) return;
          back = await R.follower.run(behind.length ? behind[0] : click, -1, R.slow, (f) => { if (token === runRef.current) save(f); }, lo);
          if (token !== runRef.current) return;
          save(back);
          if (R.follower.stopped()) { setMsg('Stopped. Your clicks and what the app followed so far are kept.'); return; }
        }
        for (const q of [...chained, ...fwd, ...back]) { total++; first = Math.min(first, q.t); last = Math.max(last, q.t); }
        first = Math.min(first, click.t); last = Math.max(last, click.t);
      }
      live.current.follower.setNote(null);
      setMsg(total
        ? `Followed the ball over ${total} frames (${first.toFixed(1)}–${last.toFixed(1)} s). Wherever the ring leaves the ball, tap the ball there, or press "No ball here" where there is none.`
        : 'The app could not follow the ball from there (it may be too small or hidden). Step a few frames on and tap the ball again.');
    });
  }, []);

  /** Undo works at any time: a follow still running is stopped first (its late points would otherwise come back after the undo). */
  const undo = (): boolean => {
    if (!past.length) return false;
    runRef.current++; live.current.follower.stop();
    setAiAnalytics({ manual: past[past.length - 1] }); setPast(past.slice(0, -1));
    setMsg('Undone.');
    return true;
  };
  // The toolbar's Undo runs this one first while these controls are open (lib/analytics/store.ts registerAiUndo).
  const undoRef = useRef(undo); undoRef.current = undo;
  useEffect(() => { registerAiUndo(() => undoRef.current()); return () => registerAiUndo(null); }, []);

  /** Delete the click of the user's nearest to the frame on screen, and what the app followed from it; follow again across the gap from its neighbours. */
  const deleteHere = () => {
    const k = Math.max(1, slow);
    const r = deleteClick(getAiAnalytics().manual, getCurrentTime(), DELETE_REACH_S * k);
    if (!r) { setMsg('No click of yours within a second of this frame. Step to the frame of the wrong click, then press Delete.'); return; }
    runRef.current++; live.current.follower.stop();
    commit(r.manual);
    const again = [r.lo, r.hi].filter((q): q is NonNullable<typeof q> => !!q);
    setMsg(`Deleted your click at ${r.removed.t.toFixed(2)} s and what the app followed from it.${again.length && auto ? ' Following the ball again between your other clicks…' : ''}`);
    if (auto && again.length) startFollow(again.map((q) => ({ t: q.t, x: q.x, y: q.y })), again.map((q) => (q === r.lo ? 'forward' : 'backward')));
  };

  /** "Yes, that's the ball": the app's guess on screen becomes the user's click (and the app follows from it). */
  const confirmGuess = () => {
    const k = Math.max(1, slow); const t = getCurrentTime();
    const g = bestPieceAt(shown.ball.segments, t, 0.6 * k, shown.w);
    if (!g) { setMsg('The app has no guess at this frame. Click the ball yourself.'); return; }
    const pt = g.points.reduce((b, q) => (Math.abs(q.t - t) < Math.abs(b.t - t) ? q : b));
    const cur = getAiAnalytics().manual;
    commit(placePoint(clearAutoAround(cur, t), { t, x: pt.x, y: pt.y }));
    setMsg('Confirmed. The app follows the ball from here.');
    if (auto) startFollow([{ t, x: pt.x, y: pt.y }], ['both']);
  };
  /** "Not the ball": that guess is hidden everywhere; the next best one (if any) shows instead. */
  const rejectGuess = () => {
    const k = Math.max(1, slow); const t = getCurrentTime();
    const g = bestPieceAt(shown.ball.segments, t, 0.6 * k, shown.w);
    if (!g) { setMsg('The app has no guess at this frame. Nothing to reject.'); return; }
    runRef.current++; live.current.follower.stop();
    commit(rejectPiece(getAiAnalytics().manual, g));
    setMsg('Hidden. If the ball is somewhere else on this frame, click it.');
  };
  /** Start from scratch: forget the app's guesses and your clicks for the ball path (contacts and bounces stay); click the ball and it follows. */
  const startFromScratch = () => {
    runRef.current++; live.current.follower.stop();
    commit(startOver(getAiAnalytics().manual));
    setMsg('Started over: the app\'s guesses are hidden. Click the ball and it follows. Undo brings everything back.');
  };

  /**
   * "No ball here": the ball track ends at the last good frame and nothing is drawn from there up to this frame. Works at any
   * time (also while the app is following: the follow is stopped). A new track starts only where the app finds a ball again or
   * you tap one (lib/analytics/manualBall.ts noBallFrom / markAbsent).
   */
  const noBallHere = () => {
    runRef.current++; live.current.follower.stop();
    const t = getCurrentTime();
    const cur = getAiAnalytics().manual;
    const trackerTimes = live.current.shown.ball.segments.filter((g) => g.track < 100000).flatMap((g) => g.points.map((q) => q.t));
    const from = noBallFrom(cur, trackerTimes, t, live.current.slow);
    commit(markAbsent(cur, t, from));
    setMsg(from === undefined ? 'No ball in this frame.' : `No ball here: the track from ${from.toFixed(2)} s to ${t.toFixed(2)} s is cleared. The ball is tracked again where the app finds it, or where you tap it.`);
  };

  useEffect(() => {
    const onPick = (p: { x: number; y: number; time: number }) => {
      const L = live.current;
      const cur = getAiAnalytics().manual;
      const k = Math.max(1, L.slow);
      setMsg(null);
      // A tap outside the picture (the black bars, the side of the screen) is not the ball: it used to be taken as a click at the
      // picture's edge (2026-12-16: a stray point at the far left made the ball jump there and could not be corrected).
      if (!insidePicture(p, L.result.w, L.result.h)) { setMsg('That tap is outside the picture. Tap the ball itself.'); return; }
      if (effMode === 'events') L.follower.setNote(null);
      if (effMode === 'ball') {
        // A tap on the picture IS the ball (no "arm" button: it blocked the next tap while the app was following). Drags pan, pinches
        // zoom (Canvas), so only a real tap gets here. The app's own points between your neighbouring answers go first.
        commit(placePoint(clearAutoAround(cur, p.time), { t: p.time, x: p.x, y: p.y }));
        setMsg('Thanks. The app follows the ball from your tap. Wrong somewhere? Tap the ball again there, or press "No ball here" where there is none.');
        // One click is enough. The app follows the ball by itself, and a later click only corrects (see startFollow above).
        startFollow([{ t: p.time, x: p.x, y: p.y }], ['both']);
        return;
      }
      if (L.kind === 'bounce') {
        const shots = L.shown.shots.filter((s) => s.n);
        let idx = -1;
        shots.forEach((s, i) => { if (s.t <= p.time + 0.05 * k) idx = i; });
        if (idx < 0) {
          // No shot before this moment (the detector found none, or this is the ball before the first contact): the bounce is
          // kept anyway and joins its shot as soon as one is marked, so the user can work in any order.
          commit({ ...cur, bounces: [...cur.bounces.filter((b) => Math.abs(b.t - p.time) > 0.05 * k), { t: p.time, x: p.x, y: p.y }] });
          setMsg('Bounce marked. It joins its shot once you mark the contact (Contact).');
          return;
        }
        commit(placeBounce(cur, shots[idx].t, shotWindow(shots[idx].t, shots[idx + 1]?.t, L.slow), { t: p.time, x: p.x, y: p.y }, L.slow));
        return;
      }
      // Contact: correct the nearest shot, or add a shot the detector missed.
      const detected = L.result.shots.filter((s) => s.n).map((s) => ({ key: s.t, at: manualContactFor(cur, s.t, L.slow)?.t ?? s.t }));
      const added = (cur.shots ?? []).map((q) => ({ key: q.t, at: q.t, added: true as const }));
      const nearest = [...detected.map((d) => ({ ...d, added: false as const })), ...added].sort((a, b) => Math.abs(a.at - p.time) - Math.abs(b.at - p.time))[0];
      // From the bar: the stroke chosen there (Forehand / Backhand) goes with the contact.
      const say = (m: ManualBall) => (L.barEvents ? setStroke(m, p.time, L.contactKind, L.slow) : m);
      const strokeWord = L.barEvents ? ` (${L.contactKind === 'forehand' ? 'forehand' : 'backhand'})` : '';
      if (nearest && Math.abs(nearest.at - p.time) <= SHOT_REACH_S * k) {
        commit(say(nearest.added ? addShot(removeShot(cur, nearest.key, L.slow), L.result, { t: p.time, x: p.x, y: p.y }, L.slow) : placeContact(cur, nearest.key, { t: p.time, x: p.x, y: p.y }, L.slow)));
        setMsg(`Contact corrected${strokeWord}.`);
      } else {
        commit(say(addShot(cur, L.result, { t: p.time, x: p.x, y: p.y }, L.slow)));
        setMsg(`Shot added here${strokeWord}. Now mark its bounce (Bounce) if you can see it.`);
      }
    };
    setPicker(onPick, effMode === 'ball' ? BALL_CURSOR : EVENT_CURSOR);
    return () => setPicker(null);
  }, [effMode, setPicker, commit, startFollow]);

  const step = (n: number) => { if (!follower.busy) onSeek(getCurrentTime() + n * frameDt); };
  const jump = (dir: 1 | -1) => {
    if (follower.busy || !problems.length) return;
    const now = getCurrentTime();
    const next = dir === 1 ? problems.find((q) => q.t > now + frameDt) ?? problems[0] : [...problems].reverse().find((q) => q.t < now - frameDt) ?? problems[problems.length - 1];
    onSeek(next.t);
  };
  // V2: kept for a later "advanced" view (see the note in the JSX below); not on the screen now.
  const v2Advanced = { step, jump, confirmGuess, rejectGuess, deleteHere }; void v2Advanced;
  const nearShotKey = () => {
    const now = getCurrentTime(); const k = Math.max(1, slow);
    const shots = shown.shots.filter((s) => s.n);
    let idx = -1; shots.forEach((s, i) => { if (s.t <= now + 0.05 * k) idx = i; });
    return idx < 0 ? null : { shots, idx };
  };

  const wrap: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, padding: showLabels ? '6px 4px' : 2 };
  const small: React.CSSProperties = { padding: '4px 8px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', fontSize: 12, cursor: 'pointer', minHeight: 30 };
  const on: React.CSSProperties = { ...small, border: '1px solid var(--cl-accent)', background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)' };
  const note: React.CSSProperties = { fontSize: 11, opacity: 0.85, lineHeight: 1.35 };
  const row: React.CSSProperties = { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' };
  const noBounce = () => { const n = nearShotKey(); if (n) commit(markNoBounce(getAiAnalytics().manual, n.shots[n.idx].t, shotWindow(n.shots[n.idx].t, n.shots[n.idx + 1]?.t, slow), slow)); };
  /** "No contact here": the shot at this frame (within SHOT_REACH_S) is not a hit. */
  const noContact = () => {
    const now = getCurrentTime(); const k = Math.max(1, slow);
    const near = shown.shots.filter((x) => x.n).some((x) => Math.abs(x.t - now) <= SHOT_REACH_S * k);
    commit(markNoShot(getAiAnalytics().manual, now, slow));
    setMsg(near ? 'No contact here: that shot is removed. Undo brings it back.' : 'No shot near this frame; nothing else changed.');
  };
  /** The shot closest to this frame (within a few reaches), for the bar's Forehand / Backhand. */
  const shotHere = () => {
    const k = Math.max(1, slow);
    return shown.shots.filter((x) => x.n).reduce<typeof shown.shots[number] | null>((b, x) => (Math.abs(x.t - nowT) <= SHOT_REACH_S * 3 * k && (!b || Math.abs(x.t - nowT) < Math.abs(b.t - nowT)) ? x : b), null);
  };
  /** The bar's Forehand / Backhand: the next contacts placed, and the shot at this frame if there is one. */
  const chooseStroke = (kind2: 'forehand' | 'backhand') => {
    setContactKind(kind2);
    const sh = shotHere();
    if (sh && sh.kind !== kind2) { commit(setStroke(getAiAnalytics().manual, sh.t, kind2, slow)); setMsg(`Shot #${sh.n} is a ${kind2}.`); }
  };

  // Fix the ball: the buttons sit on a bar OVER THE PICTURE (2026-12-16: on a phone they were below the visible part of the
  // panel and the user never saw them). The panel only says where the bar is.
  const barBtn: React.CSSProperties = { ...small, minHeight: 34, fontSize: 12.5, padding: '5px 8px' };
  const barOn: React.CSSProperties = { ...barBtn, border: '1px solid #0a84ff', background: '#0a84ff', color: '#fff', fontWeight: 700 };
  const fixBar = mode === 'ball' && typeof document !== 'undefined' ? createPortal(
    <div data-testid="aa-fix-bar" role="toolbar" aria-label="Fix the ball" ref={barRef}
      style={{ position: 'fixed', zIndex: 2000, width: 'min(560px, calc(100vw - 64px))',
        ...(barPos ? { left: barPos.x, top: barPos.y } : { left: '50%', transform: 'translateX(-50%)', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 132px)' }),
        display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 12, background: 'rgba(16,18,24,0.86)', color: '#fff', boxShadow: '0 4px 18px rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)' }}>
      <div style={{ ...row, gap: 6 }}>
        <span data-testid="aa-fix-grip" role="button" aria-label="Drag to move this bar" title="Drag to move this bar"
          onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp}
          style={{ touchAction: 'none', cursor: 'grab', userSelect: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, minHeight: 34, borderRadius: 8, background: 'rgba(255,255,255,0.14)', color: '#fff', fontSize: 16, letterSpacing: -2 }}>⋮⋮</span>
        {(['ball', 'bounce', 'contact'] as const).map((tl) => (
          <button key={tl} style={tool === tl ? barOn : barBtn} onClick={() => { setTool(tl); setMsg(null); }} aria-pressed={tool === tl} data-testid={`aa-fix-tool-${tl}`}>
            {tl === 'ball' ? 'Ball' : tl === 'bounce' ? 'Bounce' : 'Contact'}
          </button>
        ))}
        <button style={barBtn} disabled={!past.length} onClick={undo} data-testid="aa-fix-undo">Undo</button>
        <button style={{ ...barBtn, marginLeft: 'auto' }} onClick={() => { onDone?.(); }} data-testid="aa-fix-done">Done</button>
      </div>
      <div style={{ ...row, gap: 6 }}>
        {tool === 'ball' && <>
          <button style={{ ...barBtn, fontWeight: 700, background: '#ff453a', color: '#fff', border: '1px solid #ff453a' }} onClick={noBallHere} data-testid="aa-fix-absent" title="There is no ball in this frame: clears the wrong track back to the last good frame and stops it here">No ball here</button>
          <button style={barBtn} onClick={() => { if (typeof window === 'undefined' || window.confirm('Clear the whole ball track? Then tap the ball and the app follows it again. Undo brings the track back.')) { startFromScratch(); } }} data-testid="aa-fix-scratch">Clear track</button>
        </>}
        {tool === 'bounce' && <button style={{ ...barBtn, fontWeight: 700, background: '#ff453a', color: '#fff', border: '1px solid #ff453a' }} onClick={() => { noBounce(); setMsg('No bounce for this shot.'); }} data-testid="aa-fix-nobounce-bar">No bounce here</button>}
        {tool === 'contact' && <>
          <button style={contactKind === 'forehand' ? barOn : barBtn} onClick={() => chooseStroke('forehand')} aria-pressed={contactKind === 'forehand'} data-testid="aa-fix-bar-fh">Forehand</button>
          <button style={contactKind === 'backhand' ? barOn : barBtn} onClick={() => chooseStroke('backhand')} aria-pressed={contactKind === 'backhand'} data-testid="aa-fix-bar-bh">Backhand</button>
          <button style={{ ...barBtn, fontWeight: 700, background: '#ff453a', color: '#fff', border: '1px solid #ff453a' }} onClick={noContact} data-testid="aa-fix-nocontact">No contact here</button>
        </>}
      </div>
      {follower.busy && <div style={{ ...row, gap: 6 }}><span style={{ ...note, color: '#fff' }}>{follower.busy}</span><button style={barBtn} onClick={follower.stop} data-testid="aa-fix-stop">Stop</button></div>}
      <div role="status" style={{ ...note, color: '#fff', opacity: 0.95 }} data-testid="aa-fix-note">
        {msg ?? follower.note ?? (tool === 'ball' ? 'Tap the ball on any frame. No ball there? Press "No ball here".'
          : tool === 'bounce' ? 'Step to the frame where the ball touches the ground and tap that spot.'
          : 'Choose Forehand or Backhand, step to the frame where the racket meets the ball and tap that spot. A wrong hit? "No contact here".')}
      </div>
    </div>,
    document.body,
  ) : null;

  if (mode === 'ball') {
    return (
      <div style={wrap} data-testid="aa-fix-controls">
        {showLabels && <div style={note}>The Fix bar is on the picture. Done closes it.</div>}
        {fixBar}
      </div>
    );
  }

  return (
    <div style={wrap} data-testid="aa-fix-controls">
      {showLabels && (
        <div style={note}>
          {kind === 'contact' ? 'Step to the frame where the racket meets the ball and click that spot. Near a detected shot it corrects it; elsewhere it adds a shot.'
              : 'Step to the frame where the ball touches the ground and click that spot.'}
        </div>
      )}
      {(
        <>
          <div style={row}>
            <button style={kind === 'contact' ? on : small} onClick={() => setKind('contact')} data-testid="aa-fix-kind-contact">Contact</button>
            <button style={kind === 'bounce' ? on : small} onClick={() => setKind('bounce')} data-testid="aa-fix-kind-bounce">Bounce</button>
            <button style={small} onClick={noBounce} data-testid="aa-fix-nobounce">No bounce here</button>
            <button style={small} onClick={() => {
              const now = getCurrentTime(); const cur = getAiAnalytics().manual; const k = Math.max(1, slow);
              const nearAdded = (cur.shots ?? []).find((q) => Math.abs(q.t - now) <= SHOT_REACH_S * k);
              if (nearAdded) { commit(removeShot(cur, nearAdded.t, slow)); return; }
              const near = result.shots.filter((s) => s.n).find((s) => Math.abs((manualContactFor(cur, s.t, slow)?.t ?? s.t) - now) <= SHOT_REACH_S * k);
              if (near) commit(clearContact(clearShot(cur, near.t, shotWindow(near.t, undefined, slow), slow), near.t, slow));
            }}>Use the tracker here</button>
          </div>
          {(() => {
            // Forehand / backhand of the shot at this frame: the user says it (the skeleton reading is a guess).
            const now = nowT; const k = Math.max(1, slow);
            const sh = shown.shots.filter((x) => x.n).reduce<typeof shown.shots[number] | null>((b, x) => (Math.abs(x.t - now) <= SHOT_REACH_S * 3 * k && (!b || Math.abs(x.t - now) < Math.abs(b.t - now)) ? x : b), null);
            if (!sh) return <div style={note}>Step to a shot to say if it is a forehand or a backhand.</div>;
            return (
              <div style={row}>
                <span style={note}>Shot #{sh.n}:</span>
                <button style={sh.kind === 'forehand' ? on : small} onClick={() => commit(setStroke(getAiAnalytics().manual, sh.t, 'forehand', slow))} data-testid="aa-fix-fh">Forehand</button>
                <button style={sh.kind === 'backhand' ? on : small} onClick={() => commit(setStroke(getAiAnalytics().manual, sh.t, 'backhand', slow))} data-testid="aa-fix-bh">Backhand</button>
              </div>
            );
          })()}
          {shown.shots.some((x) => x.n && (x.kind === 'forehand' || x.kind === 'backhand')) && (
            <div style={row}>
              <button style={small} onClick={() => { commit(swapStrokes(getAiAnalytics().manual, shown.shots, slow)); setMsg('All forehands and backhands swapped. Undo brings them back.'); }} data-testid="aa-fix-swap">Wrong racket hand? Swap all forehands and backhands</button>
            </div>
          )}
          <div style={row}>
            <button style={small} disabled={!past.length} onClick={undo} data-testid="aa-fix-undo">Undo</button>
          </div>
        </>
      )}
      {/* V2 (removed from the screen 2026-12-16: the user found them confusing; the bottom bar's arrows step frames):
          −5 / −1 / +1 / +5 frame steps (step), ◀ ! / ! ▶ problem jumps (jump), the "Check here" list (openProblems),
          the "follow by itself" checkbox, ✓ That's the ball (confirmGuess), ✗ Not the ball (rejectGuess),
          Delete my click here (deleteHere). The functions are kept below the fold for a later "advanced" view. */}
      {(msg ?? follower.note) && <div role="status" style={{ ...note, color: 'var(--cl-accent)', fontWeight: 600 }} data-testid="aa-fix-note">{msg ?? follower.note}</div>}
    </div>
  );
}
