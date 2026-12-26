'use client';

/**
 * Auto swing path — the state behind the "Auto swing path" button (components/AutoSwingPathCard.tsx shows it).
 *
 * The section is the timeline's green one, the same AI Track and Metrics use: this hook only reads it, and moves it when the
 * coach picks a stroke AI Analytics found. The result is handed to the canvas as a normal swing path (Canvas addSwingPath).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAiAnalytics, subscribeAiAnalytics } from '@/lib/analytics/store';
import { buildSwingPath, buildSwingPieces, type PathPt, type SwingPathFailure } from '@/lib/swingPath/buildPath';
import { checkSection, MAX_SECTION_S, strokeChoices, strokeNear, type SectionCheck, type StrokeChoice, type TimeRange } from '@/lib/swingPath/range';
import { loadRacketHeadSource, type RacketHeadVideo } from '@/lib/swingPath/source';
import type { RacketRun } from '@/lib/racket/show';
import type { AiOverlayDraw } from '@/lib/analytics/overlay';
import { tryFeature } from '@/lib/tryFeature';

export const FAILURE_TEXT: Record<SwingPathFailure | 'no-detector' | 'locked' | 'error', string> = {
  locked: 'Your locked player was not found here. Run AI Track for them first, or lock the player again.',
  'not-seen': 'The racket was not seen well enough. Choose just one stroke, or trace it yourself with Swing path.',
  'no-swing': 'The racket hardly moves here. Move the green handles around the stroke.',
  'no-detector': 'Auto swing path is not available on this device. You can trace the path yourself with Swing path.',
  error: 'Something went wrong while looking for the racket. Please try again.',
};

export function sectionHint(check: SectionCheck, chosen: boolean): string {
  if (check.ok) return `${chosen ? 'Selected section' : 'Whole video'}: ${(check.range.end - check.range.start).toFixed(1)} s`;
  if (check.why === 'short') return 'This section is too short. Move the green handles apart.';
  if (check.why === 'long') return `Pick just one stroke (${MAX_SECTION_S} seconds at most).`;
  return 'Move the green handles on the timeline to the start and end of the stroke.';
}

interface Options {
  /** The uploaded video (null for YouTube / embeds or no video): another one closes the card. */
  videoSrc: string | null;
  getVideo: () => HTMLVideoElement | null;
  /** The coach's selected section; null = the handles span the whole video. */
  section: TimeRange | null;
  setSection: (range: TimeRange) => void;
  /** Show the timeline's green handles. */
  showHandles: () => void;
  addSwingPath: (pts: PathPt[], times: number[]) => boolean;
  /** The same with holes: `breaks` = where a new piece begins. */
  addSwingPieces: (pts: PathPt[], times: number[], breaks: number[]) => boolean;
  /** AI Track's skeleton at a time, null where it has none. */
  poseAt: RacketHeadVideo['poseAt'];
  lockedBox: RacketHeadVideo['lockedBox'];
  /** What to draw of the racket on the picture (null = nothing). */
  setRacketOverlay: (draw: AiOverlayDraw | null) => void;
  onDone: (message: string) => void;
}

export interface AutoSwingPath {
  open: boolean;
  running: boolean;
  /** 0..1 */
  progress: number;
  strokes: StrokeChoice[];
  chosenStroke: number | null;
  check: SectionCheck;
  hint: string;
  problem: string | null;
  toggle: () => void;
  close: () => void;
  pickStroke: (n: number) => void;
  start: () => void;
  /** This device is slow: how long the section takes (s) with every picture and with every second one. Asked before it starts. */
  ask: { seconds: number; everySecond: number } | null;
  startWith: (every: 1 | 2) => void;
  cancel: () => void;
  /** Our own racket model is on (?try=racket): the whole racket and its speed can be shown too. */
  racket: { show: boolean; speed: boolean; found: boolean; setShow: (on: boolean) => void; setSpeed: (on: boolean) => void } | null;
}

const near = (a: TimeRange, b: TimeRange) => Math.abs(a.start - b.start) < 0.02 && Math.abs(a.end - b.end) < 0.02;

export function useAutoSwingPath(o: Options): AutoSwingPath {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [strokes, setStrokes] = useState<StrokeChoice[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, setAsk] = useState<AutoSwingPath['ask']>(null);
  const [duration, setDuration] = useState(0);
  const [racketOn, setRacketOn] = useState(false);
  useEffect(() => { setRacketOn(tryFeature('racket')); }, []);
  const [showRacket, setShowRacket] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);
  /** What the detector found on this video so far, one entry per section. */
  const [runs, setRuns] = useState<RacketRun[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const latest = useRef(o);
  latest.current = o;

  const cancel = useCallback(() => { abortRef.current?.abort(); abortRef.current = null; setProgress(null); setAsk(null); }, []);
  const close = useCallback(() => { cancel(); setOpen(false); setProblem(null); }, [cancel]);

  // Another video, or leaving the page: the run belongs to the video it was started on.
  useEffect(() => () => { close(); setRuns([]); }, [o.videoSrc, close]);

  // The racket on the picture. Read when the choice, the runs or the marked court change; drawn by the canvas.
  useEffect(() => {
    const set = latest.current.setRacketOverlay;
    if (!runs.length || !(showRacket || showSpeed)) { set(null); return; }
    let live = true;
    const draw = async () => {
      const { makeRacketDraw } = await import('@/lib/racket/show');
      const { courtScale } = await import('@/lib/racket/courtScale');
      if (!live) return;
      const { court } = getAiAnalytics();
      set(makeRacketDraw(runs, { racket: showRacket, speed: showSpeed, slowFactor: court.slowFactor, metresPerPx: courtScale(court.marks, latest.current.videoSrc) }));
    };
    void draw();
    let marks = getAiAnalytics().court;
    const stop = subscribeAiAnalytics(() => { const c = getAiAnalytics().court; if (c !== marks) { marks = c; void draw(); } });
    return () => { live = false; stop(); set(null); };
  }, [runs, showRacket, showSpeed]);

  const { videoSrc, section } = o;
  const check = useMemo(() => checkSection(section, duration), [section?.start, section?.end, duration]); // eslint-disable-line react-hooks/exhaustive-deps
  // A message about one section is not about the next.
  useEffect(() => { setProblem(null); setAsk(null); }, [section?.start, section?.end]);

  const pick = useCallback((c: StrokeChoice) => { latest.current.setSection(c.range); }, []);

  const toggle = useCallback(() => {
    if (open) { close(); return; }
    const { getVideo, showHandles, onDone } = latest.current;
    const v = getVideo();
    const dur = v && Number.isFinite(v.duration) ? v.duration : 0;
    if (!v || !videoSrc || !(dur > 0)) { onDone('Load a video first'); return; }
    v.pause();
    setDuration(dur);
    setProblem(null);
    setStrokes([]);
    setOpen(true);
    showHandles();
    // The strokes of AI Analytics, when it has run on this video, with what the coach corrected there.
    const ai = getAiAnalytics();
    const result = ai.result;
    if (!result || ai.src !== videoSrc) return;
    void Promise.all([import('@/lib/analytics/manualBall'), import('@/lib/analytics/cuts')]).then(([{ withManualBall }, { takeBounds }]) => {
      if (latest.current.videoSrc !== videoSrc) return;
      const shown = withManualBall(result, ai.manual, ai.court.slowFactor);
      const confirmed = shown.shots.filter((s) => s.n);
      const found = strokeChoices({
        shots: confirmed.length ? confirmed : shown.shots, poses: shown.poses, duration: dur, takeAt: (t) => takeBounds(shown.cuts, t),
      });
      setStrokes(found);
      // The coach's own section wins; with none, start on the stroke being looked at.
      const c = latest.current.section ? null : strokeNear(found, v.currentTime);
      if (c) pick(c);
    });
  }, [open, close, videoSrc, pick]);

  const run = useCallback((every: 1 | 2 | null) => {
    if (abortRef.current || !check.ok || !videoSrc) return;
    const { getVideo, addSwingPath, addSwingPieces, poseAt, lockedBox, onDone } = latest.current;
    const v = getVideo();
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const picture = { width: v.videoWidth, height: v.videoHeight };
    const range = check.range;
    const ac = new AbortController();
    abortRef.current = ac;
    v.pause();
    setProblem(null);
    setAsk(null);
    setProgress(0);
    void (async () => {
      let failure: keyof typeof FAILURE_TEXT | null = null;
      try {
        const source = await loadRacketHeadSource({ src: videoSrc, ...picture, poseAt, lockedBox });
        if (ac.signal.aborted) return;
        if (!source) failure = 'no-detector';
        else {
          // A slow device: say how long it takes before starting.
          const time = every === null ? await source.prepare?.(range, ac.signal) : null;
          if (ac.signal.aborted) return;
          if (time?.slow) { abortRef.current = null; setProgress(null); setAsk(time); return; }
          const track = await source.track(range, ac.signal, (f) => { if (!ac.signal.aborted) setProgress(Math.max(0, Math.min(1, f))); }, every ?? 1);
          if (ac.signal.aborted) return;
          // Our own model says how certain each picture is: below its limit nothing is drawn, and holes stay holes.
          const own = track.some((p) => p.handle) ? await Promise.all([import('@/lib/racket/show'), import('@/lib/racket/source')]) : null;
          if (ac.signal.aborted) return;
          if (own) { const run = own[0].racketRun(track, own[1].RACKET_MIN); setRuns((r) => [...r.filter((q) => q.list[0]?.t !== run.list[0]?.t), run]); }
          const pieces = own ? buildSwingPieces(track, range, picture, own[1].RACKET_MIN) : null;
          const path = pieces ?? buildSwingPath(track, range, picture);
          const holes = pieces?.ok ? pieces.breaks.length : 0;
          if (!path.ok) failure = path.reason;
          else if (!(pieces?.ok ? addSwingPieces(pieces.pts, pieces.times, pieces.breaks) : addSwingPath(path.pts, path.times))) failure = 'error';
          else {
            // The path shows only during the stroke: bring the coach to a moment where it does.
            if (v.currentTime < path.times[0] || v.currentTime > path.times[path.times.length - 1]) v.currentTime = path.times[path.times.length - 1];
            setOpen(false);
            const missing = [path.missingStart > 0 && 'start', path.missingEnd > 0 && 'end'].filter(Boolean).join(' and the ');
            onDone(missing
              ? `Swing path ready. The racket was not seen at the ${missing} of the section, so that part is not drawn.`
              : holes ? 'Swing path ready. Where the racket was not seen clearly, the line is left open.' : 'Swing path ready. It shows during the stroke only.');
          }
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        if (e instanceof Error && e.name === 'LockedPlayerError') failure = 'locked';
        else { console.error('[auto swing path]', e); failure = 'error'; }
      }
      abortRef.current = null;
      setProgress(null);
      if (failure) setProblem(FAILURE_TEXT[failure]);
    })();
  }, [check, videoSrc]);

  const chosen = section ? strokes.find((s) => near(s.range, section)) ?? null : null;
  return {
    open, running: progress !== null, progress: progress ?? 0, strokes, chosenStroke: chosen?.n ?? null,
    check, hint: sectionHint(check, !!section), problem, toggle, close,
    pickStroke: (n) => { const c = strokes.find((s) => s.n === n); if (c) pick(c); },
    start: () => run(null), ask, startWith: run, cancel,
    racket: racketOn ? { show: showRacket, speed: showSpeed, found: runs.length > 0, setShow: setShowRacket, setSpeed: setShowSpeed } : null,
  };
}
