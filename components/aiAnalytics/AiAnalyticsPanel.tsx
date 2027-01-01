'use client';

/**
 * AI Analytics panel (toolbar screen "AI Analytics", plan items I1, I3-I5).
 *
 * Its own tool, separate from Metrics and Motion Layer:
 *  - its own analysis run (lib/analytics/runAnalysis.ts: AI Track's skeleton pipeline + ball tracking, on its
 *    own hidden video), its own results (lib/analytics/store.ts);
 *  - its own effects on the video, drawn read-only by the canvas while this panel is open
 *    (components/Canvas.tsx setAiAnalyticsOverlay; lib/analytics/overlay.ts);
 *  - its own Generate: one button that analyses the section if needed, then renders the video with the
 *    AI Analytics effects through the shared video renderer (lib/cropExport.ts exportEditedVideo). The
 *    Metrics export panel is not involved.
 *  - the section is the timeline's green handles (the same section AI Track and Metrics use);
 *  - the skeleton is drawn with the app's AI Track skeleton look (Canvas drawSkeletonOverlay), and Generate can
 *    also carry the coach's drawings and data column (Canvas drawExportOverlay), like the Metrics export.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity, ArrowUpFromLine, BarChart3, Circle, CircleDot, Clapperboard, Crosshair, Download, Film, Gauge, LayoutGrid, Loader2,
  Map as MapIcon, Mountain, MousePointerClick, Palette, Pause, PenLine, PersonStanding, Play, Share2, Sparkles, Table, Target, Timer, Trash2, Waves, X,
} from 'lucide-react';
import { placeBounces, placeKey } from '@/lib/analytics/placeBounces';
import { tryFeature } from '@/lib/tryFeature';
import { makeMovingCourtOverlay, movingInsights, steadyCalibration, sureShare } from '@/lib/analytics/calibration/steadyCourt';
import { courtOfClip, followCourtInClip, isPlaced, isStale, rememberPlaced } from '@/lib/analytics/calibration/clipCourt';
import { runAnalysis, type AnalysisProgress } from '@/lib/analytics/runAnalysis';
import { makeAnalyticsOverlay, makeCourtOverlay, analyticsPoseAt, EFFECTS, KIND_SHORT, type AiEffectKey, type AiOverlayDraw, type EffectInfo } from '@/lib/analytics/overlay';
import { nextStyle, placementMapRect, placementMapWidth, statsCardRect, RING_STYLE_LABELS, RING_STYLES, TAIL_STYLE_LABELS, TAIL_STYLES } from '@/lib/analytics/drawEffects';
import { rallyInsights } from '@/lib/analytics/rally';
import { netRefFromMarks } from '@/lib/analytics/netApprox';
import type { CanvasHandle } from '@/components/Canvas';
import { ENABLE_COURT_FINDER } from '@/lib/featureFlags';
import CourtMarkDialog, { type MarkFrame } from '@/components/aiAnalytics/CourtMarkDialog';
import FixBallControls, { type FixMode } from '@/components/aiAnalytics/FixBallControls';
import { drawFixOverlay } from '@/lib/analytics/drawFix';
import BothPlayersSection, { useBothPlayers } from '@/components/aiAnalytics/BothPlayers';
import { bounceState, shotWindow, withManualBall, trackingGaps, gapAnswered, manualBounceFor, type ManualBall } from '@/lib/analytics/manualBall';
import { calibrateCamera, MARK_LABELS } from '@/lib/analytics/calibration/camera';
import { checkAnalyzedTrack, type ColumnRow, type Rect } from '@/lib/exportOverlay';
import { FrozenPictureWatch, trackIsStill, type PictureSample } from '@/lib/analytics/frozenPicture';
import { bindAiAnalyticsVideo, getAiAnalytics, setAiAnalytics, subscribeAiAnalytics } from '@/lib/analytics/store';
import { forgetAllWork, fingerprintBlob } from '@/lib/analytics/persist';
import { loadLastAnalysis, saveLastAnalysis, savedPoseBetween, type SavedAnalysis, type SavedPose } from '@/lib/analytics/lastResult';
import { AnswerBook, forgetJob, jobKey, unfinishedJob, keepVideo, loadFinishedSkeleton, loadJob, noteJob, PlayedBook, saveFinishedSkeleton, type JobSpec, type SavedPage, type SavedSettings } from '@/lib/analytics/checkpoints';
import { finishPlayedSkeleton, readPlaybackSkeleton } from '@/lib/analytics/playbackSkeleton';
import type { BallFrame } from '@/lib/analytics/ball/track';
import type { PoseSample } from '@/lib/analytics/shots';
import { modelWorkersOn } from '@/lib/modelWorkers/client';
import { usePlayerCheck, type FindPlayers } from '@/components/aiAnalytics/PlayerCheck';
import type { LockTarget } from '@/lib/aiTrackLock';
import { recordStage } from '@/lib/restartBreadcrumb';
import { openLocal } from '@/lib/analytics/sound/readSound';
import { localFile } from '@/lib/localFiles';
import { releaseTrackModels, setDetectBook } from '@/lib/mediapipePose';
import { bodyCleanSegments } from '@/lib/analytics/bodyFilter';
import { exportEditedVideo } from '@/lib/cropExport';
import { exportQualityOptions } from '@/lib/exportEstimate';
import { drawVideoWatermark } from '@/lib/videoWatermark';

const SPEEDS = [1, 0.5, 0.25, 0.1] as const;
/** Slow-motion factors the row cycles through (8 = iPhone 240 fps played at 30 fps). */
const SLOW_FACTORS = [1, 2, 4, 8];
const slowLabel = (k: number) => (k === 1 ? 'Off' : k === 2 ? '2× (60 fps)' : k === 4 ? '4× (120 fps)' : k === 8 ? '8× (240 fps)' : `${k}×`);

const EFFECT_ICONS: Record<AiEffectKey, React.ReactNode> = {
  skeleton: <PersonStanding size={18} />, playerRing: <CircleDot size={18} />, trail: <Activity size={18} />, shots: <Target size={18} />,
  bounces: <Circle size={18} />, speeds: <Gauge size={18} />, maxHeight: <Mountain size={18} />, netClearance: <ArrowUpFromLine size={18} />, placementMap: <MapIcon size={18} />,
  statsPanel: <BarChart3 size={18} />, courtLines: <LayoutGrid size={18} />, unconfirmed: <Waves size={18} />, raw: <Circle size={18} />,
};

/** The short line the marking opens with, per effect that needs marks. */
const MARK_INTRO: Record<'net' | 'court' | 'found', string> = {
  found: 'The app found the court and the net. Check that the green lines and the dots lie on them, drag a dot that is off, then Save: net clearance switches on.',
  net: 'Net clearance: tap the TOP of the net at the centre, then where the net meets the floor right below it, then Save. That is enough for an approximate clearance. Anything more you can mark (post tops, court corners) makes it exact; none of it is required.',
  court: 'Ball placement map: mark at least 4 points on the court lines (corners and line ends you can see). More points, nearer the camera, make the map more accurate.',
};

export interface AiAnalyticsPanelProps {
  /** The uploaded video file's URL, or null (YouTube / embedded / nothing loaded). */
  videoSrc: string | null;
  /** Why this video cannot be analysed (shown instead of the controls), if it cannot. */
  blockedReason?: string | null;
  /** Current time of the main video. */
  getCurrentTime: () => number;
  /** Seek the main video (paused) to t. */
  onSeek: (t: number) => void;
  /** Play / pause the main video at a rate (review). */
  onPlay: (rate: number) => void;
  onPause: () => void;
  /** A still of the video's current frame, for marking the court. */
  getFrame: () => MarkFrame | null;
  /** Hand the canvas a read-only draw function (null = draw nothing). */
  setOverlay: (draw: AiOverlayDraw | null) => void;
  /** "Fix the ball": hands the main picture's clicks to the panel (Canvas.setAiAnalyticsPicker). */
  setPicker: (pick: ((p: { x: number; y: number; time: number }) => void) | null, cursor?: string) => void;
  /** Fold the side panel away (phone: Fix the ball works on the whole picture with its own bar). */
  onCollapsePanel?: () => void;
  /** The timeline's section (null = the whole video). */
  section: { start: number; end: number } | null;
  /** The canvas's export overlay: the coach's drawings, the AI Track skeleton look and the data column. */
  drawExportOverlay: CanvasHandle['drawExportOverlay'];
  /** The coach's own data-column rows for the export. */
  getLiveColumn: () => { rows: readonly ColumnRow[]; title: string };
  /** Toolbar expanded (icon + label rows) or the narrow icon rail. Default: labels. */
  showLabels?: boolean;
  /**
   * AI Track (the frame-exact skeleton pass, the page's runAiTrackRange) over [start, end] (null = to the end of the video) at a
   * quality; resolves to the poses kept. With these four, AI Analytics' skeleton is AI Track's (KNOWN_ISSUES 108).
   */
  runAiTrack?: (start: number, end: number | null, quality: 'fast' | 'balanced' | 'max', onFrac?: (frac: number) => void, lock?: LockTarget | null) => Promise<number>;
  /** Open the side panel again after it was folded for the player question. */
  onExpandPanel?: () => void;
  /** The people on the picture at a time, for "Is the skeleton over the player?" before the skeleton pass. */
  findPlayers?: FindPlayers;
  cancelAiTrack?: () => void;
  isRangeBaked?: (start: number, end: number | null) => boolean;
  getBakedPoseAt?: CanvasHandle['getBakedPoseAt'];
  /** A small grey copy of the picture the page's video shows now, with its time (null while seeking): is AI Track reading a frozen picture? */
  samplePicture?: () => PictureSample | null;
  /** Forget AI Track's result over a section (it was read from a frozen picture). */
  dropAiTrack?: (start: number, end: number | null) => void;
  /** The coach's drawings and the section as they are now, kept with the video while an analysis runs (phones). */
  getPage?: () => SavedPage;
  /** An analysis the phone cut off, put back by "Carry on" (CarryOn.tsx): these choices are set and Analyze is pressed. */
  carryOn?: SavedSettings | null;
  onCarriedOn?: () => void;
  /** "Include the data column" switched: the page shows (or hides) the column on the picture, so it can be moved and sized first. */
  onIncludeColumn?: (on: boolean) => void;
  /** Raised when the coach closed the column on the picture: it is not in the video either. */
  columnClosed?: number;
  /** While the column is included: what it must keep clear of in the video (the map, the stats card), so the screen shows it where the video will. */
  onColumnInVideo?: (c: { avoid: (w: number, h: number) => Rect[] } | null) => void;
}

/** The analysis speeds the coach can choose, like AI Track's: the skeleton quality (AI Track) and the ball pass's reading speed. */
const ANALYZE_SPEEDS = [
  { rate: 0.1, quality: 'max', label: '0.1×' },
  { rate: 0.25, quality: 'balanced', label: '0.25×' },
  { rate: 0.5, quality: 'fast', label: '0.5×' },
] as const;

type Phase = 'idle' | 'analyzing' | 'rendering' | 'done' | 'error';

export default function AiAnalyticsPanel({ videoSrc, blockedReason, getCurrentTime, onSeek, onPlay, onPause, getFrame, setOverlay, setPicker, section: tlSection, drawExportOverlay, getLiveColumn, showLabels = true, onCollapsePanel, runAiTrack, cancelAiTrack, isRangeBaked, getBakedPoseAt, samplePicture, dropAiTrack, onIncludeColumn, onColumnInVideo, findPlayers, onExpandPanel, getPage, carryOn, onCarriedOn, columnClosed = 0 }: AiAnalyticsPanelProps) {
  useEffect(() => { bindAiAnalyticsVideo(videoSrc); }, [videoSrc]);
  const st = useSyncExternalStore(subscribeAiAnalytics, getAiAnalytics, getAiAnalytics);
  // Every video starts clean: no clicks, marks or fixes come back from an earlier session (the user asked for this on 2026-12-16:
  // fixes from an earlier load came back by themselves and looked like better tracking). Work saved by earlier builds is removed.
  // V2: saving per video file (lib/analytics/persist.ts) could come back as an explicit "Restore my last fixes?" choice.
  useEffect(() => { forgetAllWork(); }, []);
  // V2 (disabled 2026-12-16, see above): restore and save the user's work under a fingerprint of the video file.
  // // The user's clicks and court marks are kept in the browser under a fingerprint of the video FILE, and put back when the same
  // // file is loaded again (the blob address changes at every load, which used to drop everything).
  // const fingerprint = useRef<string | null>(null);
  // useEffect(() => {
  //   fingerprint.current = null;
  //   if (!videoSrc) return;
  //   let live = true;
  //   void (async () => {
  //     try {
  //       const blob = await (await fetch(videoSrc)).blob();
  //       const fp = await fingerprintBlob(blob);
  //       if (!live) return;
  //       const saved = loadWork(fp);
  //       const cur = getAiAnalytics();
  //       if (saved && cur.src === videoSrc) {
  //         const patch: Partial<typeof cur> = {};
  //         if (isEmptyManual(cur.manual) && !isEmptyManual(saved.manual)) patch.manual = saved.manual;
  //         if (!cur.court.marks.length && saved.court) patch.court = saved.court;
  //         if (Object.keys(patch).length) setAiAnalytics(patch);
  //       }
  //       fingerprint.current = fp; // saving starts only now, so an empty start never overwrites the saved work
  //       saveWork(fp, { manual: getAiAnalytics().manual, court: getAiAnalytics().court });
  //     } catch { /* no fingerprint: the work stays in memory only */ }
  //   })();
  //   return () => { live = false; };
  // }, [videoSrc]);
  // useEffect(() => {
  //   const fp = fingerprint.current;
  //   if (!fp) return;
  //   const id = window.setTimeout(() => saveWork(fp, { manual: st.manual, court: st.court }), 400);
  //   return () => window.clearTimeout(id);
  // }, [st.manual, st.court]);
  const result = st.src === videoSrc ? st.result : null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{ label: string; frac: number }>({ label: '', frac: 0 });
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [file, setFile] = useState<{ url: string; name: string; blob: Blob } | null>(null);
  const [rate, setRate] = useState<(typeof SPEEDS)[number]>(0.25);
  const [aSpeed, setASpeed] = useState<(typeof ANALYZE_SPEEDS)[number]>(ANALYZE_SPEEDS[1]);
  /** What AI Track was last run on from here (so a different speed choice runs it again). */
  const bakedRef = useRef<{ start: number; end: number | null; quality: string; tap: string } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [incDrawings, setIncDrawings] = useState(true);
  const [incColumn, setIncColumn] = useState(false);
  useEffect(() => { if (columnClosed) setIncColumn(false); }, [columnClosed]);
  const resultVideoRef = useRef<HTMLVideoElement | null>(null);
  // What Generate was asked for and what the renderer did, so a video that is not the length of the selection says why.
  const [report, setReport] = useState<{ start: number; end: number; asked: number; used: number | null; lines: string[]; yours?: string } | null>(null);
  const [fileSec, setFileSec] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = phase === 'analyzing' || phase === 'rendering';

  // Effects on the canvas while this panel is open; nothing once it closes.
  const court = st.court;
  // A camera held by hand has a court per picture (?try=court). The coach's own marks always win: then all is as before.
  const track = court.marks.length ? undefined : result?.courtTrack;
  const cal = useMemo(() => (track ? steadyCalibration(track) : calibrateCamera(court.marks, result ? { w: result.w, h: result.h } : undefined)), [court.marks, track, result]);
  // Bounces the path proves, added once the court is marked (lib/analytics/placeBounces.ts): in small steps after the analysis, again when the marks change.
  const slowNow = court.slowFactor, placeFor = placeKey(track ? null : cal, slowNow);
  useEffect(() => {
    if (!result || !cal || !placeFor || busy || result.placedFor === placeFor) return;
    let off = false;
    void placeBounces(result, cal, slowNow, () => off, () => new Promise((r) => setTimeout(r, 0))).then((r) => { if (r && !off && getAiAnalytics().result === result) setAiAnalytics({ result: r }); }).catch((e) => console.warn('[AI Analytics] bounces', e));
    return () => { off = true; };
  }, [result, cal, placeFor, slowNow, busy]);
  // The marking dialog: closed, or open (for an effect that needs it, turned on once the marks allow it).
  // Undo history of Fix the ball / Contact and bounce: here, not in FixBallControls, which unmounts when both are off.
  const [fixPast, setFixPast] = useState<ManualBall[]>([]);
  useEffect(() => { setFixPast([]); }, [videoSrc]);
  const [markFor, setMarkFor] = useState<{ focus?: 'net' | 'court'; then?: AiEffectKey; found?: boolean } | null>(null);
  const slow = court.slowFactor;
  const netOnly = useMemo(() => netRefFromMarks(court.marks), [court.marks]);
  // The analysis plus the ball positions the user placed where the tracker lost it.
  // The tracker's pieces that move with the player (sock, shoe, wristband, hand) are left out first (lib/analytics/bodyFilter.ts),
  // so the Fix view's guess and the one-click follow never start from them (KNOWN_ISSUES 099).
  useEffect(() => { tryFeature('sound'); }, []); // remembers ?try= before the address changes
  const cleaned = useMemo(() => (result ? { ...result, ball: { ...result.ball, segments: bodyCleanSegments(result.ball.segments, result.poses, result.shots.map((s) => s.t), slow) } } : null), [result, slow]);
  const shown = useMemo(() => (cleaned ? withManualBall(cleaned, st.manual, slow) : null), [cleaned, st.manual, slow]);
  const stats = useMemo(() => (shown ? (track ? movingInsights(shown, track, slow, st.manual) : rallyInsights(shown, cal, slow, st.manual, netOnly)) : null), [shown, cal, track, slow, st.manual, netOnly]);
  // Both players (?try=players, off by default): read-only on everything above; off = nothing computed, nothing drawn. Needs a camera that stands still.
  const [playersOn, setPlayersOn] = useState(false);
  useEffect(() => { setPlayersOn(tryFeature('players')); }, []);
  const both = useBothPlayers(playersOn, result, shown, track ? null : cal, st.manual, slow, st);
  /** The "Fix the ball" toggles: off, or marking the ball, or marking contacts and bounces. */
  const [fixMode, setFixMode] = useState<FixMode | null>(null);
  // Which player the analysis follows (2026-12-16): by default the biggest person (nearest the camera); the coach can tap the
  // player who is hitting instead (a clip filmed from behind someone who is not playing). Forgotten with the video.
  const [playerTap, setPlayerTap] = useState<{ x: number; y: number } | null>(null);
  const [pickingPlayer, setPickingPlayer] = useState(false);
  useEffect(() => { setPlayerTap(null); setPickingPlayer(false); }, [videoSrc]);
  useEffect(() => {
    if (!pickingPlayer) return;
    setPicker((p) => { setPlayerTap({ x: p.x, y: p.y }); setPickingPlayer(false); }, 'crosshair');
    return () => setPicker(null);
  }, [pickingPlayer, setPicker]);
  // How many confirmed shots have no bounce (neither the tracker nor the user gave one): the user can help there.
  const needHelp = useMemo(() => {
    if (!result) return 0;
    const sh = result.shots.filter((x) => x.n);
    const covered = result.ball.segments.map((g) => [g.start, g.end] as [number, number]);
    let n = 0;
    sh.forEach((x, i) => {
      const w = shotWindow(x.t, sh[i + 1]?.t, slow);
      const tb = result.ball.events.filter((e) => e.kind === 'bounce' && e.t > w[0] && e.t < w[1]).sort((a, b) => a.t - b.t)[0];
      if (bounceState(st.manual, x.t, w, slow, !!tb) === 'missing') n += 1;
      const end = Math.min(w[1], manualBounceFor(st.manual, w)?.t ?? tb?.t ?? w[1]);
      n += trackingGaps(x.t, Math.max(w[0], x.t), end, covered, slow).filter((g) => !gapAnswered(st.manual, g)).length;
    });
    return n;
  }, [result, slow, st.manual]);
  // The data column on the picture is the one the video gets: same rows, same place (KNOWN_ISSUES 119).
  const speedsOn = st.options.speeds;
  const mapOn = st.options.placementMap && !!cal, cardOn = st.options.statsPanel && (!stats || stats.shots.length > 0);
  const playersRects = both.two ? both.avoid : null; // the two-player card and maps take the place of the map and the stats card
  const columnAvoid = useCallback((w: number, h: number): Rect[] => playersRects ? playersRects(w, h) : [
    ...(mapOn ? [placementMapRect(w, h)] : []),
    ...(cardOn ? [statsCardRect(stats, w, h, mapOn ? placementMapWidth(w, h) : 0, speedsOn)] : []),
  ], [mapOn, cardOn, stats, speedsOn, playersRects]);
  const columnShown = incColumn && st.options.skeleton;
  useEffect(() => { onColumnInVideo?.(columnShown ? { avoid: columnAvoid } : null); }, [columnShown, columnAvoid, onColumnInVideo]);
  useEffect(() => () => onColumnInVideo?.(null), [onColumnInVideo]);
  const oneDraw = useMemo<AiOverlayDraw | null>(() => {
    if (shown && track) {
      const fx = makeAnalyticsOverlay(shown, { ...st.options, courtLines: false }, cal, slow, stats ?? undefined), lines = st.options.courtLines ? makeMovingCourtOverlay(track) : null;
      return lines ? ((ctx, t, map) => { lines(ctx, t, map); fx(ctx, t, map); }) as AiOverlayDraw : fx;
    }
    return shown ? makeAnalyticsOverlay(shown, st.options, cal, slow, stats ?? undefined) : cal && st.options.courtLines ? makeCourtOverlay(cal) : null;
  }, [shown, st.options, cal, track, slow, stats]);
  const farDraw = useMemo(() => (st.options.skeleton ? both.overlay('screen') : null), [both.overlay, st.options.skeleton]);
  const baseDraw = useMemo<AiOverlayDraw | null>(() => (farDraw ? (ctx, t, map) => { farDraw(ctx, t, map); oneDraw?.(ctx, t, map); } : oneDraw), [farDraw, oneDraw]);
  // While the user fixes the ball, the ball track (green tracker, orange you), bounce rings and contact boxes are drawn on top.
  const draw = useMemo<AiOverlayDraw | null>(() => {
    if (!fixMode || !shown || !result) return baseDraw;
    return (ctx, t, map) => { baseDraw?.(ctx, t, map); drawFixOverlay(ctx, t, map, shown, st.manual, slow, result); };
  }, [baseDraw, fixMode, shown, result, st.manual, slow]);
  // The side panel folds away while the player is asked about (it covers the picture on a phone) and comes back after.
  const folded = useRef(false);
  const playerCheck = usePlayerCheck({
    find: findPlayers, setPicker, onPause,
    onShow: () => { folded.current = showLabels; onCollapsePanel?.(); },
    onDone: () => { if (folded.current) onExpandPanel?.(); folded.current = false; },
  });
  useEffect(() => { setOverlay(playerCheck.draw ?? draw); }, [draw, playerCheck.draw, setOverlay]);
  useEffect(() => () => setOverlay(null), [setOverlay]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);
  useEffect(() => () => { onPause(); }, [onPause]);
  useEffect(() => { if (resultVideoRef.current) resultVideoRef.current.playbackRate = rate; }, [rate, file]);

  // What the page is doing, for the message after a restart (phones): the step and, in tens, how far.
  const stageNow = phase === 'analyzing' || phase === 'rendering' ? `AI Analytics: ${progress.label} ${Math.floor(progress.frac * 10) * 10}%` : null;
  useEffect(() => { if (stageNow) recordStage(stageNow); }, [stageNow]);
  const fingerprint = useCallback(async (): Promise<string | null> => {
    if (!videoSrc) return null;
    const file = localFile(videoSrc) ?? (await openLocal(videoSrc));
    return typeof file === 'string' ? null : fingerprintBlob(file as Blob);
  }, [videoSrc]);
  const getDuration = useCallback(() => new Promise<number>((resolve) => {
    const v = document.createElement('video');
    const done = () => { const d = Number.isFinite(v.duration) ? v.duration : 0; v.removeAttribute('src'); v.load(); resolve(d); };
    v.preload = 'metadata'; v.onloadedmetadata = done; v.onerror = done; v.src = videoSrc ?? '';
  }), [videoSrc]);
  // The last finished analysis of this same file, kept on the device: offered, never put back by itself.
  const [saved, setSaved] = useState<SavedAnalysis | null>(null);
  useEffect(() => {
    let live = true;
    setSaved(null);
    void fingerprint().then((fp) => (fp ? loadLastAnalysis(fp) : null)).then((s) => { if (live) setSaved(s); }).catch(() => {});
    return () => { live = false; };
  }, [fingerprint]);
  const restore = () => {
    if (!saved) return;
    const now = getAiAnalytics();
    setAiAnalytics({ result: saved.result, court: now.court.marks.length ? now.court : { marks: saved.marks, slowFactor: saved.slowFactor } });
    setSaved(null);
  };

  // The section is the timeline's green handles; none set = the whole video.
  const section = useMemo(() => ({ start: tlSection ? tlSection.start : null, end: tlSection ? tlSection.end : null }), [tlSection]);

  // Review: play the section on the video at the chosen speed, looping back to its start.
  const reviewStart = result?.start ?? section.start ?? 0;
  const reviewEnd = result?.end ?? section.end ?? Infinity;
  useEffect(() => {
    if (!playing) return;
    let raf = 0; let restarting = false;
    const tick = () => {
      const t = getCurrentTime();
      if (!restarting && (t >= reviewEnd - 0.03 || t < reviewStart - 0.2)) {
        restarting = true;
        onSeek(reviewStart);
        window.setTimeout(() => { restarting = false; onPlay(rate); }, 200);
      }
      raf = requestAnimationFrame(tick);
    };
    onPlay(rate);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); };
  }, [playing, rate, reviewStart, reviewEnd, getCurrentTime, onSeek, onPlay]);
  const togglePlay = () => { if (playing) { setPlaying(false); onPause(); } else { onSeek(reviewStart); window.setTimeout(() => setPlaying(true), 150); } };
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  const sameSection = (r: typeof result) => !!r
    && Math.abs(r.start - (section.start ?? 0)) < 0.05
    && (section.end === null || Math.abs(r.end - section.end) < 0.05);

  // ?try=court (off by default): marks the app placed itself belong to their clip only.
  useEffect(() => {
    const c = getAiAnalytics().court;
    if (isStale(c.marks, videoSrc)) setAiAnalytics({ court: { ...c, marks: [] } });
  }, [videoSrc]);

  // The skeleton step, for Analyze and for switching Skeleton on: the player is checked first, then AI Track runs the section.
  // Already done (by an earlier run here, or by AI Track from the toolbar) = nothing to ask and nothing to run.
  const [resumed, setResumed] = useState(false);
  const specRef = useRef<JobSpec | null>(null);
  /** The video, the drawings and the choices as they are now, kept on the device (the same video is not written twice). */
  const keepNow = useCallback(async (fp: string) => {
    const now = getAiAnalytics(), file = localFile(videoSrc ?? '');
    if (file && getPage) await keepVideo({ fp, name: (file as File).name ?? 'video', file, page: getPage(), settings: { speed: aSpeed.label, tap: playerTap, options: now.options, court: now.court, manual: now.manual } });
  }, [videoSrc, getPage, aSpeed, playerTap]);
  const skeletonPass = useCallback(async (signal: AbortSignal) => {
    const s0 = section.start ?? 0, e0 = section.end, tapKey = JSON.stringify(playerTap);
    const b = bakedRef.current, baked = isRangeBaked?.(s0, e0);
    const mine = !!b && b.start === s0 && b.end === e0;
    const fresh = mine ? b.quality === aSpeed.quality && b.tap === tapKey && (baked ?? true) : !playerTap && baked === true;
    setResumed(false);
    // Every step's results are kept on the device as they come; what an earlier, cut-off analysis of this file finished is not run again.
    const fp = await fingerprint().catch(() => null), span = e0 ?? (await getDuration());
    const spec: JobSpec | null = specRef.current = fp ? { fp, start: s0, end: span, quality: aSpeed.quality, tap: playerTap } : null;
    const job = spec && await loadJob(jobKey(spec));
    if (spec && getPage && modelWorkersOn()) {
      setProgress({ label: 'Keeping the video on this device…', frac: 0 });
      await keepNow(spec.fp);
    }
    const chosenOf = (l: LockTarget | null | undefined) => (l?.box ? { x: (l.box.x0 + l.box.x1) / 2, y: (l.box.y0 + l.box.y1) / 2 } : null);
    type PoseAt = (t: number) => Array<{ x: number; y: number; score: number; name: string }> | null;
    const answer = (poseAt: PoseAt | null, frozen: boolean, player: { x: number; y: number } | null, poses: PoseSample[] | null = null) => ({ poseAt, frozen, player, poses, spec, job });
    if (!fresh && spec && job?.skeleton) {
      const kept = await loadFinishedSkeleton(spec);
      if (kept) { setResumed(true); return answer((t) => savedPoseBetween(kept, t), false, playerTap ?? chosenOf(job.lock)); }
    }
    // Asked first, so the coach answers at once and can leave the phone to work.
    let lock: LockTarget | null = null;
    if (runAiTrack && getBakedPoseAt && !fresh && getAiAnalytics().options.skeleton) {
      if (job && job.lock !== undefined) { lock = job.lock; setResumed(true); }
      else {
        setProgress({ label: 'Checking the player…', frac: 0 });
        lock = await playerCheck.check(s0, e0, aSpeed.quality, playerTap, signal);
        if (spec) await noteJob(spec, { lock });
      }
    }
    // AI Track's frame-exact pass over the section at the chosen speed; the ball pass then reads its poses (KNOWN_ISSUES 108).
    let poseAt: PoseAt | null = null;
    // KNOWN_ISSUES 116: on an iPhone AI Track can read one frozen picture for the whole clip. Then its skeleton is dropped and
    // read again from a playing video, as a step of its own (never with the ball model: that filled the phone's memory).
    let frozen = job?.frozen === true && !fresh;
    if (runAiTrack && getBakedPoseAt) {
      if (!fresh && !frozen) {
        const skeletonProgress = (frac: number) => setProgress({ label: `Skeleton (AI Track, ${aSpeed.label})…`, frac });
        skeletonProgress(0);
        const book = spec ? await AnswerBook.open(jobKey(spec)) : null;
        if (book?.before) setResumed(true);
        const onAbort = () => cancelAiTrack?.();
        signal.addEventListener('abort', onAbort);
        const watch = new FrozenPictureWatch();
        const look = window.setInterval(() => {
          const s = frozen ? null : samplePicture?.();
          if (s && watch.step(s)) { frozen = true; cancelAiTrack?.(); }
        }, 120);
        let kept = 0;
        setDetectBook(book);
        try { kept = await runAiTrack(s0, e0, aSpeed.quality, skeletonProgress, lock); } finally { setDetectBook(null); window.clearInterval(look); signal.removeEventListener('abort', onAbort); await book?.flush(); }
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (!frozen && kept >= 2) {
          const ts: number[] = []; for (let t = s0; t <= (e0 ?? s0 + kept); t += 0.2) if (getBakedPoseAt(t)) ts.push(t);
          if (ts.length > 1) frozen = trackIsStill(checkAnalyzedTrack(kept, ts[ts.length - 1] - ts[0], ts.map((t) => getBakedPoseAt(t))).motion, ts[ts.length - 1] - ts[0]);
        }
        if (frozen) { dropAiTrack?.(s0, e0); bakedRef.current = null; if (spec) await noteJob(spec, { frozen: true }); }
        else bakedRef.current = { start: s0, end: e0, quality: aSpeed.quality, tap: tapKey };
      }
      if (!frozen) {
        // The finished skeleton is saved BEFORE its models are closed: the phone has closed the page right here.
        const poses: SavedPose[] = [];
        for (let t = s0; t <= span + 1e-6; t += 1 / 120) { const k = getBakedPoseAt(t); if (k) poses.push({ t, kps: k.map((q) => ({ x: q.x, y: q.y, score: q.score, name: q.name ?? '' })) }); }
        if (spec && poses.length > 1 && !job?.skeleton) await saveFinishedSkeleton(spec, poses);
      }
      poseAt = frozen ? null : getBakedPoseAt;
    }
    let poses: PoseSample[] | null = null;
    if (frozen && videoSrc) {
      const label = `Skeleton (while the video plays, ${aSpeed.label})…`;
      setProgress({ label, frac: 0 });
      const book = spec ? await PlayedBook.open<PoseSample>(jobKey(spec), 'playback') : null;
      if (book?.saved.list.length) setResumed(true);
      if (job?.playback && book?.saved.list.length) poses = finishPlayedSkeleton(book.saved.list);
      else {
        poses = await readPlaybackSkeleton(videoSrc, section, {
          signal, quality: aSpeed.quality, rate: aSpeed.rate, player: playerTap ?? chosenOf(lock), saved: book?.saved.list,
          onFrac: (frac) => setProgress({ label, frac }), onRead: (list) => { void book?.add(list, []); },
        });
        await book?.add([], []); // everything is written
        if (spec) await noteJob(spec, { playback: true });
      }
    }
    // The skeleton is stored now: its models make room for the ball (their worker ends, or they are closed in the page).
    if (!fresh) { recordStage('AI Analytics: skeleton saved, freeing its memory'); await releaseTrackModels(); }
    return answer(poseAt, frozen, playerTap ?? chosenOf(lock), poses);
  }, [videoSrc, section, aSpeed, playerTap, runAiTrack, cancelAiTrack, isRangeBaked, getBakedPoseAt, samplePicture, dropAiTrack, playerCheck.check, fingerprint, getDuration, getPage]);

  const analyze = useCallback(async (signal: AbortSignal) => {
    if (!videoSrc) throw new Error('Load a video file first.');
    const { poseAt, frozen, player, poses, spec, job } = await skeletonPass(signal);
    let cameraMoves = false;
    if ((ENABLE_COURT_FINDER || tryFeature('court')) && !getAiAnalytics().court.marks.length) {
      setProgress({ label: 'Looking for the court…', frac: 0 });
      const court = job?.court ?? await courtOfClip(videoSrc, section, signal).catch(() => ({ marks: null, moves: false })), { marks, moves } = court;
      cameraMoves = moves;
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (spec && !job?.court) await noteJob(spec, { court });
      const now = getAiAnalytics();
      if (marks && !now.court.marks.length && calibrateCamera(marks)) {
        rememberPlaced(marks, videoSrc);
        setAiAnalytics({ court: { ...now.court, marks }, options: { ...now.options, placementMap: true } });
      }
    }
    const ball = spec ? await PlayedBook.open<BallFrame>(jobKey(spec), 'ball') : null;
    if (ball?.saved.list.length) setResumed(true);
    const r = await runAnalysis(videoSrc, section, {
      signal, player, rate: aSpeed.rate, poseAt, poses, skeletonQuality: aSpeed.quality,
      saved: ball?.saved.list.length ? { frames: ball.saved.list, cuts: ball.saved.cuts, done: job?.ball === true } : undefined,
      onRead: (list, cuts) => { void ball?.add(list, cuts); },
      onReadAll: async () => { await ball?.add([], []); if (spec) await noteJob(spec, { ball: true }); },
      onProgress: (p: AnalysisProgress) => setProgress({ label: `${p.stage === 'Analyzing' ? `Finding the ball (${p.rate}× speed)` : p.stage}`, frac: p.frac }),
    });
    const out: typeof r = frozen ? { ...r, skeletonFromPlayback: true } : r;
    if (cameraMoves && !getAiAnalytics().court.marks.length) {
      // Held by hand: the court of every moment that matters. Never longer than the ball took; what is not reached has no place.
      const label = 'Following the court (the camera moves)…';
      setProgress({ label, frac: 0 });
      const moments = [...r.ball.events.map((e) => e.t), ...r.shots.map((s) => s.t)];
      const found = await followCourtInClip(videoSrc, r.start, r.end, moments, Math.max(5000, r.ms), signal, (frac) => setProgress({ label, frac })).catch(() => null);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (found) { out.courtTrack = found; const now = getAiAnalytics(); setAiAnalytics({ options: { ...now.options, placementMap: true } }); }
    }
    setAiAnalytics({ result: out });
    recordStage('AI Analytics: analysis finished, saving it');
    const court = getAiAnalytics().court;
    if (spec) await saveLastAnalysis({ fp: spec.fp, result: out, marks: court.marks, slowFactor: court.slowFactor, savedAt: Date.now() });
    setSaved(null);
    if (spec) await forgetJob(jobKey(spec)); // finished and saved whole: the pieces are not needed, the next Analyze starts afresh
    return out;
  }, [videoSrc, section, playerTap, aSpeed, runAiTrack, cancelAiTrack, isRangeBaked, getBakedPoseAt, samplePicture, dropAiTrack, skeletonPass, fingerprint]);

  const onAnalyze = async () => {
    if (busy) return;
    const ac = new AbortController(); abortRef.current = ac;
    setError(null); setPhase('analyzing');
    try { await analyze(ac.signal); setPhase('idle'); }
    catch (e) { if (ac.signal.aborted) { setPhase('idle'); await dropHalfSkeleton(); return; } setError(e instanceof Error ? e.message : 'Analysis failed.'); setPhase('error'); }
  };
  /** Cancelled by the coach during the skeleton (the wrong player, say): the next Analyze asks again. Finished steps stay. */
  const dropHalfSkeleton = async () => {
    const spec = specRef.current, job = spec && await loadJob(jobKey(spec));
    if (spec && job && !job.skeleton && !job.playback) await forgetJob(jobKey(spec));
  };
  /** "Start again instead": forget what was kept and take every step anew. */
  const startAgain = async () => {
    abortRef.current?.abort();
    const spec = specRef.current;
    if (spec) await forgetJob(jobKey(spec));
    bakedRef.current = null;
    if (spec) dropAiTrack?.(section.start ?? 0, section.end);
    setResumed(false); setAgain(true);
  };
  const [again, setAgain] = useState(false);
  useEffect(() => { if (again && !busy) { setAgain(false); void onAnalyze(); } }); // eslint-disable-line react-hooks/exhaustive-deps
  // "Carry on" after the phone closed the page: the coach's choices first, then Analyze (or the finished analysis, if it was done).
  const carried = useRef<SavedSettings | null>(null);
  useEffect(() => {
    if (!carryOn || !videoSrc || busy || carried.current === carryOn) return;
    carried.current = carryOn;
    setASpeed(ANALYZE_SPEEDS.find((q) => q.label === carryOn.speed) ?? ANALYZE_SPEEDS[1]);
    setPlayerTap(carryOn.tap);
    setAiAnalytics({ options: carryOn.options, court: carryOn.court, manual: carryOn.manual });
    onCarriedOn?.();
    void (async () => {
      const fp = await fingerprint().catch(() => null), done = fp ? await loadLastAnalysis(fp) : null, open = fp ? await unfinishedJob(fp) : null;
      if (done && !open) { setAiAnalytics({ result: done.result, court: carryOn.court.marks.length ? carryOn.court : { marks: done.marks, slowFactor: done.slowFactor } }); setSaved(null); } else setAgain(true);
    })();
  }, [carryOn, videoSrc, busy, fingerprint, onCarriedOn]);

  /** I5: one button — analyse the section when needed, then render the video with the effects. */
  const onGenerate = async () => {
    if (busy || !videoSrc) return;
    const ac = new AbortController(); abortRef.current = ac;
    setError(null);
    if (file) { URL.revokeObjectURL(file.url); setFile(null); }
    setReport(null); setFileSec(null);
    try {
      let r = result;
      if (!sameSection(r)) { setPhase('analyzing'); r = await analyze(ac.signal); }
      if (!r) throw new Error('Nothing to generate.');
      // Making and saving the video is where a phone is most likely to close the page: keep what is on it first.
      const fp = modelWorkersOn() ? await fingerprint().catch(() => null) : null;
      if (fp) await keepNow(fp);
      setPhase('rendering');
      setProgress({ label: 'Generating the video…', frac: 0 });
      // The file itself when the page has it: fetching its address copies the whole video into memory once more.
      const src = localFile(videoSrc) ?? await (await fetch(videoSrc, { signal: ac.signal })).blob();
      // On a phone (coarse pointer) 720p first: the 1080p recording plus the result video was killed by the phone (memory)
      // at the end of Generate (docs/KNOWN_ISSUES.md 094).
      const phone = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
      const quality = (phone ? null : exportQualityOptions(r.w, r.h).find((q) => q.id === '1080p' && !q.disabled))
        ?? exportQualityOptions(r.w, r.h).find((q) => q.id === '720p' && !q.disabled)
        ?? exportQualityOptions(r.w, r.h)[2];
      // The skeleton, the coach's drawings and the data column come from the canvas's own export overlay (the same
      // drawing code as the Metrics export); the ball effects come from ours. The analysed player's pose is
      // preferred over any stored AI Track, so the skeleton is the player the analysis followed.
      setPlaying(false); onPause();
      const manualNow = getAiAnalytics().manual;
      const rm = withManualBall(r, manualNow, slow);
      const pair = r === result ? both.overlay('video') : null; // both players read: their card and maps instead of the one-player ones
      const own = getAiAnalytics().court.marks.length ? undefined : r.courtTrack, lines = own && st.options.courtLines ? makeMovingCourtOverlay(own) : null;
      const still = makeAnalyticsOverlay(rm, { ...st.options, skeleton: false, ...(own ? { courtLines: false } : {}), ...(pair ? { placementMap: false, statsPanel: false } : null) }, own ? steadyCalibration(own) : cal, slow, own ? movingInsights(rm, own, slow, manualNow) : rallyInsights(rm, cal, slow, manualNow, netOnly), 'video');
      const fx: typeof still = lines ? (ctx, t, map) => { lines(ctx, t, map); still(ctx, t, map); } : still;
      // What of the user's work goes into this video (shown after Generate, so a mismatch is visible at once).
      const pieces = rm.ball.segments.filter((g) => g.track >= 100000);
      const yours = `${manualNow.points.length} ball click${manualNow.points.length === 1 ? '' : 's'} in ${pieces.length} piece${pieces.length === 1 ? '' : 's'}${pieces.length ? ` (${pieces.map((g) => `${g.start.toFixed(1)}–${g.end.toFixed(1)} s`).join(', ')})` : ''}, ${manualNow.bounces.length} bounce${manualNow.bounces.length === 1 ? '' : 's'}, ${manualNow.shots?.length ?? 0} added shot${(manualNow.shots?.length ?? 0) === 1 ? '' : 's'}, ${manualNow.contacts?.length ?? 0} corrected contact${(manualNow.contacts?.length ?? 0) === 1 ? '' : 's'}`;
      const frozen = drawExportOverlay(null, r.start, 1, 1, { skeleton: false, drawings: false });
      const col = incColumn && st.options.skeleton ? getLiveColumn() : null;
      const diagLines: string[] = [];
      const out = await exportEditedVideo(src, {
        trim: { start: r.start, end: r.end },
        onDiag: (m) => { if (diagLines.length < 60 && /render start|speed probe|audio|no frame|stalled|ended|frame clock/i.test(m)) diagLines.push(m); },
        maxHeight: quality.maxHeight,
        videoBitsPerSecond: quality.videoBitsPerSecond,
        signal: ac.signal,
        pauseWhenHidden: true,
        playbackRate: speed,
        includeAudio: false,
        warmUpFirstFrame: true,
        // Each frame's overlay at that frame's own time (an iPhone's media clock drifted from the painted frame: KNOWN_ISSUES 101).
        frameClock: true,
        drawOverlay: (ctx, t, w, h) => {
          drawExportOverlay(ctx, t, w, h, {
            skeleton: st.options.skeleton,
            drawings: incDrawings,
            frozen,
            preferLivePose: true,
            livePose: (tt) => analyticsPoseAt(r!, tt),
            ...(col ? { dataColumn: { ownRows: col.rows, title: col.title, avoid: columnAvoid } } : null),
          });
          fx(ctx, t, { dx: 0, dy: 0, sx: w / r!.w, sy: h / r!.h });
          pair?.(ctx, t, { dx: 0, dy: 0, sx: w / r!.w, sy: h / r!.h });
          drawVideoWatermark(ctx, w, h);
        },
        onRenderProgress: (f) => setProgress({ label: 'Generating the video…', frac: f }),
      });
      if (ac.signal.aborted) { setPhase('idle'); return; }
      setReport({ start: r.start, end: r.end, asked: speed, used: out.ok ? out.rate ?? null : null, lines: diagLines, yours });
      if (!out.ok) throw new Error(out.error);
      const name = `anglemotion-ai-analytics-${Date.now()}.${out.ext}`;
      setFile({ url: URL.createObjectURL(out.blob), name, blob: out.blob });
      setPhase('done');
      recordStage('AI Analytics: video ready');
    } catch (e) {
      if (ac.signal.aborted) { setPhase('idle'); return; }
      setError(e instanceof Error ? e.message : 'Generate failed.');
      setPhase('error');
    }
  };

  const cancel = () => { abortRef.current?.abort(); };
  const download = () => { if (!file) return; const a = document.createElement('a'); a.href = file.url; a.download = file.name; a.click(); };
  const shareFile = useMemo(() => {
    if (!file || typeof navigator === 'undefined' || typeof File === 'undefined') return null;
    try {
      const f = new File([file.blob], file.name, { type: file.blob.type || 'video/mp4' });
      return typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }) ? f : null;
    } catch { return null; }
  }, [file]);
  const share = async () => { if (shareFile) { try { await navigator.share({ files: [shareFile], title: 'AngleMotion video' }); } catch { /* dismissed */ } } };

  const setOpt = (k: AiEffectKey, v: boolean) => setAiAnalytics({ options: { ...getAiAnalytics().options, [k]: v } });
  const hasNeeds = (e: EffectInfo) => (e.needs === 'net' ? !!cal?.P || !!netOnly : e.needs === 'court' ? !!cal : true);
  /** A toggle row: turning on an effect that needs marks it does not have opens the marking first, with a short message. */
  const toggleEffect = (e: EffectInfo) => {
    const on = st.options[e.key];
    if (!on && !hasNeeds(e)) { setMarkFor({ focus: e.needs === 'net' ? 'net' : 'court', then: e.key }); return; }
    // Net taps already set: open them to check, Save switches the effect on.
    if (!on && e.needs === 'net' && !cal?.P && netOnly) { setMarkFor({ focus: 'net', then: e.key }); return; }
    // Marks the app found and nobody has touched: the same, so that a wrong court is seen and corrected here.
    if (!on && e.key === 'netClearance' && isPlaced(court.marks)) { setMarkFor({ focus: 'net', then: e.key, found: true }); return; }
    setOpt(e.key, !on);
    // Switching the skeleton on runs AI Track on the selection, so it is there before Analyze (which then reuses it).
    if (!on && e.key === 'skeleton' && !result) void onSkeleton();
  };
  const onSkeleton = async () => {
    if (busy || !videoSrc || !runAiTrack) return;
    const ac = new AbortController(); abortRef.current = ac;
    setError(null); setPhase('analyzing');
    try { await skeletonPass(ac.signal); setPhase('idle'); }
    catch (err) { if (ac.signal.aborted) { setPhase('idle'); return; } setError(err instanceof Error ? err.message : 'The skeleton step failed.'); setPhase('error'); }
  };
  const shots = shown?.shots.filter((s) => s.n) ?? [];
  const swings = shown?.shots.filter((s) => !s.n) ?? [];
  const insightFor = (n: number) => stats?.shots.find((x) => x.n === n) ?? null;

  if (!videoSrc) {
    return <p style={note}>{blockedReason ?? 'Upload a video file to use AI Analytics.'}</p>;
  }

  const effectSub = (e: EffectInfo): string | null => {
    if (e.key === 'trail' && st.options.trail) return TAIL_STYLE_LABELS[st.options.tailStyle];
    if (e.key === 'playerRing' && st.options.playerRing) return RING_STYLE_LABELS[st.options.ringStyle];
    if (!hasNeeds(e)) return e.needs === 'net' ? 'tap to mark the net' : 'tap to mark the court';
    // Panels are drawn only in the generated video (not on the analysis screen, 2026-12-19: too crowded while fixing).
    if ((e.key === 'placementMap' || e.key === 'statsPanel') && st.options[e.key]) return 'shows in the generated video';
    if (e.key === 'netClearance' && st.options.netClearance && !cal?.P && netOnly) return '≈ approximate (net taps only)';
    if (e.key === 'netClearance' && st.options.netClearance && slow === 1) return 'slow motion? set it below';
    // A height needs a hit and the bounce (or the volley) after it (lib/analytics/crossings.ts); say what is missing instead of showing nothing.
    if (e.key === 'maxHeight' && st.options.maxHeight && stats && !stats.crossings.length) {
      if (!stats.shots.length) return 'no hit found yet · mark a Contact';
      if (!stats.shots.some((x) => x.landing)) return 'needs the bounce after a hit · mark it (Contact and bounce)';
      return slow === 1 ? 'slow motion? set it below' : 'flight time out of range: check the bounce';
    }
    // Without the court marked a height needs the bounce, and from behind the far bounce is rarely seen (2026-12-22).
    if (e.key === 'maxHeight' && st.options.maxHeight && stats && !cal?.P && stats.crossings.length < stats.shots.length) return 'mark the court: a height on every crossing';
    // The net taps are already set, so this row only switches: say where to change them (it opened nothing before).
    if (e.key === 'netClearance' && !st.options.netClearance && !cal?.P && netOnly) return 'net taps set · tap to check them';
    if (e.key === 'netClearance' && !st.options.netClearance && isPlaced(court.marks)) return 'court found by the app · tap to check it';
    return e.hint ?? null;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '0 4px 10px', fontSize: 13, color: 'var(--cl-text-primary)' }}>
      {showLabels && <p style={note}>Finds the ball, the player and every shot, then makes a video with the effects you switch on. Best filmed from behind, camera still.</p>}

      {/* ── Analyze ─────────────────────────────────────────────── */}
      <AaRow sl={showLabels} testId="aa-analyze" icon={busy && phase === 'analyzing' ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
        label={result && sameSection(result) ? 'Analyze again' : 'Analyze'} accent={!result}
        sub={busy ? `${progress.label} ${Math.round(progress.frac * 100)}%` : section.start !== null && section.end !== null ? `${section.start.toFixed(1)}–${section.end.toFixed(1)} s (green handles)` : 'whole video (or set the green handles)'}
        disabled={busy} onPress={() => void onAnalyze()} />
      <div data-testid="aa-speed" style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
        {showLabels && <span style={{ ...note, margin: 0 }}>Speed:</span>}
        {ANALYZE_SPEEDS.map((o) => (
          <button key={o.label} type="button" disabled={busy} onClick={() => setASpeed(o)} aria-pressed={aSpeed.rate === o.rate} data-testid={`aa-speed-${o.rate}`}
            style={{ padding: '4px 8px', borderRadius: 6, fontSize: 12, border: `1px solid ${aSpeed.rate === o.rate ? 'var(--cl-accent)' : 'var(--cl-border-subtle)'}`, background: aSpeed.rate === o.rate ? 'var(--cl-accent)' : 'transparent', color: aSpeed.rate === o.rate ? '#fff' : 'var(--cl-text-primary)', cursor: busy ? 'default' : 'pointer' }}>
            {o.label}
          </button>
        ))}
        {showLabels && <span style={{ ...note, margin: 0 }}>slower = better skeleton</span>}
      </div>
      <AaRow sl={showLabels} testId="aa-player" icon={<PersonStanding size={18} />} label={pickingPlayer ? 'Tap the player… (cancel)' : 'Player to follow'} active={pickingPlayer}
        sub={pickingPlayer ? 'tap the player who is hitting, on the picture' : playerTap ? `the one you tapped${result ? ' · press Analyze again' : ''}` : 'nearest the camera · tap to choose'}
        disabled={busy} onPress={() => { if (pickingPlayer) { setPickingPlayer(false); return; } onPause(); setFixMode(null); setPickingPlayer(true); }} />
      {playerCheck.bar}
      {resumed && showLabels && <p role="status" data-testid="aa-resumed" style={note}>Carrying on from what was saved before.{' '}<button type="button" data-testid="aa-start-again" onClick={() => void startAgain()} style={{ border: 'none', background: 'none', padding: '6px 0', font: 'inherit', color: 'var(--cl-accent)', textDecoration: 'underline', cursor: 'pointer' }}>Start again instead</button></p>}
      {!busy && !result && saved && <AaRow sl={showLabels} testId="aa-restore" icon={<Download size={18} />} label="Bring back your last analysis" accent sub="of this same video, no waiting" onPress={restore} />}
      {busy && <AaRow sl={showLabels} testId="aa-cancel" icon={<X size={18} />} label="Cancel" onPress={cancel} />}
      {busy && (
        <div style={{ height: 4, background: 'var(--cl-border-subtle)', borderRadius: 2 }}>
          <div style={{ height: 4, width: `${Math.round(progress.frac * 100)}%`, background: 'var(--cl-accent)', borderRadius: 2 }} />
        </div>
      )}
      {error && <p role="alert" style={{ ...note, color: '#c62828' }}>{showLabels ? error : '!'}</p>}
      {result?.skeletonFromPlayback && showLabels && <p role="status" data-testid="aa-skeleton-playback" style={note}>This phone froze the picture during the skeleton step, so the skeleton was read while the video played.</p>}
      {result?.heatMs === null && showLabels && <p role="status" data-testid="aa-older-ball" style={note}>This device is too slow for our new ball model, so the older one was used.</p>}
      {result?.stoppedEarly && showLabels && <p role="alert" style={{ ...note, color: '#c62828' }}>This device stopped delivering video frames at {result.end.toFixed(1)} s, so only the part up to there was analysed. Try again, or select a shorter section.</p>}
      {result && showLabels && (
        <div style={note}>{shots.length} shots · {result.ball.segments.length} ball flights · {result.ball.events.filter((e) => e.kind === 'bounce').length} bounces · skeleton on {result.frames.length ? Math.round(100 * Math.min(1, result.poses.length / result.frames.length)) : 0}% of frames</div>
      )}
      {result?.contacts && result.rallies && showLabels && (
        <p role="status" data-testid="aa-heard" style={note}>With the sound: {result.contacts.filter((c) => c.who === 'near').length} hits of this player, {result.contacts.filter((c) => c.who === 'far').length} of the other · longest rally {Math.max(0, ...result.rallies.map((r) => r.hits))} hits</p>
      )}
      {/* The skeleton came out on few frames (2026-12-20: on a phone it showed one frozen pose): say so instead of drawing it wrong. */}
      {result && showLabels && result.frames.length > 30 && result.poses.length < 0.5 * result.frames.length && (
        <p role="alert" style={{ ...note, color: '#c62828' }}>The skeleton was found on only {Math.round(100 * result.poses.length / result.frames.length)}% of the frames. Try Analyze again at a slower speed (0.1×).</p>
      )}

      {result && (
        <>
          <AaRow sl={showLabels} testId="aa-fixball" switchRole icon={<MousePointerClick size={18} />} label="Fix the ball" active={fixMode === 'ball'} accent={needHelp > 0 && fixMode !== 'ball'}
            sub={fixMode === 'ball' ? 'on: use the bar on the picture' : st.manual.points.length ? 'your corrections are used' : 'ball track wrong somewhere? correct it'}
            disabled={busy} onPress={() => { if (fixMode !== 'ball') { onPause(); onCollapsePanel?.(); } setPickingPlayer(false); setFixMode(fixMode === 'ball' ? null : 'ball'); }} />
          <AaRow sl={showLabels} testId="aa-fixevents" switchRole icon={<Crosshair size={18} />} label="Contact and bounce" active={fixMode === 'events'}
            sub={fixMode === 'events' ? 'on: click contact or bounce' : st.manual.bounces.length || st.manual.none.length || st.manual.shots?.length || st.manual.contacts?.length ? 'your marks are used' : 'add or correct a hit or a bounce'}
            disabled={busy} onPress={() => { if (fixMode !== 'events') onPause(); setPickingPlayer(false); setFixMode(fixMode === 'events' ? null : 'events'); }} />
          {fixMode && shown && (
            <FixBallControls mode={fixMode} result={cleaned ?? result} shown={shown} videoSrc={videoSrc} slow={slow} manual={st.manual}
              getCurrentTime={getCurrentTime} onSeek={onSeek} onPause={onPause} onDone={() => setFixMode(null)} setPicker={setPicker} showLabels={showLabels} past={fixPast} setPast={setFixPast} />
          )}
        </>
      )}

      {playersOn && result && (
        <BothPlayersSection Row={AaRow} sl={showLabels} videoSrc={videoSrc} result={result} cal={track ? null : cal} both={both} slow={slow} busy={busy}
          getCurrentTime={getCurrentTime} onSeek={onSeek} onMark={() => setMarkFor({ focus: 'court' })} />
      )}

      {/* ── Effects: one switch each, like Motion Layer ─────────────────────── */}
      <AaTitle sl={showLabels}>Effects</AaTitle>
      {EFFECTS.map((e) => (
        <div key={e.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <AaRow sl={showLabels} testId={`aa-fx-${e.key}`} switchRole icon={EFFECT_ICONS[e.key]} label={e.label} sub={effectSub(e)} active={st.options[e.key]} onPress={() => toggleEffect(e)} />
          {e.key === 'trail' && st.options.trail && (
            <AaRow sl={showLabels} testId="aa-tail-style" icon={<Palette size={16} />} label="Tail style" sub={TAIL_STYLE_LABELS[st.options.tailStyle]}
              onPress={() => setAiAnalytics({ options: { ...st.options, tailStyle: nextStyle(TAIL_STYLES, st.options.tailStyle) } })} />
          )}
          {e.key === 'playerRing' && st.options.playerRing && (
            <AaRow sl={showLabels} testId="aa-ring-style" icon={<Palette size={16} />} label="Circle style" sub={RING_STYLE_LABELS[st.options.ringStyle]}
              onPress={() => setAiAnalytics({ options: { ...st.options, ringStyle: nextStyle(RING_STYLES, st.options.ringStyle) } })} />
          )}
        </div>
      ))}

      {/* ── Court, net and camera ───────────────────────────────── */}
      <AaTitle sl={showLabels}>Court and camera</AaTitle>
      <AaRow sl={showLabels} testId="aa-mark" icon={<Crosshair size={18} />} label={track ? 'Court followed' : cal ? 'Court marked' : 'Mark court and net'} active={!!cal}
        sub={track ? `the camera moves: court found on ${Math.round(100 * sureShare(track))}% of the pictures · no net clearance · tap to mark one picture by hand` : !cal && netOnly ? 'net marked (taps saved) · tap to re-mark or add the court' : cal ? `${isPlaced(court.marks) ? 'found by the app, tap to check · ' : ''}${cal.floorMarks} floor${cal.P ? ` + ${cal.raisedMarks} net` : ', net not marked'} · ${cal.rmsPx.toFixed(1)} px${cal.worst.px > 4 ? ` · check ${MARK_LABELS[cal.worst.name]}` : ''}` : 'for net clearance, placement map, speed from behind'}
        disabled={busy} onPress={() => setMarkFor({})} />
      {court.marks.length > 0 && showLabels && (
        <AaRow sl={showLabels} testId="aa-clear-marks" icon={<Trash2 size={18} />} label="Clear marks" destructive disabled={busy} onPress={() => setAiAnalytics({ court: { ...court, marks: [] } })} />
      )}
      <AaRow sl={showLabels} testId="aa-slow" icon={<Timer size={18} />} label="Slow motion" active={slow > 1}
        sub={slowLabel(slow)} disabled={busy}
        onPress={() => { const i = SLOW_FACTORS.indexOf(slow); setAiAnalytics({ court: { ...court, slowFactor: SLOW_FACTORS[(i + 1) % SLOW_FACTORS.length] } }); }} />

      {/* ── Review ──────────────────────────────────────────────── */}
      {result && (
        <>
          <AaTitle sl={showLabels}>Review</AaTitle>
          <AaRow sl={showLabels} testId="aa-play" icon={playing ? <Pause size={18} /> : <Play size={18} />} label={playing ? 'Pause' : 'Play the section'} active={playing} disabled={busy} onPress={togglePlay} />
          <AaRow sl={showLabels} testId="aa-rate" icon={<Gauge size={18} />} label="Review speed" sub={`${rate}×`} onPress={() => setRate(SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length])} />
        </>
      )}

      {/* ── Generate ────────────────────────────────────────────── */}
      <AaTitle sl={showLabels}>Generate video</AaTitle>
      <AaRow sl={showLabels} testId="aa-generate" icon={busy && phase === 'rendering' ? <Loader2 size={18} className="animate-spin" /> : <Clapperboard size={18} />} label="Generate" accent
        sub={busy && phase === 'rendering' ? `${Math.round(progress.frac * 100)}%` : `${section.start !== null && section.end !== null ? `${section.start.toFixed(1)}–${section.end.toFixed(1)} s` : 'whole video'} · ${result && sameSection(result) ? 'with the effects switched on' : 'analyzes first, then generates'}`}
        disabled={busy} onPress={() => void onGenerate()} />
      <AaRow sl={showLabels} testId="aa-inc-drawings" switchRole icon={<PenLine size={18} />} label="Include my drawings" active={incDrawings} onPress={() => setIncDrawings(!incDrawings)} />
      <AaRow sl={showLabels} testId="aa-inc-column" switchRole icon={<Table size={18} />} label="Include the data column" sub={incColumn ? 'on the picture, as in the video: drag it, pull its corner to resize' : 'needs the skeleton'} active={incColumn} onPress={() => { const next = !incColumn; setIncColumn(next); onIncludeColumn?.(next); }} />
      <AaRow sl={showLabels} testId="aa-video-speed" icon={<Film size={18} />} label="Video speed" sub={`${speed}×`} disabled={busy} onPress={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} />
      {showLabels && <div style={note}>The video is silent for now.</div>}
      {file && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {showLabels && (
            <video ref={resultVideoRef} src={file.url} controls playsInline loop style={{ width: '100%', borderRadius: 8, background: '#000' }}
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; setFileSec(Number.isFinite(d) ? d : null); }} />
          )}
          {showLabels && report && (() => {
            const selected = report.end - report.start;
            const used = report.used ?? report.asked;
            const expected = selected / used;
            const short = fileSec !== null && Math.abs(fileSec - expected) > Math.max(0.5, 0.04 * expected);
            return (
              <div style={{ ...note, color: short ? '#c62828' : undefined }}>
                Selected {report.start.toFixed(2)}–{report.end.toFixed(2)} s ({selected.toFixed(1)} s) at {used}× → should be {expected.toFixed(1)} s.
                {fileSec !== null ? ` Generated: ${fileSec.toFixed(1)} s.` : ' Generated length not readable by this browser.'}
                {report.used !== null && report.used !== report.asked ? ` This device could not play at ${report.asked}×; it used ${report.used}×.` : ''}
                {report.yours ? <div data-testid="aa-yours">Your work in this video: {report.yours}.</div> : null}
                {short && (
                  <details style={{ marginTop: 4 }}>
                    <summary style={{ cursor: 'pointer' }}>The video is not the length selected. Details to send to Vin</summary>
                    <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, margin: '4px 0' }}>{[`selected ${report.start.toFixed(3)}-${report.end.toFixed(3)} s, asked ${report.asked}x, used ${used}x, generated ${fileSec?.toFixed(2)} s`, ...report.lines].join('\n')}</pre>
                    <button style={btn} onClick={() => { try { void navigator.clipboard.writeText(document.querySelector('details[open] pre')?.textContent ?? ''); } catch { /* copy by hand */ } }}>Copy</button>
                  </details>
                )}
              </div>
            );
          })()}
          {showLabels && (
            <AaRow sl={showLabels} testId="aa-preview-rate" icon={<Gauge size={18} />} label="Preview speed" sub={`${rate}×`} onPress={() => setRate(SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length])} />
          )}
          <AaRow sl={showLabels} testId="aa-download" icon={<Download size={18} />} label="Download" onPress={download} />
          {shareFile && <AaRow sl={showLabels} testId="aa-share" icon={<Share2 size={18} />} label="Share / Save" onPress={() => void share()} />}
        </div>
      )}

      {/* ── Shots ───────────────────────────────────────────────── */}
      {result && showLabels && (
        <>
          <AaTitle sl={showLabels}>Shots</AaTitle>
          {shots.length === 0 && <div style={note}>No shot confirmed by the ball in this section.</div>}
          {shots.map((s) => {
            const ins = insightFor(s.n);
            const bits = [
              ins?.speedKmh != null ? `~${ins.speedKmh.toFixed(0)} km/h` : null,
              ins?.maxHeightM != null ? `peak ${ins.maxHeightM.toFixed(1)} m` : null,
              ins?.clearanceCm != null ? (ins.clearanceCm < 0 ? `${ins.clearanceApprox ? '≈ ' : ''}into the net` : `${ins.clearanceApprox ? '≈ ' : ''}${Math.round(ins.clearanceCm)} cm over the net`) : null,
              ins?.landing?.inside === true ? 'in' : ins?.landing?.inside === false ? 'out' : null,
            ].filter(Boolean);
            return (
              <button key={s.n} style={rowBtn} onClick={() => onSeek(Math.max(0, s.t - 0.6))}>
                <b>#{s.n} {KIND_SHORT[s.kind]}</b> {s.t.toFixed(2)} s{bits.length ? <span style={{ color: 'var(--cl-text-secondary)' }}> · {bits.join(' · ')}</span> : null}
              </button>
            );
          })}
          {swings.length > 0 && <div style={note}>{swings.length} swing{swings.length === 1 ? '' : 's'} without the ball seen (switch on “Swings without the ball” to show them).</div>}
          <div style={note}>Speeds and net clearance are estimates, not yet checked against a radar.{cal?.P ? '' : ' Mark the court and net for speed and clearance from behind.'}{slow === 1 ? ' If the clip is slow motion, set Slow motion above or the speeds will be wrong.' : ''}</div>
        </>
      )}


      {markFor && (
        <CourtMarkDialog getFrame={getFrame} videoSrc={videoSrc} marks={court.marks} focus={markFor.focus} intro={markFor.found ? MARK_INTRO.found : markFor.focus ? MARK_INTRO[markFor.focus] : undefined}
          onSave={(marks) => {
            setAiAnalytics({ court: { ...court, marks } });
            const then = markFor.then;
            // Enough court marks for the court: the placement map switches on by itself (2026-12-19: all 18 marks were placed through
            // Net clearance, so only that effect came on and the map never showed).
            if (calibrateCamera(marks)) setOpt('placementMap', true);
            if (then) {
              const c = calibrateCamera(marks);
              const e = EFFECTS.find((x) => x.key === then);
              if (e && (e.needs === 'net' ? !!c?.P || !!netRefFromMarks(marks) : !!c)) setOpt(then, true);
            }
            setMarkFor(null);
          }}
          onClose={() => setMarkFor(null)} />
      )}
    </div>
  );
}

const note: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: 1.45, color: 'var(--cl-text-secondary)' };
const label: React.CSSProperties = { fontSize: 12, fontWeight: 700, margin: '0 0 6px', color: 'var(--cl-text-primary)' };
const btn: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 13, minHeight: 32 };
const rowBtn: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px', margin: '2px 0', borderRadius: 8, border: '1px solid var(--cl-border-subtle)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 12 };

interface AaRowProps {
  sl: boolean; icon: React.ReactNode; label: string; sub?: string | null; active?: boolean; accent?: boolean; destructive?: boolean;
  disabled?: boolean; onPress: () => void; testId?: string; switchRole?: boolean;
}

/**
 * One row style for the whole tool, the same as the Motion Layer rows: icon + label when the toolbar shows labels, a 36 px
 * icon button in the narrow rail. Filled = on. Defined at module level so a re-render (progress updates) never remounts it.
 */
function AaRow({ sl, icon, label: text, sub, active = false, accent = false, destructive = false, disabled, onPress, testId, switchRole = false }: AaRowProps) {
  // A switch row is filled ONLY when it is on (2026-12-16: "Fix the ball" was filled blue as a hint while off, and looked on).
  // A hint on a switch is an accent border and a dot; an action row (Analyze, Generate) may still be filled as a hint.
  const fill = active || (accent && !switchRole);
  const hint = accent && switchRole && !active;
  const base: React.CSSProperties = {
    border: fill || hint ? '1px solid var(--cl-accent)' : '1px solid var(--cl-border)',
    background: fill ? 'var(--cl-accent)' : 'var(--cl-bg-panel)',
    color: destructive ? 'var(--cl-destructive)' : fill ? 'var(--cl-text-on-fill, #fff)' : 'var(--cl-text-primary)',
    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
  };
  const style: React.CSSProperties = sl
    ? { ...base, display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 44, padding: '8px 12px', borderRadius: 10, fontSize: 13, fontWeight: accent ? 700 : 500, textAlign: 'left' }
    : { ...base, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: 8, margin: '0 auto', padding: 0 };
  return (
    <button type="button" data-testid={testId} disabled={disabled} onClick={onPress}
      {...(switchRole ? { role: 'switch', 'aria-checked': active } : null)}
      aria-label={sub ? `${text}: ${sub}` : text} title={sub ? `${text} — ${sub}` : text} style={style}>
      <span style={{ display: 'flex', width: 20, justifyContent: 'center', flexShrink: 0 }}>{icon}</span>
      {sl && (
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span>{text}</span>
          {sub ? <span style={{ fontSize: 11, opacity: 0.75, fontWeight: 400 }}>{sub}</span> : null}
        </span>
      )}
      {sl && switchRole && (
        <span aria-hidden style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, fontWeight: 700, letterSpacing: 0.3 }}>
          {hint && <span style={{ width: 7, height: 7, borderRadius: 4, background: '#ff9f0a' }} />}
          <span style={{ padding: '1px 5px', borderRadius: 6, border: `1px solid ${active ? 'rgba(255,255,255,0.8)' : 'var(--cl-border)'}`, opacity: active ? 1 : 0.6 }}>{active ? 'ON' : 'OFF'}</span>
        </span>
      )}
    </button>
  );
}

function AaTitle({ sl, children }: { sl: boolean; children: React.ReactNode }) {
  return sl
    ? <div style={{ fontSize: 12, fontWeight: 700, margin: '8px 0 2px', color: 'var(--cl-text-primary)' }}>{children}</div>
    : <div style={{ height: 1, background: 'var(--cl-border-subtle)', margin: '6px 4px' }} />;
}
