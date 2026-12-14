'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import TrimRangeBar, { formatClock } from '@/components/TrimRangeBar';
import { SoundControls, useSharedSound } from '@/components/SoundControls';
import { exportEditedVideo, probeSourceAudio } from '@/lib/cropExport';
import { drawVideoWatermark } from '@/lib/videoWatermark';
import { firstFrameLog } from '@/lib/firstFrame';
import { EXPORT_POSE_MODEL_TEXT } from '@/lib/exportPose';
import { analyzeByPlaying, openAnalysisSession } from '@/lib/playbackAnalysis';
import { clockMoved, verdictText } from '@/lib/traceDiag';
import { defaultExportRange, selectedSection } from '@/lib/aiTrackScope';
import {
  EXPORT_SPEEDS, exportAudioPlan, exportOutputSeconds, nearestExportSpeed, rateFallbackText, speedLabel, type SourceAudio,
} from '@/lib/exportSpeed';
import {
  estimateExportBytes, EXPORT_AUDIO_BPS, exportQualityOptions, formatMegabytes, type ExportQuality,
} from '@/lib/exportEstimate';
import {
  analysisCleanup, analysisFailedText, analysisProgress, analysisSampleTimes, checkAnalyzedTrack, clampHoldSec, dockAnalysisBar, drawingsDefaultOn, drawingsExportStatus, analysisBlockedReason,
  FOLLOW_STEP_SEC, formatHoldSec, HOLD_DEFAULT_SEC, HOLD_MAX_SEC, HOLD_MIN_SEC, HOLD_STEP_SEC, holdSchedule, includesLabelWithHolds, meanAbsDiff,
  EXPORT_ANALYZE_BY_PLAYBACK, exportButtonLabel, PANEL_SKELETON_ANALYSIS, parsePassProgress, poseRegion, poseShift, skeletonExportStatus, skeletonFollowsVideo, snapshotsExportStatus, snapshotsSwitchText,
  toGrey, trackedFraction, untrackedIntervals, type FollowStep, type Rect, type VideoBox,
  dataColumnExportStatus, holdColumnRows,
} from '@/lib/exportOverlay';
import type { CanvasHandle, ExportOverlayFrozen } from '@/components/Canvas';

/**
 * Metrics → Generate: export the loaded video (whole or a trimmed section),
 * with the LIVE drawings and the AI-tracked skeleton drawn on when the coach
 * includes them (Canvas drawExportOverlay, called from the export loop). With
 * Snapshots on, every snapshot inside the range is a HOLD: the video freezes on
 * its frame for the hold length showing that snapshot's strokes and frozen pose
 * (not the live drawings), then continues (lib/cropExport.ts `holds`). AI
 * measurement overlays and angle measurements are never exported; the data
 * column only when its own switch is on (docs/METRICS_EXPORT.md). The skeleton is drawn from the stored AI Track: when the coach
 * includes it and part of the range is untracked, Export first runs the
 * existing AI Track pass (runPrecisionPass, 'fast', unchanged) on the untracked
 * parts only, with its own progress and Cancel, then renders. No live pose runs
 * while rendering.
 *
 * Opening does no work: no seek of the analysis video, no frame capture, no
 * snapshot writes. Snapshots are only read (at export start); the old snapshot
 * flow stays one tap away behind "Snapshot images & report".
 *
 * The preview is this panel's OWN <video> on the same source. The export
 * renders through lib/cropExport.ts exportEditedVideo (one hidden video →
 * canvas → MediaRecorder at real time). While it runs the analysis video and
 * the preview are paused and the preview's source is unloaded, so only one
 * video decodes (iOS decoder limit). No pose work is started here.
 */

/** One snapshot as the export reads it at export start (page getSnapshotsForExport). */
export type ExportSnapshot = {
  id: string;
  timeSec: number;
  /** Its strokes (Canvas stroke objects, logical canvas px). */
  strokes: unknown[];
  /** The video box the strokes were drawn in; null → today's box. */
  box: VideoBox | null;
  /** Its frozen pose (video px), or null. */
  skeleton: Array<{ x: number; y: number; score: number; name: string }> | null;
  /** Its own data column rows and its name (the column's title during its hold). */
  column?: Array<{ label: string; value: number | null; unit: string }>;
  label?: string;
};

export interface MetricsExportPanelProps {
  /** The analysis video's source (blob: URL for an upload, or a file URL). */
  videoSrc: string | null;
  /**
   * The file as picked, when `videoSrc` is a smaller working copy (a phone opens at 720p). A preset
   * bigger than the working copy is rendered from it, so 1080p is real 1080p. Null: no such file.
   */
  original?: { url: string; w: number; h: number } | null;
  /** Set when the source cannot be exported (YouTube/embed); shown as the reason. */
  exportBlockedReason: string | null;
  /** Metrics section handles, read-only ("Use section"). */
  sectionStart: number | null;
  sectionEnd: number | null;
  snapshotCount: number;
  /** This video's snapshots in time order (hold count, trim bar ticks). */
  snapshotMarks?: ReadonlyArray<{ id: string; timeSec: number }>;
  /** Read once at export start: each snapshot's strokes, box and frozen pose. */
  getSnapshotsForExport?: () => ExportSnapshot[];
  /** Read once at export start: the coach's own live data column rows (no skeleton angles) and its title. */
  getLiveColumnForExport?: () => { rows: Array<{ label: string; value: number | null; unit: string }>; title: string };
  /** Runs the existing snapshot Generate flow (handleGenerateSnapshots). */
  onSnapshotReport: () => void;
  /** The timeline's current playback rate: the export's default speed (nearest of 1×, 0.5×, 0.25×, 0.1×). */
  timelineRate?: () => number | null;
  /** Pauses the analysis video (called on open and when an export starts). */
  pauseAnalysisVideo: () => void;
  onClose: () => void;
  isMobile?: boolean;
  /**
   * Skeleton + drawings for the export (read-only Canvas calls). Null: the
   * export is video only and the toggles are hidden.
   */
  overlay?: {
    /** An AI Track started from the toolbar is running (the export must wait for it). */
    trackRunning: boolean;
    /** The pass's own status line (page processingStatus): "AI-tracking… 42% (…)". */
    passStatus: string | null;
    /** Runs the existing AI Track pass on [start, end] ('fast'); resolves to the poses kept (0 if cancelled). */
    analyzeRange: (start: number, end: number) => Promise<number>;
    /** The stored AI Track's size and span (Canvas getBakedTrackInfo), or null; diagnostics only. */
    trackInfo?: () => { samples: number; start: number; end: number } | null;
    /** Stores poses from the analysis by playing as an AI Track section over `range`; returns the poses kept. */
    storeTrack: (samples: Array<{ t: number; kps: Array<{ x: number; y: number; score: number; name: string }> }>, range: { start: number; end: number }) => number;
    /** Stops a running analyzeRange pass. */
    cancelAnalysis: () => void;
    /** SNAPSHOT mode: the canvas drawings belong to a snapshot and are not exported. */
    snapshotMode: boolean;
    getBakedPoseAt: CanvasHandle['getBakedPoseAt'];
    isRangeBaked: CanvasHandle['isRangeBaked'];
    drawExportOverlay: CanvasHandle['drawExportOverlay'];
    /**
     * The analysis video's picture on screen (CSS px), or null. While the
     * skeleton is analyzed the panel shrinks to a bar docked outside it: the
     * pass seeks that video, and iOS Safari may not hand the detector fresh
     * frames of a covered video.
     */
    getVideoRect?: () => Rect | null;
    /** Any AI Track stored right now (Canvas getBakedTrackInfo() !== null). */
    hasBakedTrack: () => boolean;
    /** Clears every AI Track (Canvas clearBakedTrack) and returns the toolbar to idle. */
    clearBakedTrack: () => void;
  } | null;
}

type Phase = 'idle' | 'analyzing' | 'reading' | 'exporting' | 'done' | 'error';

const NO_SNAPSHOT_MESSAGE = 'Create a snapshot first (Create Snapshot or AI Detect)';
/** No render progress for this long (tab visible) → show the stalled state. */
const STALL_MS = 3000;
/** Shown (disabled) until the preview has read the video's size. */
const PLACEHOLDER_OPTIONS: Array<{ id: ExportQuality; label: string; width?: number; height?: number; disabled?: boolean }> = [
  { id: '720p', label: '720p' }, { id: '1080p', label: '1080p' }, { id: 'original', label: 'Original' },
];

export default function MetricsExportPanel({
  videoSrc, original = null, exportBlockedReason, sectionStart, sectionEnd, snapshotCount, snapshotMarks, getSnapshotsForExport, getLiveColumnForExport,
  onSnapshotReport, timelineRate, pauseAnalysisVideo, onClose, isMobile = false, overlay = null,
}: MetricsExportPanelProps) {
  const previewRef = useRef<HTMLVideoElement | null>(null);
  // Read by the (stable) metadata callback: the props as of the latest render.
  const latestPropsRef = useRef({ overlay, sectionStart, sectionEnd });
  latestPropsRef.current = { overlay, sectionStart, sectionEnd };
  const [meta, setMeta] = useState<{ w: number; h: number; duration: number } | null>(null);
  const [range, setRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [quality, setQuality] = useState<ExportQuality | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [stage, setStage] = useState<string | null>(null);
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // iOS plays video only inside a tap: after a refused play() the Export button asks for another tap (KNOWN_ISSUES 069).
  const [retry, setRetry] = useState<null | 'analysis' | 'export'>(null);
  // The analysis' own trace numbers, kept for the verdict line after the render (a later tap).
  const lastAnalysisDiagRef = useRef<{ pix: number; kp: number; stored: number | null } | null>(null);
  const [result, setResult] = useState<{ url: string; blob: Blob; ext: string; name: string } | null>(null);
  // Slow motion: the speed starts at the timeline's current rate. Sound is kept at every speed
  // (slow motion plays it slowed and lower); only the switch and the clip's own sound decide.
  const [speed, setSpeed] = useState<number>(() => nearestExportSpeed(timelineRate?.()));
  const [soundChoice, setSoundChoice] = useState(true);
  // Does the clip have sound? Read from its metadata when the panel has a video; 'unknown' until then.
  const [sourceAudio, setSourceAudio] = useState<SourceAudio>('unknown');
  const sourceAudioReasonRef = useRef('not checked yet');
  useEffect(() => {
    if (!videoSrc) { setSourceAudio('unknown'); return; }
    let alive = true;
    void probeSourceAudio(videoSrc).then((r) => {
      if (!alive) return;
      setSourceAudio(r.audio);
      sourceAudioReasonRef.current = r.reason;
      // ?vdebug=1 trace: the sound check's answer and why.
      firstFrameLog('export', `audio check: ${r.audio} (${r.reason})`);
    });
    return () => { alive = false; };
  }, [videoSrc]);
  const audioPlan = exportAudioPlan({ wanted: soundChoice, source: sourceAudio, rate: speed });
  const soundOn = audioPlan.included;
  // Set when the device could not play at the chosen speed and the nearest working one was used.
  const [rateNote, setRateNote] = useState<string | null>(null);
  const [tabHidden, setTabHidden] = useState(false);
  const [stalled, setStalled] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastProgressAtRef = useRef(0);
  const pctRef = useRef(0);
  const resultUrlRef = useRef<string | null>(null);
  const restoreRef = useRef<(() => void) | null>(null);
  // The export's own skeleton analysis while it runs (untracked parts, current one, start time).
  const analysisRef = useRef<{ intervals: Array<{ start: number; end: number }>; index: number; startedAt: number } | null>(null);
  // Latest cancelAnalysis, for the unmount cleanup (which only sees the first render).
  const cancelAnalysisRef = useRef<(() => void) | null>(null);
  cancelAnalysisRef.current = overlay?.cancelAnalysis ?? null;
  const markCancelled = useCallback(() => { setPhase('idle'); setNotice('Export cancelled.'); }, []);

  const blockedReason = exportBlockedReason ?? (videoSrc ? null : 'Load a video first.');
  const busy = phase === 'analyzing' || phase === 'reading' || phase === 'exporting';
  const panelSound = useSharedSound(busy ? null : previewRef, videoSrc);

  // Open: pause the analysis video (no seek, nothing else). Pausing here, not
  // at export start, keeps the one pose detection a pause triggers out of the
  // export itself.
  useEffect(() => { pauseAnalysisVideo(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Close/unmount: stop any export and free the result's object URL.
  useEffect(() => () => {
    abortRef.current?.abort();
    if (analysisRef.current) { analysisRef.current = null; cancelAnalysisRef.current?.(); }
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = null;
  }, []);

  const clearResult = useCallback(() => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = null;
    setResult(null);
    setRateNote(null);
    setRetry(null);
  }, []);

  // ── Preview: own <video>, latest-seek-wins scrubbing ────────────────────
  const pendingSeekRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  const seekGuardRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pumpSeek = useCallback(() => {
    const v = previewRef.current;
    if (!v || seekingRef.current || pendingSeekRef.current == null) return;
    const t = pendingSeekRef.current;
    pendingSeekRef.current = null;
    seekingRef.current = true;
    // A seek that never reports back must not wedge the scrubber.
    if (seekGuardRef.current) clearTimeout(seekGuardRef.current);
    seekGuardRef.current = setTimeout(() => { seekingRef.current = false; pumpSeek(); }, 1000);
    try { v.pause(); v.currentTime = t; } catch { seekingRef.current = false; }
  }, []);
  const onPreviewSeeked = useCallback(() => {
    if (seekGuardRef.current) clearTimeout(seekGuardRef.current);
    seekingRef.current = false;
    pumpSeek();
  }, [pumpSeek]);
  const scrubTo = useCallback((t: number) => { pendingSeekRef.current = t; pumpSeek(); }, [pumpSeek]);
  useEffect(() => () => { if (seekGuardRef.current) clearTimeout(seekGuardRef.current); }, []);

  // MediaRecorder files can report an infinite duration until the end is
  // reached: probe it on the PREVIEW element (never the analysis video).
  const probingRef = useRef(false);
  const metaReadRef = useRef(false);
  const onPreviewMeta = useCallback(() => {
    const v = previewRef.current;
    if (!v || !v.videoWidth) return;
    if (!Number.isFinite(v.duration)) {
      if (probingRef.current) return;
      probingRef.current = true;
      const onDur = () => {
        if (!Number.isFinite(v.duration)) return;
        v.removeEventListener('durationchange', onDur);
        probingRef.current = false;
        try { v.currentTime = 0; } catch { /* noop */ }
        onPreviewMeta();
      };
      v.addEventListener('durationchange', onDur);
      try { v.currentTime = 1e101; } catch { /* noop */ }
      return;
    }
    if (metaReadRef.current) return; // a reload after an export keeps the coach's trim
    metaReadRef.current = true;
    setMeta({ w: v.videoWidth, h: v.videoHeight, duration: v.duration });
    // Whole video, unless AI Track was run on the timeline section (then the section).
    const { overlay: ov, sectionStart: ss, sectionEnd: se } = latestPropsRef.current;
    const sec = selectedSection(ss, se, v.duration);
    setRange(defaultExportRange(
      v.duration, sec,
      Boolean(sec && ov?.isRangeBaked(sec.start, sec.end)),
      Boolean(ov?.isRangeBaked(0, v.duration)),
    ));
  }, []);

  const options = useMemo(() => (meta ? exportQualityOptions(original?.w ?? meta.w, original?.h ?? meta.h) : []), [meta, original]);
  useEffect(() => {
    if (!options.length || quality) return;
    // With a bigger original behind a smaller working copy, 1080p is the coach's choice (it decodes the
    // original, the heavy step on a phone): the default stays at what the working copy can give.
    const p1080 = options.find((o) => o.id === '1080p');
    const p720 = options.find((o) => o.id === '720p');
    if (original && p720 && !p720.disabled && meta && Math.min(meta.w, meta.h) < 1080) { setQuality('720p'); return; }
    setQuality(p1080 && !p1080.disabled ? '1080p' : 'original');
  }, [options, quality]);
  const selected = options.find((o) => o.id === quality) ?? null;
  const spanSec = Math.max(0, range.end - range.start);

  // ── Snapshot holds ──
  const [holdSec, setHoldSec] = useState(HOLD_DEFAULT_SEC);
  // Unset until the coach flips it: on when a snapshot is in the range.
  const [snapshotsChoice, setSnapshotsChoice] = useState<boolean | null>(null);
  const marks = snapshotMarks ?? [];
  const holdPlan = holdSchedule(marks, range.start, range.end, holdSec);
  const snAvailable = Boolean(overlay) && Boolean(getSnapshotsForExport) && holdPlan.inRange > 0;
  const includeSnapshots = snAvailable && (snapshotsChoice ?? true);
  // Data column: off by default (the export is then exactly as before), independent of the skeleton.
  const [dataColumnWanted, setDataColumnWanted] = useState(false);
  const snStatus = snapshotsExportStatus(holdPlan, includeSnapshots);
  const holdTotalSec = includeSnapshots ? holdPlan.totalHoldSec : 0;
  // The file's length: the range plus every hold. Estimate and progress use it.
  const outputSec = exportOutputSeconds(spanSec, speed, holdTotalSec);
  const estimateBytes = selected ? estimateExportBytes(outputSec, selected.videoBitsPerSecond, soundOn ? EXPORT_AUDIO_BPS : 0) : 0;

  // ── Skeleton + drawings (read-only probes; nothing is drawn until Export) ──
  // Drawings cannot change while this modal is open, so count them once.
  const drawingCount = useMemo(
    () => (overlay ? overlay.drawExportOverlay(null, 0, 1, 1, { skeleton: false, drawings: false }).drawingCount : 0),
    [overlay],
  );
  // Bumped after the export's own analysis so the coverage is read again.
  const [trackVersion, setTrackVersion] = useState(0);
  const trackedFrac = useMemo(() => {
    if (!overlay || !meta || !(range.end > range.start)) return 0;
    if (overlay.isRangeBaked(range.start, range.end)) return 1;
    return trackedFraction(range.start, range.end, (t) => overlay.getBakedPoseAt(t) !== null);
  }, [overlay, meta, range.start, range.end, trackVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  // Our own analysis also runs as an AI Track: only someone else's pass makes it wait.
  // Set when this panel's own analysis failed its self-check (frozen or too sparse).
  const [analysisFailed, setAnalysisFailed] = useState(false);
  // Cancel was pressed during our own analysis and its pass is still finishing
  // the frame it is on: from Cancel until analyzeRange settles (KNOWN_ISSUES 054).
  const [stopping, setStopping] = useState(false);
  const skStatus = skeletonExportStatus(Boolean(overlay?.trackRunning) && phase !== 'analyzing', trackedFrac, analysisFailed, stopping);
  const snapshotMode = Boolean(overlay?.snapshotMode);
  const drStatus = drawingsExportStatus(snapshotMode, drawingCount, includeSnapshots);
  const skAvailable = skStatus.state !== 'busy' && skStatus.state !== 'failed' && skStatus.state !== 'stopping' && skStatus.state !== 'unavailable';
  const drAvailable = drStatus.state === 'ready';
  // Unset until the coach flips it: on by default when some of the range is tracked.
  const [skeletonChoice, setSkeletonChoice] = useState<boolean | null>(null);
  const skeletonWanted = skeletonChoice ?? trackedFrac > 0;
  const setSkeletonWanted = (v: boolean) => setSkeletonChoice(v);
  // Unset until the coach flips it: on in LIVE mode, off in SNAPSHOT mode (drawingsDefaultOn).
  const [drawingsChoice, setDrawingsChoice] = useState<boolean | null>(null);
  const drawingsWanted = drawingsChoice ?? drawingsDefaultOn(snapshotMode);
  const setDrawingsWanted = (v: boolean) => setDrawingsChoice(v);
  const includeSkeleton = Boolean(overlay) && skAvailable && skeletonWanted;
  const dcStatus = dataColumnExportStatus({ skeleton: includeSkeleton, holds: includeSnapshots ? holdPlan.inRange : 0, on: dataColumnWanted });
  const includeDataColumn = Boolean(overlay) && dcStatus.available && dataColumnWanted;
  // V2/Saturday: panel analysis frozen on iPhone, see KNOWN_ISSUES 061. While
  // PANEL_SKELETON_ANALYSIS is false the status is never 'analyze', so this is
  // always false and the analysis code below (analyzeRange wiring, guard, vdebug
  // lines) stays in place but does not run.
  const needsAnalysis = includeSkeleton && skStatus.state === 'analyze';

  // Page pinch-zoom (iOS): the skeleton analysis is not started on a zoomed page.
  const [pageScale, setPageScale] = useState<number | null>(null);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const read = () => setPageScale(vv.scale);
    read();
    vv.addEventListener('resize', read);
    return () => vv.removeEventListener('resize', read);
  }, []);
  const analysisBlock = needsAnalysis ? analysisBlockedReason(pageScale) : null;

  // Analysis progress (0..1 over all untracked parts) and a remaining-time
  // estimate MEASURED from this run's own progress (shown once it is reliable).
  const [analysis, setAnalysis] = useState<{ frac: number; leftSec: number | null }>({ frac: 0, leftSec: null });
  const passStatus = overlay?.passStatus ?? null;
  useEffect(() => {
    const a = analysisRef.current;
    if (phase !== 'analyzing' || !a) return;
    const frac = analysisProgress(a.intervals, a.index, parsePassProgress(passStatus) ?? 0);
    const elapsed = (performance.now() - a.startedAt) / 1000;
    const leftSec = frac >= 0.05 && elapsed >= 3 ? (elapsed / frac) * (1 - frac) : null;
    lastProgressAtRef.current = performance.now();
    setAnalysis({ frac, leftSec });
  }, [passStatus, phase]);
  const includeDrawings = Boolean(overlay) && drAvailable && drawingsWanted;

  const onTrimChange = useCallback((next: { start: number; end: number }, moved: 'start' | 'end') => {
    setRange(next);
    clearResult();
    scrubTo(moved === 'start' ? next.start : next.end);
  }, [clearResult, scrubTo]);

  const setWhole = () => { if (meta) { setRange({ start: 0, end: meta.duration }); clearResult(); scrubTo(0); } };
  const sectionAvailable = sectionStart != null && sectionEnd != null && sectionEnd > sectionStart;
  const useSection = () => {
    if (!meta || sectionStart == null || sectionEnd == null) return;
    const start = Math.max(0, Math.min(sectionStart, meta.duration - 0.1));
    const end = Math.min(meta.duration, Math.max(sectionEnd, start + 0.1));
    setRange({ start, end });
    clearResult();
    scrubTo(start);
  };

  // ── Background / stall state while exporting ────────────────────────────
  useEffect(() => {
    if (!busy) { setTabHidden(false); setStalled(false); return; }
    const onVis = () => {
      setTabHidden(document.visibilityState === 'hidden');
      lastProgressAtRef.current = performance.now(); // returning is not a stall
    };
    onVis();
    document.addEventListener('visibilitychange', onVis);
    const iv = window.setInterval(() => {
      setStalled(phase === 'exporting' && document.visibilityState === 'visible'
        && performance.now() - lastProgressAtRef.current > STALL_MS);
    }, 1000);
    return () => { document.removeEventListener('visibilitychange', onVis); window.clearInterval(iv); };
  }, [busy, phase]);

  /**
   * The skeleton analysis failed a check: say why (with its numbers) and leave
   * the skeleton off. `after`: what happened to the analysis's track — cleared
   * (the switch is usable again: nothing bad is stored) or left with an earlier
   * AI Track (the switch stays on "could not be analyzed").
   */
  const failSkeleton = useCallback((text: string, after?: { cleared: boolean; note: string }) => {
    setAnalysisFailed(!after?.cleared);
    setSkeletonChoice(false);
    setPhase('error');
    setError(`${text} Skeleton is now off: export again to save the video without it.${after ? ` ${after.note}` : ''}`);
  }, []);

  // The watermark's logo loads lazily on first draw: warm it now, so the first
  // exported frame already carries it (the analysis canvas usually has).
  useEffect(() => {
    try {
      const c = document.createElement('canvas');
      c.width = 1; c.height = 1;
      const x = c.getContext('2d');
      if (x) drawVideoWatermark(x, 1, 1);
    } catch { /* noop */ }
  }, []);

  // ── Export ───────────────────────────────────────────────────────────────
  const startExport = useCallback(async () => {
    if (!videoSrc || !meta || !selected || selected.disabled || busy || stopping || analysisBlock) return;
    // iOS only lets play() run inside this tap, so when the skeleton has to be analyzed
    // its player starts playing HERE, before anything is awaited or set (KNOWN_ISSUES 069).
    const analysisIntervals = EXPORT_ANALYZE_BY_PLAYBACK && !PANEL_SKELETON_ANALYSIS && overlay && includeSkeleton
      ? untrackedIntervals(range.start, range.end, (t) => overlay.getBakedPoseAt(t) !== null)
      : [];
    const session = analysisIntervals.length ? openAnalysisSession(videoSrc) : null;
    clearResult();
    setError(null);
    setNotice(null);
    setRetry(null);
    pauseAnalysisVideo();
    const ac = new AbortController();
    abortRef.current = ac;

    // One decoder only: pause the preview and unload its source for the run.
    const pv = previewRef.current;
    const resumeAt = range.start;
    if (pv) {
      try { pv.pause(); pv.removeAttribute('src'); pv.load(); } catch { /* noop */ }
    }
    let restored = false;
    const restorePreview = () => {
      if (restored) return;
      restored = true;
      const v = previewRef.current;
      if (!v || !videoSrc) return;
      try { v.src = videoSrc; v.load(); } catch { /* noop */ }
      pendingSeekRef.current = resumeAt;
      seekingRef.current = false;
      v.addEventListener('loadedmetadata', () => pumpSeek(), { once: true });
    };
    // Cancel answers at once: the UI returns to idle without waiting for the
    // render (or an in-flight MP4 conversion) to wind down.
    restoreRef.current = restorePreview;

    pctRef.current = 0;
    setPct(0);
    lastProgressAtRef.current = performance.now();
    // The pre-render check's numbers, repeated if the render check fails later.
    let analyzed: { check: ReturnType<typeof checkAnalyzedTrack>; kept: number; span: number } | null = null;
    // Was any AI Track stored before our analysis? Decides whether a failed or
    // cancelled analysis can be cleaned up (analysisCleanup).
    let hadTrackBefore: boolean | null = null;
    const cleanUpAnalysis = () => {
      const c = analysisCleanup(hadTrackBefore !== false);
      if (c.clear) { overlay?.clearBakedTrack(); setTrackVersion((v) => v + 1); }
      return { cleared: c.clear, note: c.note };
    };
    try {
      // ── 1. Skeleton analysis (only the untracked parts of the range) ──
      // The existing AI Track pass, unchanged ('fast'). It seeks the analysis
      // video; meanwhile this panel is a bar docked outside that video's picture
      // (phase 'analyzing'), so the video is on screen as with the toolbar's AI
      // Track. The preview is unloaded.
      if (overlay && needsAnalysis) {
        const intervals = untrackedIntervals(range.start, range.end, (t) => overlay.getBakedPoseAt(t) !== null);
        analysisRef.current = { intervals, index: 0, startedAt: performance.now() };
        setAnalysis({ frac: 0, leftSec: null });
        setPhase('analyzing');
        setStage('Analyzing skeleton…');
        hadTrackBefore = overlay.hasBakedTrack();
        let kept = 0;
        let cancelled = false;
        try {
          for (let i = 0; i < intervals.length; i++) {
            analysisRef.current = { ...analysisRef.current, index: i };
            kept += await overlay.analyzeRange(intervals[i].start, intervals[i].end);
            if (ac.signal.aborted) { cancelled = true; break; }
          }
        } finally {
          // The pass has settled (finished, cancelled or thrown): no longer "stopping".
          setStopping(false);
        }
        if (cancelled) {
          // Cancel already reset the UI ("Export cancelled."); the pass has now
          // stopped, so its parts can be cleaned up.
          const after = cleanUpAnalysis();
          setNotice(`Export cancelled. ${after.note}`);
          return;
        }
        analysisRef.current = null;
        setTrackVersion((v) => v + 1);
        const covered = overlay.isRangeBaked(range.start, range.end)
          ? 1 : trackedFraction(range.start, range.end, (t) => overlay.getBakedPoseAt(t) !== null);
        if (covered <= 0) {
          const after = cleanUpAnalysis();
          setPhase('error');
          setError(`The skeleton analysis found no player in this range. Turn Skeleton off to export without it, or run AI Track from the Skeleton menu. ${after.note}`);
          return;
        }
        // Self-check before rendering: enough poses, a pose that moves, and not
        // the same pose frame after frame (sampled once per pass frame). A pass
        // that read the same picture again and again would export a frozen skeleton.
        const span = intervals.reduce((sum, r) => sum + (r.end - r.start), 0);
        const check = checkAnalyzedTrack(kept, span, analysisSampleTimes(intervals, 1 / 30, 3600).map((t) => overlay.getBakedPoseAt(t)));
        if (!check.ok) {
          failSkeleton(analysisFailedText(check, kept, span, null), cleanUpAnalysis());
          return;
        }
        analyzed = { check, kept, span };
      }
      // Diagnostic (KNOWN_ISSUES 069): totals for the one-line verdict, and the render clock.
      const diag = { pix: 0, kp: 0, stored: null as number | null, ran: false };
      const renderClock = { min: Infinity, max: -Infinity, n: 0 };
      if (includeSkeleton && !analysisIntervals.length) {
        firstFrameLog('trace', `trace: no analysis ran (${overlay?.isRangeBaked(range.start, range.end) ? 'range already covered by an AI Track' : 'nothing to analyze'}); the frozen-track guard (checkAnalyzedTrack) did NOT run`);
      }
      // ── Skeleton analysis by playing (only the parts with no AI Track) ──
      // Its own tap: the track is stored and the render starts from the NEXT tap, because iOS
      // refuses play() after a long wait (KNOWN_ISSUES 069).
      if (session && overlay && analysisIntervals.length) {
        setPhase('exporting');
        setStage('Starting the analysis…');
        const outcome = await session.playOutcome;
        if (ac.signal.aborted) return;
        if (outcome === 'blocked') {
          firstFrameLog('trace', 'trace: analysis play() was refused (NotAllowedError): asking for a tap');
          setRetry('analysis');
          setPhase('idle');
          setNotice('Tap to start the analysis.');
          return;
        }
        if (outcome === 'error') { setPhase('error'); setError('The video could not be played for the skeleton analysis. Try again.'); return; }
        setStage('Loading skeleton model…');
        const warm = await Promise.race([
          import('@/lib/mediapipePose').then((m) => m.warmFullLandmarker()).catch(() => false),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20000)),
        ]);
        firstFrameLog('export', `export pose: model ${warm ? 'ready' : 'NOT available'}`);
        if (ac.signal.aborted) return;
        if (!warm) { setPhase('error'); setError(EXPORT_POSE_MODEL_TEXT); return; }
        setStage('Analyzing skeleton…');
        hadTrackBefore = overlay.hasBakedTrack();
        const totalLen = analysisIntervals.reduce((n, r) => n + (r.end - r.start), 0);
        let keptAll = 0;
        let analysisSec = 0;
        let lastRate = 0;
        for (let i = 0; i < analysisIntervals.length; i++) {
          const iv = analysisIntervals[i];
          const res = await analyzeByPlaying(session, iv, {
            signal: ac.signal,
            log: (l) => firstFrameLog('export', l),
            trace: (l) => firstFrameLog('trace', l),
            onProgress: (f) => {
              if (ac.signal.aborted) return;
              lastProgressAtRef.current = performance.now();
              const p = Math.round(analysisProgress(analysisIntervals, i, f) * 100);
              if (p !== pctRef.current) { pctRef.current = p; setPct(p); setStage(`Analyzing skeleton… ${p}%`); }
            },
          });
          if (ac.signal.aborted) return;
          if (!res.ok) {
            if (res.needsTap) {
              setRetry('analysis');
              setPhase('idle');
              setNotice('Tap to start the analysis.');
              return;
            }
            setPhase('error');
            setError(`${res.error}${keptAll ? ' The parts already analyzed were kept as an AI Track.' : ''}`);
            if (keptAll) setTrackVersion((v) => v + 1);
            return;
          }
          keptAll += overlay.storeTrack(res.samples, iv);
          analysisSec += res.seconds;
          lastRate = res.rate;
          diag.ran = true;
          diag.pix += res.trace.distinctPix;
          diag.kp += res.trace.distinctKp;
        }
        setTrackVersion((v) => v + 1);
        const checkPoses = analysisSampleTimes(analysisIntervals, 1 / 30, 3600).map((t) => overlay.getBakedPoseAt(t));
        const check = checkAnalyzedTrack(keptAll, totalLen, checkPoses);
        // Diagnostic (KNOWN_ISSUES 069): the stored track, the self-check and a few lookups across the range.
        const info = overlay.trackInfo?.() ?? null;
        diag.stored = info ? info.samples : null;
        lastAnalysisDiagRef.current = { pix: diag.pix, kp: diag.kp, stored: diag.stored };
        firstFrameLog('trace', `trace: stored track ${info ? `${info.samples} samples ${info.start.toFixed(3)}–${info.end.toFixed(3)}` : 'none'}; kept ${keptAll} poses over ${totalLen.toFixed(2)} s`);
        firstFrameLog('trace', `trace: frozen-track guard (checkAnalyzedTrack) RAN on this path: ok=${check.ok} reason=${check.reason ?? 'none'} posesPerSec=${check.posesPerSec.toFixed(2)} motion=${check.motion.toFixed(4)} repeatShare=${check.repeatShare.toFixed(3)} (${checkPoses.filter(Boolean).length}/${checkPoses.length} lookups found a pose)`);
        const lookups: string[] = [];
        for (let k = 0; k < 5; k++) {
          const lt = range.start + ((range.end - range.start) * k) / 4;
          const lp = overlay.getBakedPoseAt(lt);
          const lw = lp?.find((q) => q.name === 'left_wrist') ?? lp?.[9];
          lookups.push(`${lt.toFixed(2)}s→${lw ? `${Math.round(lw.x)},${Math.round(lw.y)}` : 'none'}`);
        }
        firstFrameLog('trace', `trace: lookupBakedPose left wrist at 5 times: ${lookups.join('  ')}`);
        if (!check.ok) {
          failSkeleton(analysisFailedText(check, keptAll, totalLen, null), cleanUpAnalysis());
          return;
        }
        analyzed = { check, kept: keptAll, span: totalLen };
        pctRef.current = 0;
        setPct(0);
        setNotice(`Skeleton ready - tap Export. (${keptAll} poses over ${totalLen.toFixed(1)} s, analyzed in ${Math.round(analysisSec)} s at ${lastRate}×)`);
        setPhase('idle');
        return;
      }
      setPhase('reading');
      setStage('Reading video…');
      // A preset bigger than the working copy is rendered from the original file.
      const workShort = Math.min(meta.w, meta.h);
      const wantShort = Math.min(selected.width, selected.height);
      const fromOriginal = Boolean(original) && wantShort > workShort + 2;
      const src = await (await fetch(fromOriginal && original ? original.url : videoSrc, { signal: ac.signal })).blob();
      if (ac.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      setPhase('exporting');
      const whole = range.start <= 0.01 && range.end >= meta.duration - 0.01;
      // Overlays: capture the video box, strokes and angles NOW (export start),
      // then reuse that capture for every frame so a resize cannot move them.
      let drawOverlays: ((ctx: CanvasRenderingContext2D, t: number, w: number, h: number, hold: number | null, video?: HTMLVideoElement) => void) | undefined;
      // Snapshot holds, read NOW (the active snapshot's latest strokes and pose).
      const holdSnaps: ExportSnapshot[] = [];
      const holds: Array<{ at: number; seconds: number }> = [];
      if (overlay && includeSnapshots && getSnapshotsForExport) {
        const all = getSnapshotsForExport();
        const byId = new Map(all.map((sn) => [sn.id, sn]));
        for (const h of holdSchedule(all, range.start, range.end, holdSec).holds) {
          const sn = byId.get(h.id);
          if (!sn) continue;
          holdSnaps.push(includeDataColumn ? { ...sn, column: sn.column ?? [] } : sn);
          holds.push({ at: h.at, seconds: h.seconds });
        }
      }
      // Render-time check (skeleton only): every FOLLOW_STEP_SEC of media time,
      // compare the picture around the skeleton with the previous step's (same
      // region) and the skeleton's own move. Read BEFORE the overlay is drawn, so
      // it is the video frame alone. A skeleton that stays put while the picture
      // moves stops the export (KNOWN_ISSUES 052).
      type FollowLast = { kps: NonNullable<ReturnType<CanvasHandle['getBakedPoseAt']>>; region: Rect; grey: Uint8Array };
      const follow = {
        steps: [] as FollowStep[],
        nextAt: -Infinity,
        last: null as FollowLast | null,
        verdict: null as { moved: number; still: number } | null,
      };
      if (overlay && (includeSkeleton || includeDrawings || holds.length)) {
        const flags = { skeleton: includeSkeleton, drawings: includeDrawings };
        // Data column (off unless switched on): playback frames only with the skeleton (their
        // values are its joint angles), holds with each snapshot's own column.
        const liveColumn = includeDataColumn ? getLiveColumnForExport?.() ?? { rows: [], title: 'Data Column' } : null;
        const liveDc = liveColumn && includeSkeleton ? { ownRows: liveColumn.rows, title: liveColumn.title } : null;
        const holdDc = liveColumn ? { ownRows: [], title: liveColumn.title } : null;
        const frozen: ExportOverlayFrozen = overlay.drawExportOverlay(null, range.start, 1, 1, flags);
        const thumb = includeSkeleton ? document.createElement('canvas') : null;
        if (thumb) { thumb.width = 32; thumb.height = 32; }
        const tctx = thumb?.getContext('2d', { willReadFrequently: true }) ?? null;
        const grab = (src: CanvasRenderingContext2D, r: Rect) => {
          tctx!.drawImage(src.canvas, r.x, r.y, r.w, r.h, 0, 0, 32, 32);
          return toGrey(tctx!.getImageData(0, 0, 32, 32).data);
        };
        const probe = (ctx: CanvasRenderingContext2D, t: number, w: number, h: number) => {
          if (t < follow.nextAt || follow.verdict || !(frozen.videoW > 0) || !(frozen.videoH > 0)) return;
          follow.nextAt = t + FOLLOW_STEP_SEC;
          const kps = overlay.getBakedPoseAt(t);
          const region = poseRegion(kps, w / frozen.videoW, h / frozen.videoH, w, h);
          if (!kps || !region) { follow.last = null; return; }
          const last = follow.last;
          if (last) {
            const shift = poseShift(last.kps, kps);
            if (shift !== null) follow.steps.push({ image: meanAbsDiff(last.grey, grab(ctx, last.region)), pose: shift });
            const v = skeletonFollowsVideo(follow.steps, 6);
            if (v.ok === false) { follow.verdict = v; ac.abort(); return; }
          }
          follow.last = { kps, region, grey: grab(ctx, region) };
        };
        let poseDiagAt = 0;
        let traceAt = 0;
        drawOverlays = (ctx, t, w, h, hold, video) => {
          // A hold shows only its snapshot's strokes and pose (no live drawings,
          // no AI Track skeleton) and is not part of the render check.
          const sn = hold != null ? holdSnaps[hold] : undefined;
          // ?vdebug=1: once a second, which pose this frame draws (baked track by media time, or the hold's).
          if (performance.now() - poseDiagAt > 1000) {
            poseDiagAt = performance.now();
            const kps = sn ? sn.skeleton : includeSkeleton ? overlay.getBakedPoseAt(t) : null;
            const lw = kps?.[9];
            firstFrameLog('export', `pose @${t.toFixed(2)}: ${sn ? 'HOLD (snapshot pose)' : includeSkeleton ? (kps ? 'AI Track' : 'none at this time') : 'skeleton off'}${lw ? ` lwrist=${Math.round(lw.x)},${Math.round(lw.y)}` : ''}`);
          }
          if (!sn && video && includeSkeleton) {
            renderClock.n++;
            renderClock.min = Math.min(renderClock.min, video.currentTime);
            renderClock.max = Math.max(renderClock.max, video.currentTime);
            if (performance.now() - traceAt > 1000) {
              traceAt = performance.now();
              const rp = overlay.getBakedPoseAt(t);
              const rw = rp?.find((q) => q.name === 'left_wrist') ?? rp?.[9];
              firstFrameLog('trace', `trace render: export video.currentTime=${video.currentTime.toFixed(3)} lookup t=${t.toFixed(3)} lookupBakedPose left wrist=${rw ? `${Math.round(rw.x)},${Math.round(rw.y)}` : 'none'}`);
            }
          }
          if (sn) {
            overlay.drawExportOverlay(ctx, t, w, h, {
              ...flags, frozen,
              ...(holdDc ? { dataColumn: holdDc } : null),
              hold: {
                strokes: sn.strokes, box: sn.box, skeleton: sn.skeleton,
                ...(holdDc ? { column: holdColumnRows(sn.column), columnTitle: sn.label } : null),
              },
            });
            return;
          }
          if (tctx) { try { probe(ctx, t, w, h); } catch { /* the check must never stop the export */ } }
          overlay.drawExportOverlay(ctx, t, w, h, liveDc ? { ...flags, frozen, dataColumn: liveDc } : { ...flags, frozen });
        };
      }
      // Every export carries the AngleMotion watermark (lib/videoWatermark.ts),
      // bottom-left of the frame, LAST: after the render check has read the bare
      // frame and after the skeleton and drawings (KNOWN_ISSUES 046).
      const drawOverlay = (ctx: CanvasRenderingContext2D, t: number, w: number, h: number, hold: number | null, video?: HTMLVideoElement) => {
        drawOverlays?.(ctx, t, w, h, hold, video);
        drawVideoWatermark(ctx, w, h);
      };
      // iOS refuses the render's play() when the tap is too old: no frame is painted (cropExport gives up after 4 s).
      let noFrame = false;
      firstFrameLog('export', `audio decision: switch ${soundChoice ? 'on' : 'off'}, clip sound ${sourceAudio} (${sourceAudioReasonRef.current}) → ${soundOn ? 'sound requested' : 'silent'} at ${speed}×`);
      const res = await exportEditedVideo(src, {
        trim: whole ? null : { start: range.start, end: range.end },
        maxHeight: selected.maxHeight,
        videoBitsPerSecond: selected.videoBitsPerSecond,
        signal: ac.signal,
        pauseWhenHidden: true,
        drawOverlay,
        // Omitted when there are none: the render is then exactly the no-hold one.
        holds: holds.length ? holds : undefined,
        playbackRate: speed,
        includeAudio: soundOn,
        onDiag: (m) => { firstFrameLog('export', m); if (m.startsWith('no frame painted')) noFrame = true; },
        onProgress: (msg) => {
          if (ac.signal.aborted) return;
          lastProgressAtRef.current = performance.now();
          // The renderer names its pass after the Recording Hub ("Rendering crop/edit…").
          setStage(msg.startsWith('Rendering') ? 'Exporting…' : msg);
        },
        onRenderProgress: (f) => {
          if (ac.signal.aborted) return;
          lastProgressAtRef.current = performance.now();
          const p = Math.round(Math.max(0, Math.min(1, f)) * 100);
          if (p !== pctRef.current) { pctRef.current = p; setPct(p); }
        },
      });
      // Diagnostic verdict (KNOWN_ISSUES 069): one line in the panel, the details in the 'trace' log.
      if (includeSkeleton) {
        const moved = renderClock.n > 0 ? clockMoved(renderClock.min, renderClock.max, range.end - range.start) : null;
        const ad = diag.ran ? { pix: diag.pix, kp: diag.kp, stored: diag.stored } : lastAnalysisDiagRef.current;
        const verdict = verdictText({ pix: ad ? ad.pix : null, kp: ad ? ad.kp : null, stored: ad ? ad.stored : null, clockMoved: moved });
        const rg = skeletonFollowsVideo(follow.steps);
        firstFrameLog('trace', `${verdict}; render clock ${renderClock.n} frames ${Number.isFinite(renderClock.min) ? `${renderClock.min.toFixed(3)}–${renderClock.max.toFixed(3)}` : 'none'}; render guard: ${follow.steps.length} steps, moved ${rg.moved}, still ${rg.still}, ok=${String(rg.ok)}${follow.verdict ? ' (it stopped the export)' : ''}`);
        setNotice((prev) => `${prev ? `${prev} ` : ''}${verdict}`);
      }
      // The render could not start (play() refused, no frame in 4 s): ask for a tap instead of showing a failure.
      if (!res.ok && noFrame && abortRef.current === ac) {
        firstFrameLog('trace', 'trace: the render painted no frame (play() refused?): asking for a tap');
        setRetry('export');
        setPhase('idle');
        setNotice('Tap to retry the export.');
        return;
      }
      // The render check stopped it, or it finished frozen: no file with a frozen skeleton.
      const finalFollow = follow.verdict ?? (() => {
        const v = skeletonFollowsVideo(follow.steps);
        return v.ok === false ? v : null;
      })();
      if (finalFollow && abortRef.current === ac) {
        // Only the export's own analysis is cleaned up; a toolbar AI Track that
        // fails the render check is left to the coach.
        failSkeleton(
          analysisFailedText(analyzed?.check ?? null, analyzed?.kept ?? 0, analyzed?.span ?? 0, finalFollow),
          analyzed ? cleanUpAnalysis() : undefined,
        );
        return;
      }
      // Cancelled (or closed): the UI was already reset by cancelExport.
      if (ac.signal.aborted) return;
      if (res.ok) {
        const url = URL.createObjectURL(res.blob);
        resultUrlRef.current = url;
        setRateNote(res.rate !== undefined && res.rate !== speed ? rateFallbackText(speed, res.rate) : null);
        // Sound was asked for but no audio track reached the recorder: never leave a silent file unexplained.
        if (soundOn && res.audioCaptured === false) {
          setNotice((prev) => `${prev ? `${prev} ` : ''}This device could not capture the clip’s sound, so the video is silent.`);
        }
        setResult({ url, blob: res.blob, ext: res.ext, name: `anglemotion-export-${selected.id}-${Date.now()}.${res.ext}` });
        setPhase('done');
      } else {
        setPhase('error');
        setError(res.error);
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      setPhase('error');
      setError(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      session?.close();
      if (abortRef.current === ac) {
        abortRef.current = null;
        setStage(null);
      }
      restorePreview();
      if (restoreRef.current === restorePreview) restoreRef.current = null;
    }
  }, [videoSrc, meta, selected, busy, stopping, analysisBlock, range, clearResult, pauseAnalysisVideo, pumpSeek, overlay, includeSkeleton, includeDrawings, needsAnalysis, failSkeleton,
    includeSnapshots, getSnapshotsForExport, includeDataColumn, getLiveColumnForExport, holdSec, speed, soundOn, soundChoice, sourceAudio]);

  const cancelExport = useCallback(() => {
    const ac = abortRef.current;
    if (!ac) return;
    abortRef.current = null;
    ac.abort();
    if (analysisRef.current) { analysisRef.current = null; overlay?.cancelAnalysis(); setStopping(true); }
    setStage(null);
    markCancelled();
    restoreRef.current?.();
  }, [markCancelled, overlay]);

  const download = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.url;
    a.download = result.name;
    a.click();
  };
  const shareFile = useMemo(() => {
    if (!result || typeof navigator === 'undefined' || typeof File === 'undefined') return null;
    try {
      const f = new File([result.blob], result.name, { type: result.blob.type || `video/${result.ext}` });
      return typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }) ? f : null;
    } catch {
      return null;
    }
  }, [result]);
  const share = async () => {
    if (!shareFile) return;
    try { await navigator.share({ files: [shareFile], title: 'AngleMotion video' }); } catch { /* dismissed */ }
  };

  const [snapshotMsg, setSnapshotMsg] = useState<string | null>(null);
  const snapshotReport = () => {
    if (snapshotCount === 0) setSnapshotMsg(NO_SNAPSHOT_MESSAGE);
    onSnapshotReport();
  };

  const close = useCallback(() => {
    abortRef.current?.abort();
    if (analysisRef.current) { analysisRef.current = null; overlay?.cancelAnalysis(); }
    onClose();
  }, [onClose, overlay]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, close]);

  const btn = (primary = false, disabled = false): React.CSSProperties => ({
    minHeight: 44, padding: '10px 16px', borderRadius: 10,
    border: primary ? 'none' : '1px solid rgba(255,255,255,0.22)',
    background: primary ? 'var(--cl-accent)' : 'rgba(255,255,255,0.10)',
    color: primary ? 'var(--cl-text-on-accent, #fff)' : 'var(--cl-text-on-fill)',
    fontSize: 14, fontWeight: 700, cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.45 : 1, whiteSpace: 'nowrap',
  });
  const muted: React.CSSProperties = { fontSize: 12, color: 'rgba(255,255,255,0.7)' };

  // ── Analysis: the panel collapses to a bar docked outside the video's picture ──
  const collapsed = phase === 'analyzing';
  const barRef = useRef<HTMLDivElement | null>(null);
  const getVideoRectRef = useRef(overlay?.getVideoRect);
  getVideoRectRef.current = overlay?.getVideoRect;
  const [dock, setDock] = useState<ReturnType<typeof dockAnalysisBar> | null>(null);
  // No room for the full bar outside the picture: drop its note (and stay compact, so it cannot flip back).
  const [barCompact, setBarCompact] = useState(false);
  useEffect(() => { if (dock && dock.overlap > 0) setBarCompact(true); }, [dock]);
  useLayoutEffect(() => {
    if (!collapsed) { setDock(null); setBarCompact(false); return; }
    const place = () => {
      const next = dockAnalysisBar({ w: window.innerWidth, h: window.innerHeight }, getVideoRectRef.current?.() ?? null, barRef.current?.offsetHeight || 110);
      setDock((d) => (d && d.left === next.left && d.top === next.top && d.width === next.width ? d : next));
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' && barRef.current ? new ResizeObserver(place) : null;
    if (ro && barRef.current) ro.observe(barRef.current);
    window.addEventListener('resize', place);
    // The page can move the video under the bar (layout, zoom): follow it.
    const iv = window.setInterval(place, 1000);
    return () => { ro?.disconnect(); window.removeEventListener('resize', place); window.clearInterval(iv); };
  }, [collapsed]);

  let status: string | null = null;
  if (busy) {
    if (tabHidden) {
      status = phase === 'analyzing'
        ? 'The skeleton analysis slows down while this tab is in the background. Come back to continue, or Cancel.'
        : 'Paused — this tab is in the background. Come back to continue, or Cancel.';
    }
    else if (stalled) status = 'Waiting for the video… the export has not moved for a few seconds. You can Cancel.';
    else if (phase === 'analyzing') {
      const left = analysis.leftSec;
      status = `Analyzing skeleton… ${Math.round(analysis.frac * 100)}%`
        + (left != null ? ` · about ${left >= 90 ? `${Math.round(left / 60)} min` : `${Math.max(5, Math.round(left / 5) * 5)} s`} left` : '');
    } else status = stage ?? 'Exporting…';
  }

  const analysisBar = collapsed ? (
    <div
      ref={barRef}
      role="region"
      aria-label="Skeleton analysis"
      data-testid="analysis-bar"
      data-dock-side={dock?.side}
      data-dock-overlap={dock?.overlap}
      data-compact={barCompact || undefined}
      style={{
        position: 'fixed', zIndex: 10050, left: dock?.left ?? 8, top: dock?.top ?? 8, width: dock?.width ?? 'calc(100% - 16px)',
        // Hidden until placed, and for the one layout before it turns compact.
        visibility: dock && !(dock.overlap > 0 && !barCompact) ? 'visible' : 'hidden', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12,
        background: 'rgba(18,18,22,0.96)', border: '1px solid rgba(255,255,255,0.14)', boxShadow: '0 6px 24px rgba(0,0,0,0.45)',
        color: 'var(--cl-text-on-fill)', display: 'flex', flexDirection: 'column', gap: 8,
      }}
    >
      <div aria-label="Skeleton analysis progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(analysis.frac * 100)}
        data-testid="analysis-progress"
        style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.15)', overflow: 'hidden' }}>
        <div style={{ width: `${Math.round(analysis.frac * 100)}%`, height: '100%', background: '#F5B800' }} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span data-testid="export-status" style={{ fontSize: 13, flex: 1, minWidth: 0 }}>{status}</span>
        <button type="button" style={btn(false)} onClick={cancelExport}>Cancel</button>
      </div>
      {barCompact ? null : (
        <span style={muted}>Step 1 of 2: the video stays in view while its skeleton is analyzed. Then it is exported in real time.</span>
      )}
    </div>
  ) : null;

  return (
    <>
    {analysisBar}
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export video"
      aria-hidden={collapsed || undefined}
      // Keys typed in the panel (trim arrows, Space on a button) must not reach the
      // page's window shortcuts: they frame-stepped / played the analysis video
      // behind the modal, which also left SNAPSHOT mode and cleared the drawings
      // the panel had just counted (KNOWN_ISSUES 056). Escape still closes.
      onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
      onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 10050, background: 'rgba(0,0,0,0.85)',
        // While the skeleton is analyzed the panel is the bar above: nothing covers the video.
        display: collapsed ? 'none' : 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'center', padding: isMobile ? 0 : 16,
      }}
    >
      <div
        data-testid="metrics-export-panel"
        style={{
          // Phone: one full-screen sheet (no floating box over the page), one scrolling
          // column, the Generate button pinned at the bottom (export-actions below).
          width: isMobile ? '100%' : 'min(720px, 100%)', maxHeight: isMobile ? '100dvh' : '92vh',
          height: isMobile ? '100dvh' : undefined,
          overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch',
          boxSizing: 'border-box', borderRadius: isMobile ? 0 : 14,
          padding: isMobile
            ? 'calc(12px + env(safe-area-inset-top, 0px)) calc(12px + env(safe-area-inset-right, 0px)) 0 calc(12px + env(safe-area-inset-left, 0px))'
            : 16,
          background: 'rgba(18,18,22,0.98)', border: '1px solid rgba(255,255,255,0.12)',
          color: 'var(--cl-text-on-fill)', display: 'flex', flexDirection: 'column', gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, flex: 1 }}>Export video</h2>
          <button type="button" aria-label="Close" onClick={close} style={{ ...btn(false), minWidth: 44, padding: '8px 12px' }}>✕</button>
        </div>

        {blockedReason ? (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{blockedReason}</p>
        ) : (
          <>
            <video
              ref={previewRef}
              src={videoSrc ?? undefined}
              playsInline
              controls={!busy}
              preload="metadata"
              onLoadedMetadata={onPreviewMeta}
              onSeeked={onPreviewSeeked}
              style={{
                width: '100%', maxHeight: isMobile ? '26vh' : '34vh', flexShrink: 0, background: '#000',
                borderRadius: 10, objectFit: 'contain', display: 'block',
              }}
            />

            {/* The timeline sits under this panel's scrim, so the panel carries its own sound control:
                the same shared state (mute + volume), usable at any time. While the export pass runs its
                own muted playback the choice is kept and applied right after. */}
            <div data-testid="export-sound-controls" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <SoundControls sound={panelSound} testIdPrefix="export-preview" buttonStyle={{ ...btn(false), minWidth: 44, padding: '8px 12px' }} />
              <span style={muted}>Preview sound</span>
            </div>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 14, fontWeight: 700, flex: 1 }}>Range</span>
                <button type="button" style={btn(false, !meta || busy)} disabled={!meta || busy} onClick={setWhole}>Whole video</button>
                <button
                  type="button"
                  style={btn(false, !meta || busy || !sectionAvailable)}
                  disabled={!meta || busy || !sectionAvailable}
                  title={sectionAvailable ? 'Use the Metrics section handles' : 'No Metrics section set'}
                  onClick={useSection}
                >
                  Use section
                </button>
              </div>
              <TrimRangeBar
                duration={meta?.duration ?? 0}
                start={range.start}
                end={range.end}
                onChange={onTrimChange}
                getPlayhead={() => previewRef.current?.currentTime ?? null}
                disabled={busy || !meta}
                marks={marks.map((m) => ({ t: m.timeSec, inRange: m.timeSec >= range.start - 1e-3 && m.timeSec <= range.end + 1e-3 }))}
                holdLine={overlay && snStatus.state !== 'none' ? snStatus.text : null}
              />
            </section>

            {overlay ? (
              <section aria-label="Include" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>Include</span>
                {([
                  { key: 'drawings', title: 'Drawings', label: 'Include drawings', on: includeDrawings, avail: drAvailable, text: drStatus.text, set: setDrawingsWanted },
                  { key: 'skeleton', title: 'Skeleton', label: 'Include skeleton', on: includeSkeleton, avail: skAvailable, text: skStatus.text, set: setSkeletonWanted },
                  {
                    key: 'snapshots', title: 'Snapshots', label: 'Include snapshots', on: includeSnapshots, avail: snAvailable,
                    text: snapshotsSwitchText(snStatus.state, includeSnapshots, holdSec), set: (v: boolean) => setSnapshotsChoice(v),
                  },
                  { key: 'datacolumn', title: 'Data column', label: 'Include data column', on: includeDataColumn, avail: dcStatus.available, text: dcStatus.text, set: setDataColumnWanted },
                ] as const).map((row) => {
                  const off = !row.avail || busy;
                  const toggle = () => { if (!off) { row.set(!row.on); clearResult(); } };
                  return (
                    // The whole row is the touch target (≥ 44 px tall), not only the 28 px switch.
                    <div key={row.key} data-testid={`export-${row.key}-row`} onClick={toggle}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, cursor: off ? 'default' : 'pointer' }}>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={row.on}
                        aria-label={row.label}
                        disabled={off}
                        onClick={(e) => { e.stopPropagation(); toggle(); }}
                        style={{
                          flex: '0 0 auto', width: 48, height: 28, borderRadius: 14, padding: 2, border: 'none',
                          background: row.on ? 'var(--cl-accent)' : 'rgba(255,255,255,0.22)',
                          cursor: off ? 'default' : 'pointer', opacity: off ? 0.45 : 1,
                          display: 'flex', justifyContent: row.on ? 'flex-end' : 'flex-start',
                        }}
                      >
                        <span style={{ width: 24, height: 24, borderRadius: 12, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.4)' }} />
                      </button>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{row.title}</span>
                        <span data-testid={`export-${row.key}-status`} style={muted}>{row.text}</span>
                      </div>
                    </div>
                  );
                })}
                {includeSnapshots ? (
                  <div role="group" aria-label="Hold length" style={{ display: 'flex', alignItems: 'center', gap: 10, paddingLeft: 60 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Hold</span>
                    <button
                      type="button"
                      aria-label="Shorter hold"
                      disabled={busy || holdSec <= HOLD_MIN_SEC}
                      onClick={() => { setHoldSec((v) => clampHoldSec(v - HOLD_STEP_SEC)); clearResult(); }}
                      style={{ ...btn(false, busy || holdSec <= HOLD_MIN_SEC), minWidth: 44, padding: '8px 0' }}
                    >−</button>
                    <span data-testid="export-hold-seconds" aria-live="polite" style={{ fontSize: 14, fontWeight: 700, minWidth: 44, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                      {formatHoldSec(holdSec)}
                    </span>
                    <button
                      type="button"
                      aria-label="Longer hold"
                      disabled={busy || holdSec >= HOLD_MAX_SEC}
                      onClick={() => { setHoldSec((v) => clampHoldSec(v + HOLD_STEP_SEC)); clearResult(); }}
                      style={{ ...btn(false, busy || holdSec >= HOLD_MAX_SEC), minWidth: 44, padding: '8px 0' }}
                    >+</button>
                    <span style={muted}>per snapshot</span>
                  </div>
                ) : null}
              </section>
            ) : null}

            <section aria-label="Speed" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>Speed</span>
              <div role="radiogroup" aria-label="Speed" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {EXPORT_SPEEDS.map((r) => {
                  const on = r === speed;
                  return (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={`Speed ${speedLabel(r)}`}
                      data-testid={`export-speed-${r}`}
                      disabled={busy}
                      onClick={() => { setSpeed(r); clearResult(); }}
                      style={{
                        ...btn(false, busy), padding: '10px 6px', minHeight: 44,
                        border: on ? '2px solid var(--cl-accent)' : '1px solid rgba(255,255,255,0.22)',
                        background: on ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)',
                      }}
                    >
                      {speedLabel(r)}
                    </button>
                  );
                })}
              </div>
            </section>

            <section aria-label="Sound" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(() => {
                if (!audioPlan.showToggle) {
                  // The clip has no sound: say so instead of showing a switch that could not work.
                  return (
                    <div data-testid="export-sound-row" style={{ display: 'flex', flexDirection: 'column', gap: 2, minHeight: 44, justifyContent: 'center' }}>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>Sound</span>
                      <span data-testid="export-sound-status" role="status" style={muted}>{audioPlan.notice} The video will be exported without sound.</span>
                    </div>
                  );
                }
                const off = busy;
                const toggle = () => { if (!off) { setSoundChoice((v) => !v); clearResult(); } };
                return (
                  <div data-testid="export-sound-row" onClick={toggle}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, cursor: off ? 'default' : 'pointer' }}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={soundOn}
                      aria-label="Include sound"
                      disabled={off}
                      onClick={(e) => { e.stopPropagation(); toggle(); }}
                      style={{
                        flex: '0 0 auto', width: 48, height: 28, borderRadius: 14, padding: 2, border: 'none',
                        background: soundOn ? 'var(--cl-accent)' : 'rgba(255,255,255,0.22)',
                        cursor: off ? 'default' : 'pointer', opacity: off ? 0.45 : 1,
                        display: 'flex', justifyContent: soundOn ? 'flex-end' : 'flex-start',
                      }}
                    >
                      <span style={{ width: 24, height: 24, borderRadius: 12, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.4)' }} />
                    </button>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>Sound</span>
                      <span data-testid="export-sound-status" style={muted}>
                        {soundOn
                          ? (speed < 1 ? 'The recording’s sound is kept. In slow motion it plays slowed down, and lower.' : 'The recording’s sound is kept.')
                          : 'Off: the video is silent.'}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </section>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>Quality</span>
              <span data-testid="export-includes" style={muted}>{includesLabelWithHolds(includeSkeleton, includeDrawings, includeSnapshots ? holdPlan.inRange : 0, includeDataColumn)}</span>
              <div role="radiogroup" aria-label="Quality" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {(options.length ? options : PLACEHOLDER_OPTIONS).map((o) => {
                  const on = o.id === quality;
                  const off = !meta || busy || Boolean(o.disabled);
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={off}
                      onClick={() => { setQuality(o.id); clearResult(); }}
                      style={{
                        ...btn(false, off), padding: '8px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                        border: on ? '2px solid var(--cl-accent)' : '1px solid rgba(255,255,255,0.22)',
                        background: on ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)',
                      }}
                    >
                      <span>{o.label}</span>
                      <span style={{ fontSize: 11, fontWeight: 500, opacity: 0.75 }}>
                        {o.width && o.height ? `${o.width}×${o.height}` : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
              {options.some((o) => o.disabled) ? <span style={muted}>Sizes larger than the video are off (no upscaling).</span> : null}
            </section>

            <div data-testid="export-actions" style={{
              // Always reachable: sticks to the bottom of the scrolling sheet.
              position: 'sticky', bottom: 0, zIndex: 1, display: 'flex', flexDirection: 'column', gap: 10,
              margin: isMobile ? '0 -12px' : '0 -16px', padding: isMobile ? '10px 12px calc(10px + env(safe-area-inset-bottom, 0px))' : '10px 16px',
              background: 'rgba(18,18,22,0.98)', borderTop: '1px solid rgba(255,255,255,0.10)',
            }}>
            <div data-testid="export-estimate" style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.06)' }}>
              <span style={{ fontSize: 15, fontWeight: 800 }}>
                {selected ? `≈ ${formatMegabytes(estimateBytes)}` : '≈ — MB'}
                <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.75 }}> estimated (a phone can make it up to 2× larger)</span>
              </span>
              <span style={muted}>
                {selected
                  ? `${formatClock(speed === 1 ? spanSec : outputSec - holdTotalSec)}${speed !== 1 ? ` at ${speedLabel(speed)}` : ''}${holdTotalSec > 0 ? ` + ${formatClock(holdTotalSec)} holds` : ''} · ${selected.width}×${selected.height} · ${(selected.videoBitsPerSecond / 1_000_000).toFixed(0)} Mbps`
                  : 'Reading video…'}
              </span>
            </div>

            {busy ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div aria-label="Export progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
                  style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.15)', overflow: 'hidden' }}>
                  <div style={{ width: `${phase === 'reading' ? 0 : pct}%`, height: '100%', background: 'var(--cl-accent)' }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span data-testid="export-status" style={{ fontSize: 13, flex: 1, minWidth: 0 }}>{status}{phase === 'exporting' && !tabHidden ? ` ${pct}%` : ''}</span>
                  <button type="button" style={btn(false)} onClick={cancelExport}>Cancel</button>
                </div>
                <span style={muted}>
                  {speed !== 1
                    ? `Exports in real time, in slow motion (${speedLabel(speed)}): the ${formatClock(spanSec)} range${holdTotalSec > 0 ? ` plus ${formatClock(holdTotalSec)} of holds` : ''} takes about ${formatClock(outputSec)}.`
                    : holdTotalSec > 0
                      ? `Exports in real time: the ${formatClock(spanSec)} range plus ${formatClock(holdTotalSec)} of holds takes about ${formatClock(outputSec)}.`
                      : `Exports in real time: a ${formatClock(spanSec)} range takes about that long.`}
                </span>
              </div>
            ) : result ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span data-testid="export-final-size" style={{ fontSize: 14, fontWeight: 700, color: '#34D399' }}>
                  Ready — {formatMegabytes(result.blob.size)} ({result.ext.toUpperCase()})
                </span>
                {rateNote ? <span data-testid="export-rate-note" style={{ fontSize: 13, color: '#FBBF24' }}>{rateNote}</span> : null}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={btn(true)} onClick={download}>Download</button>
                  {shareFile ? <button type="button" style={btn(false)} onClick={() => { void share(); }}>Share</button> : null}
                  <button type="button" style={btn(false)} onClick={clearResult}>Export again</button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  type="button"
                  style={btn(true, !selected || selected.disabled || stopping || Boolean(analysisBlock))}
                  disabled={!selected || selected.disabled || stopping || Boolean(analysisBlock)}
                  onClick={() => { void startExport(); }}
                >
                  {exportButtonLabel({ retry, panelAnalysis: needsAnalysis, includeSkeleton, skeletonState: skStatus.state, trackedFraction: trackedFrac })}
                </button>
                {analysisBlock ? <span data-testid="export-zoom-block" style={{ fontSize: 13, color: 'var(--cl-destructive-text)' }}>{analysisBlock}</span> : null}
                {needsAnalysis ? (
                  <span data-testid="export-analysis-note" style={muted}>
                    Skeleton will be analyzed first with AI Track (this turns Skeleton on), this adds time. Then the {formatClock(spanSec)} range{holdTotalSec > 0 ? ` (+ ${formatClock(holdTotalSec)} of holds)` : ''} is exported in real time.
                  </span>
                ) : null}
                {error ? <span style={{ fontSize: 13, color: 'var(--cl-destructive-text)' }}>{error}</span> : null}
                {notice ? <span style={muted}>{notice}</span> : null}
              </div>
            )}
            </div>
          </>
        )}

        <div style={{ borderTop: '1px solid rgba(255,255,255,0.10)', paddingTop: 12, paddingBottom: isMobile ? 'calc(12px + env(safe-area-inset-bottom, 0px))' : 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={btn(false, busy)} disabled={busy} onClick={snapshotReport}>Snapshot images &amp; report</button>
          <span style={{ ...muted, flex: 1, minWidth: 160 }}>
            {snapshotMsg ?? (snapshotCount > 0
              ? `Images and report from your ${snapshotCount} snapshot${snapshotCount === 1 ? '' : 's'}.`
              : 'Images and report from your snapshots.')}
          </span>
        </div>
      </div>
    </div>
    </>
  );
}
