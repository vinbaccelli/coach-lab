'use client';

/**
 * Auto swing path — the state behind the "Auto swing path" button (components/AutoSwingPathCard.tsx shows it).
 *
 * The section is the timeline's green one, the same AI Track and Metrics use: this hook only reads it, and moves it when the
 * coach picks a stroke AI Analytics found. The result is handed to the canvas as a normal swing path (Canvas addSwingPath).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAiAnalytics } from '@/lib/analytics/store';
import { buildSwingPath, type PathPt, type SwingPathFailure } from '@/lib/swingPath/buildPath';
import { checkSection, MAX_SECTION_S, strokeChoices, strokeNear, type SectionCheck, type StrokeChoice, type TimeRange } from '@/lib/swingPath/range';
import { loadRacketHeadSource } from '@/lib/swingPath/source';

export const FAILURE_TEXT: Record<SwingPathFailure | 'no-detector' | 'error', string> = {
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
  cancel: () => void;
}

const near = (a: TimeRange, b: TimeRange) => Math.abs(a.start - b.start) < 0.02 && Math.abs(a.end - b.end) < 0.02;

export function useAutoSwingPath(o: Options): AutoSwingPath {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [strokes, setStrokes] = useState<StrokeChoice[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const latest = useRef(o);
  latest.current = o;

  const cancel = useCallback(() => { abortRef.current?.abort(); abortRef.current = null; setProgress(null); }, []);
  const close = useCallback(() => { cancel(); setOpen(false); setProblem(null); }, [cancel]);

  // Another video, or leaving the page: the run belongs to the video it was started on.
  useEffect(() => close, [o.videoSrc, close]);

  const { videoSrc, section } = o;
  const check = useMemo(() => checkSection(section, duration), [section?.start, section?.end, duration]); // eslint-disable-line react-hooks/exhaustive-deps
  // A message about one section is not about the next.
  useEffect(() => { setProblem(null); }, [section?.start, section?.end]);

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

  const start = useCallback(() => {
    if (abortRef.current || !check.ok || !videoSrc) return;
    const { getVideo, addSwingPath, onDone } = latest.current;
    const v = getVideo();
    if (!v || !v.videoWidth || !v.videoHeight) return;
    const picture = { width: v.videoWidth, height: v.videoHeight };
    const range = check.range;
    const ac = new AbortController();
    abortRef.current = ac;
    v.pause();
    setProblem(null);
    setProgress(0);
    void (async () => {
      let failure: keyof typeof FAILURE_TEXT | null = null;
      try {
        const source = await loadRacketHeadSource({ src: videoSrc, ...picture });
        if (ac.signal.aborted) return;
        if (!source) failure = 'no-detector';
        else {
          const track = await source.track(range, ac.signal, (f) => { if (!ac.signal.aborted) setProgress(Math.max(0, Math.min(1, f))); });
          if (ac.signal.aborted) return;
          const path = buildSwingPath(track, range, picture);
          if (!path.ok) failure = path.reason;
          else if (!addSwingPath(path.pts, path.times)) failure = 'error';
          else {
            // The path shows only during the stroke: bring the coach to a moment where it does.
            if (v.currentTime < path.times[0] || v.currentTime > path.times[path.times.length - 1]) v.currentTime = path.times[path.times.length - 1];
            setOpen(false);
            const missing = [path.missingStart > 0 && 'start', path.missingEnd > 0 && 'end'].filter(Boolean).join(' and the ');
            onDone(missing
              ? `Swing path ready. The racket was not seen at the ${missing} of the section, so that part is not drawn.`
              : 'Swing path ready. It shows during the stroke only.');
          }
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        console.error('[auto swing path]', e);
        failure = 'error';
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
    start, cancel,
  };
}
