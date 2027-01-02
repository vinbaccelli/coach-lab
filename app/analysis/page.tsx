'use client';

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { Camera, Image as ImageIcon, PlayCircle, Plus, Trash2, Upload } from 'lucide-react';
import type { CanvasHandle } from '@/components/Canvas';
import type { ContextualStyleSnapshot } from '@/components/ContextualStyleBar';
import { angleDifferenceDeg } from '@/lib/drawingTools';
import { askNote } from '@/lib/noteValue';
import { runAiUndo } from '@/lib/analytics/store';
import {
  AI_TRACK_USE_LOCK, MAX_TRACK_POSES, TRACK_GAP_SPLIT_SEC, followStep, inSection, lockForPass, matchAtLock,
  passPlan, poseBox, startFollow, type FollowState, type LockTarget,
} from '@/lib/aiTrackLock';
import { seekWaitOver, SEEK_PAINT_MS, SEEK_POLL_MS } from '@/lib/trackSeek';
import { ERASER_SIZE_DEFAULT } from '@/lib/eraser';
import ToolPalette, { type BallTrailMode, type WebcamPipMode } from '@/components/ToolPalette';
import PreciseTimeline from '@/components/PreciseTimeline';
import { playWithSound, routeFor } from '@/lib/videoSound';
import { iosDeviceNow, cameraConstraints } from '@/lib/iosSystemMic';
const RecordingHubContent = React.lazy(() => import('@/components/RecordingHub').then(m => ({ default: m.RecordingHubContent })));
import { useRecording, RECORDING_AUDIO_CONSTRAINTS, FLOATING_CAMERA_WINDOW } from '@/contexts/RecordingContext';
import type { WebcamPipPresentation } from '@/lib/webcamPipPresentation';
import RecordingControls from '@/components/RecordingControls';
import type { ViewportRegion } from '@/components/RegionRecordOverlay';
import type { CropAspect, PixelRegion } from '@/components/PostRecordingCropModal';
const PostRecordingCropModal = React.lazy(() => import('@/components/PostRecordingCropModal'));
import { exportCroppedVideo } from '@/lib/cropExport';
import GuidedTour from '@/components/GuidedTour';
import { useToursEnabled } from '@/lib/useToursEnabled';
import { terminateGlobalPoseWorker } from '@/lib/poseWorkerBridge';
import PrecisionDrawInstructions, {
  hasSeenPrecisionInstructions,
  markPrecisionInstructionsSeen,
} from '@/components/PrecisionDrawInstructions';
import YouTubeEmbed from '@/components/YouTubeEmbed';
import EmbedCapturePanel from '@/components/EmbedCapturePanel';
import type { ToolType, DrawingOptions } from '@/lib/drawingTools';
import { downloadDataURL, captureFrame } from '@/lib/drawingTools';
import { AUTO_SWING_PATH_DEMO, ENABLE_AUTO_SWING_PATH, ENABLE_GOOGLE_EXPORTS, ENABLE_YOUTUBE_UPLOAD, GOOGLE_EXPORT_SCOPES, REPORTS_IN_APP } from '@/lib/featureFlags';
import { createPlayer, saveScreenshotToPlayer } from '@/lib/reports/saveScreenshot';
import SavingNotice from '@/components/reports/SavingNotice';
import { useYouTubeConnection } from '@/hooks/useYouTubeConnection';
import { uploadVideoToYouTube } from '@/lib/export/exportService';
import { useStroMotion } from '@/hooks/useStroMotion';
import { useMotionLayerPersistence } from '@/hooks/useMotionLayerPersistence';
import { fingerprintFile } from '@/lib/stroMotionDraft/persistStore';
import { deleteDraftRecord } from '@/lib/stroMotionDraft/persistStore';
import type { VideoFingerprint } from '@/lib/stroMotionDraft/persist';
import RestoreBanner from '@/components/stroMotion/RestoreBanner';
const StroMotionPanel = React.lazy(() => import('@/components/StroMotionPanel'));
const AiAnalyticsPanel = React.lazy(() => import('@/components/aiAnalytics/AiAnalyticsPanel'));
const CarryOn = React.lazy(() => import('@/components/aiAnalytics/CarryOn'));
const SnapshotScrollPanel = React.lazy(() => import('@/components/metrics/SnapshotScrollPanel'));
const GenerateWorkspace = React.lazy(() => import('@/components/metrics/GenerateWorkspace'));
// Static (not lazy): Generate must open with no chunk fetch on the click.
import MetricsExportPanel from '@/components/metrics/MetricsExportPanel';
import VideoDebugBox from '@/components/VideoDebugBox';
import { ensureFirstFrame, firstFrameLog, filmErrorText, firstFrameState, NO_PICTURE_TEXT, soundOnly, tapHintVisible, videoDetailText, videoStateText } from '@/lib/firstFrame';
import FirstFrameTapHint from '@/components/FirstFrameTapHint';
import { localFile, rememberLocalFile } from '@/lib/localFiles';
import { keptCopyOf, noteSource, ownKeptWork, ownedWork, updateKeptPage } from '@/lib/analytics/checkpoints';
import { loadLastAnalysis } from '@/lib/analytics/lastResult';
import { fingerprintBlob } from '@/lib/analytics/persist';
import { getAiAnalytics } from '@/lib/analytics/store';
import { recoveryPlan, reloadSameSource, shouldRestartFromStart, watchStuckPlayback } from '@/lib/seekWait';
import { watchPassFrames } from '@/lib/analysisFrameLog';
import { displayedSection, metricsSectionShown, motionSectionShown, selectedSection, type TrackScope } from '@/lib/aiTrackScope';
import { overlayBottomInset, railOverlayWidth } from '@/lib/timelineView';
import { FADE_MS, statusKind, statusLifetimeMs } from '@/lib/statusToast';
import { analyzeForExport, toGrey, type Rect } from '@/lib/exportOverlay';
const SaveSessionModal = React.lazy(() => import('@/components/sessions/SaveSessionModal'));
import { useSessionDraft } from '@/hooks/useSessionDraft';
import { defaultMeasurementName, plusAction, type LastMeasurement } from '@/lib/columnPrompt';
import { footLineChecked, posesHaveFeet, sampleTimes } from '@/lib/aiTrackFootLines';
import PrecisionTrackDialog from '@/components/PrecisionTrackDialog';
import { poseScribble } from '@/lib/mediapipeSegmenter';
import type { StroAutoFrameSpec } from '@/hooks/useStroMotion';
import type { TrackQuality } from '@/lib/mediapipePose';
import { modelWorkersOn } from '@/lib/modelWorkers/client';
import type { OpenWork, SavedPage, SavedSettings } from '@/lib/analytics/checkpoints';
import {
  computeGhostSampleTimes,
  resizeSampleTimes,
  clampSampleTimes,
  moveSampleTime,
  setStroMotionPreviewHash,
  normalizeObjectBox,
  normalizeSubjectBox,
  subjectBoxFromRegion,
} from '@/lib/stroMotion';
import { makeSnapshot, sortSnapshots, toPhaseMarkers, type Snapshot } from '@/lib/snapshots';
import { SKELETON_ANGLE_LABELS, hasAnyAngle, persistableRows } from '@/lib/skeletonAngles';
import { isLegacySkeleton } from '@/lib/skeletonRefine';
import { tagPresentedOn } from '@/lib/skeletonSwitches';
import { tryFeature } from '@/lib/tryFeature';
import { poseDbg } from '@/lib/tempDebugPose'; // TEMP-DEBUG-POSE
import { percentFromStatus } from '@/lib/modelPrefetch';
import SelectedItemDeleteBar from '@/components/metrics/SelectedItemDeleteBar';
import { deleteBlockedReason, OVERLAY_LABEL, removeById, restoreAt, rowForOverlay, type ColumnRow } from '@/lib/metrics/deleteSelected';
import { makeMediaAsset, type MediaAsset } from '@/lib/media/mediaAsset';
import {
  allFramesReady,
  captureVideoFrameAtTime,
  countExportReadyFrames,
  countFramesWithPreviewMask,
  exportStroMotionDraftPng,
  frameHasMask,
  maskHasContent,
  STRO_MOTION_DEFAULT_FRAME_COUNT,
  STRO_MOTION_FRAME_COUNTS,
  type StroMotionBackground,
  type StroMotionFrameCount,
  type StroMotionVideoOrder,
} from '@/lib/stroMotionDraft';
import { racketFrameKey } from '@/lib/stroMotionDraft/samRacketKey';
// One switch for every Motion Layer diagnostic; OFF by default (see debugFlags.ts).
import { stroDebugEnabled } from '@/lib/stroMotionDraft/debugFlags';
const FrameMaskEditor = React.lazy(() => import('@/components/stroMotion/FrameMaskEditor'));
import LazyPanelBoundary from '@/components/shared/LazyPanelBoundary';
const StroMotionPreviewModal = React.lazy(() => import('@/components/stroMotion/StroMotionPreviewModal'));

/**
 * SAM embedding key for a draft frame — the key that also DECIDES WHETHER THE
 * MANUAL "Object select" TOOL IS SHOWN (FrameMaskEditor renders it only when this
 * is non-null).
 *
 * WHY THIS IS NO LONGER BEHIND `samRacketEnabled()`.
 * -------------------------------------------------
 * It used to return null unless localStorage['samRacket'] === '1', which was the
 * right call when the click tool was a brand-new opt-in feature being A/B'd. It
 * stopped being right the moment AUTO-RACKET shipped: auto-racket is gated on the
 * object MODE, not on that flag, so a coach in Object mode got an auto-detected
 * racket proposed onto the mask AND NO BUTTON TO FIX IT. Auto-detect misses, and
 * leaves gaps on a blurred racket; the correction tool has to be there when it
 * does, or the proposal is worse than nothing.
 *
 * So the manual tool is now ALWAYS available and INDEPENDENT of auto-detect:
 * auto proposes, the coach corrects. Explicit `samRacket = '0'` still hides it as
 * a kill switch.
 *
 * THE LAZY-SAM DOCTRINE IS UNAFFECTED, and this is the part worth being careful
 * about: this function returns a STRING. It loads no model, imports no
 * transformers.js, and encodes nothing. SAM is still touched only when the coach
 * SELECTS the tool — that guard is the `brushMode !== 'racket'` early return in
 * FrameMaskEditor's prepare effect, not this flag. Showing the button costs
 * nothing until it is used.
 *
 * Imported from samRacketKey, NOT samRacket: that file is pure functions with no
 * imports, so this route carries none of the session, encoder, decoder or union
 * code.
 */
function samRacketFrameKey(index: number, timeSec: number): string | null {
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage.getItem('samRacket') === '0') return null;
    } catch {
      /* storage blocked (private mode) — the tool stays available */
    }
  }
  return racketFrameKey(index, timeSec);
}


// Retired AI-Detect items (not useful for coaching) — scrubbed from every column
// carry-forward path so state captured before their removal self-heals.
const RETIRED_COLUMN_LABELS = new Set(['L Shoulder', 'R Shoulder']);
function scrubRetiredLabels<T extends { label: string }>(items: T[]): T[] {
  return items.filter((m) => !RETIRED_COLUMN_LABELS.has(m.label));
}

/**
 * How far a cached live pose may sit from the requested video time and still be
 * treated as "the pose on this frame". Same tolerance the canvas itself uses when
 * it restores a cached pose while scrubbing (`syncFromCache`), so both readers of
 * `skeletonFramesRef` agree on what "this frame" means.
 */
const POSE_CACHE_TOLERANCE_SEC = 0.12;

/**
 * Nearest cached live pose to `timeSec`, or undefined when the cache holds nothing
 * for that moment.
 *
 * `skeletonFramesRef` is a TIME-indexed cache appended in detection order, so its
 * last element is merely the most recent detection — not necessarily the one for
 * the frame on screen. Anything that stores a pose as a fact about a frame (a
 * snapshot's frozen skeleton, above all) has to match by time, or it records the
 * player where they were a moment ago.
 */
function nearestCachedPose(
  frames: Array<{ timeSeconds: number; keypoints: Array<{ x: number; y: number; score: number; name: string }> }>,
  timeSec: number,
): Array<{ x: number; y: number; score: number; name: string }> | undefined {
  let best: (typeof frames)[number] | undefined;
  let bestDist = Infinity;
  for (const f of frames) {
    const d = Math.abs(f.timeSeconds - timeSec);
    if (d < bestDist) { best = f; bestDist = d; }
  }
  if (!best || bestDist > POSE_CACHE_TOLERANCE_SEC) return undefined;
  return best.keypoints;
}
import { normalizeWebUrlInput, resolveEmbedTarget } from '@/lib/embedUrl';
import {
  createHtml5VideoController,
  createYoutubeIframeController,
  type VideoController,
} from '@/lib/videoController';
import { resolveYoutubeForAnalysis } from '@/app/actions/youtubeResolve';
import { runEmbedTabCaptureFlow } from '@/lib/embedTabCaptureFlow';
import {
  captureLog,
  destroyYouTubeEmbedHard,
  flushCaptureIsolationMs,
  handleCaptureError,
  isolateYouTubePlayerSync,
} from '@/lib/embedCaptureSession';
import { getTabCaptureStream, stopAllTracks } from '@/lib/tabCaptureRecording';
import { videoFileExtForBlob } from '@/lib/recordingUtils';
import { saveImageFromUrl } from '@/lib/saveImage';
const SaveReportModal = React.lazy(() => import('@/components/shared/SaveReportModal'));
import AuthButton from '@/components/AuthButton';
import { localDateTimeForFolder } from '@/lib/players/formatFolderLabel';
import RulerOverlay from '@/components/ruler/RulerOverlay';
import { emitTourSignal } from '@/lib/tourSignals';
import type { RulerCalibration } from '@/lib/ruler/types';
import type { UnitSystem } from '@/lib/ruler/units';
import { proposePhaseMarkers } from '@/lib/biomechanics/phaseDetection';
import { skeletonFramesToSamples } from '@/lib/biomechanics/poseSampling';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { useEntitlement } from '@/lib/useEntitlement';
import type { Feature } from '@/lib/entitlements';
import { autoRacketEnabled, setAutoRacketPreference } from '@/lib/stroMotionDraft/autoRacketFlags';
import { consumeAutoDetectKilled, isPhoneBudgetActive, killedNotice, markAutoDetectFinished, markAutoDetectStarted } from '@/lib/stroMotionDraft/phoneBudget';
import { currentNavType, installRestartBreadcrumb, recordStage } from '@/lib/restartBreadcrumb';
import { ADD_OBJECT_STAGE, releaseEditorSamWorker, stopKeepingSamAfterAdd } from '@/lib/stroMotionDraft/racketEditorSam';
import { racketWorkerEnabled } from '@/lib/stroMotionDraft/racketWorkerClient';
import { FIRST_LAYERS_DRAWN_EVENT, OPENING_EDITOR_EVENT, OPENING_EDITOR_FAILSAFE_MS, OPENING_EDITOR_TEXT } from '@/lib/stroMotionDraft/phoneFinalize';
import UpgradeSheet from '@/components/UpgradeSheet';
import { useStandaloneDisplay } from '@/lib/useStandaloneDisplay';
import { FIRST_USE_EVENT } from '@/lib/reviewPrompt';
import { SHRINK_TIER_KEY, lowerTier, parseTier, shrinkTarget, tierLabel, DEFAULT_PHONE_TIER } from '@/lib/phoneShrink/tier';
import { probeVideo, shrinkVideoFile, type ShrinkHandle } from '@/lib/phoneShrink/shrink';

const PREPARING_MOTION_LAYER_TEXT = 'Preparing Motion Layer…';


/**
 * Has the once-per-page-load reload reset already been evaluated?
 *
 * Scoped to the PAGE LOAD, not to the component and not to this module. See the
 * long note on the effect that calls this (search RUN-ONCE): a component ref
 * re-arms on a Fast Refresh remount, and a bare module-level flag re-arms when
 * Fast Refresh re-executes this module — both of which re-fired a full session
 * reset mid-session in dev.
 *
 * `performance.timeOrigin` is fixed for the document's lifetime and differs on
 * every real navigation or reload, so it is the correct identity for "this page
 * load". sessionStorage carries it across both remount and module re-execution.
 * The module flag is a fast path plus the fallback for when storage throws
 * (private mode / blocked storage), where per-load scoping degrades to
 * per-module-execution scoping rather than to no latch at all.
 *
 * Returns true when the reset has already been evaluated for this page load;
 * marks it evaluated as a side effect on the first call.
 */
const RELOAD_RESET_STORAGE_KEY = 'anglemotion:reload-reset-evaluated-at';
let reloadResetEvaluatedThisModule = false;
function reloadResetDone(): boolean {
  if (reloadResetEvaluatedThisModule) return true;
  reloadResetEvaluatedThisModule = true;
  try {
    const stamp = String(Math.round(performance.timeOrigin));
    if (window.sessionStorage.getItem(RELOAD_RESET_STORAGE_KEY) === stamp) return true;
    window.sessionStorage.setItem(RELOAD_RESET_STORAGE_KEY, stamp);
  } catch {
    // Storage unavailable — the module flag above is the whole latch.
  }
  return false;
}

// Dynamic import prevents TensorFlow / Fabric from loading server-side
// Only loaded with its switch on (lib/featureFlags.ts ENABLE_AUTO_SWING_PATH, or ?try=racket).
const AutoSwingPathHost = dynamic(() => import('@/components/AutoSwingPathHost'), { ssr: false });
const CanvasOverlay = dynamic(() => import('@/components/Canvas'), { ssr: false });

// Tools that draw on the canvas and own the draw "context" (style controls).
const DRAW_CONTEXT_TOOLS: ToolType[] = [
  'pen', 'line', 'arrow', 'arrowAngle', 'circle', 'rect', 'triangle',
  'bodyCircle', 'text', 'angle', 'manualSwing', 'swingPath', 'jointChain',
];

/** Older iOS Safari needs the prefixed attribute as well as `playsInline` to stay inline. */
const WEBKIT_PLAYSINLINE = { 'webkit-playsinline': 'true' } as Record<string, string>;

/** Full-viewport invisible decoder — opacity 0 can block Safari frame delivery; keep off-screen but sized. */
const hiddenDecoderVideoStyle: React.CSSProperties = {
  position: 'fixed',
  left: 0,
  top: 0,
  width: '100%',
  height: '100%',
  opacity: 0.01,
  pointerEvents: 'none',
  zIndex: 0,
  objectFit: 'contain',
};

const btnStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  padding: '8px 14px',
  borderRadius: '12px',
  border: '1px solid #D1D1D6',
  background: '#FFFFFF',
  cursor: 'pointer',
  fontSize: '13px',
  color: '#1D1D1F',
  fontWeight: 500,
  whiteSpace: 'nowrap',
};

/**
 * A file dragged out of Chrome's download bar/tray lands in `dataTransfer.files`
 * as a real File, but Chrome does not run its usual MIME-sniffing pass on it —
 * `file.type` comes through as `''` even for an actual video. A normal
 * OS Finder/Explorer drag does not have this gap. Fall back to the extension
 * when the browser hands us no type at all, rather than rejecting the drop.
 */
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|mkv|avi|wmv|flv|ogv|ts|mts|m2ts|3gp)$/i;
function isLikelyVideoFile(file: File): boolean {
  if (file.type) return file.type.startsWith('video/');
  return VIDEO_EXT_RE.test(file.name);
}

/** YouTube iframe API getDuration can throw minified errors (e.g. this.g.src) during teardown. */
function safeYoutubePlayerDuration(player: unknown): number | null {
  try {
    const d = (player as { getDuration?: () => unknown })?.getDuration?.();
    return typeof d === 'number' && Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

/** Desktop reels: letterboxed true 9:16 frame with toolbar inside. */
function ReelsDesktopShell({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  // Keep a stable two-div wrapper so toggling 16:9 ↔ 9:16 does not remount
  // toolbar children (which would reset ToolPalette navStack to home).
  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'row',
        overflow: 'hidden',
        width: '100%',
        ...(enabled
          ? { justifyContent: 'center', alignItems: 'center', background: '#000' }
          : {}),
      }}
    >
      <div
        style={
          enabled
            ? {
                height: '100%',
                maxHeight: '100%',
                aspectRatio: '9 / 16',
                width: 'auto',
                maxWidth: '100vw',
                display: 'flex',
                flexDirection: 'row',
                overflow: 'hidden',
                flexShrink: 0,
                background: '#000',
                boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.08)',
              }
            : {
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'row',
                overflow: 'hidden',
                width: '100%',
              }
        }
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Step 1 — Mode Guard.
 * Single source of truth for which analysis domain currently owns the canvas +
 * data column. Derived from the legacy ids (compat) but treated as authoritative:
 * exactly one domain may persist at a time.
 */
type AnalysisMode =
  | { kind: 'live' }
  | { kind: 'snapshot'; snapshotId: string };

/**
 * The video box strokes are stored against: logical canvas px, without the
 * canvas zoom/pan (Canvas videoBoundsRef, read through drawExportOverlay's
 * capture — read-only). NOT getVideoBounds(): that is backing-store px (× the
 * device pixel ratio) with the zoom applied, for frame capture — 2× too big on
 * an iPhone, which put snapshot drawings in the wrong place in export holds.
 */
function strokesBoxOf(c: CanvasHandle | null | undefined): { dx: number; dy: number; dw: number; dh: number } | undefined {
  const b = c?.drawExportOverlay?.(null, 0, 1, 1, { skeleton: false, drawings: false })?.box;
  return b && b.dw > 0 && b.dh > 0 ? { dx: b.dx, dy: b.dy, dw: b.dw, dh: b.dh } : undefined;
}

function Home() {
  // Tours switch (lib/toursSwitch.ts): the ? in the zoom cluster follows it.
  const toursEnabled = useToursEnabled();
  const router = useRouter();
  const searchParams = useSearchParams();
  /** ?vdebug=1: on-screen first-frame diagnostic (VideoDebugBox). Nothing renders or changes without it. */
  const vdebug = searchParams?.get('vdebug') === '1';
  const contextPlayerId = searchParams.get('playerId');
  const contextSessionId = searchParams.get('sessionId');
  const [contextPlayerName, setContextPlayerName] = useState<string | null>(null);
  // ── Refs that must never unmount ─────────────────────────────────────────
  const videoRef      = useRef<HTMLVideoElement>(null);
  const videoRefB     = useRef<HTMLVideoElement>(null);
  const webcamVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef     = useRef<CanvasHandle>(null);
  const canvasRefB    = useRef<CanvasHandle>(null);
  const fileInputRef  = useRef<HTMLInputElement>(null);
  const fileInputRefB = useRef<HTMLInputElement>(null);
  const containerRef  = useRef<HTMLDivElement>(null);
  const containerRefB = useRef<HTMLDivElement>(null);

  // Webcam stream held here so ScreenRecorder can get audio
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef    = useRef<MediaStream | null>(null);
  // Legacy YouTube iframe player ref removed — URL workflow uses <video>.
  const lastBlobUrlARef = useRef<string | null>(null);
  /** The File behind video A (M4: fingerprint for Motion Layer draft persistence). Null for non-file sources. */
  const videoFileARef = useRef<File | null>(null);
  const lastBlobUrlBRef = useRef<string | null>(null);
  const ytPlayerARef = useRef<any>(null);
  const ytPlayerBRef = useRef<any>(null);
  const playbackControllerARef = useRef<VideoController | null>(null);
  const playbackControllerBRef = useRef<VideoController | null>(null);
  const captureShellRef = useRef<HTMLDivElement | null>(null);
  const captureShellRefB = useRef<HTMLDivElement | null>(null);
  /** Black embed frame (YouTube or generic iframe) — used to crop tab capture to video pixels only. */
  const embedCaptureCropTargetRefA = useRef<HTMLDivElement | null>(null);
  const embedCaptureCropTargetRefB = useRef<HTMLDivElement | null>(null);
  const genericEmbedIframeRefA = useRef<HTMLIFrameElement | null>(null);
  const genericEmbedIframeRefB = useRef<HTMLIFrameElement | null>(null);
  /** Measured height of the pinned playback dock — toolbars sit above this + gap. */
  const playbackDockRef = useRef<HTMLDivElement | null>(null);
  // Callback ref so the ResizeObserver re-attaches whenever the dock (re)mounts,
  // even when it appears after the first effect run (e.g. once a video loads).
  const [playbackDockEl, setPlaybackDockEl] = useState<HTMLDivElement | null>(null);
  const setPlaybackDock = useCallback((el: HTMLDivElement | null) => {
    playbackDockRef.current = el;
    setPlaybackDockEl(el);
  }, []);
  const sessionCaptureBlobRef = useRef<Blob | null>(null);
  /** Converted MP4 for download (original WebM stays in sessionCaptureBlobRef for playback). */
  const sessionMp4BlobRef = useRef<Blob | null>(null);
  const captureMp4ConversionGenRef = useRef(0);
  const embedCaptureRetryPayloadRef = useRef<{
    panel: 'A' | 'B';
    opts: { mode: 'full' | 'section'; startSec: number | null; endSec: number | null };
  } | null>(null);

  type EmbedCaptureShareBundle = {
    panel: 'A' | 'B';
    opts: { mode: 'full' | 'section'; startSec: number | null; endSec: number | null };
    isoRestore: (() => void) | null;
    ytSnap: any;
    nulledYtRef: boolean;
    isYt: boolean;
    /** YouTube iframe was destroyed before capture — never pass ytSnap to the recorder. */
    ytHardDestroyed: boolean;
    youtubeDurationHintSec: number | null;
  };
  const embedCaptureShareBundleRef = useRef<EmbedCaptureShareBundle | null>(null);
  /**
   * Capture cancellation flag. Set to `true` from `resetSession()` or any other
   * intentional teardown path; the flow polls this at every await checkpoint and
   * exits cleanly with `cancelled: true`. Reset to `false` at the start of each
   * new capture attempt. Avoids a stale-error toast after the user pressed "New".
   */
  const embedCaptureCancelRef = useRef(false);
  /**
   * Guard against double-firing of `shareEmbedDisplayMediaFromUserGesture`.
   * Without this, a double-tap on the share button can spawn two
   * `getTabCaptureStream()` calls, only one of which we can clean up.
   */
  const embedShareInFlightRef = useRef(false);
  /** Fallback embed-ready timer (ms) when onReady / iframe onLoad does not fire. */
  const EMBED_READY_FALLBACK_MS = 1200;
  const HUB_EMBED_READY_MS = 100;

  // ── State ─────────────────────────────────────────────────────────────────
  const [activeTool, setActiveTool]       = useState<ToolType>('select');
  const [drawingOptions, setDrawingOptions] = useState<DrawingOptions>({
    color: '#F8F8F8',
    lineWidth: 1,
    fontSize: 24,
    dashed: false,
    arrowAtEnd: false,
  });
  const [canvasSize, setCanvasSize]       = useState({ width: 800, height: 450 });
  const [videoSrc, setVideoSrc]           = useState<string | null>(null);
  const [videoSrcB, setVideoSrcB]         = useState<string | null>(null);
  // Media Layer: dual-source asset for slot A. Snapshots reference it by id only.
  const [mediaAssetA, setMediaAssetA]     = useState<MediaAsset | null>(null);
  const currentMediaIdRef                 = useRef<string | null>(null);
  const [canvasSizeB, setCanvasSizeB]     = useState({ width: 800, height: 450 });
  const [ballTrailMode, setBallTrailMode]  = useState<BallTrailMode>('comet');
  const [processingStatus, setProcessingStatus] = useState<string | null>(null);
  /**
   * "Skeleton ready…" is a one-off notice, not a status that lasts. Nothing used
   * to clear it, so it stayed in the top toast while the video played and
   * covered the top rows of the data column (L Elbow). It now goes when playback
   * starts or after 4 s, whichever comes first. Every other message keeps its
   * own lifetime: only a message that is still the ready notice is cleared.
   */
  useEffect(() => {
    if (!processingStatus?.startsWith('Skeleton ready')) return;
    const clearReady = () =>
      setProcessingStatus((cur) => (cur?.startsWith('Skeleton ready') ? null : cur));
    const timer = setTimeout(clearReady, 4000);
    const videos = [videoRef.current, videoRefB.current].filter((v): v is HTMLVideoElement => !!v);
    if (videos.some((v) => !v.paused)) clearReady();
    videos.forEach((v) => v.addEventListener('play', clearReady));
    return () => {
      clearTimeout(timer);
      videos.forEach((v) => v.removeEventListener('play', clearReady));
    };
  }, [processingStatus]);
  const [layoutMode, setLayoutMode]       = useState<'youtube' | 'reels'>('youtube');
  const [webcamActive, setWebcamActive]   = useState(false);
  const [micActive, setMicActive]         = useState(false);
  const [micMuted, setMicMuted]           = useState(false);
  const screenRecordBlobRef               = useRef<{ blob: Blob; ext: string } | null>(null);
  const [screenRecordDownloadPending, setScreenRecordDownloadPending] = useState(false);
  // Phase 3: recording is always captured full screen; cropping (if any) is
  // chosen afterward in the post-recording modal and applied via post-processing.
  const [recordingSession, setRecordingSession] = useState<{
    videoBlob: Blob | null;
    ext: string;
    cropRegion: null | { x: number; y: number; width: number; height: number; aspectRatio?: CropAspect };
  } | null>(null);
  // Recording is owned by the GLOBAL RecordingProvider (app/layout.tsx) so it
  // survives route navigation; this page registers its webcam/mic sources and
  // consumes finished recordings (crop/save modal).
  const {
    recState: globalRecState,
    registerRecordingSources,
    completedRecording,
    clearCompletedRecording,
    updateWebcamStream,
    isPipOpen,
    isMonitorShare,
    reopenPipWindow,
  } = useRecording();
  const isRecording = globalRecState === 'recording' || globalRecState === 'paused' || globalRecState === 'stopped';
  /** Pause/Resume/Stop are offered (in the video-slot row) only while these hold. */
  const recordingControlsActive = globalRecState === 'recording' || globalRecState === 'paused';
  // Hide the canvas webcam PiP during a recording EXCEPT in a whole-screen
  // share. In a monitor share the screen grab already contains this canvas, so
  // the canvas PiP is what records the webcam — and it is the only renderer
  // that honors background removal and the coach's PiP shape. In a tab/window
  // share the engine stamps the webcam into its own composite instead, so the
  // canvas must stay quiet or a shared AM tab would show two webcams.
  //
  // With the floating camera window off (FLOATING_CAMERA_WINDOW, launch) the
  // engine never stamps the webcam, so the canvas PiP is the webcam in every
  // share mode and is never hidden.
  const suppressWebcamPipWhileRecording = FLOATING_CAMERA_WINDOW && !isMonitorShare;
  const [videoBLoaded, setVideoBLoaded]   = useState(false);
  const [videoBDuration, setVideoBDuration] = useState(0);
  const [playBothEnabled, setPlayBothEnabled] = useState(false);
  const [circleSpinning, setCircleSpinning] = useState(false);
  /**
   * The Eraser tool's size (ring radius, px). Kept across tool switches for the
   * page session and reset on reload, like the line thickness; the eraser
   * itself is armed below.
   */
  const [eraserSize, setEraserSize] = useState(ERASER_SIZE_DEFAULT);
  /**
   * RULER LENGTH CALIBRATION (feature #6) — owned here, not in RulerOverlay.
   *
   * SCOPE: per loaded clip. The overlay is conditionally rendered
   * (`activeTool === 'ruler'`), so keeping calibration inside it meant any
   * tool switch unmounted the component and silently discarded the scale.
   * Hoisting it here gives it the lifetime it should have — and the effect
   * below clears it whenever `videoSrc` changes, because pixels-per-meter is a
   * property of THIS camera framing: reusing a previous clip's scale would
   * report confidently wrong real-world numbers, which is worse than asking
   * the coach to re-calibrate.
   */
  const [rulerCalibration, setRulerCalibration] = useState<RulerCalibration | null>(null);
  const [rulerUnitSystem, setRulerUnitSystem] = useState<UnitSystem>('metric');
  const [skeletonShowAngles, setSkeletonShowAngles] = useState(true);
  const [skeletonShowHeadLine, setSkeletonShowHeadLine] = useState(false);
  const [skeletonShowHeadDirection, setSkeletonShowHeadDirection] = useState(false);
  // OFF by default, and reset to OFF every time the skeleton is (re)enabled —
  // see the effect below that pins this to `skeletonOn`. Turning it on swaps the
  // LIVE pose model to MediaPipe (see handleSkeletonShowFootLineChange), so a
  // stale "on" carried over from a previous state left the skeleton showing a
  // MoveNet body with no feet: the MoveNet worker's own ready-snap (Canvas
  // bridge.onReady) runs unconditionally and typically wins the race against
  // MediaPipe's slower WASM+GPU init, so the toggle displayed on while the live
  // pose was actually still MoveNet. Defaulting off — and PINNING off on every
  // skeleton-enable — means MoveNet is always what's actually running at that
  // moment, so there is nothing for that race to get wrong. The very next
  // explicit off→on IS a real change event and engages MediaPipe cleanly (fires
  // the popup, warms the landmarker) exactly as intended.
  const [skeletonShowFootLine, setSkeletonShowFootLine] = useState(false);
  /** AI Track's own DRAW-ONLY foot-line flag (lib/aiTrackFootLines.ts). Never read by the live-engine selection in Canvas, so it cannot move Live Skeleton off RTMPose-t. */
  const [aiTrackFootLines, setAiTrackFootLines] = useState(false);
  const [skeletonClassicColors, setSkeletonClassicColors] = useState(true);
  const [skeletonShowRightArm, setSkeletonShowRightArm] = useState(true);
  const [skeletonShowLeftArm, setSkeletonShowLeftArm] = useState(true);
  const [skeletonShowRightLeg, setSkeletonShowRightLeg] = useState(true);
  const [skeletonShowLeftLeg, setSkeletonShowLeftLeg] = useState(true);
  const [ballSampleMode, setBallSampleMode] = useState(false);
  const [webcamPipMode, setWebcamPipMode]   = useState<WebcamPipMode>('rectangle');
  const [webcamOpacity]                     = useState(1);
  const [urlInput, setUrlInput]             = useState('');
  const [urlTarget, setUrlTarget]           = useState<'A' | 'B'>('A');
  /** Which stream the unified timeline controls (AB = sync both for uploaded HTML5 pairs). */
  const [playbackTarget, setPlaybackTarget] = useState<'A' | 'B' | 'AB'>('A');
  /** Which video panel receives undo / clear / new drawings when comparing. */
  const [markupTarget, setMarkupTarget] = useState<'A' | 'B' | 'both'>('A');
  /**
   * STYLE MODE — "edit style after drawing".
   *
   * While on, a canvas click selects an existing mark instead of drawing, and
   * the Style panel's colour / thickness / dash controls edit THAT mark. With
   * nothing selected the same controls keep setting the next mark's defaults,
   * so the panel has one job in both states.
   */
  const [styleMode, setStyleMode] = useState(false);
  /** Current style of the selected mark, or null when nothing is selected. */
  const [styleSelection, setStyleSelection] = useState<ContextualStyleSnapshot | null>(null);
  // Read from handleToolChange, which is memoized with no deps.
  const styleModeRef = useRef(false);
  const styleSelectionRef = useRef<ContextualStyleSnapshot | null>(null);
  useEffect(() => { styleModeRef.current = styleMode; }, [styleMode]);
  useEffect(() => { styleSelectionRef.current = styleSelection; }, [styleSelection]);

  /**
   * THE OUTLINE ERASER IS ARMED EXACTLY WHILE THE ERASER TOOL IS ACTIVE.
   *
   * It used to be a Style-mode checkbox ("Erase part of line") that stayed armed
   * after the coach moved on, invisibly cutting holes in later Select drags, so
   * leaving Style had to disarm it (#56). That made "arm it, then pick Circle"
   * silently turn it off. As a tool on the Draw list it needs no separate
   * on/off state: it is derived from the tool, so it can never outlive the lit
   * Eraser row. Style mode suspends it (the canvas owns the press for picking a
   * mark there), and leaving Style brings it back while Eraser is still picked.
   */
  const outlineEraserSize = activeTool === 'erase' && !styleMode ? eraserSize : 0;
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Distance from bottom of video stage to reserve for playback UI + 16px gap (px). */
  const [toolbarBottomReservePx, setToolbarBottomReservePx] = useState(166);
  /** Selfie-segmentation cutout for webcam PiP */
  const [webcamCutout, setWebcamCutout]     = useState(false);
  /**
   * Drag-to-pan, WITHIN the Pan/Zoom tool only — it has no effect under any
   * other tool. Defaults on so picking Pan/Zoom immediately pans; the toggle
   * exists so the coach can work the zoom buttons without the frame sliding
   * under a stray drag.
   */
  const [panModeEnabled, setPanModeEnabled] = useState(true);
  // The hand button in the zoom controls (components/Canvas.tsx): drag the video at any time.
  const [handPanActive, setHandPanActive] = useState(false);
  const toggleHandPan = useCallback(() => setHandPanActive((v) => !v), []);
  const [youtubeVideoIdA, setYoutubeVideoIdA] = useState<string | null>(null);
  const [youtubeVideoIdB, setYoutubeVideoIdB] = useState<string | null>(null);
  const [genericEmbedSrcA, setGenericEmbedSrcA] = useState<string | null>(null);
  const [genericEmbedSrcB, setGenericEmbedSrcB] = useState<string | null>(null);

  const hasVideoBContent = useMemo(
    () => !!(videoSrcB || youtubeVideoIdB || genericEmbedSrcB),
    [videoSrcB, youtubeVideoIdB, genericEmbedSrcB],
  );

  /** Embed URL flow: iframe / YouTube API ready before showing Capture */
  const [embedReadyA, setEmbedReadyA] = useState(false);
  const [embedReadyB, setEmbedReadyB] = useState(false);

  /** AB enables dual sync for uploaded HTML5 pairs (embed/YouTube ignore the sync loop). */
  useEffect(() => {
    if (!hasVideoBContent) {
      setPlayBothEnabled(false);
      return;
    }
    setPlayBothEnabled(playbackTarget === 'AB');
  }, [hasVideoBContent, playbackTarget]);

  useEffect(() => {
    if (!hasVideoBContent) setPlaybackTarget('A');
  }, [hasVideoBContent]);

  useEffect(() => {
    setEmbedReadyA(false);
  }, [youtubeVideoIdA, genericEmbedSrcA, videoSrc]);

  // The first video loaded is the user's "first real use": the review card (components/ReviewPrompt.tsx) listens.
  useEffect(() => {
    if (videoSrc) window.dispatchEvent(new Event(FIRST_USE_EVENT));
  }, [videoSrc]);

  useEffect(() => {
    if (videoSrc || (!youtubeVideoIdA && !genericEmbedSrcA)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setEmbedReadyA(true);
    }, EMBED_READY_FALLBACK_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [youtubeVideoIdA, genericEmbedSrcA, videoSrc]);

  useEffect(() => {
    setEmbedReadyB(false);
  }, [youtubeVideoIdB, genericEmbedSrcB, videoSrcB]);

  useEffect(() => {
    if (videoSrcB || (!youtubeVideoIdB && !genericEmbedSrcB)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setEmbedReadyB(true);
    }, EMBED_READY_FALLBACK_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [youtubeVideoIdB, genericEmbedSrcB, videoSrcB]);

  const [embedCaptureRecording, setEmbedCaptureRecording] = useState(false);
  /** Which panel (A/B) is running tab capture — drives Canvas to paint the live capture instead of YouTube thumbnail pose. */
  const [embedCapturePanelId, setEmbedCapturePanelId] = useState<'A' | 'B' | null>(null);
  const [captureProgress01, setCaptureProgress01] = useState(0);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [showCaptureSaveToast, setShowCaptureSaveToast] = useState(false);
  const [captureYoutubeBusy, setCaptureYoutubeBusy] = useState(false);
  const [captureSaveModalOpen, setCaptureSaveModalOpen] = useState(false);
  const [captureYoutubeUrl, setCaptureYoutubeUrl] = useState<string | null>(null);
  /** Post-capture MP4 prep: button stays disabled until ready_mp4 or ready_webm (fallback). */
  const [captureDownloadStatus, setCaptureDownloadStatus] = useState<
    'idle' | 'preparing' | 'ready_mp4' | 'ready_webm'
  >('idle');
  const [captureToast, setCaptureToast] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [captureRecordingElapsedSec, setCaptureRecordingElapsedSec] = useState(0);
  const [captureCountdown, setCaptureCountdown] = useState<number | null>(null);
  const [captureStepStatus, setCaptureStepStatus] = useState<string | null>(null);
  /** Non-blocking coach banner during embed capture (countdown + record) — video stays visible */
  const [captureCoachBanner, setCaptureCoachBanner] = useState(false);
  /** True only from the moment MediaRecorder.startCapture() fires — drives the recording timer. */
  const [captureActuallyRecording, setCaptureActuallyRecording] = useState(false);
  /**
   * Post-recording banner phase so the coach sees "Processing your video…" and
   * "Your video is ready" without abruptly switching to just the download toast.
   * 'hidden'     → banner not shown (before capture or after dismiss)
   * 'processing' → recording finished, MP4 conversion in flight
   * 'ready'      → blob available, transitioning to download toast
   */
  const [capturePostPhase, setCapturePostPhase] = useState<'hidden' | 'processing' | 'ready'>('hidden');
  /** Recording Studio side panel open/closed. */
  const hubAltStreamRef = useRef<MediaStream | null>(null);
  const [altScreenRecordMessage, setAltScreenRecordMessage] = useState<string | null>(null);
  const [embedCaptureConsecutiveFailures, setEmbedCaptureConsecutiveFailures] = useState(0);
  const [captureFallbackStreamUrl, setCaptureFallbackStreamUrl] = useState<string | null>(null);
  /** Step 2 of embed capture: isolation done; coach must tap Share Screen (Safari gesture) */
  const [embedCaptureAwaitingShare, setEmbedCaptureAwaitingShare] = useState<'A' | 'B' | null>(null);
  /** YouTube embed removed for capture — show placeholder until cancel (remount) or success (blob). */
  const [embedYtKilledA, setEmbedYtKilledA] = useState(false);
  const [embedYtKilledB, setEmbedYtKilledB] = useState(false);
  const [ytPlayerRemountNonceA, setYtPlayerRemountNonceA] = useState(0);
  const [ytPlayerRemountNonceB, setYtPlayerRemountNonceB] = useState(0);
  /** Panel that started capture (isolation / GDM) before embedCapturePanelId is set for live canvas */
  const [capturePrepPanel, setCapturePrepPanel] = useState<'A' | 'B' | null>(null);
  /** True while the hub is waiting for the embed to mount after loading a URL. */
  const [hubCaptureLoading, setHubCaptureLoading] = useState(false);
  /** Which slot the hub's screen-record flow is targeting. */
  const [hubCaptureTarget, setHubCaptureTarget] = useState<'A' | 'B' | null>(null);

  useEffect(() => {
    if (!captureActuallyRecording) {
      setCaptureRecordingElapsedSec(0);
      return;
    }
    const t0 = Date.now();
    const iv = window.setInterval(() => {
      setCaptureRecordingElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 250);
    return () => window.clearInterval(iv);
  }, [captureActuallyRecording]);

  // Transition banner from "processing" → "ready" once the blob is prepared.
  useEffect(() => {
    if (captureDownloadStatus === 'ready_mp4' || captureDownloadStatus === 'ready_webm') {
      setCapturePostPhase((p) => (p === 'processing' ? 'ready' : p));
    }
  }, [captureDownloadStatus]);

  // Auto-dismiss the "Your video is ready" banner after 4 s so the download toast
  // (showCaptureSaveToast) takes over without needing an explicit dismiss tap.
  useEffect(() => {
    if (capturePostPhase !== 'ready') return;
    const id = window.setTimeout(() => setCapturePostPhase('hidden'), 4_000);
    return () => window.clearTimeout(id);
  }, [capturePostPhase]);

  /** True when Safari (or any browser) blocked video.play() and we need a user-gesture tap */
  const [showTapToPlay, setShowTapToPlay]   = useState(false);
  // Slot A is in the first-frame S5 state: no frame yet, a tap on the video is awaited (lib/firstFrame.ts).
  const [firstFrameTapNeededA, setFirstFrameTapNeededA] = useState(false);
  const [videoLoadErrorA, setVideoLoadErrorA] = useState<string | null>(null);
  /** Error loading the bundled strategy-board court asset (see loadBundledCourt) */
  const [courtLoadError, setCourtLoadError] = useState<string | null>(null);
  const [demoLoadError, setDemoLoadError] = useState<string | null>(null);
  /**
   * Demo download feedback. The clip is ~26 MB and is never cached by the
   * service worker, so on a phone the tap-to-playable gap is long enough that
   * silence reads as "the button is broken" — which is exactly how it was
   * reported. The ref guards against a second tap starting a second download.
   */
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoProgress, setDemoProgress] = useState<number | null>(null);
  const demoLoadingRef = useRef(false);
  /** Drag-over state for the two video panels */
  const [isDragOverA, setIsDragOverA]       = useState(false);
  const [isDragOverB, setIsDragOverB]       = useState(false);
  const [drawContextActive, setDrawContextActive] = useState(false);
  const [realIsMobileMQ, setRealIsMobileMQ] = useState(false);
  // ─── TEMP-DEBUG-FORCEMOBILE — remove after toolbar phone verification ───────
  // ?forceMobile=1 overrides the REAL media-query isMobile GLOBALLY, so the
  // ENTIRE phone layout path (rail width, mobileChrome, tool strip, hub, reels
  // gating) is forced consistently on a desktop viewport — no impossible
  // compactRail=true / isMobile=false combo. tempForceMobile is populated from
  // sessionStorage in the sticky effect further below; false until then.
  const [tempForceMobile, setTempForceMobile] = useState(false);
  const isMobile = realIsMobileMQ || tempForceMobile;
  // ─── END TEMP-DEBUG-FORCEMOBILE ─────────────────────────────────────────────
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [showMobileToolStrip, setShowMobileToolStrip] = useState(false);
  const reelsDesktopEarly = !isMobile && layoutMode === 'reels';
  const phoneToolbarLayout = isMobile || showMobileToolStrip || reelsDesktopEarly;
  const compactToolbarRail = phoneToolbarLayout || (!isMobile && toolbarCollapsed);
  const [toolbarLabelsExpanded, setToolbarLabelsExpanded] = useState(false);
  // Embedded panels (StroMotion/Biomech) show labels when the toolbar shows labels.
  const panelShowLabels = !compactToolbarRail || toolbarLabelsExpanded;
  /** Large tap targets only on real phones — desktop 9:16 preview keeps compact UI */
  const touchChrome                         = isMobile;

  // StroMotion state (Dartfish-style subject box workflow)
  const [stroMotionActive, setStroMotionActive] = useState(false);
  const [stroStartFrame, setStroStartFrame] = useState(0);
  /**
   * 0 means NOT YET KNOWN, not "a zero-length section".
   *
   * This used to be a hardcoded `3`, i.e. the Motion Layer section silently
   * defaulted to the first three seconds of every clip however long it was, and
   * nothing widened it (the metadata sync below only ever pulled the end IN).
   * That default is the "still capped at ~3s" report, and it is the only reason
   * "Use full video" / "Set start" / "Set end" existed in the rail.
   *
   * The real default is the whole clip, but the duration is not knowable at
   * first render — so the section is filled in on the first metadata read for
   * each video (see `stroSectionDefaultedForRef`). Until then start === end, the
   * draft effect's `stroEndFrame <= stroStartFrame` guard holds, and no draft is
   * built from a section that does not exist yet.
   */
  const [stroEndFrame, setStroEndFrame] = useState(0);
  /**
   * Which `videoSrc` the section has already been defaulted for.
   *
   * The metadata sync runs on `timeupdate` as well as `loadedmetadata`, i.e.
   * several times a second during playback. Defaulting there unguarded would
   * reset the section to the whole clip continuously and make the timeline's
   * trim handles — now the ONLY way to define a section — impossible to use.
   * Once per video, keyed on the source.
   */
  const stroSectionDefaultedForRef = useRef<string | null>(null);
  const [stroFrameCount, setStroFrameCount] = useState<StroMotionFrameCount>(STRO_MOTION_DEFAULT_FRAME_COUNT);
  const [stroSelectingObject, setStroSelectingObject] = useState(false);
  const [stroSelectingFrameIndex, setStroSelectingFrameIndex] = useState<number | null>(null);
  const [stroVideoTime, setStroVideoTime] = useState(0);
  const [stroVideoDuration, setStroVideoDuration] = useState(0);
  const [stroVisibleCount, setStroVisibleCount] = useState<number | undefined>(undefined);
  const [stroShowSkeleton, setStroShowSkeleton] = useState(false);
  const [stroBackground, setStroBackground] = useState<'start' | 'end'>('start');
  const [stroVideoOrder, setStroVideoOrder] = useState<'forward' | 'reverse'>('forward');
  const [stroEndPlate, setStroEndPlate] = useState<ImageBitmap | null>(null);
  const [stroSampleTimesOverride, setStroSampleTimesOverride] = useState<number[] | null>(null);
  const [stroPreviewPngUrl, setStroPreviewPngUrl] = useState<string | null>(null);
  const [stroEditingFrameIndex, setStroEditingFrameIndex] = useState<number | null>(null);
  const [stroPreviewVideoUrl, setStroPreviewVideoUrl] = useState<string | null>(null);
  const [stroPreviewModalOpen, setStroPreviewModalOpen] = useState(false);
  const [stroPreviewError, setStroPreviewError] = useState<string | null>(null);
  const [stroIsBuildingVideoPreview, setStroIsBuildingVideoPreview] = useState(false);
  const stroPreviewVideoBlobRef = useRef<Blob | null>(null);
  const [sessionSaveModalOpen, setSessionSaveModalOpen] = useState(false);
  // Plan gating (lib/entitlements.ts). UI courtesy only — Pro tools that run
  // locally can't be enforced here; the server guards what goes through it.
  const { can: canUseFeature } = useEntitlement();
  const [upgradeFeature, setUpgradeFeature] = useState<Feature | null>(null);

  useEffect(() => {
    if (!contextPlayerId) {
      setContextPlayerName(null);
      return;
    }
    let cancelled = false;
    void fetch(`/api/players/${contextPlayerId}`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.player?.display_name) {
          setContextPlayerName(data.player.display_name as string);
        }
      })
      .catch(() => {
        if (!cancelled) setContextPlayerName(null);
      });
    return () => { cancelled = true; };
  }, [contextPlayerId]);

  const {
    draft: sessionDraft,
    hasContent: sessionDraftHasContent,
    applyStroMotion: applyStroMotionToDraft,
    setTitle: setSessionDraftTitle,
    resetDraft: resetSessionDraft,
  } = useSessionDraft();

  const stroSampleTimes = useMemo(
    () => computeGhostSampleTimes(stroStartFrame, stroEndFrame, stroFrameCount),
    [stroStartFrame, stroEndFrame, stroFrameCount],
  );

  /**
   * IDENTITY-STABLE sample times.
   *
   * This array is a dependency of the draft-sync effect (and of several
   * callbacks). Both of its sources rebuild a NEW array whenever they recompute —
   * `enforceMonotonicSampleTimes` and `computeGhostSampleTimes` return fresh
   * arrays even when every value is unchanged — so the memo below handed out a
   * new reference for identical times. That re-fired the sync effect, which wrote
   * a new draft object, which rendered, which re-fired the effect: the
   * "Maximum update depth exceeded" loop.
   *
   * Returning the PREVIOUS array when the values are element-wise unchanged makes
   * identity track meaning. The times themselves are never altered here, so every
   * consumer sees exactly the same numbers it did before.
   */
  const stroSampleTimesIdentityRef = useRef<number[] | null>(null);
  const stroEffectiveSampleTimes = useMemo(() => {
    const next =
      stroSampleTimesOverride?.length === stroFrameCount ? stroSampleTimesOverride : stroSampleTimes;
    const prev = stroSampleTimesIdentityRef.current;
    if (
      prev &&
      prev.length === next.length &&
      prev.every((t, i) => Math.abs(t - next[i]) < 1e-6)
    ) {
      return prev;
    }
    stroSampleTimesIdentityRef.current = next;
    return next;
  }, [stroSampleTimesOverride, stroSampleTimes, stroFrameCount]);

  useEffect(() => {
    setStroSampleTimesOverride((prev) => {
      // Frame COUNT changed → reseed evenly (null lets the memo recompute).
      if (!prev || prev.length !== stroFrameCount) return null;
      // Only the trim range moved (handle drag) → KEEP the coach's manually
      // placed sample balls, just clamp any that fell outside the new
      // [start,end] instead of wiping every position (the "snapshots move from
      // their position" bug).
      return clampSampleTimes(prev, stroStartFrame, stroEndFrame);
    });
  }, [stroStartFrame, stroEndFrame, stroFrameCount]);

  // Adding/removing a StroMotion frame must NOT reposition the frames the coach
  // already configured. Insert/remove sample times around the existing ones and
  // seed the override with the result (same length as the new count) so the
  // count-change effect above keeps it instead of reseeding evenly — and so the
  // draft-sync merge preserves every existing frame's mask (identical times →
  // exact matches). See resizeSampleTimes + the greedy merge in useStroMotion.
  const handleStroFrameCountChange = useCallback((n: StroMotionFrameCount) => {
    setStroSampleTimesOverride(() =>
      resizeSampleTimes(stroEffectiveSampleTimes, n, stroStartFrame, stroEndFrame),
    );
    setStroFrameCount(n);
  }, [stroEffectiveSampleTimes, stroStartFrame, stroEndFrame]);

  const stroMotionHtml5Only =
    !!videoSrc &&
    !youtubeVideoIdA &&
    !youtubeVideoIdB &&
    !genericEmbedSrcA &&
    !genericEmbedSrcB;

  // ── Snapshot model: single source of truth for Metrics analysis ──────────
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [measurementColumn, setMeasurementColumn] = useState<Array<{ id: string; label: string; value: number | null; unit: string; type: string }>>([]);
  const measurementColumnRef = useRef(measurementColumn);
  measurementColumnRef.current = measurementColumn;
  const [biomechSelectedPhaseId, setBiomechSelectedPhaseId] = useState<string | null>(null);
  // Derived phase markers (green balls) consumed by PreciseTimeline.
  const biomechPhaseMarkers = useMemo(
    () => (snapshots.length ? toPhaseMarkers(snapshots) : null),
    [snapshots],
  );
  // AI Analytics "Include the data column": the screen shows the video's column (Canvas columnInVideo). Only in live mode:
  // a snapshot or a frame keeps its own column. Display only, the column's rows are not changed.
  /** Raised by the column's × while it goes into the video: AI Analytics' switch goes off with it. */
  const [aaColumnClosed, setAaColumnClosed] = useState(0);
  const [columnInVideo, setColumnInVideo] = useState<{ avoid: (w: number, h: number) => Rect[] } | null>(null);
  const [measurementColumnPos, setMeasurementColumnPos] = useState<{ x: number; y: number }>({ x: 0.68, y: 0.02 });
  // Live column rect (CSS px, relative to the canvas container) reported by
  // Canvas each frame so the +/- overlay buttons anchor to the exact drawn
  // column — tracking drag AND resize with no lag/misalignment.
  const [measurementColumnRect, setMeasurementColumnRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  // ── Step 1: Mode Guard — single authoritative domain ─────────────────────
  // Frame mode supersedes snapshot mode so the two persist paths can never run
  // together. Snapshot-entry points clear the frame index, so normal snapshot
  // flow resolves to 'snapshot'; touching a frame resolves to 'frame'.
  const analysisMode = useMemo<AnalysisMode>(() => {
    if (biomechSelectedPhaseId) return { kind: 'snapshot', snapshotId: biomechSelectedPhaseId };
    return { kind: 'live' };
  }, [biomechSelectedPhaseId]);
  // Ref mirror so stable callbacks (e.g. the live-angle flush) can read the
  // current mode without being recreated.
  const analysisModeRef = useRef(analysisMode);
  analysisModeRef.current = analysisMode;

  const {
    draft: stroMotionDraft,
    status: stroMotionStatus,
    objectType: stroObjectType,
    setObjectType: setStroObjectType,
    activeFrameIndex: stroActiveFrameIndex,
    setActiveFrameIndex: setStroActiveFrameIndex,
    proposingFrameIndex: stroProposingFrameIndex,
    isProposingFrame: stroProposingFrame,
    isGenerating: stroGenerating,
    isProcessing: stroMotionProcessing,
    progress: stroMotionProgress,
    lastAutoRun: stroLastAutoRun,
    syncDraft: syncStroDraft,
    updateFrameTime: updateStroFrameTime,
    selectAreaForFrame: selectStroAreaForFrame,
    autoProcessFrames: autoProcessStroFrames,
    restoreDraft: restoreStroDraft,
    updateFrameMask,
    resetFrameMask,
    reproposeFrameMask,
    clearAllSelections: clearStroSelections,
    markFrameReady: markStroFrameReady,
    generatePreview: generateStroPreview,
    hydrateDraftForExport: hydrateStroDraftForExport,
    invalidatePreview: invalidateStroPreview,
    clearAll: clearStroMotionAll,
    setConfiguring: setStroMotionConfiguring,
  } = useStroMotion(videoRef);

  const stroVideoExportSupported =
    typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const [stroIsExportingVideo, setStroIsExportingVideo] = useState(false);

  // ── M4: Motion Layer draft persistence (local IndexedDB; the video itself is never stored) ──
  const [stroFingerprint, setStroFingerprint] = useState<VideoFingerprint | null>(null);
  const [stroRestoring, setStroRestoring] = useState(false);
  useEffect(() => {
    setStroFingerprint(null);
    const file = videoFileARef.current;
    const v = videoRef.current;
    if (!stroMotionActive || !videoSrc || !file || !v) return;
    let cancelled = false;
    const go = () => {
      if (cancelled || !v.videoWidth || !Number.isFinite(v.duration)) return;
      fingerprintFile(file, v, videoSrc).then((fp) => { if (!cancelled) setStroFingerprint(fp); }).catch(() => { /* no persistence for this video */ });
    };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
    return () => { cancelled = true; v.removeEventListener('loadedmetadata', go); };
  }, [stroMotionActive, videoSrc]);
  const stroPersistSettings = useMemo(
    () => ({ startSec: stroStartFrame, endSec: stroEndFrame, frameCount: stroFrameCount, background: stroBackground }),
    [stroStartFrame, stroEndFrame, stroFrameCount, stroBackground],
  );
  const stroPersistence = useMotionLayerPersistence({
    enabled: stroMotionActive && stroMotionHtml5Only,
    draft: stroMotionDraft,
    settings: stroPersistSettings,
    fingerprint: stroFingerprint,
  });
  const handleStroRestore = useCallback(async () => {
    const rec = stroPersistence.accept();
    if (!rec) return;
    setStroRestoring(true);
    try {
      const s = rec.settings;
      setStroStartFrame(s.startSec);
      setStroEndFrame(s.endSec);
      setStroFrameCount(s.frameCount as StroMotionFrameCount);
      setStroBackground(s.background);
      setStroSampleTimesOverride(s.sampleTimes);
      await restoreStroDraft(rec);
    } finally { setStroRestoring(false); }
  }, [stroPersistence, restoreStroDraft]);

  // Object Multiplier state
  const [objMultiplierFrameCount, setObjMultiplierFrameCount] = useState(5);
  const [objMultiplierHasRegion, setObjMultiplierHasRegion] = useState(false);
  const [objMultiplierProgress, setObjMultiplierProgress] = useState<string | null>(null);

  // Skeleton persists across tool changes once enabled from Metrics
  // SPEC: skeleton activation is an EXPLICIT switch — first press of the
  // Skeleton toolbar button turns it on; only the in-panel on/off row turns it
  // off. It is deliberately NOT derived from activeTool: re-clicking the
  // toolbar button (or tool changes) must never make the skeleton disappear.
  const [skeletonOn, setSkeletonOn] = useState(false);
  const skeletonEnabled  = skeletonOn;
  /** Skeleton as last committed (set after the Canvas has its new props). */
  const skeletonEnabledRef = useRef(false);
  useEffect(() => { skeletonEnabledRef.current = skeletonOn; }, [skeletonOn]);
  const [skeletonOverlayPaused, setSkeletonOverlayPaused] = useState(false);
  const [skeletonConfirmOpen, setSkeletonConfirmOpen] = useState(false);
  /**
   * Foot lines swap the LIVE pose model (MoveNet → MediaPipe). That is a real
   * trade the coach has to be told about ONCE: it costs live smoothness, and it
   * changes the joint-angle numbers they may be reading, because a different
   * model is placing the joints. Dismissible for good via localStorage.
   */
  const FOOT_LINE_NOTICE_KEY = 'footLineLiveNoticeDismissed';
  const [footLineNoticeOpen, setFootLineNoticeOpen] = useState(false);
  /** Set when the device cannot sustain live MediaPipe and we reverted to MoveNet. */
  const [footLineUnsupported, setFootLineUnsupported] = useState<string | null>(null);
  const [skeletonWaitingForClick, setSkeletonWaitingForClick] = useState(false);
  const [skeletonLocked, setSkeletonLocked] = useState(false);
  // Read by the AI Track pass (a stable callback), so it follows the lock as of NOW.
  const skeletonLockedRef = useRef(false);
  useEffect(() => { skeletonLockedRef.current = skeletonLocked; }, [skeletonLocked]);
  const [pendingMeasurement, setPendingMeasurement] = useState<{ type: string; value: number; unit: string } | null>(null);
  /** The last measurement a drawing produced, waiting for the column's "+" (lib/columnPrompt.ts). No modal opens by itself. */
  const [lastMeasurement, setLastMeasurement] = useState<LastMeasurement | null>(null);
  /** The column's "+": with a drawing waiting, ask whether to add it (the existing naming prompt); else false (manual note). */
  const askAboutLastDrawing = (): boolean => {
    if (plusAction(lastMeasurement) !== 'ask-last-drawing' || !lastMeasurement) return false;
    setPendingMeasurement(lastMeasurement);
    setPendingMeasurementName(defaultMeasurementName(lastMeasurement.type));
    setLastMeasurement(null);
    return true;
  };
  /**
   * ANGLE DIFFERENTIAL — the two-arrow measuring flow.
   *
   * null = not armed. Armed, it captures the next two committed angle arrows and
   * writes both plus their difference into the data column, with no naming modal
   * in between. `first` is the opening arrow's bearing once drawn.
   *
   * Before this the toolbar row only did `setTool('arrowAngle')`: there was no
   * instruction, no capture, and the differential existed solely as a button
   * buried in the naming modal that the coach had to notice and press. With the
   * data column hidden, onMeasurementCommit dropped the arrow entirely and the
   * tool did nothing at all.
   */
  const [angleDiffState, setAngleDiffState] = useState<{ first: number | null } | null>(null);
  const [pendingMeasurementName, setPendingMeasurementName] = useState('');
  const [dataColumnActive, setDataColumnActive] = useState(false);
  const [columnDeleteMode, setColumnDeleteMode] = useState(false);
  const [showMeasurementOverlays, setShowMeasurementOverlays] = useState(false);

  /**
   * Ref mirrors of the snapshot-persistence inputs.
   *
   * `saveActiveSnapshot` is called from inside `handleReplaySnapshots`, which is
   * ONE long-running async function: whatever it captured when the replay (or the
   * Generate recording) started is what it keeps for the entire run. Reading these
   * two from the closure meant every hold boundary persisted the canvas into
   * whichever snapshot happened to be selected when Record was pressed — for the
   * whole pass, snapshot after snapshot — overwriting that one snapshot's stored
   * pose, column and drawings with mid-motion state. Refs make the save target the
   * snapshot that is ACTUALLY active at the moment of the save.
   */
  const biomechSelectedPhaseIdRef = useRef(biomechSelectedPhaseId);
  biomechSelectedPhaseIdRef.current = biomechSelectedPhaseId;
  const showMeasurementOverlaysStateRef = useRef(showMeasurementOverlays);
  showMeasurementOverlaysStateRef.current = showMeasurementOverlays;

  // Active snapshot (the phase whose data column is shown).
  const activeSnapshot = useMemo(
    () => snapshots.find(s => s.id === biomechSelectedPhaseId) ?? null,
    [snapshots, biomechSelectedPhaseId],
  );
  const activeSnapshotRef = useRef(activeSnapshot);
  activeSnapshotRef.current = activeSnapshot;

  // Whether the playhead is within 0.3s of the active snapshot. Polled via rAF
  // (fires even while paused). Stored as a BOOLEAN that only updates when it
  // FLIPS — so the moving playhead no longer re-renders the whole analysis tree
  // (toolbar/timeline/panels) ~10×/sec. Previously this was a 10 Hz numeric
  // `currentVideoTime` state whose only consumer was this boolean; that churn
  // was the root cause of the lower-left toolbar glitch.
  const [isNearActivePhase, setIsNearActivePhase] = useState(true);
  // Auto-return to LIVE when the playhead leaves the selected snapshot (play,
  // frame-step, or scrub). Without this the mode stayed 'snapshot' forever and
  // the live skeleton never resumed following the player. Orchestrated flows
  // (Generate capture, slow-mo replay) manage selection themselves and suppress
  // the autopilot while they drive the playhead.
  const exitSnapshotToLiveRef = useRef<() => void>(() => {});
  const modeAutopilotSuppressedRef = useRef(false);
  useEffect(() => {
    let raf = 0;
    let lastTick = 0;
    const poll = (now: number) => {
      if (now - lastTick >= 100) {
        lastTick = now;
        const v = videoRef.current;
        if (v) {
          const snap = activeSnapshotRef.current;
          // Tight tolerance (~a few frames): a snapshot seek lands exactly on
          // timeSec, so stepping even slightly forward should drop the snapshot
          // column/overlays and return to live — never linger past the phase.
          const near = snap ? Math.abs(v.currentTime - snap.timeSec) < 0.12 : true;
          setIsNearActivePhase(prev => (prev === near ? prev : near));
          if (!near && snap && !modeAutopilotSuppressedRef.current) {
            exitSnapshotToLiveRef.current();
          }
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, []);

  /**
   * The measurement column belongs to METRICS. It must never render inside
   * Motion Layer, whatever left `dataColumnActive` true.
   *
   * `dataColumnActive` is a one-way latch: the "skeleton enabled ⇒ show the
   * column" effect below sets it and nothing in the normal flow clears it (only
   * resetMetrics does, and resetSession did not call that). So anything that
   * enabled the skeleton once — as the Motion Layer auto pass used to — left
   * Metrics' column showing over Motion Layer, and it survived a session clear.
   * FIX 2 removed that particular trigger; this gate makes the ownership
   * structural rather than dependent on no future caller repeating the mistake.
   */
  // The column's + − × : small to look at (20 px), with a bigger invisible area around them for a finger (34 x 40 px).
  const columnButton = { width: isMobile ? 34 : 24, height: isMobile ? 40 : 24, padding: isMobile ? '2px 0 0' : 0, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: isMobile ? 'flex-start' : 'center' } as const;
  const columnChip = { width: 20, height: 20, borderRadius: 10, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 700, lineHeight: 1 } as const;
  const videoColumnShown = analysisMode.kind === 'live' ? columnInVideo : null;
  // A column that goes into the AI Analytics video is always on the picture too, whoever closed or opened it before (KNOWN_ISSUES 153).
  const dataColumnVisible = ((dataColumnActive || !!videoColumnShown) && isNearActivePhase && !stroMotionActive);
  const columnOnPicture = useMemo(() => (videoColumnShown ? measurementColumn.filter((m) => m.type !== 'skeleton-angle') : measurementColumn), [videoColumnShown, measurementColumn]);
  const ballTrailEnabled = activeTool === 'ballShadow';

  // Data column header reflects the locked owner (visual feedback only).
  const measurementColumnTitle = useMemo(() => {
    if (analysisMode.kind === 'snapshot') return activeSnapshot?.label ?? 'Snapshot';
    return 'Data Column';
  }, [analysisMode, activeSnapshot]);

  // ── Snapshot helpers ─────────────────────────────────────────────────────
  /** Persist the live canvas/column state into the currently-active snapshot. */
  const saveActiveSnapshot = useCallback(() => {
    // Refs, not closure values — see biomechSelectedPhaseIdRef above.
    const id = biomechSelectedPhaseIdRef.current;
    if (!id) return;
    const drawingsJson = canvasRef.current?.exportStrokes?.() ?? '';
    const overlayAdjustments = canvasRef.current?.getOverlayAdjustments?.() ?? {};
    const skeleton = canvasRef.current?.getSkeletonKeypoints?.() ?? undefined;
    const box = strokesBoxOf(canvasRef.current);
    const col = measurementColumnRef.current;
    setSnapshots(prev => prev.map(s => s.id === id ? {
      ...s,
      column: persistableRows(col),
      overlaysOn: showMeasurementOverlaysStateRef.current,
      overlayAdjustments,
      drawingsJson,
      ...(skeleton ? { skeleton } : {}),
      // The box these strokes are in: the canvas re-fits its strokes to every
      // resize, so they match today's box until they are stored here.
      ...(box ? { drawingsBox: box } : {}),
    } : s));
  }, []);

  /** Switch to an existing snapshot: save current, restore target, seek video. */
  const selectSnapshot = useCallback((id: string) => {
    saveActiveSnapshot();
    const target = snapshots.find(s => s.id === id);
    // Already open: what is on the canvas is newer than `target` (restoring it threw away what was drawn since).
    if (target && id === biomechSelectedPhaseIdRef.current) {
      if (videoRef.current) { videoRef.current.currentTime = target.timeSec; videoRef.current.pause(); }
      return;
    }
    setBiomechSelectedPhaseId(id);
    if (!target) return;
    // Mode isolation: SNAPSHOT column = snapshot measurements only. No merge of
    // LIVE skeleton-angle rows (those belong to LIVE mode).
    // scrubRetiredLabels: retired AI items (L/R Shoulder) may live on in columns
    // captured before their removal — snapshots self-heal on restore.
    setMeasurementColumn(scrubRetiredLabels(target.column));
    setShowMeasurementOverlays(target.overlaysOn);
    // Restore drawings first (importStrokes replaces all strokes atomically).
    canvasRef.current?.importStrokes?.(target.drawingsJson || '[]');
    // Restore overlay adjustments after drawings are in place.
    canvasRef.current?.setOverlayAdjustments?.(target.overlayAdjustments ?? {});
    // Restore skeleton keypoints so overlays render from stored pose.
    canvasRef.current?.setSkeletonKeypoints?.(target.skeleton ?? null, 'snapshot');
    if (videoRef.current) { videoRef.current.currentTime = target.timeSec; videoRef.current.pause(); }
  }, [saveActiveSnapshot, snapshots]);

  /**
   * Leave SNAPSHOT mode and return to LIVE: persist the departing snapshot,
   * release its canvas state (mode isolation — snapshot drawings/overlays must
   * not bleed into LIVE), and let the live skeleton resume following the player.
   */
  const exitSnapshotToLive = useCallback(() => {
    if (analysisModeRef.current.kind !== 'snapshot') return;
    saveActiveSnapshot();
    setBiomechSelectedPhaseId(null);
    setMeasurementColumn([]);
    setShowMeasurementOverlays(false);
    canvasRef.current?.importStrokes?.('[]');
    canvasRef.current?.setOverlayAdjustments?.({});
  }, [saveActiveSnapshot]);
  useEffect(() => { exitSnapshotToLiveRef.current = exitSnapshotToLive; }, [exitSnapshotToLive]);

  /**
   * Mode Guard: release SNAPSHOT ownership when entering FRAME mode so the two
   * domains are mutually exclusive (no lingering snapshot id while in a frame).
   * Persists any in-progress snapshot edits first (no-op if not in snapshot mode).
   */
  const releaseSnapshotOwnership = useCallback(() => {
    saveActiveSnapshot();
    setBiomechSelectedPhaseId(null);
  }, [saveActiveSnapshot]);

  /**
   * Manual "Create Snapshot" (spec §2/§8): freeze the current LIVE frame.
   * Copies the live drawings, data column, and skeleton into a new snapshot,
   * captures a screenshot, and enters SNAPSHOT mode on it. This is the single
   * snapshot-creation primitive (used by both Create Snapshot and AI Detect).
   */
  const createSnapshotFromLive = useCallback((): string | null => {
    const v = videoRef.current;
    if (!v) return null;
    v.pause();
    const t = v.currentTime;
    saveActiveSnapshot(); // persist any in-progress edits to the previous active snapshot
    const drawingsJson = canvasRef.current?.exportStrokes?.() ?? '';
    const overlayAdjustments = canvasRef.current?.getOverlayAdjustments?.() ?? {};
    const skeleton = canvasRef.current?.getSkeletonKeypoints?.() ?? undefined;
    const liveColumn = scrubRetiredLabels(persistableRows(measurementColumnRef.current));
    const overlay = canvasRef.current?.getCanvas?.();
    let screenshot: string | undefined;
    if (overlay) { try { screenshot = captureFrame(v, overlay, canvasRef.current?.getVideoBounds?.()); } catch { screenshot = undefined; } }
    // One more than the highest in use: after a deletion the count gave a name twice.
    const num = snapshots.reduce((n, s) => Math.max(n, Number(/^Snapshot (\d+)$/.exec(s.label ?? '')?.[1] ?? 0)), snapshots.length) + 1;
    const snap = makeSnapshot(t, `Snapshot ${num}`, String(num));
    if (currentMediaIdRef.current) snap.mediaId = currentMediaIdRef.current;
    snap.drawingsJson = drawingsJson;
    snap.overlayAdjustments = overlayAdjustments;
    if (skeleton) snap.skeleton = skeleton;
    const box = strokesBoxOf(canvasRef.current);
    if (box) snap.drawingsBox = box;
    snap.column = liveColumn;
    snap.overlaysOn = showMeasurementOverlays;
    if (screenshot) snap.screenshot = screenshot;
    setSnapshots(prev => [...prev, snap]);
    // Enter SNAPSHOT mode.
    setBiomechSelectedPhaseId(snap.id);
    setMeasurementColumn(liveColumn);
    // Drawings are already on the canvas (copied from live); freeze the captured
    // pose with snapshot provenance so the live worker no longer owns the display.
    canvasRef.current?.setSkeletonKeypoints?.(skeleton ?? null, 'snapshot');
    setProcessingStatus(`Snapshot ${num} created`);
    return snap.id;
  }, [saveActiveSnapshot, snapshots.length, showMeasurementOverlays]);

  /** Delete a snapshot. If it was the active one, return cleanly to LIVE mode. */
  const deleteSnapshot = useCallback((id: string) => {
    setSnapshots(prev => prev.filter(s => s.id !== id));
    if (biomechSelectedPhaseId === id) {
      setBiomechSelectedPhaseId(null);
      setMeasurementColumn([]);
      setShowMeasurementOverlays(false);
      canvasRef.current?.importStrokes?.('[]');
      canvasRef.current?.setOverlayAdjustments?.({});
      canvasRef.current?.setSkeletonKeypoints?.(null, 'snapshot');
    }
  }, [biomechSelectedPhaseId]);

  // ── Generate: capture phase screenshots + slow-mo replay ─────────────────
  const [snapshotPanelOpen, setSnapshotPanelOpen] = useState(false);
  const [generateWorkspaceOpen, setGenerateWorkspaceOpen] = useState(false);
  // Stays true after the first Generate so the workspace keeps its local state
  // (order, selection, title, notes) across close/reopen within the session.
  const [generateWorkspaceMounted, setGenerateWorkspaceMounted] = useState(false);
  // Metrics → Generate opens the video-export panel; the snapshot flow above
  // is reached from its "Snapshot images & report" button.
  const [metricsExportOpen, setMetricsExportOpen] = useState(false);
  const [generateReplayRate, setGenerateReplayRate] = useState(0.25);
  /** Seconds each snapshot stays frozen during the replay/recorded video. */
  const [generateHoldSec, setGenerateHoldSec] = useState(3);
  const [replayActive, setReplayActive] = useState(false);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const replayAbortRef = useRef(false);
  // Metrics "section" the replay/recording travels over. Shown as draggable
  // start/end handles on the timeline once a snapshot exists; defaults to the
  // span of all snapshots so the whole stroke is covered.
  const [metricsSectionStart, setMetricsSectionStart] = useState<number | null>(null);
  const [metricsSectionEnd, setMetricsSectionEnd] = useState<number | null>(null);
  // True once the coach DRAGS the timeline handles — distinguishes a deliberate
  // section from the auto-defaults (snapshot span / full video). AI Track uses
  // it to decide "whole video" vs "selected section" for the single button.
  const [metricsTrimUserAdjusted, setMetricsTrimUserAdjusted] = useState(false);
  /**
   * The coach opened Metrics: the section handles show at once (lib/aiTrackScope.ts
   * metricsSectionShown). Before, they appeared only once a snapshot existed or the skeleton
   * was on. With no section set they SHOW the whole clip without storing it (displayedSection),
   * so the snapshot-span and skeleton defaults below still apply exactly as before.
   */
  const [metricsSectionOpened, setMetricsSectionOpened] = useState(false);

  /** Seek the video to a time and resolve once the frame is ready. */
  const seekVideoTo = useCallback((t: number): Promise<void> => new Promise((resolve) => {
    const v = videoRef.current;
    if (!v) { resolve(); return; }
    const onSeeked = () => { v.removeEventListener('seeked', onSeeked); clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { v.removeEventListener('seeked', onSeeked); resolve(); }, 1500);
    v.addEventListener('seeked', onSeeked);
    v.currentTime = t;
  }), []);

  // AI Analytics panel hooks (stable identities so the panel's effects do not re-run every render).
  const getMainVideoTime = useCallback(() => videoRef.current?.currentTime ?? 0, []);
  const seekMainVideoPaused = useCallback((t: number) => { videoRef.current?.pause(); void seekVideoTo(t); }, [seekVideoTo]);
  /** The people on the picture at `t` (on a crop around `around` first): AI Analytics asks which one is the player. */
  const findPlayersForAnalytics = useCallback(async (t: number, quality: TrackQuality, around?: { x: number; y: number }) => {
    const v = videoRef.current;
    const none = { t, people: [], available: true, w: v?.videoWidth || 1, h: v?.videoHeight || 1 };
    if (!v) return none;
    v.pause();
    await seekVideoTo(t);
    await new Promise((r) => setTimeout(r, 200)); // the picture of that time is painted
    const mp = await import('@/lib/mediapipePose');
    let people: Array<Array<{ x: number; y: number; score: number; name: string }>> = [];
    const keep = (c: typeof people) => { people = c; return -1; };
    // Around the tap, else the whole picture; a player small in a wide shot is missed there, so parts of the court are
    // then looked at closer, nearest first (measured on a stadium clip: nobody on the whole picture).
    const W = v.videoWidth, H = v.videoHeight;
    const boxes = around ? [{ cx: around.x, cy: around.y, side: 0.45 * H }]
      : [null, ...[[0.5, 0.7], [0.28, 0.7], [0.72, 0.7], [0.5, 0.45]].map(([x, y]) => ({ cx: x * W, cy: y * H, side: 0.55 * H }))];
    let available = true;
    for (const box of boxes) {
      people = [];
      available = (await mp.detectLockedPoseInCrop(v, mp.TRACK_QUALITY[quality], MAX_TRACK_POSES, keep, box).catch(() => ({ available: false }))).available;
      if (people.length || !available) break;
    }
    return { ...none, t: v.currentTime, people, available };
  }, [seekVideoTo]);

  /** A still of the main video's current frame (at most 1600 px wide) for marking the court (AI Analytics). */
  const getMainVideoFrame = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight || v.readyState < 2) return null;
    const sc = Math.min(1, 1600 / v.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * sc); canvas.height = Math.round(v.videoHeight * sc);
    const g = canvas.getContext('2d'); if (!g) return null;
    g.drawImage(v, 0, 0, canvas.width, canvas.height);
    return { canvas, nativeW: v.videoWidth, nativeH: v.videoHeight };
  }, []);
  const playMainVideo = useCallback((rate: number) => {
    const v = videoRef.current; if (!v) return;
    try { v.playbackRate = rate; } catch { /* keep the current rate */ }
    void v.play().catch(() => {});
  }, []);
  const pauseMainVideo = useCallback(() => { videoRef.current?.pause(); }, []);
  const setAiAnalyticsPicker = useCallback((pick: ((p: { x: number; y: number; time: number }) => void) | null, cursor?: string) => {
    canvasRef.current?.setAiAnalyticsPicker?.(pick, cursor);
  }, []);
  const setAiAnalyticsOverlay = useCallback((draw: import('@/lib/analytics/overlay').AiOverlayDraw | null) => {
    canvasRef.current?.setAiAnalyticsOverlay?.(draw);
  }, []);

  /** Generate: for each snapshot, seek + restore its drawings + capture a screenshot. */
  const handleGenerateSnapshots = useCallback(async () => {
    saveActiveSnapshot();
    const ordered = [...snapshots].sort((a, b) => a.timeSec - b.timeSec);
    if (ordered.length === 0) { setProcessingStatus('Create a snapshot first (Create Snapshot or AI Detect)'); return; }
    // Capture drives the playhead across snapshots — keep the mode autopilot
    // from clearing restored strokes between restore and capture.
    modeAutopilotSuppressedRef.current = true;
    setProcessingStatus('Capturing snapshot screenshots…');
    const video = videoRef.current;
    const overlay = canvasRef.current?.getCanvas?.();
    const updated: Snapshot[] = [];
    for (const snap of ordered) {
      await seekVideoTo(snap.timeSec);
      canvasRef.current?.importStrokes?.(snap.drawingsJson || '[]');
      canvasRef.current?.setOverlayAdjustments?.(snap.overlayAdjustments ?? {});
      canvasRef.current?.setSkeletonKeypoints?.(snap.skeleton ?? null, 'snapshot');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      let shot: string | undefined;
      if (video && overlay) {
        try { shot = captureFrame(video, overlay, canvasRef.current?.getVideoBounds?.()); } catch { shot = undefined; }
      }
      updated.push({ ...snap, screenshot: shot });
    }
    setSnapshots(prev => prev.map(s => updated.find(u => u.id === s.id) ?? s));
    modeAutopilotSuppressedRef.current = false;
    setGenerateWorkspaceMounted(true);
    setGenerateWorkspaceOpen(true);
    setProcessingStatus(`Generated ${ordered.length} snapshot screenshots`);
  }, [snapshots, saveActiveSnapshot, seekVideoTo]);

  const [generateVideoUrl, setGenerateVideoUrl] = useState<string | null>(null);
  const [generateVideoBlob, setGenerateVideoBlob] = useState<Blob | null>(null);
  const [generateRecording, setGenerateRecording] = useState(false);

  // ── Delete the SELECTED snapshot or AI angle, with a short Undo ───────────────────────────────
  // Select the way the coach already does (the green ball; a data-column row or an AI line), then
  // tap Delete. Only that item goes; everything else stays. Undo restores it for a few seconds.
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [hiddenByOwner, setHiddenByOwner] = useState<Record<string, string[]>>({});
  const [lastDeleted, setLastDeleted] = useState<
    | { kind: 'snapshot'; label: string; snap: Snapshot; index: number; wasActive: boolean }
    | { kind: 'angle'; label: string; row: ColumnRow; index: number; overlayId: string; owner: string }
    | null
  >(null);
  const lastDeletedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showDeleted = useCallback((d: NonNullable<typeof lastDeleted>) => {
    if (lastDeletedTimerRef.current) clearTimeout(lastDeletedTimerRef.current);
    setLastDeleted(d);
    lastDeletedTimerRef.current = setTimeout(() => setLastDeleted(null), 6000);
  }, []);
  useEffect(() => () => { if (lastDeletedTimerRef.current) clearTimeout(lastDeletedTimerRef.current); }, []);
  const ownerKey = biomechSelectedPhaseId ?? 'live';
  const hiddenOverlayIds = useMemo(() => new Set(hiddenByOwner[ownerKey] ?? []), [hiddenByOwner, ownerKey]);
  const deleteBlocked = deleteBlockedReason({
    exportOpen: metricsExportOpen, generateOpen: generateWorkspaceOpen, replaying: replayActive, recording: generateRecording,
  });
  const selectedAngleRow = selectedOverlayId && !hiddenOverlayIds.has(selectedOverlayId)
    ? rowForOverlay(measurementColumn, selectedOverlayId) : null;

  const deleteSelected = useCallback(() => {
    if (deleteBlocked) return;
    // A selected AI angle wins over the snapshot it lives in: it is the more specific selection.
    if (selectedOverlayId && selectedAngleRow) {
      const { row, index } = selectedAngleRow;
      const overlayId = selectedOverlayId;
      setMeasurementColumn(prev => removeById(prev, row.id));
      setHiddenByOwner(prev => ({ ...prev, [ownerKey]: [...(prev[ownerKey] ?? []), overlayId] }));
      setSelectedOverlayId(null);
      showDeleted({ kind: 'angle', label: row.label, row, index, overlayId, owner: ownerKey });
      return;
    }
    if (activeSnapshot) {
      const index = snapshots.findIndex(s => s.id === activeSnapshot.id);
      // The active snapshot's newest drawings, column and pose live on the canvas, not yet in the
      // stored object (saveActiveSnapshot writes them on a switch). Capture them now, so Undo brings
      // back what the coach saw and not an older copy. The same reads as saveActiveSnapshot.
      const box = strokesBoxOf(canvasRef.current);
      const skeleton = canvasRef.current?.getSkeletonKeypoints?.() ?? undefined;
      const snap: Snapshot = {
        ...activeSnapshot,
        column: persistableRows(measurementColumnRef.current), // main's rule: no skeleton-angle rows, no null values
        overlaysOn: showMeasurementOverlaysStateRef.current,
        overlayAdjustments: canvasRef.current?.getOverlayAdjustments?.() ?? {},
        drawingsJson: canvasRef.current?.exportStrokes?.() ?? '',
        ...(skeleton ? { skeleton } : {}),
        ...(box ? { drawingsBox: box } : {}),
      };
      showDeleted({ kind: 'snapshot', label: activeSnapshot.label, snap, index, wasActive: biomechSelectedPhaseIdRef.current === activeSnapshot.id });
      deleteSnapshot(activeSnapshot.id);
      setSelectedOverlayId(null);
    }
  }, [deleteBlocked, selectedOverlayId, selectedAngleRow, ownerKey, activeSnapshot, snapshots, deleteSnapshot, showDeleted]);

  const undoDelete = useCallback(() => {
    const d = lastDeleted;
    if (!d) return;
    if (lastDeletedTimerRef.current) clearTimeout(lastDeletedTimerRef.current);
    setLastDeleted(null);
    if (d.kind === 'snapshot') {
      const snap = d.snap;
      setSnapshots(prev => restoreAt(prev, snap, d.index));
      // It was the selected snapshot: select it again with everything it had (as selectSnapshot does),
      // unless the coach has since selected another one.
      if (d.wasActive && !biomechSelectedPhaseIdRef.current) {
        setBiomechSelectedPhaseId(snap.id);
        setMeasurementColumn(scrubRetiredLabels(snap.column));
        setShowMeasurementOverlays(snap.overlaysOn);
        canvasRef.current?.importStrokes?.(snap.drawingsJson || '[]');
        canvasRef.current?.setOverlayAdjustments?.(snap.overlayAdjustments ?? {});
        canvasRef.current?.setSkeletonKeypoints?.(snap.skeleton ?? null, 'snapshot');
        if (videoRef.current) { videoRef.current.currentTime = snap.timeSec; videoRef.current.pause(); }
      }
    } else {
      setHiddenByOwner(prev => ({ ...prev, [d.owner]: (prev[d.owner] ?? []).filter(x => x !== d.overlayId) }));
      setMeasurementColumn(prev => restoreAt(prev, d.row, d.index));
    }
  }, [lastDeleted]);

  /**
   * Why the export outcome needs its OWN state instead of the status banner.
   *
   * `setProcessingStatus` renders a `position: fixed` banner at the top of the
   * screen with `zIndex: 240`. The Generate workspace is a full-viewport modal
   * (`inset: 0`) at `zIndex: 10050` behind an `rgba(0,0,0,0.85)` scrim, and it is
   * hidden only while `generateRecording` is true. So when a recording finished,
   * `setGenerateRecording(false)` un-hid the modal in the SAME React commit that
   * set the failure status — the message was correct, in state, and permanently
   * behind an opaque overlay. From the coach's side Generate just finished, with a
   * playable WebM preview and a download button: exactly the silence the H1 change
   * was supposed to end.
   *
   * The notice therefore lives where the coach is actually looking — inside the
   * workspace that owns the Record button.
   */
  const [generateConversionNotice, setGenerateConversionNotice] = useState<string | null>(null);
  // While true, the visible analysis canvas paints the video itself (instead of
  // the native <video> underlay) so the on-screen canvas stream carries video +
  // overlay. Single rendering path for Generate export; restored after recording.
  const [exportForceVideoPaint, setExportForceVideoPaint] = useState(false);

  // Snapshot IDs the Generate workspace selected for the video (empty = all).
  const generateIncludedIdsRef = useRef<string[] | null>(null);

  /**
   * Section-driven slow-mo replay: travel the SELECTED timeline section, slow-
   * playing the real video the whole way and freezing on each snapshot as the
   * playhead passes it. Previously it jumped snapshot→snapshot and only ever
   * called play() when a *next* snapshot existed — so a single snapshot (or a
   * mostly-held sequence) recorded a frozen frame ("outputs the picture only").
   * Now the stroke actually plays. Optionally stops a passed-in recorder at end.
   */
  const handleReplaySnapshots = useCallback(async (
    recorder?: MediaRecorder | null,
    opts?: {
      /** Playback rate to traverse the section at (recording overrides this to a slow "master" rate). */
      playRate?: number;
      /** Scale factor for snapshot freeze durations (recording holds longer so retimed holds stay correct). */
      holdScale?: number;
    },
  ) => {
    const inc = generateIncludedIdsRef.current;
    const ordered = [...snapshots]
      .filter((s) => !inc || inc.includes(s.id))
      .sort((a, b) => a.timeSec - b.timeSec);
    if (ordered.length === 0) return;
    const v = videoRef.current;
    if (!v) return;

    // Section to travel: the coach's timeline selection, else the snapshot span
    // (padded) so there is real motion before the first and after the last phase.
    const secStart = metricsSectionStart ?? Math.max(0, ordered[0].timeSec - 0.3);
    const secEnd = Math.max(secStart + 0.1, metricsSectionEnd ?? (ordered[ordered.length - 1].timeSec + 0.3));
    const stops = ordered.filter((s) => s.timeSec >= secStart - 0.05 && s.timeSec <= secEnd + 0.05);

    const originalRate = v.playbackRate || 1;
    const replayRate = opts?.playRate ?? (generateReplayRate > 0 ? generateReplayRate : 0.25);
    replayAbortRef.current = false;
    setReplayActive(true);
    modeAutopilotSuppressedRef.current = true;
    const HOLD_MS = Math.max(0.5, generateHoldSec) * 1000 * (opts?.holdScale ?? 1);
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

    // Slow-play from the current position up to `target`, then pause.
    const playTo = async (target: number) => {
      if (!videoRef.current || target <= videoRef.current.currentTime + 0.02) return;
      v.playbackRate = replayRate;
      try { await v.play(); } catch { /* ignore */ }
      await new Promise<void>((resolve) => {
        const check = () => {
          if (replayAbortRef.current || !videoRef.current) { resolve(); return; }
          if (videoRef.current.currentTime >= target - 0.02) { resolve(); return; }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      v.pause();
    };

    // Begin at the section start — in LIVE mode. Entering from the Generate
    // workspace usually leaves a snapshot selected, whose frozen pose otherwise
    // owns the display until the first hold ("skeleton froze up to the first
    // snapshot").
    releaseSnapshotOwnership();
    setMeasurementColumn([]);
    setShowMeasurementOverlays(false);
    canvasRef.current?.importStrokes?.('[]');
    canvasRef.current?.setOverlayAdjustments?.({});
    await seekVideoTo(secStart);
    v.pause();

    for (let i = 0; i < stops.length; i++) {
      if (replayAbortRef.current) break;
      const snap = stops[i];
      // Play the real video up to this phase — this is the stroke motion.
      await playTo(snap.timeSec);
      if (replayAbortRef.current) break;
      // Freeze on the phase with its drawings + skeleton restored.
      setReplayIndex(i);
      selectSnapshot(snap.id);
      await sleep(HOLD_MS);
      if (replayAbortRef.current) break;
      // Hand the display back to LIVE before the next motion segment — staying
      // in snapshot mode froze the skeleton for the rest of the recording (the
      // play→live effect is suppressed during replay). Snapshot drawings/column
      // belong to the hold; the motion plays clean with live tracking.
      releaseSnapshotOwnership();
      setMeasurementColumn([]);
      setShowMeasurementOverlays(false);
      canvasRef.current?.importStrokes?.('[]');
      canvasRef.current?.setOverlayAdjustments?.({});
    }
    // Follow-through: play out to the section end.
    if (!replayAbortRef.current) await playTo(secEnd);

    if (videoRef.current) { videoRef.current.pause(); videoRef.current.playbackRate = originalRate; }
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* noop */ } }
    modeAutopilotSuppressedRef.current = false;
    setReplayActive(false);
    setReplayIndex(null);
  }, [snapshots, seekVideoTo, selectSnapshot, releaseSnapshotOwnership, generateReplayRate, generateHoldSec, metricsSectionStart, metricsSectionEnd]);

  // Default the metrics section to the snapshot span; preserve manual drags.
  // (The same section doubles as the Precision-AI-Track range when skeleton is
  // on, so it is only cleared when neither consumer needs it.)
  useEffect(() => {
    if (snapshots.length === 0) {
      if (!skeletonEnabled) { setMetricsSectionStart(null); setMetricsSectionEnd(null); }
      return;
    }
    const times = snapshots.map(s => s.timeSec).sort((a, b) => a - b);
    const lo = times[0], hi = times[times.length - 1];
    setMetricsSectionStart(prev => prev == null ? Math.max(0, lo - 0.3) : prev);
    setMetricsSectionEnd(prev => prev == null ? hi + 0.3 : prev);
  }, [snapshots, skeletonEnabled]);

  // Skeleton on → make the section handles available (default: full video) so
  // the coach can scope the Precision AI Track like in Metrics/StroMotion.
  useEffect(() => {
    if (!skeletonEnabled || !videoSrc) return;
    const v = videoRef.current;
    const dur = v && isFinite(v.duration) ? v.duration : 0;
    if (dur <= 0) return;
    setMetricsSectionStart(prev => prev == null ? 0 : prev);
    setMetricsSectionEnd(prev => prev == null ? dur : prev);
  }, [skeletonEnabled, videoSrc]);


  // ── Precision AI Track (skeleton "bake") ─────────────────────────────────
  // FRAME-STEPPED pass: seek every frame time, detect on the PAUSED frame with
  // MediaPipe Pose Landmarker FULL (33 landmarks — real heel+toe on every
  // frame), then apply offline zero-lag smoothing. Deterministic and
  // frame-exact — strictly more precise than any slow-playback pass, because
  // samples land ON frames instead of at arbitrary wall-clock times.
  const [precisionTrackState, setPrecisionTrackState] = useState<'idle' | 'running' | 'ready'>('idle');
  const precisionAbortRef = useRef(false);
  /** Locked-player pass: its own final status (ready / stopped), replacing the generic one. */
  const passFinalRef = useRef<string | null>(null);
  /** Appended to the final status, e.g. "the lock was not used". */
  const lockNoteRef = useRef<string | null>(null);

  /**
   * The frame-stepped tracking pass over [start, end]. Returns the number of
   * samples baked (0 = failed or cancelled — already-baked sections are left
   * untouched either way). Caller owns the precisionTrackState UI.
   */
  const runPrecisionPass = useCallback(async (start: number, end: number, quality: TrackQuality = 'balanced', engineByAvailability = false, onFrac?: (frac: number) => void, chosen: LockTarget | null = null): Promise<number> => {
    const v = videoRef.current;
    if (!v) return 0;
    const originalRate = v.playbackRate || 1;
    try {
      v.pause();
      setProcessingStatus('Loading precision tracking model…');
      const tModel = performance.now(); // TEMP-DEBUG-POSE
      const mp = await import('@/lib/mediapipePose');
      const params = mp.TRACK_QUALITY[quality];
      // Cold start: a REAL byte-level progress for the model files (silent when they are already cached).
      {
        const { prefetchWithProgress, formatProgress } = await import('@/lib/modelPrefetch');
        const tDl = performance.now();
        await prefetchWithProgress(mp.trackAssetUrls(params.model), (pr) => {
          const slow = performance.now() - tDl > 400;
          if (slow && pr.pct < 100) setProcessingStatus(`Downloading AI model… ${formatProgress(pr)}`);
          else if (slow) setProcessingStatus('Starting the AI engine…');
        }).catch(() => undefined);
        poseDbg.event(`AI Track: model files ready in ${Math.round(performance.now() - tDl)} ms`); // TEMP-DEBUG-POSE
        if (precisionAbortRef.current) return 0;
      }
      // Exact-frame seek: set time → await 'seeked' → await one
      // requestVideoFrameCallback so the seeked frame is actually PAINTED before
      // we detect (kills stale-frame sampling on the fast-motion frames that
      // matter most). 300 ms safety net + rVFC fallback for older browsers.
      // Resolves with the PRESENTED frame's own time (rVFC metadata.mediaTime) when the browser reports
      // it, else null (the 300 ms safety net fires first on most desktop samples). A sample is tagged
      // with the time it ASKED for by default; `?tag=presented` tags it with the presented frame's time
      // instead, an experiment for the phone: the two differ by up to a couple of frames (desktop: a
      // few ms to 33 ms, sign varies), and a tag that is early/late makes the skeleton lead/lag its
      // frame (KNOWN_ISSUES 076). The panel line `AI Track timing` reports the measured difference.
      let givenUp = 0; // samples in a row whose picture never came
      const seekTo = (t: number) => new Promise<number | null>((resolve) => {
        const vv = videoRef.current;
        if (!vv) { resolve(null); return; }
        if (Math.abs(vv.currentTime - t) < 0.0005 && !vv.seeking) { resolve(null); return; }
        let done = false;
        const fin = (mediaTime?: number) => { if (!done) { done = true; vv.removeEventListener('seeked', onSeeked); resolve(typeof mediaTime === 'number' && Number.isFinite(mediaTime) ? mediaTime : null); } };
        const rvfc = (vv as unknown as { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime?: number }) => void) => number }).requestVideoFrameCallback;
        const onSeeked = () => { if (rvfc) rvfc.call(vv, (_now, meta) => fin(meta?.mediaTime)); else fin(); givenUp = 0; };
        vv.addEventListener('seeked', onSeeked, { once: true });
        vv.currentTime = t;
        // Still seeking after 300 ms (slow device, few key frames): wait on, or this sample finds nobody (lib/trackSeek.ts).
        const asked = performance.now();
        const look = () => {
          if (done) return;
          if (precisionAbortRef.current || seekWaitOver(vv, performance.now() - asked, givenUp)) { givenUp = vv.seeking ? givenUp + 1 : 0; fin(); }
          else window.setTimeout(look, SEEK_POLL_MS);
        };
        window.setTimeout(look, SEEK_PAINT_MS);
      });
      const tagLegacy = isLegacySkeleton();
      const tagPresented = (tagPresentedOn() || tryFeature('live')) && !tagLegacy; // ?try=live draws by the presented picture's time too
      let noFrameTime = 0;
      /** Time to tag a sample with, and the offset (presented − asked, ms) kept for the panel summary. */
      const offsetsMs: number[] = [];
      const tagFor = (presented: number | null, asked: number): number => {
        if (presented == null) { noFrameTime++; return asked; }
        offsetsMs.push((presented - asked) * 1000);
        return tagPresented ? presented : asked;
      };
      const logTiming = () => {
        if (!offsetsMs.length) { poseDbg.event(`AI Track timing: the browser gave no presented-frame time (${noFrameTime} samples)`); return; } // TEMP-DEBUG-POSE
        const mean = offsetsMs.reduce((a, x) => a + x, 0) / offsetsMs.length;
        const max = offsetsMs.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
        poseDbg.event(`AI Track timing: presented frame vs asked time · mean ${mean >= 0 ? '+' : ''}${mean.toFixed(1)} ms · max ${max.toFixed(1)} ms over ${offsetsMs.length} samples (${noFrameTime} without a frame time) · tagged with ${tagPresented ? 'the presented frame time (?tag=presented)' : 'the asked time'}`); // TEMP-DEBUG-POSE
      };

      // OUR OWN SKELETON (?try=skeleton, docs/OWN_SKELETON.md). Whenever it cannot do the section, today's skeleton below does it, as before.
      if (tryFeature('skeleton')) {
        const { ownSkeletonPass } = await import('@/lib/ownSkeleton/pass');
        setProcessingStatus('AI Track: starting our own skeleton…');
        const lock = chosen ?? lockForPass(AI_TRACK_USE_LOCK, skeletonLockedRef.current, canvasRef.current?.getLockTarget?.() ?? null), t0 = performance.now();
        const own = await ownSkeletonPass({
          video: v, start, end, fps: 60, lock, // the joining over time was made at 60 pictures a second; at 30 it loses fast arms
          seek: async (t) => tagFor(await seekTo(t), t), stopped: () => precisionAbortRef.current,
          onFrac: (f) => { onFrac?.(f); setProcessingStatus(`AI-tracking with our own skeleton… ${Math.round(f * 100)}%`); },
        }).catch((e) => { console.warn('[own skeleton]', e); return { poses: null, why: 'an error' }; });
        if (precisionAbortRef.current) return 0;
        console.log(`[own skeleton] ${own.poses ? `${own.poses.length} pictures in ${Math.round(performance.now() - t0)} ms` : `not used: ${own.why}`}`);
        if (own.poses) {
          passFinalRef.current = null; lockNoteRef.current = null;
          canvasRef.current?.startBakeCapture?.(false);
          for (const q of own.poses) canvasRef.current?.addBakeSample?.(q.t, q.kps);
          const kept = canvasRef.current?.finishBakeCapture?.({ start, end }, { splitGapSec: TRACK_GAP_SPLIT_SEC, locked: !!lock, joined: true }) ?? 0;
          passFinalRef.current = kept >= 2 ? `AI Track ready with our own skeleton: ${kept} poses. Play at any speed.` : null;
          return kept;
        }
        setProcessingStatus(`Our own skeleton was not used (${own.why}). Using the usual one…`);
      }

      // The FIRST seek of the pass is the longest (the playhead is wherever the coach left it) and
      // the probe taken right after it is the track's first sample AND the seed of the crop tracker.
      // It used to wait only for 'seeked', not for the painted frame like every other sample (the
      // iPhone panel shows "seek: frame not ready (rs=4, not painted)"), so it could be detected on
      // the previous frame. Same paint wait as the loop now; `?legacy=1` keeps the old wait (KNOWN_ISSUES 076).
      let startPresented: number | null = null;
      if (tagLegacy) await seekVideoTo(start); else startPresented = await seekTo(start);
      // Probe once: cold model init + first inference. Decides the engine for
      // the whole pass so MoveNet and MediaPipe coords never mix in one track.
      const probe = await mp.detectPosePrecise(v, params).catch(() => null);
      // engineByAvailability (AI Analytics only, KNOWN_ISSUES 108): MediaPipe whenever its model loads, even when the first frame
      // shows nobody it can find (a small far player); the toolbar's AI Track keeps deciding by the first frame, as before.
      const useMediaPipe = !!probe || (engineByAvailability && await mp.precisionModelReady(params));
      poseDbg.event(`AI Track first sample: asked ${start.toFixed(3)} s · video at ${v.currentTime.toFixed(3)} s · readyState ${v.readyState}${isLegacySkeleton() ? ' · legacy wait (no paint wait)' : ''}`); // TEMP-DEBUG-POSE
      poseDbg.event(`AI Track: model ready in ${Math.round(performance.now() - tModel)} ms (${probe ? 'MediaPipe' : 'MoveNet fallback'}, ${params.model}, ${params.fps} fps)`); // TEMP-DEBUG-POSE
      // LOCKED PLAYER (lib/aiTrackLock.ts). No lock, or AI_TRACK_USE_LOCK off →
      // `lock` is null and everything below runs exactly as before.
      passFinalRef.current = null;
      lockNoteRef.current = null;
      const lockWanted = chosen ?? lockForPass(AI_TRACK_USE_LOCK, skeletonLockedRef.current, canvasRef.current?.getLockTarget?.() ?? null);
      const lock = useMediaPipe ? lockWanted : null;
      if (lockWanted && !useMediaPipe) {
        // MoveNet fallback does not follow the lock (decision P7): say so, keep today's behaviour.
        lockNoteRef.current = 'Your locked player was not used: the precision model is unavailable on this device, so AI Track picked the player as before.';
        setProcessingStatus(lockNoteRef.current);
      }
      if (!lock) {
        canvasRef.current?.startBakeCapture?.(!useMediaPipe);
        if (probe) canvasRef.current?.addBakeSample?.(tagFor(startPresented, v.currentTime), probe);
      }

      if (lock) {
        // Start AT the lock frame, find the locked player there (or stop), then
        // follow them forward to `end` and backward to `start`. Frames where
        // they cannot be found are gaps; nobody else is ever taken.
        const step = 1 / params.fps;
        const { forward, backward } = passPlan(start, end, lock.t, step);
        const total = forward.length + backward.length + 1;
        const label = 'Following locked player';
        const passT0 = performance.now();
        let done = 0;
        let gaps = 0;
        const detectLocked = (pick: (c: Array<Array<{ x: number; y: number; score: number; name: string }>>) => number) =>
          mp.detectLockedPose(v, params, MAX_TRACK_POSES, pick).catch(() => ({ pose: null, candidates: 0, available: true }));
        canvasRef.current?.startBakeCapture?.(false);
        setProcessingStatus('AI Track: finding your locked player…');
        const lockPresented = await seekTo(lock.t);
        const lockFrameT = v.currentTime;
        // Everyone else on the lock frame is a known "other" from the start.
        let seedOthers: NonNullable<ReturnType<typeof poseBox>>[] = [];
        const first = await detectLocked((c) => {
          const i = matchAtLock(c, lock, { w: v.videoWidth, h: v.videoHeight });
          seedOthers = c.filter((_, j) => j !== i).map((k) => poseBox(k)).filter((b): b is NonNullable<typeof b> => !!b);
          return i;
        });
        // AI Analytics' player check found the player closer than the whole picture shows them: start from that skeleton.
        if (!first.pose && chosen?.kps && first.available) first.pose = chosen.kps as NonNullable<typeof first.pose>;
        const seedBox = poseBox(first.pose);
        if (!first.pose || !seedBox) {
          canvasRef.current?.discardBakeCapture?.();
          canvasRef.current?.setAiTrackFollow?.(null);
          passFinalRef.current = first.available
            ? `AI Track stopped: your locked player was not found at ${lockFrameT.toFixed(2)} s (${first.candidates} ${first.candidates === 1 ? 'person' : 'people'} detected there). Lock the player again, then retry.`
            : 'AI Track stopped: the multi-person tracking model could not be loaded, so your locked player cannot be followed. Try again.';
          return 0;
        }
        if (inSection(lockFrameT, start, end)) canvasRef.current?.addBakeSample?.(tagFor(lockPresented, lockFrameT), first.pose);
        canvasRef.current?.setAiTrackFollow?.({ box: seedBox, label });
        // Crop tracking for a SMALL locked player (lib/skeletonCrop.ts): try a crop around the
        // followed box first; the crop pose must still pass followStep (so it continues the
        // locked player and not a known other), else this frame uses the unchanged full-frame
        // multi-person detection below. Legacy switch ⇒ previous behaviour exactly.
        const cropOn = !isLegacySkeleton();
        let cropFrames = 0, cropMisses = 0;
        const walk = async (times: number[]) => {
          let st: FollowState = startFollow(seedBox, lockFrameT, seedOthers);
          const tracker = cropOn ? mp.newCropTracker(seedBox) : null;
          let inGap = false;
          for (const t of times) {
            if (precisionAbortRef.current) return;
            const presented = await seekTo(t);
            const ft = v.currentTime;
            let next = st;
            let cropPose: Awaited<ReturnType<typeof mp.detectCropOnly>> = null;
            if (tracker) {
              cropPose = await mp.detectCropOnly(v, params, tracker).catch(() => null);
              if (cropPose) {
                const f = followStep(st, [cropPose], ft);
                if (f.index === 0) { next = f.state; cropFrames++; } else { cropPose = null; cropMisses++; }
              }
            }
            const r = cropPose
              ? { pose: cropPose, candidates: 1, available: true }
              : await detectLocked((c) => {
                const f = followStep(st, c, ft);
                next = f.state;
                return f.index;
              });
            if (r.pose && tracker && !cropPose) tracker.box = poseBox(r.pose) ?? tracker.box;
            if (r.pose) {
              st = next;
              inGap = false;
              canvasRef.current?.setAiTrackFollow?.({ box: st.box, label });
              if (inSection(ft, start, end)) canvasRef.current?.addBakeSample?.(tagFor(presented, ft), r.pose);
            } else if (!inGap) {
              inGap = true;
              gaps++;
            }
            done++;
            if (done % 10 === 0) poseDbg.event(`AI Track ${done}/${total} · ${Math.round((performance.now() - passT0) / done)} ms/frame`); // TEMP-DEBUG-POSE
            if (done % 3 === 0 || done === total - 1) {
              onFrac?.((done + 1) / total);
              setProcessingStatus(`AI-tracking your locked player… ${Math.round(((done + 1) / total) * 100)}% (${params.speedLabel} · real feet)`);
            }
          }
        };
        await walk(forward);
        await walk(backward);
        canvasRef.current?.setAiTrackFollow?.(null);
        if (cropOn && process.env.NODE_ENV !== 'production') console.log(`[PrecisionTrack] locked crop tracking: ${cropFrames} crop frames, ${cropMisses} rejected by the identity check`);
        if (cropOn) poseDbg.event(`locked crop: ${cropFrames} crop frames · ${total - cropFrames} full-frame/gap · ${cropMisses} identity-rejected`); // TEMP-DEBUG-POSE
        if (precisionAbortRef.current) {
          canvasRef.current?.discardBakeCapture?.();
          return 0;
        }
        logTiming();
        const kept = canvasRef.current?.finishBakeCapture?.(
          { start, end },
          { splitGapSec: Math.max(TRACK_GAP_SPLIT_SEC, 2.5 * step), locked: true },
        ) ?? 0;
        if (process.env.NODE_ENV !== 'production') {
          const passMs = performance.now() - passT0;
          console.log(`[PrecisionTrack] LOCKED ${kept} frames in ${Math.round(passMs)}ms (${Math.round(passMs / Math.max(0.001, end - start))}ms per video-second, ${total} frames visited, gaps=${gaps})`);
        }
        passFinalRef.current = kept >= 2
          ? `AI Track ready — following your locked player: ${kept} frame-exact poses${gaps ? `; ${gaps} stretch${gaps === 1 ? '' : 'es'} where they were out of view left empty` : ''}. Play at any speed.`
          : 'AI Track stopped: your locked player could not be followed through that range.';
        return kept;
      }

      const step = 1 / params.fps;
      const total = Math.max(1, Math.ceil((end - start) / step));
      const passT0 = performance.now();
      // Crop tracking for SMALL players (lib/skeletonCrop.ts); large players and the
      // legacy switch keep the exact previous full-frame call. Seeded from the first
      // detection, else from the skeleton on screen (a far player the full frame misses).
      const cropTracker = useMediaPipe && !isLegacySkeleton()
        ? mp.newCropTracker(poseBox(probe) ?? poseBox(canvasRef.current?.getSkeletonKeypoints?.() ?? null))
        : null;
      for (let k = 1; k <= total; k++) {
        if (precisionAbortRef.current) break;
        const t = Math.min(end, start + k * step);
        const presented = await seekTo(t);
        if (useMediaPipe) {
          const kps = await (cropTracker ? mp.detectPosePreciseTracked(v, params, cropTracker) : mp.detectPosePrecise(v, params)).catch(() => null);
          if (kps) canvasRef.current?.addBakeSample?.(tagFor(presented, v.currentTime), kps);
        } else {
          // MoveNet fallback: the paused-frame 'seeked' detection (Canvas pose
          // scheduler) feeds the bake via the bridge hook — give it one beat.
          await new Promise((r) => setTimeout(r, 90));
        }
        if (k % 10 === 0) poseDbg.event(`AI Track ${k}/${total} · ${Math.round((performance.now() - passT0) / k)} ms/frame`); // TEMP-DEBUG-POSE
        if (k % 3 === 0 || k === total) {
          onFrac?.(k / total);
          setProcessingStatus(`AI-tracking… ${Math.round((k / total) * 100)}% (${params.speedLabel}${useMediaPipe ? ' · real feet' : ''})`);
        }
      }

      if (precisionAbortRef.current) {
        canvasRef.current?.discardBakeCapture?.();
        return 0;
      }
      logTiming();
      const kept = canvasRef.current?.finishBakeCapture?.({ start, end }) ?? 0;
      if (cropTracker && process.env.NODE_ENV !== 'production') {
        console.log(`[PrecisionTrack] crop tracking: ${cropTracker.cropFrames} crop / ${cropTracker.fullFrames} full-frame / ${cropTracker.reacquires} re-acquires`);
      }
      if (kept >= 2 && process.env.NODE_ENV !== 'production') {
        const passMs = performance.now() - passT0;
        console.log(`[PrecisionTrack] ${kept} frames in ${Math.round(passMs)}ms (${Math.round(passMs / Math.max(1, end - start))}ms per video-second, engine=${useMediaPipe ? 'mediapipe-full' : 'movenet'})`);
      }
      return kept;
    } finally {
      v.playbackRate = originalRate;
    }
  }, [seekVideoTo]);

  /**
   * The AI Track handler's run on [start, end]: the toolbar's AI Track and the
   * Metrics export's skeleton analysis both go through here (KNOWN_ISSUES 061).
   * Resolves to the poses kept (0 when cancelled or none were found).
   */
  const runAiTrackRange = useCallback(async (start: number, end: number, quality: TrackQuality, engineByAvailability = false, onFrac?: (frac: number) => void, chosen: LockTarget | null = null): Promise<number> => {
    precisionAbortRef.current = false;
    setPrecisionTrackState('running');
    try {
      const kept = await runPrecisionPass(start, end, quality, engineByAvailability, onFrac, chosen);
      // Foot Lines are part of the standard AI Track output: on when this baked track really carries foot
      // points (MediaPipe passes do; the MoveNet fallback bake does not). Draw-only flag, see aiTrackFootLines.
      if (!precisionAbortRef.current && kept >= 2
        && posesHaveFeet(sampleTimes(start, end).map((t) => canvasRef.current?.getBakedPoseAt?.(t) ?? null))) {
        setAiTrackFootLines(true);
      }
      const note = lockNoteRef.current ? ` ${lockNoteRef.current}` : '';
      if (precisionAbortRef.current) {
        setProcessingStatus('AI Track cancelled');
      } else if (passFinalRef.current) {
        setProcessingStatus(passFinalRef.current);
      } else if (kept < 2) {
        setProcessingStatus(`AI Track found no skeleton in that range${note}`);
      } else {
        setProcessingStatus(`AI Track ready — ${kept} frame-exact poses locked. Play at any speed.${note}`);
      }
      return precisionAbortRef.current ? 0 : kept;
    } finally {
      // Earlier sections survive a failed/cancelled pass — reflect reality.
      setPrecisionTrackState(canvasRef.current?.getBakedTrackInfo?.() ? 'ready' : 'idle');
      void seekVideoTo(start);
      // Phones: the track is in the page now, so its models give their memory back (docs/IPHONE_MEMORY.md).
      if (modelWorkersOn()) await (await import('@/lib/mediapipePose')).releaseTrackModels();
    }
  }, [seekVideoTo, runPrecisionPass]);

  const handlePrecisionTrack = useCallback(async (scope: 'all' | 'section', quality: TrackQuality = 'balanced') => {
    const v = videoRef.current;
    if (!v || !videoSrc) { setProcessingStatus('Load a video first'); return; }
    if (!skeletonEnabled) { setProcessingStatus('Enable Skeleton first, then run AI Track'); return; }
    if (precisionTrackState === 'running') { precisionAbortRef.current = true; return; } // second tap cancels
    const dur = isFinite(v.duration) ? v.duration : 0;
    if (dur <= 0) { setProcessingStatus('Video not ready yet — try again'); return; }
    const start = scope === 'section' && metricsSectionStart != null ? Math.max(0, metricsSectionStart) : 0;
    const end = scope === 'section' && metricsSectionEnd != null ? Math.min(dur, metricsSectionEnd) : dur;
    if (end - start < 0.2) { setProcessingStatus('Selected section is too short to track'); return; }
    await runAiTrackRange(start, end, quality);
  }, [videoSrc, skeletonEnabled, precisionTrackState, metricsSectionStart, metricsSectionEnd, runAiTrackRange]);

  // The top status toast no longer stays over the video for good (lib/statusToast.ts):
  // info/success go after 4 s, errors after 10 s (and have a close button), progress
  // stays while its task runs and goes once nothing is running. StroMotion's and the
  // angle-differential prompts own their lifetime (a task with its own Cancel), as before.
  const [statusFading, setStatusFading] = useState(false);
  useEffect(() => {
    setStatusFading(false);
    if (!processingStatus || stroMotionProcessing || angleDiffState) return;
    const ms = statusLifetimeMs(statusKind(processingStatus), precisionTrackState === 'running' || generateRecording);
    if (ms === null) return;
    const text = processingStatus;
    const fade = setTimeout(() => setStatusFading(true), Math.max(0, ms - FADE_MS));
    const clear = setTimeout(() => setProcessingStatus((cur) => (cur === text ? null : cur)), ms);
    return () => { clearTimeout(fade); clearTimeout(clear); };
  }, [processingStatus, precisionTrackState, generateRecording, stroMotionProcessing, angleDiffState]);
  const showStatusClose = Boolean(processingStatus) && !stroMotionProcessing && !angleDiffState && statusKind(processingStatus ?? '') === 'error';

  const handlePrecisionTrackClear = useCallback(() => {
    canvasRef.current?.clearBakedTrack?.();
    setPrecisionTrackState('idle');
    setAiTrackFootLines(false);
    setProcessingStatus('AI Track cleared — live tracking resumed');
  }, []);

  // Another film in the slot (or none), or the page left: a tracking run of the film before ends. It used to go on over the new
  // one, moving its playhead, with the cancel button already gone (KNOWN_ISSUES 175).
  useEffect(() => () => { precisionAbortRef.current = true; }, [videoSrc]);

  const handlePrecisionTrackCancel = useCallback(() => {
    if (precisionTrackState === 'running') precisionAbortRef.current = true;
  }, [precisionTrackState]);

  // AI Track popup: opening computes the scope (a coach-dragged timeline section,
  // else the whole video) so the dialog can show it and ask for a tracking speed.
  const [precisionDialog, setPrecisionDialog] = useState<{ sectionSec: number | null; wholeSec: number } | null>(null);

  const handleOpenPrecisionTrack = useCallback(() => {
    const v = videoRef.current;
    if (!v || !videoSrc) { setProcessingStatus('Load a video first'); return; }
    if (!skeletonEnabled) { setProcessingStatus('Enable Skeleton first, then run AI Track'); return; }
    if (precisionTrackState === 'running') return;
    const dur = isFinite(v.duration) ? v.duration : 0;
    if (dur <= 0) { setProcessingStatus('Video not ready yet — try again'); return; }
    // The timeline's green section (the same one the Metrics export panel uses), when it is
    // shorter than the video: the dialog then offers it (default) or the whole video.
    const sec = selectedSection(metricsSectionStart, metricsSectionEnd, dur);
    setPrecisionDialog({ sectionSec: sec ? sec.end - sec.start : null, wholeSec: dur });
  }, [videoSrc, skeletonEnabled, precisionTrackState, metricsSectionStart, metricsSectionEnd]);

  const handleConfirmPrecisionTrack = useCallback((quality: TrackQuality, scope: TrackScope) => {
    setPrecisionDialog(null);
    // ?vdebug=1: which range this run was asked for, and every 10th seek of the pass
    // (video time, presented frame time, wall time), written from outside the pass.
    const v = videoRef.current;
    const sec = selectedSection(metricsSectionStart, metricsSectionEnd, v && isFinite(v.duration) ? v.duration : 0);
    firstFrameLog('analysis', `AI Track asked: ${scope === 'section' && sec ? `section ${sec.start.toFixed(3)}–${sec.end.toFixed(3)} s` : 'whole video'} (${quality}; timeline section ${metricsSectionStart?.toFixed(3) ?? '—'}–${metricsSectionEnd?.toFixed(3) ?? '—'})`);
    const stop = v ? watchPassFrames(v, (line) => firstFrameLog('analysis', line), 10, undefined, 6) : () => {};
    void handlePrecisionTrack(scope, quality).finally(stop);
  }, [handlePrecisionTrack, metricsSectionStart, metricsSectionEnd]);

  // The baked track dies with its video (Canvas clears it too) — reset the UI,
  // and forget any manual section selection so the next video starts as "whole".
  useEffect(() => { setPrecisionTrackState('idle'); setAiTrackFootLines(false); setMetricsTrimUserAdjusted(false); }, [videoSrc]);

  /**
   * A ruler calibration is only valid for the clip it was measured on — camera
   * distance and framing set the pixels-per-meter scale. Clearing on clip
   * change forces a deliberate re-calibration instead of silently applying a
   * stale scale to new footage. (The unit system is a display preference, not
   * a measurement, so it deliberately persists across clips.)
   */
  useEffect(() => { setRulerCalibration(null); }, [videoSrc]);

  /**
   * Record the replay to MP4. The browser records the section directly (MP4 where it can, otherwise WebM) at the coach's chosen speed;
   * no conversion step. A Precision AI Track covers the section (auto-run if missing), so the skeleton is frame-exact at any speed.
   */
  const recordReplayToMp4 = useCallback(async (includedIds?: string[]) => {
    if (!snapshots.length || generateRecording) return;
    if (!canvasRef.current?.getCanvas?.()) { setProcessingStatus('Recording not supported on this device'); return; }
    // Honor the workspace's snapshot selection for the recorded video.
    generateIncludedIdsRef.current = includedIds && includedIds.length ? includedIds : null;

    setGenerateRecording(true);
    setGenerateConversionNotice(null); // a fresh attempt starts with no verdict

    // ── Track-backed recording ───────────────────────────────────────────
    // Resolve the section (must mirror handleReplaySnapshots) and make sure a
    // baked track covers it BEFORE capture starts: the skeleton then draws
    // frame-exact from the track at ANY speed, so the recording can run at the
    // coach's target rate directly — no slow-master wait, no retime.
    const incNow = generateIncludedIdsRef.current;
    const orderedNow = [...snapshots].filter((s) => !incNow || incNow.includes(s.id)).sort((a, b) => a.timeSec - b.timeSec);
    const secStart = metricsSectionStart ?? Math.max(0, (orderedNow[0]?.timeSec ?? 0) - 0.3);
    const secEnd = Math.max(secStart + 0.1, metricsSectionEnd ?? ((orderedNow[orderedNow.length - 1]?.timeSec ?? secStart) + 0.3));
    let trackBacked = !skeletonEnabled || (canvasRef.current?.isRangeBaked?.(secStart, secEnd) ?? false);
    if (!trackBacked && skeletonEnabled) {
      recordStage('Generate: preparing the skeleton track');
      setProcessingStatus('Preparing perfect skeleton for the recording…');
      precisionAbortRef.current = false;
      setPrecisionTrackState('running');
      // 'fast' (FULL model, 30fps) preserves the prior recording behaviour — no
      // surprise 30MB HEAVY download just to record a metrics clip.
      const kept = await runPrecisionPass(secStart, secEnd, 'fast');
      trackBacked = kept >= 2;
      setPrecisionTrackState(canvasRef.current?.getBakedTrackInfo?.() ? 'ready' : 'idle');
    }
    // Single export rendering path: force the visible, in-DOM analysis canvas to
    // paint the video itself, then capture that canvas (video + overlay). The
    // canvas stays attached to the DOM, which Safari captures far more reliably
    // than a detached offscreen canvas. Rendering mode is restored in `finally`.
    setExportForceVideoPaint(true);
    let stream: MediaStream | null = null;
    try {
      // Let the mode flip commit, then wait for a REAL video frame on the canvas
      // — capturing earlier encoded blank/overlay-only frames.
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const painted = await canvasRef.current?.waitForVideoPaint?.(60);
      if (!painted) { setProcessingStatus('Could not start video capture — try again'); return; }

      // Always a FRESH stream (a cached one goes stale after canvas resizes and
      // silently records a single frozen frame).
      stream = canvasRef.current?.captureStream?.(30) ?? null;
      if (!stream) { setProcessingStatus('Recording not supported on this device'); return; }
      // MP4 first: a browser that records H.264 MP4 itself (Safari, every iPhone browser, current Chrome/Edge) hands over a finished MP4, so
      // nothing has to be converted afterwards. Others record WebM and the file is delivered as WebM.
      const mimeCandidates = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const mime = mimeCandidates.find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? '';
      let recorder: MediaRecorder;
      try { recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
      catch { setProcessingStatus('Recording failed to start'); return; }
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime.includes('mp4') ? 'video/mp4' : 'video/webm' }));
      });

      // Track-backed: record at the coach's speed directly (skeleton comes from
      // the baked track — frame-exact at any rate). The ≤0.25× slow-master +
      // retime survives only as the fallback when no track could be produced.
      const targetRate = generateReplayRate > 0 ? generateReplayRate : 0.25;
      // No retime any more (it needed the FFmpeg conversion): the replay is always recorded at the coach's speed. Without a baked track the
      // skeleton is drawn live at that speed (slightly less exact than the old slow-master pass, which only ran when no track existed).
      const masterRate = targetRate;
      const holdScale = 1;
      const retimeFactor = 1;

      setProcessingStatus(trackBacked
        ? `Recording at ${targetRate}× with frame-exact skeleton…`
        : `Recording master at ${masterRate}× for best skeleton…`);
      recorder.start();
      recordStage('Generate: recording the replay');
      await handleReplaySnapshots(recorder, { playRate: masterRate, holdScale });
      const webmBlob = await done;
      recordStage('Generate: recorded');
      const finalBlob = webmBlob;
      const isMp4 = /mp4/i.test(finalBlob.type);
      if (!isMp4) {
        // This browser cannot record MP4: the WebM is the result. It plays in the browser and the download keeps its real .webm name.
        const notice = 'This browser saved the video as WebM, not MP4. It plays in the browser; for an MP4, record on an iPhone or in current Chrome or Safari.';
        setProcessingStatus(notice);
        setGenerateConversionNotice(notice);
      }
      if (generateVideoUrl) URL.revokeObjectURL(generateVideoUrl);
      const url = URL.createObjectURL(finalBlob);
      setGenerateVideoUrl(url);
      setGenerateVideoBlob(finalBlob);
      recordStage(`Generate: video ready (${Math.round(finalBlob.size / 1e6)} MB), showing the result`);
      if (isMp4) {
        setProcessingStatus('Replay video ready — download below');
        setGenerateConversionNotice(null);
      }
    } finally {
      // Freeing the capture track matters: a live track keeps compositing costs
      // on every canvas paint.
      try { stream?.getTracks().forEach(t => t.stop()); } catch { /* noop */ }
      setExportForceVideoPaint(false);
      setGenerateRecording(false);
      recordStage('Generate: finished, back on the analysis screen');
    }
  }, [snapshots, generateRecording, generateVideoUrl, handleReplaySnapshots, generateReplayRate, skeletonEnabled, metricsSectionStart, metricsSectionEnd, runPrecisionPass]);

  /** Replay from the Generate workspace: workspace hides itself; show the strip HUD meanwhile. */
  const handleWorkspaceReplay = useCallback(async (includedIds: string[]) => {
    generateIncludedIdsRef.current = includedIds.length ? includedIds : null;
    setSnapshotPanelOpen(true);
    await handleReplaySnapshots();
    setSnapshotPanelOpen(false);
  }, [handleReplaySnapshots]);

  const orderedSnapshots = useMemo(() => [...snapshots].sort((a, b) => a.timeSec - b.timeSec), [snapshots]);

  const skeletonParts = useMemo(() => ({
    rightArm: skeletonShowRightArm,
    leftArm: skeletonShowLeftArm,
    rightLeg: skeletonShowRightLeg,
    leftLeg: skeletonShowLeftLeg,
  }), [skeletonShowRightArm, skeletonShowLeftArm, skeletonShowRightLeg, skeletonShowLeftLeg]);

  const html5ControllerA = useMemo(() => createHtml5VideoController(videoRef), []);
  const ytIframeControllerA = useMemo(() => createYoutubeIframeController(ytPlayerARef), []);
  const html5ControllerB = useMemo(() => createHtml5VideoController(videoRefB), []);
  const ytIframeControllerB = useMemo(() => createYoutubeIframeController(ytPlayerBRef), []);

  const handleToolChange = useCallback((t: ToolType) => {
    // STYLE MODE, behaviour (b): picking a drawing tool hands that tool the
    // style currently on screen — the selected mark's — and drops back into
    // drawing. So "select a mark, recolour it, click Line" makes the next line
    // match it. With nothing selected there is nothing to copy: the panel was
    // editing the defaults directly, which the tool already uses.
    //
    // ANY tool choice leaves style mode, not just a drawing one. Picking
    // Select or Zoom while style mode was on would otherwise leave the canvas
    // silently refusing to draw with no lit control explaining why.
    if (styleModeRef.current) {
      const sel = styleSelectionRef.current;
      if (sel && DRAW_CONTEXT_TOOLS.includes(t)) {
        setDrawingOptions((prev) => ({
          ...prev,
          color: sel.color,
          lineWidth: sel.lineWidth,
          dashed: sel.dashed,
        }));
      }
      setStyleMode(false);
      setStyleSelection(null);
    }
    // Picking any other tool abandons a half-finished angle differential —
    // otherwise the next arrow drawn minutes later would silently complete it.
    if (t !== 'arrowAngle') setAngleDiffState(null);
    setActiveTool(t);
    setDrawContextActive(DRAW_CONTEXT_TOOLS.includes(t));
    if (t === 'objectMultiplier') {
      setObjMultiplierHasRegion(false);
      setObjMultiplierProgress(null);
    }
  }, []);

  const exitDrawContext = useCallback(() => {
    setDrawContextActive(false);
  }, []);

  /** Full reset — used when navigating away or changing video. Exits StroMotion mode. */
  const resetStroMotion = useCallback(() => {
    clearStroMotionAll();
    setStroMotionActive(false);
    setStroSelectingObject(false);
    setStroSelectingFrameIndex(null);
    setStroVisibleCount(undefined);
    canvasRef.current?.setStroMotionVisibleCount?.(undefined);
    setStroMotionConfiguring(false);
    setStroSampleTimesOverride(null);
    if (stroPreviewVideoUrl) URL.revokeObjectURL(stroPreviewVideoUrl);
    stroPreviewVideoBlobRef.current = null;
    setStroPreviewPngUrl(null);
    setStroPreviewVideoUrl(null);
    setStroPreviewModalOpen(false);
    setStroIsBuildingVideoPreview(false);
    setStroEditingFrameIndex(null);
  }, [clearStroMotionAll, setStroMotionConfiguring, stroPreviewVideoUrl]);

  /** Soft clear — used by the panel's Clear button. Stays in StroMotion mode. */
  const softClearStroMotion = useCallback(() => {
    // An explicit Clear is the coach discarding the work: drop the saved copy too (loading another video does NOT).
    if (stroFingerprint) void deleteDraftRecord(stroFingerprint);
    clearStroMotionAll();
    setStroSelectingObject(false);
    setStroSelectingFrameIndex(null);
    setStroVisibleCount(undefined);
    canvasRef.current?.setStroMotionVisibleCount?.(undefined);
    setStroSampleTimesOverride(null);
    setStroBackground('start');
    setStroVideoOrder('forward');
    if (stroPreviewVideoUrl) URL.revokeObjectURL(stroPreviewVideoUrl);
    stroPreviewVideoBlobRef.current = null;
    setStroPreviewPngUrl(null);
    setStroPreviewVideoUrl(null);
    setStroPreviewModalOpen(false);
    setStroIsBuildingVideoPreview(false);
    setStroEditingFrameIndex(null);
  }, [clearStroMotionAll, stroPreviewVideoUrl, stroFingerprint]);

  const refreshStroPreviewFromDraft = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !stroMotionDraft) return;
    // Build the preview when the hook is 'ready' OR every frame is export-ready
    // (the auto batch leaves status at 'configuring' but all frames marked ready).
    const allReady =
      stroMotionDraft.frames.length > 0 &&
      countExportReadyFrames(stroMotionDraft.frames) === stroMotionDraft.frames.length;
    if (stroMotionStatus !== 'ready' && !allReady) return;
    try {
      const pngUrl = await exportStroMotionDraftPng(video, stroMotionDraft);
      setStroPreviewPngUrl(pngUrl);
      setStroMotionPreviewHash(null);
      if (stroPreviewVideoUrl) {
        URL.revokeObjectURL(stroPreviewVideoUrl);
        stroPreviewVideoBlobRef.current = null;
        setStroPreviewVideoUrl(null);
      }
    } catch (err) {
      console.error('[StroMotion] Draft preview PNG error:', err);
    }
  }, [stroMotionDraft, stroMotionStatus, stroPreviewVideoUrl]);

  /**
   * YouTube authorization — a SEPARATE Google grant from sign-in (Google refuses
   * to issue youtube.upload alongside drive.file), so being signed in says
   * nothing about being able to upload. Drives the post-recording toast.
   */
  const youtubeConn = useYouTubeConnection(ENABLE_YOUTUBE_UPLOAD);

  const seekStroVideo = useCallback(async (timeSec: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    const dur = Number.isFinite(v.duration) ? v.duration : timeSec;
    const next = Math.max(0, Math.min(timeSec, dur));
    if (Math.abs(v.currentTime - next) > 0.00001 || v.seeking) {
      v.currentTime = next;
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          v.removeEventListener('seeked', onSeeked);
          resolve();
        };
        v.addEventListener('seeked', onSeeked, { once: true });
        window.setTimeout(resolve, 120);
      });
    }
    setStroVideoTime(next);
    await canvasRef.current?.waitForRender?.();
  }, []);

  const stroReadyCount = useMemo(
    () => countExportReadyFrames(stroMotionDraft?.frames ?? []),
    [stroMotionDraft],
  );

  const stroAllFramesExportReady = useMemo(
    () => (stroMotionDraft ? allFramesReady(stroMotionDraft.frames) : false),
    [stroMotionDraft],
  );

  const stroFrameRows = useMemo(
    () => (stroMotionDraft?.frames ?? []).map((f) => ({
      index: f.index,
      timeSec: f.timeSec,
      label: f.label,
      status: f.status,
      hasMask: frameHasMask(f),
      hasSelection: !!f.selectionBox,
    })),
    [stroMotionDraft],
  );

  // Motion Layer opened → start loading/warming the person segmenter NOW, while
  // the coach is still picking frames, instead of on the first Auto-Detect frame.
  //
  // LATENCY ONLY. A cold model's mask is bit-identical to a warm one (measured on
  // real footage), so this changes no output — it moves ~3.3s of model init and
  // GPU shader compilation off the critical path. Measured: frame 1 at 570ms with
  // this warm-up versus 3850ms without, against 432–741ms for later frames.
  //
  // Dynamic import so the segmenter stays out of the initial page bundle, exactly
  // as proposeFrameMask loads it. Fire-and-forget: a failure here is invisible,
  // and the normal lazy path still runs on the first frame.
  useEffect(() => {
    if (!stroMotionActive) return;
    void import('@/lib/stroMotionDraft/selfieSegmenter')
      .then((m) => m.preloadSelfieSegmenter())
      .catch(() => { /* preload is best-effort */ });
  }, [stroMotionActive]);

  // Capture end-frame plate whenever endFrame or video changes
  useEffect(() => {
    if (!stroMotionActive || !stroMotionHtml5Only || !videoSrc) return;
    const v = videoRef.current;
    if (!v) return;
    let cancelled = false;
    captureVideoFrameAtTime(v, stroEndFrame).then((bitmap) => {
      if (cancelled) { try { bitmap.close(); } catch { /* closed */ } return; }
      setStroEndPlate((prev) => {
        if (prev) try { prev.close(); } catch { /* closed */ }
        return bitmap;
      });
    }).catch(() => { /* ignore */ });
    return () => { cancelled = true; };
  }, [stroMotionActive, stroMotionHtml5Only, videoSrc, stroEndFrame]);

  useEffect(() => {
    if (!stroMotionActive || !stroMotionHtml5Only) return;
    if (stroEndFrame <= stroStartFrame) return;
    void syncStroDraft({
      objectType: stroObjectType,
      backgroundTimeSec: stroStartFrame,
      sampleTimes: stroEffectiveSampleTimes,
    });
  }, [
    stroMotionActive,
    stroMotionHtml5Only,
    stroObjectType,
    stroStartFrame,
    stroEndFrame,
    stroEffectiveSampleTimes,
    syncStroDraft,
  ]);

  const handleStroObjectTypeChange = useCallback((type: typeof stroObjectType) => {
    setStroObjectType(type);
    invalidateStroPreview();
    setStroPreviewPngUrl(null);
    if (stroPreviewVideoUrl) URL.revokeObjectURL(stroPreviewVideoUrl);
    stroPreviewVideoBlobRef.current = null;
    setStroPreviewVideoUrl(null);
  }, [invalidateStroPreview, setStroObjectType, stroPreviewVideoUrl]);

  const handleStroSelectFrame = useCallback((index: number) => {
    const frame = stroMotionDraft?.frames[index];
    const timeSec = frame?.timeSec ?? stroEffectiveSampleTimes[index];
    if (timeSec === undefined) return;
    setStroActiveFrameIndex(index);
    void seekStroVideo(timeSec);

    // A frame that already carries a mask — from AI auto-detect or from a manual
    // Select Area — opens straight into the editor. Auto-detect commits its
    // result to the SAME `working` field the manual path writes, so this one
    // branch serves both: the editor loads the AI's background removal as the
    // working mask and every existing tool (add/remove brush, zoom, pan,
    // selection scoping) operates on it with no AI-specific code path.
    //
    // Frames with no mask deliberately keep the old seek-only behaviour —
    // opening the editor there would only show the "no selection yet"
    // placeholder, so Select Area remains the way in.
    if (frame && frameHasMask(frame) && frame.sourceFrame) {
      setStroEditingFrameIndex(index);
    }
  }, [seekStroVideo, stroEffectiveSampleTimes, stroMotionDraft, setStroActiveFrameIndex]);

  const finishStroRegionSelect = useCallback((
    index: number,
    region: { x: number; y: number; w: number; h: number } | null,
  ) => {
    setStroSelectingObject(false);
    setStroSelectingFrameIndex(null);
    if (!region) {
      setProcessingStatus('Selection cancelled — click Select Area to try again.');
      return;
    }
    setProcessingStatus('Removing background…');
    const raw = subjectBoxFromRegion(region);
    const normalized = stroObjectType === 'player'
      ? normalizeSubjectBox(raw)
      : normalizeObjectBox(raw);
    // seedFromSelectionBox: the coach just DREW this box, so the editor opens on
    // a solid fill of it (blue = keep) and the add/remove brush is usable on the
    // first stroke — no Auto BG needed. "Re-propose" deliberately omits this.
    void selectStroAreaForFrame(index, normalized, { seedFromSelectionBox: true })
      .then((ok) => {
        setStroEditingFrameIndex(index);
        if (!ok) {
          setProcessingStatus('Mask proposal failed — use Add brush or Re-propose mask.');
        } else {
          setProcessingStatus(null);
        }
        void canvasRef.current?.waitForRender?.();
      })
      .catch(() => {
        setProcessingStatus('Mask proposal failed — try Select Area again.');
      });
  }, [selectStroAreaForFrame, stroObjectType]);

  /**
   * Detect the sports implement at one frame time. Returns video-pixel boxes:
   * `det` from COCO-SSD (racket/bat near the dominant wrist) and `fallback`
   * (a racket-sized box along the wrist→tip extension). No state committed —
   * callers decide (single-frame commit, or batch with gap interpolation).
   */
  const detectObjectBoxAtFrame = useCallback(async (
    timeSec: number,
  ): Promise<{
    det: { x: number; y: number; w: number; h: number } | null;
    fallback: { x: number; y: number; w: number; h: number } | null;
    /** Cheap pose — good enough to aim a coarse detector hint. NOT for the mask zone. */
    kps: Array<{ x: number; y: number; score: number }> | null;
    /**
     * FRAME-EXACT pose, detected on this frame's own bitmap. This is the one the
     * mask-limit zone must be built from. Null when detection found nobody.
     */
    zoneKps: Array<{ x: number; y: number; score: number; name?: string }> | null;
  }> => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return { det: null, fallback: null, kps: null, zoneKps: null };

    // Seek FIRST — both the pose fallback and the object detector read the
    // video's current frame.
    await seekStroVideo(timeSec);

    // ── TWO POSES, ON PURPOSE ────────────────────────────────────────────────
    //
    // They are used for jobs with completely different accuracy needs, and paying
    // exact-detection cost for both would be waste:
    //
    //   `kps`     — aims a COARSE search box at the dominant wrist so COCO-SSD can
    //               look for the racket. The box is ±0.16 of the frame, so a pose a
    //               few frames stale still lands the implement inside it. The cheap
    //               baked/cache read is genuinely fine here.
    //
    //   `zoneKps` — builds the MASK-LIMIT ZONE, which is ANDed against a
    //               segmentation of one exact frame. A pose from a neighbouring
    //               frame translates the whole zone off the athlete.
    //
    // THIS SPLIT IS THE BUG FIX. Both jobs used to share the cheap read, and its
    // middle rung accepts the nearest cached pose within 0.2s — at 30fps, up to SIX
    // frames away — while those cache entries are themselves stamped with
    // `video.currentTime` at the moment the worker's result ARRIVES rather than the
    // time of the frame that was sent, so they are systematically late on top of
    // being approximate. That is the "leg straight in the image, bent in the
    // skeleton" report: a real frame or two earlier, where the leg genuinely was
    // bent. The player path was moved onto exact detection already; this path was
    // the one still reading stale poses, and it is the DEFAULT (objectType starts
    // at 'racket').
    //
    // `detectPoseAtTime` is called through the ref rather than through
    // `resolveExactPoseAt` only because that resolver is declared BELOW this
    // callback — naming it in the dependency array would evaluate it before
    // initialization.
    //
    // The two are NO LONGER identical: `resolveExactPoseAt` now prefers the
    // foot-capable MediaPipe model and falls back to this shared detector, so
    // OBJECT mode still gets a COCO-17 pose with no feet. That is deliberate and
    // costs nothing here — object mode segments a racket, not a person, so heels
    // and toes are irrelevant to its zone. Player mode, which is where feet
    // matter, goes through the resolver.
    const skFrames = canvasRef.current?.getSkeletonFrames?.() ?? [];
    const cached = skFrames.reduce<{ timeSeconds: number; keypoints: Array<{ x: number; y: number; score: number }> } | null>((best, f) => {
      if (!best || Math.abs(f.timeSeconds - timeSec) < Math.abs(best.timeSeconds - timeSec)) return f;
      return best;
    }, null);
    const hintKps = canvasRef.current?.getBakedPoseAt?.(timeSec)
      ?? (cached && Math.abs(cached.timeSeconds - timeSec) < 0.2 ? cached.keypoints : null);

    // The exact pose. Detected on the frame's own bitmap, captured at this same
    // timeSec through the same serialized mirror queue the mask's frame comes from.
    // Cleared first so the overlay is empty while it settles rather than showing
    // the previous frame's skeleton.
    canvasRef.current?.setSkeletonKeypoints?.(null, 'snapshot');
    const zoneKps = await canvasRef.current?.detectPoseAtTime?.(timeSec) ?? null;
    // Display EXACTLY what the zone will be built from — under the exact-pose lock
    // this is the only skeleton that can reach the screen.
    canvasRef.current?.setSkeletonKeypoints?.(
      // `name` carried — same reason as showExactPose: blanking it deletes any
      // foot landmark from the displayed pose. (Object mode's detector is
      // COCO-17 today, so this is a no-op here and correct if that changes.)
      zoneKps ? zoneKps.map((k) => ({ x: k.x, y: k.y, score: k.score ?? 0, name: k.name ?? '' })) : null,
      'snapshot',
    );

    // The hint falls back to the exact pose when no cheap one was available, so a
    // cold cache still aims the detector rather than skipping it.
    const kps = hintKps ?? zoneKps;

    if (!kps?.length) return { det: null, fallback: null, kps: null, zoneKps };
    const validKps = kps.filter((kp) => kp.score >= 0.2);
    // Keep going even with sparse pose — the batch commits a fallback box either
    // way, so a frame is never left empty. Weak pose just means a rougher hint.
    if (validKps.length < 1) return { det: null, fallback: null, kps, zoneKps };

    const rWrist = kps[10], lWrist = kps[9], rElbow = kps[8], lElbow = kps[7];
    const bodyX = validKps.reduce((s, k) => s + k.x, 0) / validKps.length;
    const rDist = rWrist?.score >= 0.2 ? Math.abs(rWrist.x - bodyX) : 0;
    const lDist = lWrist?.score >= 0.2 ? Math.abs(lWrist.x - bodyX) : 0;
    const domWrist = rDist > lDist ? rWrist : lWrist;
    const domElbow = rDist > lDist ? rElbow : lElbow;
    const vw = video.videoWidth, vh = video.videoHeight;

    let det: { x: number; y: number; w: number; h: number } | null = null;
    // PHONE + racket pass ON: D-FINE (in a terminable worker, see lib/stroMotionDraft/racketWorker.ts) finds the racket, so COCO-SSD is NOT loaded.
    // Measured (desktop, phone limits): COCO-SSD's tfjs/WebGL model holds ~+430 MB that is never returned. The wrist→tip fallback box below still applies.
    const skipCoco = racketWorkerEnabled() && autoRacketEnabled(stroObjectType);
    if (domWrist?.score >= 0.2 && !skipCoco) {
      try {
        const { detectTennisRacketNearHint } = await import('@/lib/racketCocoDetect');
        const r = 0.16;
        const hint = {
          x: Math.max(0, domWrist.x / vw - r), y: Math.max(0, domWrist.y / vh - r),
          w: Math.min(1, 2 * r), h: Math.min(1, 2 * r),
        };
        const found = await Promise.race([
          detectTennisRacketNearHint(video, hint, { minScore: 0.18, searchExpand: 1.0 }),
          new Promise<null>((res) => setTimeout(() => res(null), 3000)),
        ]);
        if (found && found.score >= 0.18) {
          det = { x: found.box.x * vw, y: found.box.y * vh, w: found.box.w * vw, h: found.box.h * vh };
        }
      } catch { /* detector unavailable — fallback below */ }
    }

    let fallback: { x: number; y: number; w: number; h: number } | null = null;
    if (domWrist?.score >= 0.2 && domElbow?.score >= 0.2) {
      const dx = domWrist.x - domElbow.x;
      const dy = domWrist.y - domElbow.y;
      const forearm = Math.hypot(dx, dy);
      if (forearm > 4) {
        const tipX = domWrist.x + dx * 1.4;
        const tipY = domWrist.y + dy * 1.4;
        const cx = (domWrist.x + tipX) / 2;
        const cy = (domWrist.y + tipY) / 2;
        const half = Math.max(forearm * 1.2, 40);
        fallback = {
          x: Math.max(0, cx - half), y: Math.max(0, cy - half),
          w: Math.min(vw, cx + half) - Math.max(0, cx - half),
          h: Math.min(vh, cy + half) - Math.max(0, cy - half),
        };
      }
    }
    return { det, fallback, kps, zoneKps };
  }, [videoRef, canvasRef, seekStroVideo, stroObjectType]);

  /**
   * The pose for EXACTLY `timeSec`, in video-native pixels. ONE resolver, shared
   * by the auto pass and by Auto-BG / Redo mask, so those two can never disagree.
   *
   * WHY THIS REPLACED THE OLD THREE-RUNG READ
   * The old order was: baked → live playback cache (±0.2s) → on-demand detection.
   * That middle rung is where the skeleton offset came from. It accepted the
   * NEAREST cached pose within 0.2s — at 30fps, a pose from up to six frames away
   * — and those cache entries are stamped with `video.currentTime` at the moment
   * the worker's result ARRIVES, not the time of the frame that was sent, so they
   * are systematically late on top of being approximate. Building the limit zone
   * from a pose belonging to a different frame translates the whole zone off the
   * athlete, which is exactly the symptom that was reported.
   *
   * The replacement is not a longer wait — there is nothing to wait for. The
   * capture path seeks a dedicated mirror element and AWAITS its `seeked` event
   * before decoding (captureFrame.ts), and `detectPoseAtTime` runs the detector on
   * that very bitmap, at the same timeSec, through the same serialized capture
   * queue as the frame the mask is built from. So the exact answer is available by
   * awaiting, and it is exact by construction rather than by timing.
   *
   * WHY THE BAKED POSE IS NO LONGER USED HERE — THE REMAINING FRAME OFFSET
   * The baked branch used to run FIRST, and it is the reason the mask still lagged
   * the image after the cache rung was removed. A baked pose is not this frame's
   * pose. It is:
   *   1. LINEARLY INTERPOLATED between the two nearest samples (`lookupBakedPose`
   *      in Canvas.tsx) — with sampling at 30–60fps, a pose from BETWEEN two
   *      frames rather than from this one; and
   *   2. TEMPORALLY SMOOTHED by `smoothBakedTrack`, a centered filter that by
   *      construction pulls a fast-moving limb back toward its neighbours.
   * Both are exactly right for DISPLAY, where a jittery skeleton looks broken, and
   * exactly wrong here, where the mask is ANDed against a segmentation of the true
   * frame. On the swing frames a coach actually captures — inside a Precision AI
   * Track, limbs moving fastest — a blended, smoothed skeleton translates the whole
   * limit zone off the athlete. That is the "background removed a millisecond after
   * the snapshot" symptom.
   *
   * So this resolver is now exact-ONLY, which is what its name always claimed. All
   * three of its callers are mask-path callers; baked data is untouched everywhere
   * it is read for display or metrics (`getBakedPoseAt` in the render path, the
   * racket hint, the measurement column), so smooth skeletons on screen are
   * unaffected.
   *
   * There is deliberately NO cache fallback when the detection fails. A wrong-frame
   * zone is worse than no zone: with no keypoints, proposeFrameMask bounds the mask
   * by the coach's own selection box, which is still hard and still on-position.
   *
   * `frame` lets the caller hand in a bitmap it has ALREADY captured for this
   * timeSec, so the pose is detected on the very pixels that will be segmented —
   * see the single-capture note on `onRegenerate`.
   */
  const resolveExactPoseAt = useCallback(async (
    timeSec: number,
    frame?: ImageBitmap | null,
    // `name` is carried through: the MediaPipe foot landmarks past index 16 are
    // identified only by name, and the Motion Layer zone now reads them.
  ): Promise<{ kps: Array<{ x: number; y: number; score: number; name?: string }> | null; source: 'exact' | 'none' }> => {
    const canvas = canvasRef.current;
    if (!canvas) return { kps: null, source: 'none' };
    const video = videoRef.current;

    // FOOT-CAPABLE MODEL FIRST.
    //
    // `detectPoseAtTime` runs the SHARED detector — MoveNet, COCO-17, and COCO-17
    // HAS NO FEET. That is why Motion Layer clipped shoes and drew no foot lines
    // on a plain auto-detect: every consumer downstream was reading a pose that
    // never contained a heel or a toe to begin with. Both symptoms are this one
    // resolver, so both are fixed here rather than patched at each consumer.
    //
    // mediapipePose returns the documented drop-in shape — COCO-17 at the same
    // indices/names plus the four real foot landmarks appended at 17+ — so every
    // existing reader is unaffected and the feet simply become available.
    // Falls through to the shared detector if the model will not load.
    if (video && video.videoWidth > 0) {
      let owned: ImageBitmap | null = null;
      try {
        const [{ detectFullPoseOnBitmap }, { captureVideoFrameAtTime }] = await Promise.all([
          import('@/lib/mediapipePose'),
          import('@/lib/stroMotionDraft/captureSource'),
        ]);
        // The caller OWNS any bitmap it passed in — only a bitmap captured here
        // is closed here, matching detectPoseAtTime's own contract.
        const bmp = frame ?? (owned = await captureVideoFrameAtTime(video, timeSec));
        const withFeet = await detectFullPoseOnBitmap(bmp, video.videoWidth, video.videoHeight);
        if (withFeet?.length) return { kps: withFeet, source: 'exact' };
      } catch {
        /* fall through to the shared detector */
      } finally {
        if (owned) { try { owned.close(); } catch { /* already released */ } }
      }
    }

    const exact = await canvas.detectPoseAtTime?.(timeSec, frame ?? undefined) ?? null;
    return exact?.length ? { kps: exact, source: 'exact' } : { kps: null, source: 'none' };
  }, [canvasRef, videoRef]);

  /**
   * Read the APP'S EXISTING skeleton for a frame time and normalize it to
   * FULL-FRAME [0,1] coordinates.
   *
   * Reads through `resolveExactPoseAt`, so background removal and the visible
   * skeleton look at the same joints and any future improvement to the skeleton
   * improves BG removal for free. Keypoints arrive in video-native pixels
   * (poseWorkerBridge maps worker/bitmap space back before delivery), so
   * normalizing is a plain divide.
   */
  const readExistingSkeletonNorm = useCallback(async (
    timeSec: number,
    frame?: ImageBitmap | null,
  ): Promise<Array<{ x: number; y: number; score: number; name?: string }> | null> => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return null;
    const { kps } = await resolveExactPoseAt(timeSec, frame);
    if (!kps?.length) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    // `name` MUST survive the normalize. The MediaPipe foot landmarks live past
    // index 16 and are identified ONLY by name — dropping it here (which this
    // used to do) silently deleted the feet from every pose that had them, so the
    // zone's namedJoint lookup found nothing and fell through to the disc even
    // after AI Track had produced real ones. `resolveExactPoseAt` carries the
    // field through for exactly this reason; the last step was throwing it away.
    return kps.map((k) => ({ x: k.x / vw, y: k.y / vh, score: k.score ?? 0, name: k.name }));
  }, [videoRef, resolveExactPoseAt]);

  // ───────────────────────────────────────────────────────────────────────────
  // TEMP-DEBUG-POSETIME — measurement probe for the "skeleton offset on the auto
  // pass" investigation. Adds NO behaviour: it only exposes a console function.
  // Run in the console with the StroMotion draft open:
  //     await window.__stroPoseTiming()            // every draft frame
  //     await window.__stroPoseTiming([1.2, 1.5])  // specific times
  // For each time it reports which source production NOW uses (`source`), which
  // rung the OLD three-rung read would have taken (`oldRung`), how far that old
  // answer sits from an exact detection on the exact frame, and what the exact
  // path costs. `oldRung=cache` with a non-trivial `offsetMeanPx` is the bug this
  // change removed — kept so the fix stays demonstrable. Remove with the grep tag.
  // ───────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const dist = (
      a: Array<{ x: number; y: number; score: number }>,
      b: Array<{ x: number; y: number; score: number }>,
    ) => {
      let sum = 0, max = 0, n = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if ((a[i].score ?? 0) < 0.2 || (b[i].score ?? 0) < 0.2) continue;
        const d = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
        sum += d; n++;
        if (d > max) max = d;
      }
      return { mean: n ? sum / n : NaN, max, n };
    };
    const shoulderWidth = (k: Array<{ x: number; y: number; score: number }>) =>
      k[5] && k[6] ? Math.hypot(k[5].x - k[6].x, k[5].y - k[6].y) : NaN;

    (window as unknown as Record<string, unknown>).__stroPoseTiming = async (times?: number[]) => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) { console.error('[POSETIME] no loaded video'); return null; }
      const list = times ?? stroMotionDraft?.frames.map((f) => f.timeSec) ?? [];
      if (!list.length) { console.error('[POSETIME] no frame times — open a StroMotion draft or pass times'); return null; }

      const rows: Array<Record<string, unknown>> = [];
      for (const t of list) {
        // What production uses NOW: exact-only, detected on this frame's bitmap.
        const { source } = await resolveExactPoseAt(t);
        // What the mask used BEFORE this change: baked when the time sits inside a
        // Precision AI Track. That pose is interpolated between samples AND
        // centre-smoothed, so `bakedOffset*` below IS the frame offset the fix
        // removes — the "mask a millisecond late" error, in pixels.
        const BAKED_EDGE_MARGIN = 0.05;
        const bakedInTrack = canvasRef.current?.isRangeBaked?.(t - BAKED_EDGE_MARGIN, t + BAKED_EDGE_MARGIN)
          ? canvasRef.current?.getBakedPoseAt?.(t) ?? null
          : null;
        const skFrames = canvasRef.current?.getSkeletonFrames?.() ?? [];
        const nearest = skFrames.reduce<{ timeSeconds: number; keypoints: Array<{ x: number; y: number; score: number }> } | null>(
          (best, f) => (!best || Math.abs(f.timeSeconds - t) < Math.abs(best.timeSeconds - t) ? f : best), null,
        );
        const baked = canvasRef.current?.getBakedPoseAt?.(t) ?? null;
        const cacheDt = nearest ? Math.abs(nearest.timeSeconds - t) : NaN;
        const rung = baked ? 'baked' : (nearest && cacheDt < 0.2 ? 'cache' : 'ondemand');
        const chosen = baked ?? (nearest && cacheDt < 0.2 ? nearest.keypoints : null);

        // Exact: detect ON the frame the mask is built from (same mirror element,
        // same serialized capture queue, same timeSec) — twice, to see whether a
        // second look at the same frame moves at all (i.e. whether any settle
        // time exists to wait for).
        const e0 = performance.now();
        const exact1 = await canvasRef.current?.detectPoseAtTime?.(t) ?? null;
        const ms1 = performance.now() - e0;
        const e1 = performance.now();
        const exact2 = await canvasRef.current?.detectPoseAtTime?.(t) ?? null;
        const ms2 = performance.now() - e1;

        // Capture cost at this time: cold (mirror elsewhere) vs warm (already there).
        const c0 = performance.now();
        const b1 = await captureVideoFrameAtTime(video, t);
        const capCold = performance.now() - c0;
        const c1 = performance.now();
        const b2 = await captureVideoFrameAtTime(video, t);
        const capWarm = performance.now() - c1;
        try { b1.close(); b2.close(); } catch { /* ok */ }

        const sw = exact1 ? shoulderWidth(exact1) : NaN;
        const vsExact = chosen && exact1 ? dist(chosen, exact1) : null;
        const repeat = exact1 && exact2 ? dist(exact1, exact2) : null;
        // THE MEASUREMENT THIS FIX IS ABOUT: how far the baked (interpolated +
        // smoothed) pose sat from the true pose of this exact frame.
        const bakedVsExact = bakedInTrack && exact1 ? dist(bakedInTrack, exact1) : null;

        rows.push({
          t: +t.toFixed(3),
          source,
          oldRung: rung,
          cacheDt: Number.isFinite(cacheDt) ? +cacheDt.toFixed(3) : null,
          shoulderPx: Number.isFinite(sw) ? Math.round(sw) : null,
          offsetMeanPx: vsExact ? Math.round(vsExact.mean) : null,
          offsetMaxPx: vsExact ? Math.round(vsExact.max) : null,
          offsetMeanPctShoulder: vsExact && Number.isFinite(sw) ? Math.round((vsExact.mean / sw) * 100) : null,
          bakedInTrack: !!bakedInTrack,
          bakedOffsetMeanPx: bakedVsExact ? Math.round(bakedVsExact.mean) : null,
          bakedOffsetMaxPx: bakedVsExact ? Math.round(bakedVsExact.max) : null,
          bakedOffsetPctShoulder:
            bakedVsExact && Number.isFinite(sw) ? Math.round((bakedVsExact.mean / sw) * 100) : null,
          repeatMaxPx: repeat ? +repeat.max.toFixed(2) : null,
          detect1ms: Math.round(ms1),
          detect2ms: Math.round(ms2),
          captureColdMs: Math.round(capCold),
          captureWarmMs: Math.round(capWarm),
        });
      }
      console.table(rows);
      console.log('[POSETIME] rows:', JSON.stringify(rows));
      // Also PARKED on window: calling this without `await` logs a pending Promise
      // (which prints as `{}`), and that is exactly how the numbers got lost last
      // time. `__stroPoseTimingLast` is readable whether or not the call was awaited.
      (window as unknown as Record<string, unknown>).__stroPoseTimingLast = rows;
      console.log(
        '[POSETIME] READ: `source` = what the mask uses now (always `exact`). ' +
        '`bakedInTrack` = whether the OLD code would have taken the baked pose here; where true, ' +
        '`bakedOffset*` is how far that interpolated+smoothed skeleton sat from this frame\'s true ' +
        'pose — i.e. exactly how far the limit zone was displaced before this fix. ' +
        '`repeatMaxPx` = how much two exact detections of the SAME frame differ (≈0 ⇒ the frame is ' +
        'stable and there is no settle time to wait for). `detect*ms` = per-frame cost.',
      );
      return rows;
    };
    return () => { delete (window as unknown as Record<string, unknown>).__stroPoseTiming; };
  }, [videoRef, canvasRef, stroMotionDraft, resolveExactPoseAt]);

  // ───────────────────────────────────────────────────────────────────────────
  // TEMP-DEBUG-REDETECT — force a FRESH full-batch re-detect on an already-
  // detected clip. Adds NO behaviour of its own; it exposes the hook's existing
  // `clearAllSelections` so a run can be repeated from the console:
  //
  //     window.__stroClearSelections()   // then press Auto Detect
  //
  // Auto Detect only processes frames with no selectionBox, so on a detected clip
  // it reports "All frames already have a selection" and does nothing — which made
  // the BATCH path (the only one with the stabilized unit) impossible to re-test
  // without rebuilding the draft. Remove with the grep tag.
  // ───────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as Record<string, unknown>).__stroClearSelections = () => {
      const n = clearStroSelections();
      return `cleared ${n} frame(s) — now press Auto Detect to re-run the full batch`;
    };
    return () => { delete (window as unknown as Record<string, unknown>).__stroClearSelections; };
  }, [clearStroSelections]);

  /**
   * Show EXACTLY the pose the mask is about to be built from — or nothing.
   *
   * Called under the exact-pose lock, so this is the only thing that can put a
   * skeleton on screen during a Motion Layer pass. `null` clears it, which is the
   * clean "still settling" state: an empty overlay is honest, whereas a fast
   * approximation that then jumps is what makes the tool feel broken.
   *
   * Keypoints arrive in video-native pixels, which is the space the overlay draws
   * in, so they are pushed through unchanged.
   */
  const showExactPose = useCallback((
    kps: Array<{ x: number; y: number; score: number; name?: string }> | null,
  ): void => {
    canvasRef.current?.setSkeletonKeypoints?.(
      // `name` is CARRIED, not blanked. This used to hard-code `name: ''` on
      // every joint, which silently deleted the foot landmarks from the DISPLAY
      // pose: the overlay looks heels and toes up by name (namedToe in
      // Canvas.tsx), found nothing, and drew no foot lines during a Motion Layer
      // pass — even on frames where the pose genuinely carried them. The COCO-17
      // slots are positional and never needed the field; the feet are identified
      // by nothing else.
      kps ? kps.map((k) => ({ x: k.x, y: k.y, score: k.score ?? 0, name: k.name ?? '' })) : null,
      'snapshot',
    );
  }, [canvasRef]);

  // PLAYER-mode spec builder: pose → whole-body box + pose scribble. Returns a
  // spec for the atomic batch (autoProcessStroFrames) — it does NOT commit.
  const buildPlayerFrameSpec = useCallback(async (index: number): Promise<StroAutoFrameSpec | null> => {
    const frame = stroMotionDraft?.frames[index];
    if (!frame) return null;
    const timeSec = frame.timeSec;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return null;

    // Move the coach's playhead to this frame so the pass is visible as it runs.
    // The pose read below does NOT depend on this: it resolves through the
    // dedicated capture mirror at an exact timeSec, not from whatever the visible
    // element happens to be showing.
    await seekStroVideo(timeSec);

    // The skeleton for EXACTLY this frame — always an on-demand detection on the
    // frame's own bitmap, never the baked track's interpolated+smoothed pose (see
    // `resolveExactPoseAt`). Same resolver Auto-BG / Redo mask uses, so the two
    // cannot produce different zones.
    // Clear first: the coach sees an empty overlay while this frame's pose is
    // being detected, never a leftover pose from the previous frame.
    showExactPose(null);
    const poseT0 = performance.now();
    const { kps: keypointsForFrame, source: poseSource } = await resolveExactPoseAt(timeSec);
    const poseMs = Math.round(performance.now() - poseT0);
    // Settled: one deterministic detection on one frozen frame, no temporal
    // filter anywhere in the path. What is displayed is what the mask will use.
    showExactPose(keypointsForFrame);

    // TEMP-DEBUG-POSETIME — in-situ record of which source answered and what it
    // cost, logged from the REAL auto pass. Inert: one console line per frame.
    // Remove with the grep tag.
    // Gated pre-launch — one line per frame is console spam for a real coach.
    // `window.__stroSkelDebug = true` brings it back.
    if (stroDebugEnabled()) {
      console.log(`[POSETIME] frame=${index} t=${timeSec.toFixed(3)} source=${poseSource} poseMs=${poseMs}`);
    }

    if (!keypointsForFrame?.length) return null;

    const validKps = keypointsForFrame.filter(kp => kp.score >= 0.2);
    if (validKps.length < 4) return null;

    const kps = keypointsForFrame;
    const rWrist = kps[10], lWrist = kps[9], rElbow = kps[8], lElbow = kps[7];
    const bodyX = validKps.reduce((s, k) => s + k.x, 0) / validKps.length;
    const rDist = rWrist?.score >= 0.2 ? Math.abs(rWrist.x - bodyX) : 0;
    const lDist = lWrist?.score >= 0.2 ? Math.abs(lWrist.x - bodyX) : 0;
    const domWrist = rDist > lDist ? rWrist : lWrist;
    const domElbow = rDist > lDist ? rElbow : lElbow;

    const vw = video.videoWidth, vh = video.videoHeight;

    // Whole-body box extended along the dominant arm (implement reach).
    const racketPoints: Array<{ x: number; y: number }> = [];
    if (domWrist?.score >= 0.2 && domElbow?.score >= 0.2) {
      const dx = domWrist.x - domElbow.x;
      const dy = domWrist.y - domElbow.y;
      racketPoints.push({ x: domWrist.x + dx * 1.5, y: domWrist.y + dy * 1.5 });
    }
    const allPoints = [...validKps, ...racketPoints];
    const xs = allPoints.map(kp => kp.x);
    const ys = allPoints.map(kp => kp.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const padX = (maxX - minX) * 0.2, padY = (maxY - minY) * 0.2;
    const x = Math.max(0, minX - padX), y = Math.max(0, minY - padY);
    return {
      frameIndex: index,
      selectionBox: normalizeSubjectBox(subjectBoxFromRegion({
        x, y, w: Math.min(vw, maxX + padX) - x, h: Math.min(vh, maxY + padY) - y,
      })),
      scribble: poseScribble(kps, vw, vh),
      // Same joints, normalized — this is what builds the mask-limit zone.
      // `name` is CARRIED, not dropped: the MediaPipe foot landmarks live past
      // index 16 and are identified only by name, so stripping it here made the
      // real toe invisible to the zone, which then had to guess the foot with a
      // symmetric disc at the ankle. Every COCO-17 slot is still positional.
      keypoints: kps.map((k) => ({ x: k.x / vw, y: k.y / vh, score: k.score ?? 0, name: k.name })),
    };
  }, [stroMotionDraft, videoRef, seekStroVideo, resolveExactPoseAt, showExactPose]);

  /**
   * Frames from the last auto pass that got NO exact pose, 1-based for the coach.
   *
   * A ref rather than state: it is written deep inside the pass and read once by
   * the summary at the end of that same pass, so it must not schedule a render
   * mid-pass. Both mode paths write it, so the summary reads the same way for
   * player and object mode.
   */
  const stroFramesWithoutExactPoseRef = useRef<number[]>([]);

  /**
   * OBJECT-mode batch auto-select: detect the implement on every pending frame
   * first, FILL detection gaps by interpolating neighbor boxes over time (a miss
   * on one frame no longer breaks the sequence), build a per-frame spec set, then
   * hand it to autoProcessStroFrames for an ATOMIC single-commit. Returns the
   * number of frames committed.
   */
  const autoSelectAllObjectFrames = useCallback(async (
    pending: Array<{ index: number; timeSec: number }>,
  ): Promise<number> => {
    type Box = { x: number; y: number; w: number; h: number };
    // `name?` so foot landmarks survive into the spec, matching player mode.
    type Kps = Array<{ x: number; y: number; score: number; name?: string }> | null;
    const results: Array<{ index: number; timeSec: number; det: Box | null; fallback: Box | null; kps: Kps; zoneKps: Kps }> = [];
    // Yield to the browser between frames so the paint loop keeps running and the
    // live skeleton doesn't appear frozen during the (main-thread) detection pass.
    const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    for (let i = 0; i < pending.length; i++) {
      setProcessingStatus(`AI detecting the athlete: frame ${i + 1}/${pending.length}…`);
      recordStage(`Auto-detect: object detection, frame ${i + 1}/${pending.length}`);
      // A single frame's detection error must NOT abort the whole batch — that
      // left every later frame empty ("click a frame → draw a box again").
      try {
        const r = await detectObjectBoxAtFrame(pending[i].timeSec);
        results.push({ ...pending[i], ...r });
      } catch (err) {
        console.error('[StroMotion] detect failed on frame', i, err);
        results.push({ ...pending[i], det: null, fallback: null, kps: null, zoneKps: null });
      }
      await yieldFrame();
    }

    // Interpolate missing detections from the nearest detected neighbors.
    const boxes: Array<Box | null> = results.map((r) => r.det);
    for (let i = 0; i < results.length; i++) {
      if (boxes[i]) continue;
      let lo = i - 1; while (lo >= 0 && !results[lo].det) lo--;
      let hi = i + 1; while (hi < results.length && !results[hi].det) hi++;
      const L = lo >= 0 ? results[lo].det : null;
      const H = hi < results.length ? results[hi].det : null;
      if (L && H) {
        const f = (results[i].timeSec - results[lo].timeSec) / Math.max(1e-3, results[hi].timeSec - results[lo].timeSec);
        boxes[i] = {
          x: L.x + (H.x - L.x) * f,
          y: L.y + (H.y - L.y) * f,
          w: L.w + (H.w - L.w) * f,
          h: L.h + (H.h - L.h) * f,
        };
      } else {
        boxes[i] = L ?? H ?? results[i].fallback;
      }
    }

    // Bounding box of the athlete (+ implement tip) from a pose — used both as a
    // fallback selection box and to keep the mask coherent with the subject.
    const vw = videoRef.current?.videoWidth ?? 0;
    const vh = videoRef.current?.videoHeight ?? 0;
    const athleteBox = (kps: NonNullable<Kps>): Box | null => {
      const valid = kps.filter((k) => k.score >= 0.2);
      if (valid.length < 4 || !vw || !vh) return null;
      const xs = valid.map((k) => k.x), ys = valid.map((k) => k.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const padX = (maxX - minX) * 0.2, padY = (maxY - minY) * 0.2;
      const x = Math.max(0, minX - padX), y = Math.max(0, minY - padY);
      return { x, y, w: Math.min(vw, maxX + padX) - x, h: Math.min(vh, maxY + padY) - y };
    };

    // Centered default when there's no detection AND no usable pose — a rough box
    // the coach can edit. Guarantees EVERY frame commits a sourceFrame + mask, so
    // reviewing a frame always shows the AI result and Generate always has layers.
    const centeredBox = (): Box | null =>
      (vw && vh) ? { x: vw * 0.2, y: vh * 0.12, w: vw * 0.6, h: vh * 0.82 } : null;

    // Build the complete spec set (box + pose scribble per frame) — NO draft
    // writes here. The single atomic commit happens inside autoProcessStroFrames.
    const specs: StroAutoFrameSpec[] = [];
    // Frames (1-based, as the coach sees them) where exact detection found nobody.
    // They still commit a box and a mask — just no skeleton-derived limit zone —
    // so they are named in the summary rather than silently under-trimmed.
    const framesWithoutExactPose: number[] = [];
    for (let i = 0; i < results.length; i++) {
      // THE ZONE AND THE SCRIBBLE USE THE FRAME-EXACT POSE.
      //
      // Both are consumed against a segmentation of one exact frame — the zone as
      // the hard limit ANDed with it, the scribble as the prompt that tells the
      // segmenter where the subject is — so both have to belong to that frame.
      // `kps` (the cheap cached read) is only ever good enough to aim the coarse
      // racket-search box, and using it here is what put the mask zone on a pose
      // from up to six frames away.
      //
      // THERE IS DELIBERATELY NO FALLBACK TO `kps`. It used to read
      // `zoneKps ?? kps`, so a frame where exact detection found nobody silently
      // built its zone from the baked/±0.2s-cached pose — the precise stale read
      // this whole path exists to eliminate, reintroduced on exactly the hardest
      // frames (fast, blurred limbs are both where detection fails and where a
      // stale pose is most wrong). It was also invisible: the overlay is cleared
      // when zoneKps is null, so the coach saw an empty skeleton while the mask
      // was cut from a pose belonging to another frame.
      //
      // No zone beats a wrong zone — the same doctrine `resolveExactPoseAt`
      // states for itself. With `keypoints: null`, proposeFrameMask bounds the
      // mask by the selection box, which is hard and on-position; a mis-placed
      // capsule zone instead DELETES real body parts, which is the over-removal.
      const zone = results[i].zoneKps;
      if (!zone) framesWithoutExactPose.push(results[i].index + 1);
      // Prefer the implement box; else the athlete bbox from pose; else a centered
      // default — so a frame is NEVER left empty ("reopen shows no selection").
      const b = boxes[i] ?? (zone ? athleteBox(zone) : null) ?? centeredBox();
      if (!b) continue; // only when the video isn't ready (no dimensions)
      specs.push({
        frameIndex: results[i].index,
        selectionBox: normalizeObjectBox(subjectBoxFromRegion(b)),
        scribble: zone && vw && vh ? poseScribble(zone, vw, vh) : null,
        // Same joints, normalized — builds the mask-limit zone. Object mode now
        // uses the frame-exact pose, exactly like player mode.
        keypoints: zone && vw && vh
          // `name` carried, matching player mode — the zone identifies foot
          // landmarks by nothing else.
          ? zone.map((k) => ({ x: k.x / vw, y: k.y / vh, score: k.score ?? 0, name: k.name }))
          : null,
      });
    }
    stroFramesWithoutExactPoseRef.current = framesWithoutExactPose;
    if (framesWithoutExactPose.length) {
      console.warn(
        '[StroMotion] no exact pose on frame(s)',
        framesWithoutExactPose.join(', '),
        '— committed with the selection box as the only mask limit (no skeleton zone).',
      );
    }
    return autoProcessStroFrames(specs, (done, total) =>
      setProcessingStatus(`Removing background: frame ${done}/${total}…`),
    );
  }, [detectObjectBoxAtFrame, autoProcessStroFrames, videoRef]);

  // PHONE ONLY: "Opening editor…" from the start of the native-size finalize until the
  // first layers are drawn (lib/stroMotionDraft/phoneFinalize.ts). The events are
  // only ever sent on a phone, so off a phone none of this runs. The pass's final
  // message is held while the notice is up and shown when it ends.
  const stroOpeningRef = useRef<{ active: boolean; final: string | null; prev: string | null; timer: number | null }>({ active: false, final: null, prev: null, timer: null });
  const stroEndOpening = useCallback(() => {
    const o = stroOpeningRef.current;
    if (o.timer !== null) { window.clearTimeout(o.timer); o.timer = null; }
    if (!o.active) return;
    o.active = false;
    const restore = o.final ?? o.prev;
    o.final = null;
    o.prev = null;
    setProcessingStatus((cur) => (cur === OPENING_EDITOR_TEXT ? restore : cur));
  }, []);
  const setStroFinalStatus = useCallback((msg: string) => {
    if (stroOpeningRef.current.active) { stroOpeningRef.current.final = msg; return; }
    stroOpeningRef.current.final = null;
    setProcessingStatus(msg);
  }, []);
  useEffect(() => {
    const onOpening = () => {
      const o = stroOpeningRef.current;
      if (o.active) return;
      o.active = true;
      setProcessingStatus((cur) => { o.prev = cur === OPENING_EDITOR_TEXT ? null : cur; return OPENING_EDITOR_TEXT; });
      o.timer = window.setTimeout(stroEndOpening, OPENING_EDITOR_FAILSAFE_MS);
    };
    window.addEventListener(OPENING_EDITOR_EVENT, onOpening);
    window.addEventListener(FIRST_LAYERS_DRAWN_EVENT, stroEndOpening);
    return () => {
      window.removeEventListener(OPENING_EDITOR_EVENT, onOpening);
      window.removeEventListener(FIRST_LAYERS_DRAWN_EVENT, stroEndOpening);
    };
  }, [stroEndOpening]);

  /** One click (or auto-trigger): boxes + masks for every pending frame. */
  const stroAutoSelectBusyRef = useRef(false);
  const handleStroAutoSelectAll = useCallback(async () => {
    const draft = stroMotionDraft;
    if (!draft || stroAutoSelectBusyRef.current) return;
    const pending = draft.frames.filter((f) => !f.selectionBox).map((f) => ({ index: f.index, timeSec: f.timeSec }));
    if (pending.length === 0) {
      // SAY WHAT TO DO ABOUT IT. Auto Detect only ever processes frames with no
      // selectionBox, and the object-mode pass ALWAYS commits a box (detection →
      // interpolated neighbour → athlete bbox → centered default), so after one
      // run there are never pending frames again and every later press is a
      // guaranteed no-op. Stating the fact without the remedy is why this read
      // as "Auto Detect stopped working": nothing on screen said the button had
      // more to do once the selections were cleared.
      // (`window.__stroClearSelections()` is the surgical version — it drops the
      // boxes but keeps the section and frame times. See TEMP-DEBUG-REDETECT.)
      setProcessingStatus('All frames already have a selection — press Clear to re-run auto-detect.');
      return;
    }
    stroAutoSelectBusyRef.current = true;
    // PHONE ONLY: the crash marker starts at the click, not when the mask pass begins, so a
    // kill during the pose pass below (it loads the pose model and its WebGL programs) also
    // gets the notice. The pass itself keeps it until the first layers are drawn; every path
    // that ends without reaching the pass clears it in the `finally` below.
    const phoneRun = isPhoneBudgetActive();
    if (phoneRun) { markAutoDetectStarted(); recordStage('Auto-detect: started'); }
    let phoneHeld = false;
    // ── SLOW, SETTLED, EXACT — for the mask AND for what the coach sees ──────
    //
    // The pass takes the EXACT-POSE LOCK and nothing else. Under the lock the
    // live worker owns nothing on screen, no fast pose is written to the
    // time-indexed cache, the draw path stops preferring the baked track, and —
    // the part that was missing — no live inference runs at all. So the only
    // skeleton that can appear is the one explicitly pushed per frame, which is
    // the very pose the mask is built from.
    //
    // WHY THIS NO LONGER TOUCHES `skeletonOn`. It used to force the coach's
    // skeleton on for the duration so the pushed poses would be drawn, then
    // restore it. That did two kinds of damage. It started the live rAF loop,
    // which shares ONE non-reentrant MoveNet instance with the per-frame exact
    // detection (lib/sharedPoseDetector.ts) — overlapping estimatePoses calls
    // returned crossed results, which is the frame whose skeleton sat on the
    // wrong leg and, through the same keypoints, the over-removal on Generate.
    // And it tripped the "skeleton enabled ⇒ show the data column" effect, which
    // is a one-way latch, so Metrics' column appeared inside Motion Layer and
    // survived a session clear. The lock now authorises the draw itself
    // (Canvas.tsx render gate), so the coach still sees the exact pose and the
    // coach's own skeleton setting is left exactly as they left it.
    //
    // WHY THIS, RATHER THAN A FASTER VARIANT. The live loop detects on whatever
    // frame the playhead is showing while this pass seeks frame to frame, which is
    // what made the on-screen skeleton look fast and messy — and the same loop is
    // what kept re-seeding the ±0.2s cache that leaked back into the mask twice.
    // Removing the fast source removes both symptoms at once. A snapshot tool can
    // afford an exact detection per frame; it cannot afford a skeleton the coach
    // does not trust.
    canvasRef.current?.setExactPoseLock?.(true);
    stroFramesWithoutExactPoseRef.current = [];
    try {
      let ok = 0;
      if (stroObjectType !== 'player') {
        // Object mode: detect-all → interpolate gaps → build specs → atomic commit.
        ok = await autoSelectAllObjectFrames(pending);
      } else {
        // Player mode: build a whole-body spec per frame (centered fallback when
        // pose is weak so no frame is empty), then ONE atomic commit.
        const v = videoRef.current;
        const vw = v?.videoWidth ?? 0, vh = v?.videoHeight ?? 0;
        const specs: StroAutoFrameSpec[] = [];
        for (let i = 0; i < pending.length; i++) {
          setProcessingStatus(`AI detecting the athlete: frame ${i + 1}/${pending.length}…`);
          recordStage(`Auto-detect: pose pass, frame ${i + 1}/${pending.length}`);
          let spec: StroAutoFrameSpec | null = null;
          try {
            spec = await buildPlayerFrameSpec(pending[i].index);
          } catch (err) {
            console.error('[StroMotion] player spec build failed', i, err);
          }
          if (!spec && vw && vh) {
            // No exact pose on this frame. Same rule as object mode: commit a
            // box so the frame is never empty, but NO keypoints — a centered box
            // with no skeleton zone is honest, whereas borrowing a neighbouring
            // frame's pose would delete real limbs.
            stroFramesWithoutExactPoseRef.current.push(pending[i].index + 1);
            spec = {
              frameIndex: pending[i].index,
              selectionBox: normalizeSubjectBox(subjectBoxFromRegion({ x: vw * 0.2, y: vh * 0.1, w: vw * 0.6, h: vh * 0.85 })),
              scribble: null,
            };
          }
          if (spec) specs.push(spec);
        }
        // FOOT LINES ON, AUTOMATICALLY, WHEN THE PASS ACTUALLY FOUND FEET.
        //
        // The foot arrows are behind the coach's "Foot line" checkbox, which
        // defaults OFF (Canvas.tsx gates the draw on skeletonShowFootLineRef).
        // So a pass could detect perfect heels and toes and still render nothing,
        // which reads as "the feet did not work" — the coach has no way to know
        // there is a checkbox standing between them and the result.
        //
        // Switched on only when real foot landmarks are present, so this never
        // turns on an overlay that would have nothing to draw. It is a one-way
        // enable: the coach can still turn it back off and this will not fight
        // them, because it only ever fires on a pass that found feet.
        if (specs.some((s) => s.keypoints?.some(
          (k) => k.name === 'left_foot_index' || k.name === 'right_foot_index',
        ))) {
          setSkeletonShowFootLine(true);
        }
        ok = await autoProcessStroFrames(specs, (done, total) =>
          setProcessingStatus(`Removing background: frame ${done}/${total}…`),
        );
      }
      phoneHeld = ok > 0; // the pass's phone wrapper keeps the marker until the first layers are drawn
      void refreshStroPreviewFromDraft();
      console.log('[StroMotion] auto-detect committed', ok, 'of', pending.length, 'frames');
      // Frames with no exact pose are committed with the selection box as their
      // only mask limit. That is deliberate (a stale zone deletes real limbs),
      // but it is also the frames most likely to need the brush — so name them
      // instead of letting the coach discover it at Generate.
      const noPose = stroFramesWithoutExactPoseRef.current;
      const noPoseNote = noPose.length
        ? ` No skeleton found on frame${noPose.length > 1 ? 's' : ''} ${noPose.join(', ')} — check ${noPose.length > 1 ? 'those' : 'that one'} first.`
        : '';
      if (ok === 0) stroEndOpening();
      setStroFinalStatus(
        ok === 0
          ? 'Auto-detect found nothing — make sure the subject is visible, or use Select Area manually.'
          : `AI auto-selected ${ok}/${pending.length} frames. Review each, fix with Add brush if needed, then Generate.${noPoseNote}`,
      );
    } catch (err) {
      console.error('[StroMotion] auto-detect crashed', err);
      stroEndOpening();
      setProcessingStatus('Auto-detect hit an error (see console). Try Select Area on a frame manually.');
    } finally {
      stroAutoSelectBusyRef.current = false;
      // Phone: when the pass built frames its wrapper holds the marker until the first layers
      // are drawn; on any other exit (nothing found, an error) it is cleared here.
      if (phoneRun && !phoneHeld) markAutoDetectFinished();
      // Releasing hands the skeleton back to the coach's own setting, which this
      // pass never changed. Released on every exit path, including a crash.
      canvasRef.current?.setExactPoseLock?.(false);
    }
  }, [stroMotionDraft, stroObjectType, autoSelectAllObjectFrames, buildPlayerFrameSpec, autoProcessStroFrames, refreshStroPreviewFromDraft, setStroFinalStatus, stroEndOpening, videoRef, canvasRef]);

  // SPEC: no auto-trigger. Opening StroMotion only opens the toolbar; the AI
  // pass starts when the coach presses "AI auto-detect" after choosing the
  // frame count and section.

  const handleStroSelectArea = useCallback((index: number) => {
    const frame = stroMotionDraft?.frames[index];
    const timeSec = frame?.timeSec ?? stroEffectiveSampleTimes[index];
    if (timeSec === undefined) return;
    setStroActiveFrameIndex(index);
    setStroSelectingFrameIndex(index);
    setStroSelectingObject(true);
    setProcessingStatus('Draw a box around the object on the video…');
    void seekStroVideo(timeSec).then(() => {
      canvasRef.current?.startStroMotionRegionSelect?.((region) => {
        finishStroRegionSelect(index, region);
      });
    });
  }, [finishStroRegionSelect, seekStroVideo, setStroActiveFrameIndex, stroEffectiveSampleTimes, stroMotionDraft]);

  const handleStroMarkReadyAndNext = useCallback((index: number) => {
    if (!markStroFrameReady(index)) {
      setProcessingStatus('Use Auto remove background or Add brush until the subject is visible.');
      return;
    }
    invalidateStroPreview();
    setStroPreviewPngUrl(null);
    const frames = stroMotionDraft?.frames ?? [];
    /**
     * "NEXT" MEANS THE NEXT FRAME, NOT THE NEXT UNFINISHED ONE.
     *
     * This used to search `f.status !== 'ready'`, which made the button exit to
     * the main screen in the DEFAULT flow. Auto Detect commits every frame it
     * builds as 'ready' (useStroMotion, the atomic commit), so after a normal
     * auto-detect run every OTHER frame is already ready, the filter matched
     * nothing, and "Ready & Next" fell through to the close branch on the first
     * press. The one frame that was not 'ready' was the one being edited — and
     * the filter excluded it by index, so the search could never match anything
     * at all. Measured in the real editor: with 5 auto-detected frames, one
     * brush stroke on frame 1 and a press of "Ready & Next" closed the editor.
     *
     * The status filter also made a second promise it could not keep: walking
     * BACKWARDS to an earlier unfinished frame. Both directions are gone. The
     * button walks the sequence forward, one frame per press, which is what its
     * label says and how the frames are actually worked — a straight pass from
     * the first to the last.
     *
     * NO WRAP, deliberately. Wrapping would mean the button can never finish;
     * the last frame is the end of the pass, and it closes there with the
     * all-ready message. "Close" still exits from anywhere, at any time.
     *
     * A frame without a mask still opens the editor's "Select Area" prompt for
     * that frame rather than being skipped, so no frame is stepped over.
     */
    const next = frames.find((f) => f.index > index) ?? null;
    if (next) {
      setStroEditingFrameIndex(next.index);
      setStroActiveFrameIndex(next.index);
      void seekStroVideo(next.timeSec);
      void canvasRef.current?.waitForRender?.();
      if (!frameHasMask(next)) {
        setProcessingStatus(`Frame ${next.index + 1} needs Select Area first.`);
      }
      return;
    }
    setStroEditingFrameIndex(null);
    void canvasRef.current?.waitForRender?.();
    setProcessingStatus('All frames ready — press Generate Motion Layer.');
  }, [invalidateStroPreview, markStroFrameReady, seekStroVideo, stroMotionDraft, setStroActiveFrameIndex]);

  const handleStroMarkReady = useCallback((index: number): boolean => {
    if (!markStroFrameReady(index)) {
      setProcessingStatus('Use Auto remove background or Add brush until the subject is visible.');
      return false;
    }
    invalidateStroPreview();
    setStroPreviewPngUrl(null);
    return true;
  }, [invalidateStroPreview, markStroFrameReady]);

  // ── StroMotion Generate render settings (drive preview rebuilds) ─────────
  const [stroGhostOpacity, setStroGhostOpacity] = useState<number | undefined>(undefined);
  const [stroVideoSpeed, setStroVideoSpeed] = useState(1);
  // Exported-video ghost timing: build-up (appear) / fade-behind (vanish) / all-on.
  const [stroLayerMode, setStroLayerMode] = useState<'appear' | 'vanish' | 'all'>('appear');
  // Exported video: the ghost layers sit BEHIND the live player (needs a still camera; falls back to in front when the camera moves).
  const [stroLayersBehind, setStroLayersBehind] = useState(true);
  const [stroExcludedFrames, setStroExcludedFrames] = useState<Set<number>>(new Set());

  const clearStroVideoPreview = useCallback(() => {
    setStroPreviewVideoUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
    stroPreviewVideoBlobRef.current = null;
  }, []);

  // Drop excluded-frame indices that no longer exist in the current draft.
  useEffect(() => {
    setStroExcludedFrames((prev) => {
      if (prev.size === 0) return prev;
      if (!stroMotionDraft) return new Set();
      const valid = new Set([...prev].filter((i) => stroMotionDraft.frames.some((f) => f.index === i)));
      return valid.size === prev.size ? prev : valid;
    });
  }, [stroMotionDraft]);

  /** Rebuild the StroMotion still-image preview with the current (or overridden) render settings. */
  const rebuildStroPreview = useCallback(async (opts?: {
    videoOrder?: 'forward' | 'reverse';
    opacity?: { value: number | undefined };
    excluded?: Set<number>;
  }) => {
    if (!stroMotionDraft) return;
    const excluded = opts?.excluded ?? stroExcludedFrames;
    const includedIndices = excluded.size > 0
      ? stroMotionDraft.frames.map((f) => f.index).filter((i) => !excluded.has(i))
      : undefined;
    const opacity = opts?.opacity ? opts.opacity.value : stroGhostOpacity;
    const pngUrl = await generateStroPreview({
      background: stroBackground,
      videoOrder: opts?.videoOrder ?? stroVideoOrder,
      endTimeSec: stroEndFrame,
      opacity,
      includedIndices,
    });
    if (pngUrl) setStroPreviewPngUrl(pngUrl);
  }, [stroMotionDraft, stroExcludedFrames, stroGhostOpacity, generateStroPreview, stroBackground, stroVideoOrder, stroEndFrame]);

  const buildStroVideoPreview = useCallback(async () => {
    if (!stroVideoExportSupported) return false;
    setStroIsBuildingVideoPreview(true);
    try {
      await hydrateStroDraftForExport();
      await canvasRef.current?.waitForRender?.();
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      });
      const exportResult = await canvasRef.current?.exportStroMotionVideo?.({ speed: stroVideoSpeed });
      if (!exportResult?.ok || !exportResult.url) return false;
      setStroPreviewVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return exportResult.url ?? null;
      });
      stroPreviewVideoBlobRef.current = exportResult.blob ?? null;
      return true;
    } catch (err) {
      console.error('[StroMotion] Video preview error:', err);
      return false;
    } finally {
      setStroIsBuildingVideoPreview(false);
      canvasRef.current?.setStroMotionVisibleCount?.(undefined);
      setStroVisibleCount(undefined);
    }
  }, [hydrateStroDraftForExport, stroVideoExportSupported, stroVideoSpeed]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoSrc) return;
    const syncMeta = () => {
      const dur = v.duration;
      if (Number.isFinite(dur) && dur > 0) {
        setStroVideoDuration(dur);
        if (stroSectionDefaultedForRef.current !== videoSrc) {
          // FIRST SIGHT OF THIS CLIP — the section IS the clip.
          stroSectionDefaultedForRef.current = videoSrc;
          setStroStartFrame(0);
          setStroEndFrame(dur);
        } else {
          // Repair only. A section that inverted or outran the media (a clip
          // swapped for a shorter one) snaps back to the whole clip rather than
          // to the old `max(start + 1, 3)`, which was the 3-second cap's second
          // home. A coach-set section is never touched.
          setStroEndFrame((prev) => (prev <= stroStartFrame || prev > dur ? dur : prev));
        }
      }
      setStroVideoTime(v.currentTime || 0);
    };
    v.addEventListener('loadedmetadata', syncMeta);
    v.addEventListener('timeupdate', syncMeta);
    syncMeta();
    return () => {
      v.removeEventListener('loadedmetadata', syncMeta);
      v.removeEventListener('timeupdate', syncMeta);
    };
  }, [videoSrc, stroStartFrame]);

  // Phase markers are created explicitly via the Phases button handler.
  // No auto-proposal — phases only appear when the user chooses them.

  useEffect(() => {
    if (stroMotionActive && stroMotionHtml5Only && !stroMotionProcessing) {
      setStroMotionConfiguring(true);
    } else if (!stroMotionActive) {
      setStroMotionConfiguring(false);
    }
  }, [stroMotionActive, stroMotionHtml5Only, stroMotionProcessing, setStroMotionConfiguring]);

  const handleStroGenerate = useCallback(async () => {
    if (stroEndFrame <= stroStartFrame) {
      setProcessingStatus('End frame must be after start frame.');
      return;
    }
    if (!stroMotionDraft || !stroAllFramesExportReady) {
      setProcessingStatus(`Mark every frame Ready with a visible mask before generating (${stroReadyCount}/${stroMotionDraft?.frames.length ?? 0} ready).`);
      return;
    }
    // Generate renders a lot at once: hand the Object tool's model (~850 MB on a phone) back first. The editor reloads it if it is used again.
    releaseEditorSamWorker();
    setStroVisibleCount(undefined);
    canvasRef.current?.setStroMotionVisibleCount?.(undefined);
    setStroMotionPreviewHash(null);
    if (stroPreviewVideoUrl) URL.revokeObjectURL(stroPreviewVideoUrl);
    stroPreviewVideoBlobRef.current = null;
    setStroPreviewVideoUrl(null);
    setStroPreviewPngUrl(null);
    setStroPreviewError(null);
    setStroPreviewModalOpen(true);

    await hydrateStroDraftForExport();
    const pngUrl = await generateStroPreview({
      background: stroBackground,
      videoOrder: stroVideoOrder,
      endTimeSec: stroEndFrame,
      opacity: stroGhostOpacity,
      includedIndices: stroExcludedFrames.size > 0 && stroMotionDraft
        ? stroMotionDraft.frames.map((f) => f.index).filter((i) => !stroExcludedFrames.has(i))
        : undefined,
    });
    if (!pngUrl) {
      setStroPreviewError('Could not build the Motion Layer image. Close and try Generate again.');
      return;
    }
    setStroPreviewPngUrl(pngUrl);
    setStroPreviewError(null);

    if (stroVideoExportSupported) {
      void buildStroVideoPreview();
    }
  }, [
    buildStroVideoPreview,
    generateStroPreview,
    hydrateStroDraftForExport,
    stroAllFramesExportReady,
    stroBackground,
    stroEndFrame,
    stroMotionDraft,
    stroPreviewVideoUrl,
    stroReadyCount,
    stroStartFrame,
    stroVideoExportSupported,
    stroVideoOrder,
    stroGhostOpacity,
    stroExcludedFrames,
  ]);

  useEffect(() => {
    if (stroMotionStatus !== 'ready' || !stroMotionDraft) return;
    applyStroMotionToDraft({
      draft: stroMotionDraft,
      pngDataUrl: stroPreviewPngUrl,
      videoBlob: stroPreviewVideoBlobRef.current,
      trimStartSec: stroStartFrame,
      trimEndSec: stroEndFrame,
    });
    setSessionDraftTitle(`${localDateTimeForFolder()} — Motion Layer`);
  }, [
    applyStroMotionToDraft,
    setSessionDraftTitle,
    stroMotionDraft,
    stroMotionStatus,
    stroPreviewPngUrl,
    stroPreviewVideoUrl,
    stroStartFrame,
    stroEndFrame,
  ]);

  const handleStroDownloadPng = useCallback(() => {
    const save = (url: string) => {
      saveImageFromUrl(url, `motion-layer-${Date.now()}.png`).catch(() => {
        setProcessingStatus('Could not save the PNG. Try again.');
      });
    };
    if (stroPreviewPngUrl) {
      save(stroPreviewPngUrl);
      return;
    }
    const video = videoRef.current;
    if (video && stroMotionDraft) {
      void exportStroMotionDraftPng(video, stroMotionDraft).then(save).catch(() => {
        setProcessingStatus('Could not export PNG. Generate Motion Layer first.');
      });
      return;
    }
    setProcessingStatus('Generate Motion Layer first.');
  }, [stroMotionDraft, stroPreviewPngUrl]);

  const handleStroEditFrame = useCallback((index: number) => {
    const frame = stroMotionDraft?.frames[index];
    const timeSec = frame?.timeSec ?? stroEffectiveSampleTimes[index];
    setStroEditingFrameIndex(index);
    setStroActiveFrameIndex(index);
    if (timeSec !== undefined) void seekStroVideo(timeSec);
  }, [seekStroVideo, setStroActiveFrameIndex, stroEffectiveSampleTimes, stroMotionDraft]);

  const handleStroCloseFrameEditor = useCallback(() => {
    // Closing the editor keeps the frame export-ready (if its mask has
    // content) — the coach's flow is "AI detect → fix what's off → Generate",
    // without a separate Mark-Ready step per frame.
    if (stroEditingFrameIndex !== null) markStroFrameReady(stroEditingFrameIndex);
    setStroEditingFrameIndex(null);
    void refreshStroPreviewFromDraft();
  }, [refreshStroPreviewFromDraft, stroEditingFrameIndex, markStroFrameReady]);

  const handleStroBuildVideoPreview = useCallback(async () => {
    if (!stroMotionDraft) {
      setProcessingStatus('Generate Motion Layer first.');
      return;
    }
    if (!stroVideoExportSupported) return;
    const ok = await buildStroVideoPreview();
    if (!ok) {
      setProcessingStatus('Video preview failed. Try again or download PNG instead.');
      return;
    }
    setStroPreviewModalOpen(true);
  }, [buildStroVideoPreview, stroMotionDraft, stroVideoExportSupported]);

  const handleStroDownloadVideo = useCallback(() => {
    const blob = stroPreviewVideoBlobRef.current;
    if (!blob) {
      setProcessingStatus('Build the video preview first.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motion-layer-${Date.now()}.${videoFileExtForBlob(blob)}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, []);

  // LOCAL Suspense boundary. StroMotionPanel is React.lazy; without a boundary
  // of its own the nearest one is the page-root `fallback={null}`, so opening
  // Motion Layer blanked the WHOLE analysis page until the chunk arrived (the
  // black screen reported on iPhone). See components/shared/LazyPanelBoundary.
  // Racket detection switch (Auto Detect panel). The value lives in localStorage 'autoRacket' (autoRacketFlags.ts), which the
  // detection pass already reads, so the switch changes behaviour without touching the pass. Re-read when the object type changes
  // because the default depends on it (and on phones it is OFF until the coach turns it on).
  const [stroRacketDetect, setStroRacketDetect] = useState(false);
  useEffect(() => { setStroRacketDetect(autoRacketEnabled(stroObjectType)); }, [stroObjectType, stroMotionActive]);
  const handleStroRacketDetectChange = useCallback((on: boolean) => {
    setAutoRacketPreference(on);
    setStroRacketDetect(on);
  }, []);

  const stroMotionPanelEl = (
    <LazyPanelBoundary label="Motion Layer">
    <RestoreBanner
      offer={stroPersistence.offer}
      others={stroPersistence.others}
      mismatchReason={stroPersistence.mismatchReason}
      notice={stroPersistence.notice}
      hasVideo={!!stroFingerprint}
      busy={stroRestoring}
      onRestore={handleStroRestore}
      onDiscard={stroPersistence.discard}
    />
    <StroMotionPanel
      compact
      showLabels={panelShowLabels}
      objectType={stroObjectType}
      onObjectTypeChange={handleStroObjectTypeChange}
      frameCount={stroFrameCount}
      onFrameCountChange={handleStroFrameCountChange}
      frames={stroFrameRows}
      activeFrameIndex={stroActiveFrameIndex}
      onSelectFrame={handleStroSelectFrame}
      onSelectArea={handleStroSelectArea}
      onEditFrame={handleStroEditFrame}
      onMarkReady={handleStroMarkReady}
      isSelectingArea={stroSelectingObject}
      selectingFrameIndex={stroSelectingFrameIndex}
      isProposingFrame={stroProposingFrame}
      proposingFrameIndex={stroProposingFrameIndex}
      isGenerating={stroGenerating}
      progressCurrent={stroMotionProgress.current}
      progressTotal={stroMotionProgress.total}
      readyCount={stroReadyCount}
      isPreviewReady={stroMotionStatus === 'ready' || !!stroPreviewPngUrl}
      videoExportSupported={stroVideoExportSupported}
      isExportingVideo={stroIsExportingVideo}
      onGenerate={() => void handleStroGenerate()}
      onClear={softClearStroMotion}
      onAutoSelectAll={() => { void handleStroAutoSelectAll(); }}
      racketDetect={stroRacketDetect}
      onRacketDetectChange={handleStroRacketDetectChange}
      racketDetectPhoneWarning={isPhoneBudgetActive()}
      lastAutoRun={stroLastAutoRun}
      previewPngUrl={stroPreviewPngUrl}
      previewVideoUrl={stroPreviewVideoUrl}
      isBuildingVideoPreview={stroIsBuildingVideoPreview}
      onDownloadPng={handleStroDownloadPng}
      onDownloadVideo={handleStroDownloadVideo}
      onBuildVideoPreview={() => { void handleStroBuildVideoPreview(); }}
      onOpenPreview={() => setStroPreviewModalOpen(true)}
      showSkeleton={stroShowSkeleton}
      onShowSkeletonChange={(v: boolean) => { setStroShowSkeleton(v); setSkeletonOn(v); }}
      precomputedSampleTimes={stroEffectiveSampleTimes}
      background={stroBackground}
      onBackgroundChange={setStroBackground}
      videoOrder={stroVideoOrder}
      onVideoOrderChange={setStroVideoOrder}
      disabled={!stroMotionHtml5Only}
      disabledReason={
        !stroMotionHtml5Only
          ? 'Motion Layer requires an uploaded video file (not YouTube or embed links).'
          : undefined
      }
    />
    </LazyPanelBoundary>
  );

  const stroMotionFrameStopsForCanvas = useMemo(() => {
    if (!stroMotionActive || !stroMotionHtml5Only || !stroMotionDraft) return null;
    const activeIdx = stroActiveFrameIndex;
    const boxes = stroMotionDraft.frames
      .filter((f) => f.selectionBox)
      .map((f) => ({
        box: f.selectionBox!,
        active: f.index === activeIdx,
        autoDetected: false,
        userConfirmed: f.status === 'ready',
      }));
    return boxes.length > 0 ? boxes : null;
  }, [stroMotionActive, stroMotionHtml5Only, stroMotionDraft, stroActiveFrameIndex]);

  useEffect(() => {
    if (!(stroMotionActive && stroMotionHtml5Only)) return;
    if (!isPhoneBudgetActive()) {
      void import('@/lib/racketCocoDetect').then((m) => m.preloadRacketDetector());
      return;
    }
    // PHONE: never warm COCO-SSD up when Motion Layer opens. Its tfjs/WebGL model is ~+430 MB that is never returned, and a real iPhone
    // was killed by this warm-up (its restart notice named the racket-tool detector load as the last step) before Auto-detect even started.
    // The racket pass uses D-FINE/SAM in terminable workers instead. The legacy detector still loads on first USE (its callers import
    // it lazily), so nothing is removed, it just is not paid for up front.
    return;
  }, [stroMotionActive, stroMotionHtml5Only, stroObjectType]);

  /** Clear the Metrics/Snapshot analysis state (snapshots, data column, skeleton). */
  const resetMetrics = useCallback(() => {
    setSnapshots([]);
    setBiomechSelectedPhaseId(null);
    setMeasurementColumn([]);
    setDataColumnActive(false);
    setShowMeasurementOverlays(false);
    setSkeletonLocked(false);
    skeletonFirstDetectedRef.current = false;
  }, []);

  const [screenshotSaving, setScreenshotSaving] = useState(false);
  const [screenshotPickerOpen, setScreenshotPickerOpen] = useState(false);
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotPlayerList, setScreenshotPlayerList] = useState<Array<{ id: string; display_name: string }>>([]);
  const [screenshotNewPlayerName, setScreenshotNewPlayerName] = useState<string | null>(null);
  /** Set on a successful Docs export so the picker can offer "Open in Google Doc". */
  const [screenshotDocUrl, setScreenshotDocUrl] = useState<string | null>(null);
  const [screenshotSavedTo, setScreenshotSavedTo] = useState<string | null>(null);
  const [screenshotStage, setScreenshotStage] = useState<'uploading' | 'saving'>('uploading');
  const screenshotSaveBusyRef = useRef(false);
  /** The outcome of the last save/create, shown INSIDE the picker (a toast alone can be missed). */
  // Optional one-line note typed in the save dialog (in-app reports only). Never blocks a save; kept while a
  // failed save is retried, cleared when the dialog's capture goes away.
  const [screenshotNote, setScreenshotNote] = useState('');
  useEffect(() => { if (!screenshotDataUrl) setScreenshotNote(''); }, [screenshotDataUrl]);
  const [screenshotMessage, setScreenshotMessage] = useState<{ kind: 'error' | 'info'; text: string; reconnect?: boolean } | null>(null);

  /** Capture the current frame into state and open the player picker */
  const handleScreenshotSave = useCallback(async () => {
    if (screenshotSaving) return;
    setScreenshotSaving(true);
    try {
      // Only film B on the screen: the picture is B's (it used to be an empty one).
      const useB = !(videoRef.current && videoRef.current.videoWidth > 0) && (videoRefB.current?.videoWidth ?? 0) > 0;
      const video = useB ? videoRefB.current : videoRef.current;
      const canvasHandle = useB ? canvasRefB.current : canvasRef.current;
      const overlayCanvas = canvasHandle?.getCanvas();
      if (!video || !(video.videoWidth > 0)) { setProcessingStatus('Load a video first'); return; }
      let dataUrl: string;
      if (overlayCanvas) {
        dataUrl = captureFrame(video, overlayCanvas, canvasHandle?.getVideoBounds?.());
      } else {
        const tmp = document.createElement('canvas');
        tmp.width = video.videoWidth || 640;
        tmp.height = video.videoHeight || 360;
        tmp.getContext('2d')?.drawImage(video, 0, 0);
        dataUrl = tmp.toDataURL('image/png');
      }
      setScreenshotDataUrl(dataUrl);
      // A fresh capture must not inherit the previous save's doc link.
      setScreenshotDocUrl(null);
      setScreenshotSavedTo(null);
      setScreenshotMessage(null);
      // Fetch player list for picker
      try {
        const res = await fetch('/api/players');
        if (res.ok) {
          const body = await res.json() as { players?: Array<{ id: string; display_name: string }> };
          setScreenshotPlayerList(body.players ?? []);
        }
      } catch { /* offline — picker still shows download option */ }
      setScreenshotPickerOpen(true);
    } finally {
      setScreenshotSaving(false);
    }
  }, [screenshotSaving, videoRef, canvasRef]);

  const handleScreenshotDownload = useCallback((playerName?: string) => {
    if (!screenshotDataUrl) return;
    const prefix = playerName ? `${playerName.replace(/[^\w]+/g, '-')}-` : '';
    downloadDataURL(screenshotDataUrl, `${prefix}screenshot-${Date.now()}.png`);
    setScreenshotPickerOpen(false);
    setScreenshotDataUrl(null);
    setScreenshotDocUrl(null);
    setScreenshotSavedTo(null);
  }, [screenshotDataUrl]);

  /**
   * "Reconnect Google Drive": a fresh Google sign-in with the Drive scope, opened in a NEW tab so
   * this page (and the captured screenshot, which lives only in memory) is not reloaded.
   * Come back to this tab and press the player again.
   */
  const handleReconnectGoogleDrive = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setScreenshotMessage({ kind: 'error', text: 'Cannot reconnect here. Your screenshot is kept: use Download.' });
      return;
    }
    // Open the tab inside the tap (phones block a tab opened after an await), then point it at Google.
    const tab = window.open('', '_blank');
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback?redirect=${encodeURIComponent('/')}`,
        skipBrowserRedirect: true,
        scopes: GOOGLE_EXPORT_SCOPES,
        queryParams: { access_type: 'offline', prompt: 'consent' },
      },
    });
    if (error || !data?.url) {
      tab?.close();
      setScreenshotMessage({ kind: 'error', text: `Could not start the Google sign-in${error ? ` — ${error.message}` : ''}. Your screenshot is kept.` });
      return;
    }
    if (tab) tab.location.href = data.url;
    else window.location.href = data.url; // popup blocked: sign in here (the capture is lost on reload, as it was before)
    setScreenshotMessage({ kind: 'info', text: 'Finish connecting Google in the other tab, then come back here and press the player again. Your screenshot is kept.' });
  }, []);

  const handleScreenshotSaveToPlayer = useCallback(async (playerId: string, playerName: string) => {
    if (!screenshotDataUrl) return;
    if (!canUseFeature('saveToPlayer')) {
      setUpgradeFeature('saveToPlayer');
      if (REPORTS_IN_APP) setScreenshotMessage({ kind: 'error', text: 'Saving to a player needs an active plan — the image was not saved.' });
      return;
    }
    // One save at a time: a second tap while the first is still running would
    // upload the image and create the entry twice. A ref (not `screenshotSaving`):
    // "Create new player" sets that state and then calls this.
    if (screenshotSaveBusyRef.current) return;
    const supabase = createSupabaseBrowserClient();
    let userId: string | undefined;
    if (!REPORTS_IN_APP) {
      const userRes = await supabase?.auth.getUser();
      userId = userRes?.data?.user?.id;
      if (!supabase || !userId) {
        // Fallback to download if not authenticated
        handleScreenshotDownload(playerName);
        return;
      }
    } else if (!supabase) {
      // No Supabase client at all (not configured): nothing can be saved to a player.
      setScreenshotMessage({ kind: 'error', text: 'Saving to a player is not available here — the image was not saved. Use Download.' });
      return;
    }
    // In-app mode does NOT ask Supabase "who am I" over the network before saving. That
    // call could fail on a weak connection and used to end in a silent download with
    // nothing saved. The server routes check the sign-in themselves and answer with a
    // real error (401 Unauthorized), which is shown; the user id is only needed for
    // the backup upload and is resolved there.
    setScreenshotMessage(null);
    screenshotSaveBusyRef.current = true;
    setScreenshotSaving(true);
    try {
      // Bring-your-own-cloud: the screenshot lives in the coach's Google Drive,
      // on EVERY plan, and ONLY there: there is no Supabase fallback for new
      // screenshots. If Drive is not connected or the upload fails, nothing is
      // saved, `screenshotDataUrl` stays set (the capture is kept in memory) and
      // the coach can reconnect and press the player again. Screenshots saved
      // earlier into the public player-assets bucket are plain URLs in old
      // entries and still render; nothing in that bucket is touched.
      //
      // The save itself lives in lib/reports/saveScreenshot.ts (tested against a
      // mocked Drive/Supabase). With REPORTS_IN_APP the entry is all that is
      // written and the coach gets a link to the in-app report; with it off the
      // player's Google Doc is appended to, as before.
      const result = await saveScreenshotToPlayer(
        {
          playerId,
          playerName,
          dataUrl: screenshotDataUrl,
          googleExports: ENABLE_GOOGLE_EXPORTS,
          inApp: REPORTS_IN_APP,
          folderLabel: `Analysis ${localDateTimeForFolder()}`,
          timestampLabel: localDateTimeForFolder(),
          fileName: `${playerName.replace(/[^\w]+/g, '-')}-${Date.now()}.png`,
          ...(REPORTS_IN_APP ? { note: screenshotNote } : {}),
        },
        {
          fetchFn: (input, init) => fetch(input, init),
          onStage: setScreenshotStage,
        },
      );
      setProcessingStatus(result.message);
      if (!result.ok) {
        if (REPORTS_IN_APP) setScreenshotMessage({ kind: 'error', text: result.message, reconnect: result.reconnect });
        return;
      }
      if (result.linkUrl) {
        // Keep the panel open so the link is reachable; otherwise close as before.
        setScreenshotDocUrl(result.linkUrl);
        setScreenshotSavedTo(playerName);
      } else {
        setScreenshotPickerOpen(false);
        setScreenshotDataUrl(null);
      }
    } catch (e) {
      // A network error used to escape this handler unreported.
      const text = `Failed to save screenshot — ${e instanceof Error ? e.message : 'try again'}`;
      setProcessingStatus(text);
      if (REPORTS_IN_APP) setScreenshotMessage({ kind: 'error', text });
    } finally {
      screenshotSaveBusyRef.current = false;
      setScreenshotSaving(false);
    }
  }, [screenshotDataUrl, screenshotNote, handleScreenshotDownload, canUseFeature]);

  const handleScreenshotCreateAndSave = useCallback(async () => {
    if (!screenshotNewPlayerName?.trim() || !screenshotDataUrl) return;
    if (REPORTS_IN_APP) {
      // The new player's REAL id (checked by createPlayer) goes straight to the save; the
      // player is also put in the picker's list, so if the save fails the coach picks
      // that player and retries instead of creating a duplicate.
      if (screenshotSaveBusyRef.current) return;
      // Checked BEFORE creating, so a plan block does not leave a new empty player behind.
      if (!canUseFeature('saveToPlayer')) {
        setUpgradeFeature('saveToPlayer');
        setScreenshotMessage({ kind: 'error', text: 'Saving to a player needs an active plan — no player was created and the image was not saved.' });
        return;
      }
      setScreenshotSaving(true);
      setScreenshotMessage(null);
      try {
        const created = await createPlayer((input, init) => fetch(input, init), screenshotNewPlayerName);
        if (!created.ok) {
          setProcessingStatus(created.message);
          setScreenshotMessage({ kind: 'error', text: created.message });
          return;
        }
        setScreenshotPlayerList((list) => [...list.filter((p) => p.id !== created.player.id), created.player].sort((a, b) => a.display_name.localeCompare(b.display_name)));
        setScreenshotNewPlayerName(null);
        await handleScreenshotSaveToPlayer(created.player.id, created.player.display_name);
      } finally {
        setScreenshotSaving(false);
      }
      return;
    }
    setScreenshotSaving(true);
    try {
      const res = await fetch('/api/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: screenshotNewPlayerName.trim() }),
      });
      if (!res.ok) { setProcessingStatus('Failed to create player — check the name and try again'); return; }
      const { player } = await res.json() as { player: { id: string; display_name: string } };
      setScreenshotNewPlayerName(null);
      await handleScreenshotSaveToPlayer(player.id, player.display_name);
    } finally {
      setScreenshotSaving(false);
    }
  }, [screenshotNewPlayerName, screenshotDataUrl, handleScreenshotSaveToPlayer, canUseFeature]);

  /** Open report modal: requires at least one captured frame */
  // ── Container size measurement ────────────────────────────────────────────
  const updateSize = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    setCanvasSize({ width: el.clientWidth, height: el.clientHeight });
  }, []);

  const updateSizeB = useCallback(() => {
    const el = containerRefB.current;
    if (!el) return;
    setCanvasSizeB({ width: el.clientWidth, height: el.clientHeight });
  }, []);

  const attachPanelAContainer = useCallback((el: HTMLDivElement | null) => {
    (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    (captureShellRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    if (el) {
      setCanvasSize({ width: el.clientWidth, height: el.clientHeight });
    }
  }, []);

  const attachPanelBContainer = useCallback((el: HTMLDivElement | null) => {
    (containerRefB as React.MutableRefObject<HTMLDivElement | null>).current = el;
    (captureShellRefB as React.MutableRefObject<HTMLDivElement | null>).current = el;
  }, []);

  useEffect(() => {
    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [updateSize]);

  // The opened films are given back when the page is left by a link (a phone's smaller copy is held in memory, not on disk).
  useEffect(() => () => {
    for (const url of [lastBlobUrlARef.current, lastBlobUrlBRef.current]) if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  }, []);

  /** Stop the global pose worker when leaving the page so memory does not linger after tab close. */
  useEffect(() => {
    const onBeforeUnload = () => {
      terminateGlobalPoseWorker();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      terminateGlobalPoseWorker();
    };
  }, []);

  // No warmup — Canvas creates the bridge on-demand when skeleton toggles.
  // The bridge handles worker creation, timeout, and fallback internally.

  // Auto-show data column when skeleton is enabled
  // The column is also a switch of its own (Data Column row in the Metrics menu, and the × on the column):
  // whatever the skeleton did to open it, turning the skeleton OFF closes only a column the skeleton opened,
  // never one the coach opened on purpose, and the coach can always close it while the skeleton stays on.
  const columnOpenedBySkeletonRef = useRef(false);
  /** AI Analytics' "Include the data column" opened the column (so switching it off there closes it again). */
  const aaOpenedColumnRef = useRef(false);
  const aaSampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (skeletonEnabled) {
      setDataColumnActive((on) => { if (!on) columnOpenedBySkeletonRef.current = true; return true; });
    } else if (columnOpenedBySkeletonRef.current) {
      columnOpenedBySkeletonRef.current = false;
      setDataColumnActive(false);
    }
  }, [skeletonEnabled]);

  // Foot line is PINNED off on every skeleton-enable — see the state comment
  // above `skeletonShowFootLine` for why a stale "on" is unsafe. `skeletonOn`
  // starts false and this effect only re-fires when it actually TRANSITIONS to
  // true, so it fires once per activation (including re-activation after the
  // coach explicitly turns skeleton off) without touching a coach's in-session
  // foot-line choice while skeleton stays on — e.g. it will not undo the coach
  // turning foot lines ON a moment later. Deliberately the raw setter, not
  // `handleSkeletonShowFootLineChange`: this is a silent reset, not a coach
  // decision, so it must not fire the popup or clear the unsupported banner.
  useEffect(() => {
    if (skeletonOn) setSkeletonShowFootLine(false);
  }, [skeletonOn]);

  // Auto-save measurement column into the active snapshot.
  // Skips when the non-angle column is structurally unchanged so the live
  // skeleton-angle flushes (every 500ms) don't churn the snapshots array.
  useEffect(() => {
    // Gated: only the snapshot domain may write the snapshot store.
    if (analysisMode.kind !== 'snapshot') return;
    const ownerId = analysisMode.snapshotId;
    const nonAngle = persistableRows(measurementColumn);
    setSnapshots(prev => {
      const cur = prev.find(s => s.id === ownerId);
      if (!cur) return prev;
      const same = cur.column.length === nonAngle.length
        && cur.column.every((c, i) => c.id === nonAngle[i].id && c.value === nonAngle[i].value);
      if (same) return prev;
      // Re-derive aiDetection/jointAngles from the column so edits stay in sync.
      const aiDetection: Record<string, number> = {};
      const jointAngles: Record<string, number> = {};
      for (const it of nonAngle) {
        if (it.type === 'angle') jointAngles[it.label] = it.value;
        aiDetection[it.label] = it.value;
      }
      return prev.map(s => s.id === ownerId
        ? { ...s, column: nonAngle, aiDetection, jointAngles } : s);
    });
  }, [measurementColumn, analysisMode]);

  // Live skeleton angle updates → data column (throttled to avoid render storms)
  const liveAnglesRef = useRef<Array<{ label: string; deg: number | null }>>([]);
  const angleThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ALL_ANGLE_LABELS = SKELETON_ANGLE_LABELS;

  const flushAnglesToColumn = useCallback(() => {
    // Mode isolation: live skeleton-angle rows belong to LIVE mode only. In
    // snapshot/frame mode the column is owned by that mode — do not inject.
    if (analysisModeRef.current.kind !== 'live') return;
    const current = liveAnglesRef.current;
    const angleMap = new Map(current.map(a => [a.label, a.deg]));
    const angleItems = ALL_ANGLE_LABELS.map(label => ({
      id: `skel-${label}`,
      label,
      value: angleMap.get(label) ?? null, // unknown = null (shown as a dash), never 0°
      unit: '°',
      type: 'skeleton-angle',
    }));
    setMeasurementColumn(prev => {
      const nonAngle = prev.filter(m => m.type !== 'skeleton-angle');
      return [...nonAngle, ...angleItems];
    });
  }, []);

  const skeletonFirstDetectedRef = useRef(false);
  /**
   * Turning foot lines ON switches the live pose model, so show the disclosure
   * once (unless dismissed for good). Turning them OFF is free — no notice.
   */
  const handleSkeletonShowFootLineChange = useCallback((on: boolean) => {
    setSkeletonShowFootLine(on);
    if (!on) return;
    setFootLineUnsupported(null); // a fresh opt-in re-arms the capability check
    let dismissed = false;
    try { dismissed = localStorage.getItem(FOOT_LINE_NOTICE_KEY) === '1'; } catch { /* blocked */ }
    if (!dismissed) setFootLineNoticeOpen(true);
  }, []);

  /**
   * The toolbar's "Foot line" checkbox. With a baked AI Track it drives ONLY the draw-only AI Track flag, so it
   * can never change the live pose engine (no popup, no live-model switch). Without one it is the existing
   * live-model opt-in, unchanged.
   */
  const handleFootLineCheckbox = useCallback((on: boolean) => {
    if (precisionTrackState === 'ready') {
      setAiTrackFootLines(on);
      if (!on && skeletonShowFootLine) handleSkeletonShowFootLineChange(false); // turning off is free and never switches an engine on
      return;
    }
    handleSkeletonShowFootLineChange(on);
  }, [precisionTrackState, skeletonShowFootLine, handleSkeletonShowFootLineChange]);

  /** Canvas reverted live MediaPipe → MoveNet because this device can't sustain it. */
  const handleFootLineLiveUnsupported = useCallback((reason: string) => {
    setFootLineUnsupported(reason);
  }, []);

  const handleSkeletonAnglesUpdate = useCallback((angles: Array<{ label: string; deg: number | null }>) => {
    liveAnglesRef.current = angles;
    if (!skeletonFirstDetectedRef.current && hasAnyAngle(angles)) {
      skeletonFirstDetectedRef.current = true;
      setTimeout(() => setSkeletonConfirmOpen(true), 1500);
    }
    if (!angleThrottleRef.current) {
      angleThrottleRef.current = setTimeout(() => {
        angleThrottleRef.current = null;
        flushAnglesToColumn();
      }, 500);
    }
  }, [flushAnglesToColumn]);

  // Initialize all 4 angles when skeleton enables
  useEffect(() => {
    if (skeletonEnabled && dataColumnActive) {
      flushAnglesToColumn();
    }
  }, [skeletonEnabled, dataColumnActive, flushAnglesToColumn]);

  useEffect(() => {
    if (activeTool === 'objectMultiplier') {
      canvasRef.current?.startObjMultiplierRegionSelect?.();
    }
  }, [activeTool]);

  useEffect(() => {
    // Width-only detection misclassified landscape phones (wider than 768px) as
    // desktop, so they missed mobile chrome, precision draw, the mobile timeline
    // and webcam insets. Also treat coarse-pointer (touch) devices up to 1024px
    // as mobile so landscape phones get the touch layout.
    const mq = window.matchMedia(
      '(max-width: 768px), ((hover: none) and (pointer: coarse) and (max-width: 1024px))',
    );
    const onChange = () => setRealIsMobileMQ(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  /** Icon-only tool rail below 768px (narrow width); desktop keeps labels */
  const [toolbarIconOnlyLayout, setToolbarIconOnlyLayout] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const fn = () => setToolbarIconOnlyLayout(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  /** Mobile + tablet: in-flow tool rail (precision toggle lives here). */
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1024px)');
    const fn = () => setShowMobileToolStrip(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

  const TOOLBAR_EXPANDED_W = 240;
  const TOOLBAR_COLLAPSED_W = 60;
  const TOOLBAR_MOBILE_W = 60;
  const TOOLBAR_COMPACT_EXPANDED_W = 196;
  useEffect(() => {
    try {
      if (localStorage.getItem('anglemotion-toolbar-collapsed') === '1') {
        setToolbarCollapsed(true);
      }
    } catch {
      /* noop */
    }
  }, []);

  const toggleToolbarCollapsed = useCallback(() => {
    setToolbarCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem('anglemotion-toolbar-collapsed', next ? '1' : '0');
      } catch {
        /* noop */
      }
      return next;
    });
  }, []);

  // NOTE: ?forceMobile=1 now flows through the GLOBAL isMobile override (declared
  // with the isMobile state above), so compactToolbarRail is already true when
  // forced — no separate toolbar-scoped derivation needed here.

  const toolbarWidthPx = useMemo(() => {
    // Phone: the rail keeps its 60 px place in the layout; expanded, the labelled
    // toolbar OVERLAYS the video (see renderToolbarRail) instead of pushing it,
    // which halved the video and cut the play controls off on a portrait phone.
    if (compactToolbarRail) return TOOLBAR_MOBILE_W;
    if (toolbarCollapsed) return TOOLBAR_COLLAPSED_W;
    return TOOLBAR_EXPANDED_W;
  }, [compactToolbarRail, toolbarCollapsed, toolbarLabelsExpanded]);

  // Phone, labels expanded: how far above the rail's bottom the overlay must stop so it
  // does not cover the timeline and play controls (lib/timelineView.ts overlayBottomInset).
  const [toolbarOverlayBottom, setToolbarOverlayBottom] = useState(0);
  useEffect(() => {
    if (!(compactToolbarRail && toolbarLabelsExpanded)) { setToolbarOverlayBottom(0); return; }
    const measure = () => {
      const aside = tempDebugAsideElRef.current;
      const tl = document.querySelector('[data-tour-id="tour-timeline"]');
      if (!aside) return;
      const a = aside.getBoundingClientRect();
      const t = tl ? tl.getBoundingClientRect() : null;
      setToolbarOverlayBottom(overlayBottomInset(
        { left: a.left, bottom: a.bottom },
        TOOLBAR_COMPACT_EXPANDED_W,
        t ? { left: t.left, right: t.right, top: t.top } : null,
      ));
    };
    measure();
    const id = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(id); window.removeEventListener('resize', measure); };
  }, [compactToolbarRail, toolbarLabelsExpanded]);

  // ─── TEMP-DEBUG (mobile toolbar-expand) — remove after phone verification ───
  // Phone has no console, so surface live values on-screen (gated by ?debug=1).
  // The measured width uses a ResizeObserver so it captures the settled value
  // AFTER the 200ms width transition, not just the commit-time geometry.
  const [tempDebugOn, setTempDebugOn] = useState(false);
  const tempDebugAsideElRef = useRef<HTMLElement | null>(null); // attached DIRECTLY via ref= on the <aside>
  const tempDebugLastLogRef = useRef<string>('');
  // STICKY flag resolution. The OAuth login round-trip strips the query string:
  // /analysis?debug=1 → (unauth) /login?debug=1&redirect=%2Fanalysis → callback
  // redirects to the bare `redirect` value `/analysis` (no debug). So reading
  // only window.location.search misses the flag after a login. Fix: persist to
  // sessionStorage the moment ?debug=1 / ?forceMobile=1 is seen on ANY page
  // (LoginClient does the same, so the flag survives the round-trip), and read
  // URL-or-stored here. ?debug=0 / ?forceMobile=0 explicitly clears.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const resolveFlag = (param: string, ssKey: string): boolean => {
        const v = sp.get(param);
        if (v === '1') { window.sessionStorage.setItem(ssKey, '1'); return true; }
        if (v === '0') { window.sessionStorage.removeItem(ssKey); return false; }
        return window.sessionStorage.getItem(ssKey) === '1';
      };
      const dbg = resolveFlag('debug', 'am-temp-debug');
      const fm = resolveFlag('forceMobile', 'am-temp-forcemobile');
      setTempDebugOn(dbg);
      setTempForceMobile(fm);
      // Client-side confirmation line (phone/user can read it in their console).
      // eslint-disable-next-line no-console
      console.log(`[TEMP-DEBUG-OVERLAY] Home mounted | search='${window.location.search}' | debugOn=${dbg} | forceMobile=${fm}`);
    } catch { /* noop */ }
  }, []);
  // ─── END TEMP-DEBUG ─────────────────────────────────────────────────────────

  // ─── TEMP-DEBUG-GLOBAL — remove after toolbar verification ──────────────────
  // SYNCHRONOUS render-body assignment (the mechanism that reliably worked
  // before) — NOT a useEffect, since the effect version silently never ran
  // (Fast-Refresh hook staleness on this hot file). Reads tempDebugAsideElRef,
  // which is attached DIRECTLY via ref= on the <aside> (single ref, no callback,
  // no ResizeObserver). The ref is populated from the PREVIOUS commit, so the
  // width is at most one render stale — fine for a settled value.
  //   toolbarWidthPx    — memo output (what we WANT the width to be)
  //   asideInlineWidth  — what React actually wrote to el.style.width
  //   asideOffsetWidth  — the element's REAL rendered box width (integer)
  //   asideRectWidth    — real box width, fractional
  //   asideTag          — confirms the read node really is the <aside>
  // Read from any console at any time: window.__TEMP_DEBUG__
  //   inline=60px  but offset=240  → layout clamp (real bug; likely flex min-width:auto → add minWidth:0)
  //   inline=240px                 → width binding wrong (not toolbarWidthPx)
  //   inline=60px & offset=60      → width IS correct; the old 240 reading was a stuck-observer artifact
  if (typeof window !== 'undefined') {
    const el = tempDebugAsideElRef.current;
    const rect = el ? el.getBoundingClientRect() : null;
    const payload = {
      isMobile,
      compactRail: compactToolbarRail,
      labelsExpanded: toolbarLabelsExpanded,
      forceMobile: tempForceMobile,
      toolbarWidthPx,
      asideInlineWidth: el ? el.style.width : '(no el yet)',
      asideOffsetWidth: el ? el.offsetWidth : null,
      asideRectWidth: rect ? Math.round(rect.width * 10) / 10 : null,
      asideTag: el ? `${el.tagName}.${el.className}` : '(no el yet)',
      ts: Date.now(),
    };
    (window as unknown as { __TEMP_DEBUG__?: unknown }).__TEMP_DEBUG__ = payload;
    // De-duped console line (only when a meaningful value changes) so it proves
    // the render-body code runs without flooding the console every render.
    const sig = `${payload.toolbarWidthPx}|${payload.asideInlineWidth}|${payload.asideOffsetWidth}|${payload.asideTag}`;
    if (sig !== tempDebugLastLogRef.current) {
      tempDebugLastLogRef.current = sig;
      // eslint-disable-next-line no-console
      console.log('[TEMP-DEBUG-GLOBAL]', sig, JSON.stringify(payload));
    }
  }
  // ─── END TEMP-DEBUG-GLOBAL ────────────────────────────────────────────────────

  const showToolbarRail = isMobile ? showMobileToolStrip : true;

  const [precisionDrawEnabled, setPrecisionDrawEnabled] = useState(false);
  /** How many measurement lines the ruler holds: while there are any it stays mounted (display only) after it is closed. */
  const [rulerLineCount, setRulerLineCount] = useState(0);
  const rulerGetView = useCallback(() => canvasRef.current?.getView?.() ?? null, []);
  const [precisionInstructionsOpen, setPrecisionInstructionsOpen] = useState(false);

  /**
   * IS PRECISION OFFERABLE ON THIS DEVICE?
   *
   * `isMobile` alone is NOT the answer, and shipping it as if it were put a
   * Precision button on desktop — where it is not merely unwanted but INERT.
   * Every precision entry point arms only on `pointerType === 'touch'`: the
   * anchor acquisition, the 2-second hold, and the second-finger commit. A
   * mouse user could switch the mode on and nothing would ever happen.
   *
   * REAL TOUCH HARDWARE, not just a narrow window: the isMobile media query
   * also matches a half-snapped laptop window (<=768px), so it is paired with
   * the same `(hover: none) and (pointer: coarse)` probe the orientation switch
   * below uses. Live-subscribed rather than read once — attaching a trackpad to
   * a tablet changes the answer. Same rule as the Motion Layer editor
   * (components/stroMotion/FrameMaskEditor.tsx), which already gated this way.
   *
   * Resolved in an effect so the server render and the first client render
   * agree: it starts false and the button appears only once touch is confirmed.
   */
  const [coarsePointer, setCoarsePointer] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: none) and (pointer: coarse)');
    const apply = () => setCoarsePointer(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const standaloneApp = useStandaloneDisplay();
  const precisionAvailable = isMobile && coarsePointer;

  // Never leave the mode latched on a device that can no longer drive it
  // (window widened, trackpad attached).
  useEffect(() => {
    if (!precisionAvailable && precisionDrawEnabled) setPrecisionDrawEnabled(false);
  }, [precisionAvailable, precisionDrawEnabled]);

  /** The always-available Precision button (under the Hand button): turns precision on or off without changing the tool. */
  const handlePrecisionButton = useCallback(() => {
    setPrecisionDrawEnabled((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined' && !hasSeenPrecisionInstructions()) queueMicrotask(() => setPrecisionInstructionsOpen(true));
      return next;
    });
  }, []);
  const handlePrecisionDrawToggle = useCallback(() => {
    setPrecisionDrawEnabled((prev) => {
      const next = !prev;
      if (next) {
        const nonDraw =
          activeTool === 'zoom' ||
          activeTool === 'skeleton' ||
          activeTool === 'select' ||
          activeTool === 'ballShadow' ||
          activeTool === 'objectMultiplier';
        if (nonDraw) setActiveTool('pen');
        if (typeof window !== 'undefined' && !hasSeenPrecisionInstructions()) {
          queueMicrotask(() => setPrecisionInstructionsOpen(true));
        }
      }
      return next;
    });
  }, [activeTool]);

  /**
   * Hold-to-activate: the 2s still-hold on the canvas reaches the same state the
   * toolbar's Precision button sets. Idempotent — if precision is somehow already
   * on, this is a no-op — and it deliberately does NOT switch the active tool the
   * way handlePrecisionDrawToggle does, because a drawing tool being active is
   * the precondition for the hold in the first place.
   */
  const handlePrecisionHoldActivate = useCallback(() => {
    setPrecisionDrawEnabled((prev) => {
      if (prev) return prev;
      if (typeof window !== 'undefined' && !hasSeenPrecisionInstructions()) {
        queueMicrotask(() => setPrecisionInstructionsOpen(true));
      }
      return true;
    });
  }, []);

  /** One-finger double-tap while precision drawing is on: back to normal drawing. */
  const handlePrecisionDeactivate = useCallback(() => setPrecisionDrawEnabled(false), []);

  const dismissPrecisionInstructions = useCallback(() => {
    markPrecisionInstructionsSeen();
    setPrecisionInstructionsOpen(false);
  }, []);

  const showPrecisionInstructionsAgain = useCallback(() => {
    setPrecisionInstructionsOpen(true);
  }, []);

  // TOUCH devices only: auto-switch layout with device orientation
  // (portrait = reels, landscape = youtube). Guarded on real touch hardware —
  // isMobile alone also matches a NARROW DESKTOP WINDOW (≤768px), which made a
  // half-snapped laptop window open in 9:16. Desktop always starts 16:9 (spec).
  useEffect(() => {
    if (!isMobile) return;
    if (typeof window === 'undefined') return;
    const isTouchDevice = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (!isTouchDevice) return;
    const mq = window.matchMedia('(orientation: portrait)');
    const apply = () => setLayoutMode(mq.matches ? 'reels' : 'youtube');
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [isMobile]);

  useEffect(() => {
    updateSizeB();
    const ro = new ResizeObserver(updateSizeB);
    if (containerRefB.current) ro.observe(containerRefB.current);
    return () => ro.disconnect();
  }, [updateSizeB, videoSrcB]);

  // ── Keyboard shortcuts (undo / redo) ──────────────────────────────────────
  useEffect(() => {
    const undoActiveCanvas = () => {
      if (markupTarget === 'both') {
        canvasRef.current?.undo();
        canvasRefB.current?.undo();
      } else if (markupTarget === 'B') {
        canvasRefB.current?.undo();
      } else {
        canvasRef.current?.undo();
      }
    };
    const redoActiveCanvas = () => {
      if (markupTarget === 'both') {
        canvasRef.current?.redo();
        canvasRefB.current?.redo();
      } else if (markupTarget === 'B') {
        canvasRefB.current?.redo();
      } else {
        canvasRef.current?.redo();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      // In a text box these keys belong to the text.
      const at = e.target as HTMLElement | null;
      if (at && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
      const key = e.key.toLowerCase(); // with Shift it is 'Z'
      if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoActiveCanvas();
      } else if ((e.ctrlKey || e.metaKey) && (key === 'y' || (e.shiftKey && key === 'z'))) {
        e.preventDefault();
        redoActiveCanvas();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [markupTarget]);

  // ── Safari autoplay: dismiss "Tap to Play" overlay once video actually plays ──
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onPlay = () => setShowTapToPlay(false);
    video.addEventListener('play', onPlay);
    return () => video.removeEventListener('play', onPlay);
  // videoRef is stable (never reassigned), but listing it satisfies the linter
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoRef]);

  // BUG 5: returning to playback exits SNAPSHOT mode → LIVE so the live skeleton
  // loop resumes (spec §9). Guarded so the slow-mo replay — which plays the video
  // while cycling snapshots — is not interrupted. LIVE starts with a clean overlay
  // (snapshot drawings/column belong to the snapshot, saved by release).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onPlayReturnLive = () => {
      if (biomechSelectedPhaseId && !replayActive && !generateRecording) {
        releaseSnapshotOwnership();
        setMeasurementColumn([]);
        setShowMeasurementOverlays(false);
        canvasRef.current?.importStrokes?.('[]');
        canvasRef.current?.setOverlayAdjustments?.({});
      }
    };
    video.addEventListener('play', onPlayReturnLive);
    return () => video.removeEventListener('play', onPlayReturnLive);
  }, [biomechSelectedPhaseId, replayActive, generateRecording, releaseSnapshotOwnership]);

  useEffect(() => {
    if (!youtubeVideoIdA && !youtubeVideoIdB) return;
    const t = window.setInterval(() => {
      const a = ytPlayerARef.current?.getPlayerState?.();
      const b = ytPlayerBRef.current?.getPlayerState?.();
      if (a === 1 || b === 1) setShowTapToPlay(false);
    }, 400);
    return () => window.clearInterval(t);
  }, [youtubeVideoIdA, youtubeVideoIdB]);

  /** Called by PlaybackControls when play() is rejected (e.g. Safari NotAllowedError) */
  const handlePlayBlocked = useCallback(() => {
    setShowTapToPlay(true);
  }, []);

  const attemptHtml5Play = useCallback(async (target: 'A' | 'B' = 'A') => {
    const v = target === 'A' ? videoRef.current : videoRefB.current;
    const canvas = target === 'A' ? canvasRef.current : canvasRefB.current;
    if (!v?.currentSrc) return false;
    try {
      if (v.readyState < 2) {
        await new Promise<void>((resolve, reject) => {
          const onReady = () => {
            cleanup();
            resolve();
          };
          const onError = () => {
            cleanup();
            reject(new Error('Video failed to load'));
          };
          const cleanup = () => {
            v.removeEventListener('loadeddata', onReady);
            v.removeEventListener('error', onError);
          };
          v.addEventListener('loadeddata', onReady, { once: true });
          v.addEventListener('error', onError, { once: true });
          window.setTimeout(() => {
            cleanup();
            resolve();
          }, 4000);
        });
      }
      try {
        if (v.readyState >= 2 && v.currentTime === 0) v.currentTime = 0.001;
        // Same rule as the timeline's Play: after the end, start from the start.
        else if (shouldRestartFromStart({ ended: v.ended, currentTime: v.currentTime, duration: v.duration })) v.currentTime = 0;
      } catch { /* noop */ }
      // Same sound behavior as the timeline's play button: the coach's state, applied in this tap.
      if (target === 'A') {
        if (!(await playWithSound(v, routeFor(v)))) throw new Error('play() was refused');
      } else {
        v.muted = true;
        await v.play();
      }
      if (v.paused) throw new Error('Video remained paused after play()');
      setShowTapToPlay(false);
      await canvas?.waitForRender?.();
      return true;
    } catch (err: unknown) {
      console.warn('[AngleMotion] HTML5 play failed:', err);
      setShowTapToPlay(true);
      return false;
    }
  }, []);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => setControlsVisible(false), 3000);
  }, []);

  useEffect(() => {
    showControls();
    return () => { if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current); };
  }, [showControls]);

  const TOOLBAR_PLAYBACK_GAP_PX = 16;

  useLayoutEffect(() => {
    const el = playbackDockEl;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const h = el.offsetHeight;
      setToolbarBottomReservePx(Math.max(120, h + TOOLBAR_PLAYBACK_GAP_PX));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [playbackDockEl]);

  // Expose the playback-dock clearance as a CSS custom property so that the
  // global InstallPrompt banner (rendered in app/layout.tsx) can position
  // itself above the controls without any prop drilling or context.
  // The measured value already includes env(safe-area-inset-bottom) because
  // the dock's padding-bottom on mobile contains that env() value.
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--anglemotion-banner-bottom',
      `calc(${toolbarBottomReservePx}px + var(--anglemotion-install-banner-height, 0px))`,
    );
    return () => {
      document.documentElement.style.removeProperty('--anglemotion-banner-bottom');
    };
  }, [toolbarBottomReservePx]);

  const cleanupVideoEl = useCallback((v: HTMLVideoElement | null) => {
    if (!v) return;
    try { v.pause(); } catch {}
    try { v.removeAttribute('src'); } catch {}
    try { (v as any).srcObject = null; } catch {}
    try { v.load(); } catch {}
  }, []);

  /** A phone makes a big film smaller before it opens it: how far, and the way to stop it. */
  const [shrinkState, setShrinkState] = useState<{ pct: number; label: string } | null>(null);
  const shrinkHandleRef = useRef<ShrinkHandle>({ cancel: () => {} });
  /** The newest pick of each slot. An older film still being made smaller is stopped and never replaces a newer one (KNOWN_ISSUES 183). */
  const pickRef = useRef({ A: 0, B: 0 });
  const shrinkingSlotRef = useRef<'A' | 'B' | null>(null);
  const dropPendingFilm = useCallback((slot: 'A' | 'B') => {
    pickRef.current[slot] += 1;
    if (shrinkingSlotRef.current !== slot) return;
    shrinkingSlotRef.current = null;
    shrinkHandleRef.current.cancel();
    setShrinkState(null);
  }, []);
  useEffect(() => () => { dropPendingFilm('A'); dropPendingFilm('B'); }, [dropPendingFilm]);

  const revokeBlobUrl = useCallback((url: string | null) => {
    if (!url) return;
    if (!url.startsWith('blob:')) return;
    try { URL.revokeObjectURL(url); } catch {}
  }, []);

  const resetSession = useCallback(() => {
    // TEMP-DEBUG-RESETTRACE — every resetSession, with its call site. Any entry
    // here that is NOT a coach action (Clean Session) or a fresh page load is a
    // mid-session wipe. Remove with the grep tag once verified on real data.
    console.warn('[RESETTRACE] resetSession() called');
    console.trace('[RESETTRACE] resetSession call site');
    // Signal any in-flight embed capture to abort cleanly. Even if the flow is
    // mid-countdown, mid-await, or mid-recording loop, the cancel check at each
    // await point will catch this and run the cleaner before exiting.
    embedCaptureCancelRef.current = true;
    embedShareInFlightRef.current = false;
    setCaptureBusy(false);
    ytPlayerARef.current = null;
    ytPlayerBRef.current = null;
    dropPendingFilm('A');
    dropPendingFilm('B');
    revokeBlobUrl(lastBlobUrlARef.current);
    revokeBlobUrl(lastBlobUrlBRef.current);
    lastBlobUrlARef.current = null;
    lastBlobUrlBRef.current = null;
    setVideoSrc(null);
    setVideoSrcB(null);
    setYoutubeVideoIdA(null);
    setYoutubeVideoIdB(null);
    setGenericEmbedSrcA(null);
    setGenericEmbedSrcB(null);
    setEmbedCaptureRecording(false);
    setCaptureActuallyRecording(false);
    setEmbedCapturePanelId(null);
    setCapturePrepPanel(null);
    setEmbedCaptureAwaitingShare(null);
    setEmbedYtKilledA(false);
    setEmbedYtKilledB(false);
    embedCaptureShareBundleRef.current = null;
    setCaptureCoachBanner(false);
    setEmbedCaptureConsecutiveFailures(0);
    setCaptureFallbackStreamUrl(null);
    setCaptureProgress01(0);
    setShowCaptureSaveToast(false);
    setCapturePostPhase('hidden');
    // Hub screen-record flow reset
    setHubCaptureLoading(false);
    setHubCaptureTarget(null);
    stopAllTracks(hubAltStreamRef.current);
    hubAltStreamRef.current = null;
    setCaptureYoutubeBusy(false);
    setUrlLoadPhase(null);
    setUrlLoadError(null);
    setCaptureSaveModalOpen(false);
    urlLoadAbortRef.current?.abort();
    urlLoadAbortRef.current = null;
    // Clear any lingering capture UI so a "clean session" never leaves the
    // countdown, step status, or download prompt behind. (Screen recording is
    // global now — if one is running, the floating widget keeps showing it.)
    setCaptureCountdown(null);
    setCaptureStepStatus(null);
    setScreenRecordDownloadPending(false);
    setRecordingSession(null);
    sessionCaptureBlobRef.current = null;
    sessionMp4BlobRef.current = null;
    captureMp4ConversionGenRef.current += 1;
    setCaptureDownloadStatus('idle');
    setShowTapToPlay(false);
    setVideoLoadErrorA(null);
    setProcessingStatus(null);
    setVideoBLoaded(false);
    // A cleared session must not carry Metrics' column into the next one. The
    // rest of the Metrics state (snapshots, measurements) is deliberately left
    // to resetMetrics — this clears only the display latch, which is the part
    // that leaked across the clear.
    setDataColumnActive(false);
    resetStroMotion();
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    setWebcamActive(false);
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setMicActive(false);
    setUrlInput('');
    setPlaybackTarget('A');
    setWebcamCutout(false);
    setCaptureError(null);
    cleanupVideoEl(videoRef.current);
    cleanupVideoEl(videoRefB.current);
    canvasRef.current?.clearAll();
    canvasRefB.current?.clearAll();
  }, [cleanupVideoEl, dropPendingFilm, resetStroMotion, revokeBlobUrl]);

  /**
   * Full page reload should not inherit URL field or stale session state.
   *
   * RUN-ONCE, AND IT MUST STAY THAT WAY. This effect calls resetSession(), which
   * calls cleanupVideoEl() — removeAttribute('src') + load() — destroying the
   * coach's loaded video. It is only ever correct to do that at mount, before a
   * video exists.
   *
   * The trap it fell into: the reload verdict is IMMUTABLE (the
   * PerformanceNavigationTiming entry is fixed for the page's lifetime, so
   * `nav.type === 'reload'` stays true forever), while the dep `resetSession` is
   * a useCallback whose identity churns — resetSession depends on
   * resetStroMotion (page.tsx:2982), which depends on StroMotion state
   * (page.tsx:1387). So any StroMotion-state change re-ran this effect, found
   * the reload verdict still true, and wiped the video out from under the coach
   * mid-session: the "video disappears / no frame buttons" bug.
   *
   * WHY A useRef WAS NOT ENOUGH. A ref survives re-renders but NOT a remount, and
   * `reloadResetDoneRef` therefore re-armed itself on every React Fast Refresh
   * remount of this component — while `nav.type === 'reload'` stayed true — so in
   * dev, editing this file re-fired the whole session reset mid-session and wiped
   * the coach's video, draft and frame buttons. That is the same "video
   * disappears / no frame buttons" symptom the ref was added to fix, just reached
   * by a different door.
   *
   * The latch is now scoped to the PAGE LOAD rather than to the component:
   *   - `performance.timeOrigin` is fixed for the document's lifetime and changes
   *     on every real navigation/reload, so it is exactly the identity we want.
   *   - sessionStorage carries it across remounts AND across the module
   *     re-execution that Fast Refresh performs when this very file is edited (a
   *     module-level `let` alone would be reset by that re-execution).
   *   - the module-level flag is the fallback for when storage is unavailable
   *     (private mode, blocked cookies) and short-circuits the common path.
   *
   * Plus a hard guard on the ACTION rather than only on the trigger: this reset
   * destroys a loaded video, which is only ever correct before one exists. If a
   * video is already loaded, the reset is wrong no matter what fired it, so it is
   * declined outright. Trigger-scoping and action-guarding close the class from
   * both ends. Do not replace either with a narrower dep array.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (reloadResetDone()) return;

    // TEMP-DEBUG-RESETTRACE — confirms WHERE a mid-session reset comes from.
    // Fires only on the path that would actually reset, so a quiet console means
    // the latch held. Remove with the grep tag once verified on real data.
    const loadedSrc = videoRef.current?.currentSrc || videoRef.current?.getAttribute('src') || null;
    console.log('[RESETTRACE] reload-reset effect evaluating; videoLoaded=', !!loadedSrc);

    // A loaded video means this is not a fresh page load, whatever the navigation
    // entry says — decline rather than destroy the coach's session.
    if (loadedSrc) {
      console.warn('[RESETTRACE] reload-reset DECLINED — a video is already loaded (mid-session).');
      console.trace('[RESETTRACE] declined reload-reset call site');
      return;
    }

    const runReset = () => {
      console.warn('[RESETTRACE] reload-reset FIRING resetSession()');
      console.trace('[RESETTRACE] reload-reset call site');
      setUrlInput('');
      resetSession();
    };

    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (nav?.type === 'reload') runReset();
    } catch {
      const legacy = performance as Performance & { navigation?: { type?: number } };
      if (legacy.navigation?.type === 1) runReset();
    }
  }, [resetSession, videoRef]);

  // ── Video upload ──────────────────────────────────────────────────────────
  // Phone memory budget: if the last Auto-detect on this phone never finished (the marker
  // set before its heavy phase is still there), say why the page restarted. One line,
  // shown once, never blocks anything (lib/stroMotionDraft/phoneBudget.ts).
  useEffect(() => {
    if (!consumeAutoDetectKilled()) return;
    // The phone's memory stopped the last run: from now on this phone works one size smaller (phoneShrink/tier.ts).
    try {
      const cur = parseTier(window.localStorage.getItem(SHRINK_TIER_KEY)) ?? DEFAULT_PHONE_TIER;
      window.localStorage.setItem(SHRINK_TIER_KEY, String(lowerTier(cur)));
    } catch { /* storage blocked */ }
    // Racket detection (about +1 GB) is the usual reason the phone ends the page: switch it off so the next run is not doomed too.
    let racketWasOn = false;
    try { racketWasOn = window.localStorage.getItem('autoRacket') === '1'; } catch { /* storage blocked */ }
    if (racketWasOn) { setAutoRacketPreference(false); setStroRacketDetect(false); }
    const id = window.setTimeout(() => setProcessingStatus(killedNotice(racketWasOn)), 1500);
    return () => window.clearTimeout(id);
  }, []);

  // PHONE ONLY (docs/PHONE_REFRESH_AFTER_AUTODETECT.md): the phone check, resolved after
  // mount so the first render matches the server's; and the restart breadcrumb, which
  // says on the next load why the page restarted. Neither runs off a phone.
  const [phoneGate, setPhoneGate] = useState(false);
  const [restartNotice, setRestartNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!isPhoneBudgetActive()) return;
    setPhoneGate(true);
    let storage: Storage | null = null;
    try { storage = window.sessionStorage; } catch { /* blocked */ }
    const trail = installRestartBreadcrumb({ win: window, doc: document, storage, navType: currentNavType() });
    if (trail.verdict) {
      setRestartNotice(trail.verdict.text);
      // Killed while adding an Object-select result to the mask: from now on this phone frees the model after every add (the old, safer behaviour).
      if (trail.verdict.reason === 'killed' && trail.verdict.text.includes(ADD_OBJECT_STAGE)) stopKeepingSamAfterAdd();
    }
    return trail.dispose;
  }, []);

  const resetToolAfterVideoLoad = useCallback(() => {
    setActiveTool('select');
    setDrawContextActive(false);
  }, []);

  const requestCanvasPaintAfterVideoLoad = useCallback((target: 'A' | 'B') => {
    const v = target === 'A' ? videoRef.current : videoRefB.current;
    const canvas = target === 'A' ? canvasRef.current : canvasRefB.current;
    if (!v || !canvas) return;
    const paint = () => { void canvas.waitForRender?.(); };
    if (v.readyState >= 2 && v.videoWidth > 0) {
      paint();
      return;
    }
    v.addEventListener('loadeddata', paint, { once: true });
    v.addEventListener('seeked', paint, { once: true });
    v.addEventListener('error', paint, { once: true });
  }, []);

  /** Counts the films put in slot A: a download that ends after another film was opened must not replace it. */
  const filmLoadsRef = useRef(0);
  const loadVideoFileIntoSlotNow = useCallback((
    file: File,
    target: 'A' | 'B',
  ) => {
    if (target === 'A') filmLoadsRef.current += 1;
    revokeBlobUrl(target === 'A' ? lastBlobUrlARef.current : lastBlobUrlBRef.current);
    const url = URL.createObjectURL(file);
    rememberLocalFile(url, file);
    if (target === 'A') {
      ownKeptWork(null); // another video on screen: the kept drawings are not this page's to overwrite
      lastBlobUrlARef.current = url;
      videoFileARef.current = file;
      setVideoLoadErrorA(null);
      setVideoSrc(url);
      setYoutubeVideoIdA(null);
      setGenericEmbedSrcA(null);
      setShowTapToPlay(false);
      setProcessingStatus(null);
      resetStroMotion();
      canvasRef.current?.clearAll();
      // The chosen part and the zoom belong to the film before: another one starts whole.
      setMetricsSectionStart(null);
      setMetricsSectionEnd(null);
      canvasRef.current?.resetZoomPan?.();
      resetToolAfterVideoLoad();
      // ── Media Layer: local-only in V1 (ADR-012) ──────────────────────────
      // The remote Supabase-upload path is DORMANT: playback runs on the local
      // blob, `remoteUrl` stays null, and durability comes from the Drive/
      // YouTube export. Do not re-enable without revisiting ADR-012.
      const asset: MediaAsset = { ...makeMediaAsset(url, file.size), status: 'ready' };
      currentMediaIdRef.current = asset.id;
      setMediaAssetA(asset);
    } else {
      lastBlobUrlBRef.current = url;
      setVideoSrcB(url);
      setYoutubeVideoIdB(null);
      setGenericEmbedSrcB(null);
      setVideoBLoaded(false);
      canvasRefB.current?.clearAll();
      resetToolAfterVideoLoad();
    }
  }, [
    resetStroMotion,
    resetToolAfterVideoLoad,
    revokeBlobUrl,
  ]);

  // PHONE ONLY (lib/phoneShrink): a video bigger than this phone's tier is shrunk to that size
  // (1080p, or 720p / 540p on a phone that was stopped by its memory) before it opens. Off a phone
  // the file opens exactly as before, synchronously.
  // The file as the coach picked it, when the working copy is a smaller one (see loadVideoFileIntoSlot).
  const exportOriginalRef = useRef<{ forUrl: string; file: File; w: number; h: number } | null>(null);
  const [exportOriginal, setExportOriginal] = useState<{ url: string; w: number; h: number } | null>(null);
  useEffect(() => {
    const o = exportOriginalRef.current;
    if (!metricsExportOpen || !o || o.forUrl !== videoSrc || !(o.w > 0) || !(o.h > 0)) { setExportOriginal(null); return; }
    const url = URL.createObjectURL(o.file);
    setExportOriginal({ url, w: o.w, h: o.h });
    return () => { URL.revokeObjectURL(url); setExportOriginal(null); };
  }, [metricsExportOpen, videoSrc]);
  const loadVideoFileIntoSlot = useCallback((file: File, target: 'A' | 'B') => {
    if (target === 'A') filmLoadsRef.current += 1; // also while a phone is still shrinking it
    dropPendingFilm(target);
    const mine = pickRef.current[target];
    const replaced = () => mine !== pickRef.current[target];
    const forced = parseTier(new URLSearchParams(window.location.search).get('shrink'));
    const isPhone = isPhoneBudgetActive();
    if (!isPhone && !forced) { loadVideoFileIntoSlotNow(file, target); return; }
    void (async () => {
      let toLoad = file;
      let originalSize: { w: number; h: number } | null = null;
      try {
        let stored: ReturnType<typeof parseTier> = null;
        try {
          if (forced && isPhone) window.localStorage.setItem(SHRINK_TIER_KEY, String(forced));
          stored = parseTier(window.localStorage.getItem(SHRINK_TIER_KEY));
        } catch { /* storage blocked */ }
        const info = await probeVideo(file);
        if (info) originalSize = { w: info.w, h: info.h };
        const t = info ? shrinkTarget({ isPhone, stored, forced, nativeW: info.w, nativeH: info.h, durationSec: info.sec }) : null;
        const picked = target === 'A' ? await fingerprintBlob(file).catch(() => null) : null;
        const kept = picked ? await keptCopyOf(picked, async (fp) => !!(await loadLastAnalysis(fp))).catch(() => null) : null;
        if (replaced()) return;
        if (kept) toLoad = kept;
        else if (t) {
          const label = tierLabel(t.tier);
          setShrinkState({ pct: 0, label });
          shrinkHandleRef.current = { cancel: () => {} };
          shrinkingSlotRef.current = target;
          const small = await shrinkVideoFile(file, t, (f) => { if (!replaced()) setShrinkState({ pct: Math.round(f * 100), label }); }, shrinkHandleRef.current);
          if (small) toLoad = small;
        }
        if (picked && toLoad !== file) noteSource(toLoad, picked);
      } catch { /* open the original */ } finally {
        if (!replaced()) { setShrinkState(null); if (shrinkingSlotRef.current === target) shrinkingSlotRef.current = null; }
      }
      if (replaced()) return;
      loadVideoFileIntoSlotNow(toLoad, target);
      // The picked file is read from disk, so holding it costs almost no memory: Generate renders
      // 1080p from it when the working copy is smaller (a phone opens at 720p).
      if (target === 'A') exportOriginalRef.current = toLoad !== file && lastBlobUrlARef.current ? { forUrl: lastBlobUrlARef.current, file, w: originalSize?.w ?? 0, h: originalSize?.h ?? 0 } : null;
    })();
  }, [loadVideoFileIntoSlotNow, dropPendingFilm]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc) return;
    const html5Upload = !youtubeVideoIdA && !genericEmbedSrcA;

    const paintFirstFrame = () => {
      requestCanvasPaintAfterVideoLoad('A');
      try {
        if (video.readyState >= 2 && video.currentTime === 0) video.currentTime = 0.001;
      } catch { /* noop */ }
      void canvasRef.current?.waitForRender?.();
    };

    const onLoaded = () => {
      setVideoLoadErrorA(null);
      setShowTapToPlay(false);
      paintFirstFrame();
    };

    const onError = () => {
      // Safety net (KNOWN_ISSUES 055): an error after a first-frame strategy
      // touched a video that HAD loaded metadata is ignored, so the strategies
      // can never leave the coach worse off than main. Every other error is
      // shown exactly as on main.
      const message = filmErrorText(firstFrameState(video), video.error?.code === MediaError.MEDIA_ERR_DECODE);
      if (!message) {
        if (vdebug) firstFrameLog('A', `error ignored (after a first-frame strategy, metadata had loaded) | ${videoStateText(video)}`);
        return;
      }
      setVideoLoadErrorA(message);
      setShowTapToPlay(false);
    };

    // Sound without pictures: no error event ever comes, so it is asked for (a moment later too, then the size is certain).
    let soundOnlyTimer = 0;
    const checkPicture = () => {
      setVideoLoadErrorA(null);
      window.clearTimeout(soundOnlyTimer);
      if (html5Upload && soundOnly(video)) soundOnlyTimer = window.setTimeout(() => { if (soundOnly(video)) setVideoLoadErrorA(NO_PICTURE_TEXT); }, 400);
    };

    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('loadeddata', checkPicture); // every time: the film is loaded again after it got stuck
    video.addEventListener('error', onError);
    if (video.readyState >= 2) { onLoaded(); checkPicture(); }
    // iOS Safari never decodes a frame of a paused, never-played video by itself
    // (no `loadeddata`): layered first-frame strategies, lib/firstFrame.ts.
    const cancelFirstFrame = html5Upload ? ensureFirstFrame(video, {
      slot: 'A',
      tapTarget: () => video.parentElement,
      debug: vdebug,
      onFrame: () => { requestCanvasPaintAfterVideoLoad('A'); void canvasRef.current?.waitForRender?.(); },
      onTapNeeded: setFirstFrameTapNeededA,
    }) : null;

    return () => {
      cancelFirstFrame?.();
      window.clearTimeout(soundOnlyTimer);
      video.removeEventListener('loadeddata', checkPicture);
      video.removeEventListener('error', onError);
    };
  }, [requestCanvasPaintAfterVideoLoad, videoSrc, youtubeVideoIdA, genericEmbedSrcA, vdebug]);

  // ── Stuck video (lib/seekWait.ts, KNOWN_ISSUES 074) ─────────────────────────
  // Playing with the time not advancing, or a coach's seek that ends in the wrong place:
  // traced, then the same blob is loaded again (the refresh, without the refresh). Never
  // while recording or an analysis/replay owns the video; a healthy video never triggers it.
  const stuckRecoveryAllowedRef = useRef(false);
  stuckRecoveryAllowedRef.current = !isRecording && precisionTrackState !== 'running' && !stroMotionProcessing
    && !generateRecording && !replayActive && !metricsExportOpen;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc || youtubeVideoIdA || genericEmbedSrcA) return;
    const recoveries: number[] = [];
    let reloading = false;
    const STUCK_MESSAGE = 'The video is stuck and could not be reset. Load the clip again to continue.';
    const stop = watchStuckPlayback(video, {
      onStuck: (reason, resumeAt, detail) => {
        firstFrameLog('A', `stuck: ${reason} (${detail}) | ${videoStateText(video)} | ${videoDetailText(video)}`);
        if (reloading) return;
        const now = performance.now();
        const plan = recoveryPlan({ allowed: stuckRecoveryAllowedRef.current, recentRecoveries: recoveries, now });
        firstFrameLog('A', `stuck: ${plan === 'none' ? 'no reset (recording or analysis running)' : plan === 'message' ? 'too many resets: message shown' : `reset, back to ${resumeAt.toFixed(3)}`}`);
        if (plan === 'none') return;
        if (plan === 'message') { setProcessingStatus(STUCK_MESSAGE); return; }
        reloading = true;
        recoveries.push(now);
        void reloadSameSource(video, resumeAt).then((ok) => {
          reloading = false;
          firstFrameLog('A', `stuck: reset ${ok ? 'done' : 'failed'} | ${videoStateText(video)}`);
          if (!ok) { setProcessingStatus(STUCK_MESSAGE); return; }
          requestCanvasPaintAfterVideoLoad('A');
          void canvasRef.current?.waitForRender?.();
          setProcessingStatus('Video reset. Ready to play.');
        });
      },
    });
    return stop;
  }, [requestCanvasPaintAfterVideoLoad, videoSrc, youtubeVideoIdA, genericEmbedSrcA]);

  useEffect(() => {
    const video = videoRefB.current;
    if (!video || !videoSrcB) return;

    const onLoaded = () => {
      requestCanvasPaintAfterVideoLoad('B');
      try {
        if (video.readyState >= 2 && video.currentTime === 0) video.currentTime = 0.001;
      } catch { /* noop */ }
      void canvasRefB.current?.waitForRender?.();
    };
    const onError = () => {
      const message = filmErrorText(firstFrameState(video), video.error?.code === MediaError.MEDIA_ERR_DECODE);
      if (message) setProcessingStatus(`Video B: ${message}`);
    };
    video.addEventListener('error', onError);
    video.addEventListener('loadeddata', onLoaded, { once: true });
    if (video.readyState >= 2) onLoaded();
    // Same first-frame strategies as slot A (lib/firstFrame.ts).
    const cancelFirstFrame = ensureFirstFrame(video, {
      slot: 'B',
      tapTarget: () => canvasRefB.current?.getCanvas?.()?.parentElement ?? null,
      debug: vdebug,
      onFrame: () => { requestCanvasPaintAfterVideoLoad('B'); void canvasRefB.current?.waitForRender?.(); },
    });

    return () => {
      cancelFirstFrame();
      video.removeEventListener('error', onError);
      video.removeEventListener('loadeddata', onLoaded);
    };
  }, [requestCanvasPaintAfterVideoLoad, videoSrcB, vdebug]);

  const handleVideoUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadVideoFileIntoSlot(file, 'A');
    e.target.value = '';
  }, [loadVideoFileIntoSlot]);

  const triggerVideoUploadA = useCallback(() => {
    const input = fileInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, []);

  const triggerVideoUploadB = useCallback(() => {
    const input = fileInputRefB.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, []);

  const handleVideoUploadB = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadVideoFileIntoSlot(file, 'B');
    e.target.value = '';
  }, [loadVideoFileIntoSlot]);

  /**
   * Direct-file handler for the RecordingHub Publer drop zone.
   * Mirrors handleVideoUpload / handleVideoUploadB but accepts a File object
   * directly (no synthetic input event) so the drop zone in RecordingHub
   * can hand the file straight here without rewriting the existing upload path.
   */
  const handleVideoFile = useCallback((file: File, target: 'A' | 'B') => {
    loadVideoFileIntoSlot(file, target);
  }, [loadVideoFileIntoSlot]);

  /**
   * Strategy-board shortcut: loads the bundled court video into slot A through
   * the same File-based path as a real upload (handleVideoFile), so drawing,
   * ruler, angle, and text tools work identically — no separate image/canvas
   * pipeline. It's a short static/looped video, not a real recording; video-only
   * features (timeline scrub, Motion Layer) simply go unused on it.
   */
  const loadBundledCourt = useCallback(async () => {
    setCourtLoadError(null);
    const loads = filmLoadsRef.current;
    try {
      const res = await fetch('/court/tennis-court.mp4');
      if (!res.ok) throw new Error(`missing asset (${res.status})`);
      const blob = await res.blob();
      if (loads !== filmLoadsRef.current) return; // the coach opened a film meanwhile
      const file = new File([blob], 'tennis-court.mp4', { type: blob.type || 'video/mp4' });
      handleVideoFile(file, 'A');
    } catch {
      setCourtLoadError('Tennis court board is not set up yet. Ask your admin to add public/court/tennis-court.mp4.');
    }
  }, [handleVideoFile]);

  /**
   * Demo shortcut: loads the bundled demo clip into slot A through exactly the
   * same File-based path as a real upload and as the court board above, so
   * every tool behaves identically — no separate demo pipeline, no special
   * casing anywhere downstream.
   *
   * This only loads the video. The tutorial walkthrough that will sit on top of
   * it is deliberately not built yet.
   */
  const loadBundledDemo = useCallback(async () => {
    if (demoLoadingRef.current) return;   // double-tap while downloading
    demoLoadingRef.current = true;
    setDemoLoadError(null);
    setDemoProgress(0);
    setDemoLoading(true);
    const loads = filmLoadsRef.current;
    try {
      // Phones get a ready-made 720p copy (their working size): the 1080p one would be re-encoded to 720p on every tap, which is the wait.
      // Measured with the phone limits on: a 1080p working copy peaks 33% higher in page memory than 720p.
      const res = await fetch(isPhoneBudgetActive() ? '/Demodjokovic-720p.mp4' : '/Demodjokovic.mp4');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      /*
       * Read the body as a STREAM rather than res.blob() so the button can show
       * real progress. The clip is ~26 MB and the service worker deliberately
       * does not cache video (public/sw.js), so every tap is a full cold
       * download — on a phone that is many seconds during which the old code
       * showed absolutely nothing and looked broken.
       */
      const total = Number(res.headers.get('content-length')) || 0;
      let blob: Blob;
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value as unknown as BlobPart);
            received += value.byteLength;
            if (total > 0) setDemoProgress(Math.min(99, Math.round((received / total) * 100)));
          }
        }
        blob = new Blob(chunks, { type: res.headers.get('content-type') || 'video/mp4' });
      } else {
        // No streaming body (very old WebView) — fall back to the original path.
        blob = await res.blob();
      }

      setDemoProgress(100);
      if (loads !== filmLoadsRef.current) return; // the coach opened a film meanwhile: that one stays
      const file = new File([blob], 'Demodjokovic.mp4', { type: blob.type || 'video/mp4' });
      handleVideoFile(file, 'A');
    } catch (err) {
      /*
       * SPECIFIC messages, not one blanket string.
       *
       * This used to report "Demo video is not set up yet. Ask your admin to
       * add public/Demodjokovic.mp4." for EVERY failure — a network drop, a
       * backgrounded-tab abort and an out-of-memory blob all produced that same
       * sentence, which is wrong in all three cases and sent anyone debugging
       * it to look for a missing file that is present (26 MB, committed).
       *
       * It also means a silent failure is now distinguishable from a slow one:
       * if this button ever goes quiet again, the catch did NOT run.
       */
      const msg = err instanceof Error ? err.message : String(err);
      setDemoLoadError(
        msg.startsWith('HTTP 404')
          ? 'Demo video is missing from this deployment (404).'
          : msg.startsWith('HTTP')
            ? `Demo video could not be loaded (${msg}).`
            : `Demo video download failed — check your connection and try again. (${msg})`,
      );
    } finally {
      demoLoadingRef.current = false;
      setDemoLoading(false);
      setDemoProgress(null);
    }
  }, [handleVideoFile]);

  // ── Hub "Alternative — Screen Record" flow ────────────────────────────────

  /**
   * Load a URL into the target slot as an embed (Recording Hub alt flow).
   * Shows loading feedback immediately; coach picks record options on the video panel.
   */
  const handleHubCaptureLoad = useCallback((url: string, target: 'A' | 'B') => {
    const raw = normalizeWebUrlInput(url);
    if (!raw) return;

    embedCaptureCancelRef.current = false;
    embedShareInFlightRef.current = false;
    embedCaptureShareBundleRef.current = null;
    setEmbedCaptureAwaitingShare(null);

    flushSync(() => {
      setHubCaptureLoading(true);
      setHubCaptureTarget(target);
      setCaptureError(null);
    });

    if (target === 'A') {
      setEmbedReadyA(false);
      revokeBlobUrl(lastBlobUrlARef.current);
      lastBlobUrlARef.current = null;
      setVideoSrc(null);
      setGenericEmbedSrcA(null);
      setYoutubeVideoIdA(null);
      if (videoRef.current) cleanupVideoEl(videoRef.current);
    } else {
      setEmbedReadyB(false);
      revokeBlobUrl(lastBlobUrlBRef.current);
      lastBlobUrlBRef.current = null;
      setVideoSrcB(null);
      setGenericEmbedSrcB(null);
      setYoutubeVideoIdB(null);
      if (videoRefB.current) cleanupVideoEl(videoRefB.current);
      setVideoBLoaded(false);
    }

    const resolved = resolveEmbedTarget(raw);
    if (resolved?.kind === 'youtube') {
      if (target === 'A') {
        setYtPlayerRemountNonceA((n) => n + 1);
        setYoutubeVideoIdA(resolved.videoId);
      } else {
        setYtPlayerRemountNonceB((n) => n + 1);
        setYoutubeVideoIdB(resolved.videoId);
      }
    } else if (resolved?.kind === 'iframe') {
      if (target === 'A') setGenericEmbedSrcA(resolved.src);
      else setGenericEmbedSrcB(resolved.src);
    } else if (target === 'A') {
      setGenericEmbedSrcA(raw);
    } else {
      setGenericEmbedSrcB(raw);
    }
  }, [cleanupVideoEl, revokeBlobUrl]);

  /** Cancel a hub-initiated capture before or during the share step. */
  const handleHubCaptureCancel = useCallback(() => {
    setHubCaptureLoading(false);
    setHubCaptureTarget(null);
    setAltScreenRecordMessage(null);
    stopAllTracks(hubAltStreamRef.current);
    hubAltStreamRef.current = null;
    embedCaptureCancelRef.current = true;
    setEmbedCaptureAwaitingShare(null);
    embedCaptureShareBundleRef.current = null;
    setCaptureBusy(false);
    setEmbedCaptureRecording(false);
    setEmbedCapturePanelId(null);
    // Mirror the shared clearCapturePrepUi reset so cancelling never leaves the
    // bottom coach banner, countdown, step status, progress, or post-processing
    // UI active. (clearCapturePrepUi is declared later, so we reset inline.)
    setCapturePrepPanel(null);
    setCaptureCoachBanner(false);
    setCaptureActuallyRecording(false);
    setCaptureCountdown(null);
    setCaptureStepStatus(null);
    setCaptureProgress01(0);
    setCapturePostPhase('hidden');
  }, []);

  /** Alt URL flow: getDisplayMedia first (Safari), then load embed and auto-record when playing. */
  const handleHubAltScreenRecordStart = useCallback(
    (url: string, target: 'A' | 'B') => {
      const raw = normalizeWebUrlInput(url);
      if (!raw) return;
      setAltScreenRecordMessage(
        'Please wait — turn your volume up and remove headphones if you want audio recorded',
      );
      embedCaptureCancelRef.current = false;
      embedShareInFlightRef.current = true;
      setHubCaptureLoading(true);
      setHubCaptureTarget(target);
      setCaptureError(null);

      getTabCaptureStream()
        .then((stream) => {
          embedShareInFlightRef.current = false;
          if (embedCaptureCancelRef.current) {
            stopAllTracks(stream);
            setHubCaptureLoading(false);
            setAltScreenRecordMessage(null);
            return;
          }
          hubAltStreamRef.current = stream;
          handleHubCaptureLoad(raw, target);
        })
        .catch((e: unknown) => {
          embedShareInFlightRef.current = false;
          setHubCaptureLoading(false);
          setAltScreenRecordMessage(null);
          if (!embedCaptureCancelRef.current) {
            setCaptureError(handleCaptureError(e, 'getDisplayMedia').friendly);
          }
        });
    },
    [handleHubCaptureLoad],
  );

  // ── Drag-and-drop handlers ─────────────────────────────────────────────────
  const handleDragOverA = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('Files')) setIsDragOverA(true);
  }, []);
  const handleDragLeaveA = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragOverA(false);
  }, []);
  const handleDropA = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverA(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || !isLikelyVideoFile(file)) return;
    loadVideoFileIntoSlot(file, 'A');
  }, [loadVideoFileIntoSlot]);

  const handleDragOverB = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('Files')) setIsDragOverB(true);
  }, []);
  const handleDragLeaveB = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragOverB(false);
  }, []);
  const handleDropB = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverB(false);
    const file = e.dataTransfer.files?.[0];
    if (!file || !isLikelyVideoFile(file)) return;
    loadVideoFileIntoSlot(file, 'B');
  }, [loadVideoFileIntoSlot]);

  // ── Video B sync engine (keeps B in lockstep with A) ──────────────────────
  // Two layers:
  //  1. Event listeners on vA (play/pause/seeking/ratechange) fire synchronously
  //     whenever PreciseTimeline or keyboard shortcuts act on Video A, giving
  //     instant mirroring to Video B with zero frame delay.
  //  2. A single rAF drift-correction loop catches any residual timing skew
  //     during continuous playback (threshold: 100 ms).

  useEffect(() => {
    const vA = videoRef.current;
    const vB = videoRefB.current;
    if (youtubeVideoIdA || genericEmbedSrcA) return;
    if (!vA || !vB || !videoBLoaded) return;
    if (!playBothEnabled) return;

    // Banded drift correction (B is muted, so trimming its playbackRate is
    // inaudible). Small skew is corrected by nudging B's rate to close the gap
    // — no <video> seek, no decoder flush — and a hard seek is reserved for
    // large desyncs that a rate trim cannot recover quickly.
    const DRIFT_DEADBAND = 0.05; // <=50 ms: treat as in sync, run at A's rate
    const DRIFT_HARD_SEEK = 0.35; // >350 ms (or out of range): snap once
    const DRIFT_RATE_NUDGE = 0.06; // +/-6% rate trim in the soft band
    // Steady-state drift only needs checking a handful of times per second; the
    // loop still reschedules every rAF frame (cheap) but runs its correction
    // body at ~15 Hz to stay off the main-thread budget during playback.
    const DRIFT_INTERVAL_MS = 66; // ~15 Hz
    let lastDriftRunTs = 0;
    let playPendingB = false;
    let rafId = 0;

    const bTarget = () => vA.currentTime;
    const bInRange = (t: number) => t >= 0 && t <= videoBDuration;

    // ── Event handlers: respond instantly to user actions on A ──

    const onPlayA = () => {
      const t = bTarget();
      if (bInRange(t) && vB.paused && !playPendingB) {
        vB.currentTime = t;
        playPendingB = true;
        vB.play()
          .then(() => { playPendingB = false; })
          .catch(() => { playPendingB = false; });
      }
    };

    const onPauseA = () => {
      // UNCONDITIONAL pause: while B's play() promise is pending, vB.paused is
      // still true — the old `if (!vB.paused)` guard skipped the pause, the
      // promise then resolved, and B played on alone ("stop doesn't stop").
      // pause() during a pending play() simply rejects it (caught below).
      vB.pause();
      playPendingB = false;
      const t = bTarget();
      if (bInRange(t)) {
        vB.currentTime = t;
        vB.playbackRate = vA.playbackRate;
      } else if (t < 0) {
        vB.currentTime = 0;
      }
    };

    const onSeekedA = () => {
      const t = bTarget();
      if (bInRange(t)) {
        vB.currentTime = t;
        vB.playbackRate = vA.playbackRate;
      } else if (t < 0) {
        vB.currentTime = 0;
        if (!vB.paused) vB.pause();
      }
    };

    const onRateA = () => {
      vB.playbackRate = vA.playbackRate;
    };

    vA.addEventListener('play', onPlayA);
    vA.addEventListener('pause', onPauseA);
    vA.addEventListener('seeked', onSeekedA);
    vA.addEventListener('ratechange', onRateA);

    // ── Single rAF drift-correction loop ──

    const correctDrift = () => {
      if (vA.paused || !playBothEnabled) {
        // A stopped — make CERTAIN B stops too before the loop exits (a pending
        // B play() promise can otherwise land after this and play on alone).
        vB.pause();
        playPendingB = false;
        rafId = 0;
        return;
      }

      const tnow = performance.now();
      if (tnow - lastDriftRunTs >= DRIFT_INTERVAL_MS) {
        lastDriftRunTs = tnow;

        const t = bTarget();

        if (!vA.paused) {
          if (bInRange(t)) {
            const base = vA.playbackRate;
            const signedDrift = t - vB.currentTime; // + => B is behind target
            const drift = Math.abs(signedDrift);

            if (drift > DRIFT_HARD_SEEK) {
              // Too far out of sync for a rate trim to recover quickly — snap
              // once and restore the exact rate.
              vB.currentTime = t;
              if (vB.playbackRate !== base) vB.playbackRate = base;
            } else if (drift > DRIFT_DEADBAND) {
              // Soft-correct: nudge B's rate toward A to close the gap. No seek.
              const target = signedDrift > 0
                ? base * (1 + DRIFT_RATE_NUDGE)   // B behind → speed up
                : base * (1 - DRIFT_RATE_NUDGE);  // B ahead  → slow down
              if (vB.playbackRate !== target) vB.playbackRate = target;
            } else {
              // Within deadband — run at A's exact rate (ends any nudge).
              if (vB.playbackRate !== base) vB.playbackRate = base;
            }

            if (vB.paused && !playPendingB) {
              playPendingB = true;
              vB.play()
                .then(() => { playPendingB = false; })
                .catch(() => { playPendingB = false; });
            }
          } else {
            if (!vB.paused) vB.pause();
            playPendingB = false;
            if (t < 0) vB.currentTime = 0;
          }
        } else {
          if (!vB.paused) vB.pause();
          playPendingB = false;
        }
      }

      rafId = requestAnimationFrame(correctDrift);
    };

    const startDriftLoop = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(correctDrift);
    };

    const stopDriftLoop = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };

    // Initial alignment
    vB.playbackRate = vA.playbackRate;
    const t0 = bTarget();
    if (bInRange(t0)) vB.currentTime = t0;

    if (!vA.paused) startDriftLoop();

    const onPlayStartDrift = () => startDriftLoop();
    const onPauseStopDrift = () => stopDriftLoop();
    vA.addEventListener('play', onPlayStartDrift);
    vA.addEventListener('pause', onPauseStopDrift);

    return () => {
      stopDriftLoop();
      vA.removeEventListener('play', onPlayStartDrift);
      vA.removeEventListener('pause', onPauseStopDrift);
      vA.removeEventListener('play', onPlayA);
      vA.removeEventListener('pause', onPauseA);
      vA.removeEventListener('seeked', onSeekedA);
      vA.removeEventListener('ratechange', onRateA);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoBLoaded, videoBDuration, playBothEnabled, youtubeVideoIdA, genericEmbedSrcA]);

  // ── Webcam ────────────────────────────────────────────────────────────────
  const setAudioMuted = useCallback((muted: boolean) => {
    setMicMuted(muted);
    micStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
    webcamStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
  }, []);

  const stopWebcam = useCallback(() => {
    webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    webcamStreamRef.current = null;
    if (webcamVideoRef.current) webcamVideoRef.current.srcObject = null;
    setWebcamActive(false);
    if (!micStreamRef.current) {
      setMicActive(false);
      setMicMuted(false);
    }
    // Toggling off mid-recording (independent of PiP-close) stops Source B only —
    // the encode/captureStream pipeline is untouched.
    if (isRecording) updateWebcamStream(null);
  }, [isRecording, updateWebcamStream]);

  const startWebcam = useCallback(async () => {
    try {
      // iOS: video only. The page opening the mic takes it from the iPhone's own Screen Recording
      // (silent voice, "asset writer failing to save").
      const ios = iosDeviceNow();
      const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(ios, RECORDING_AUDIO_CONSTRAINTS));
      webcamStreamRef.current = stream;
      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = stream;
        await webcamVideoRef.current.play().catch(() => {});
      }
      setWebcamActive(true);
      setMicActive(stream.getAudioTracks().length > 0);
      setMicMuted(false);
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      // Re-enabling the camera while a recording is already active (e.g. after
      // the coach closed the PiP window) resumes Source B from this frame on —
      // no stop/restart of the ongoing MediaRecorder.
      if (isRecording) {
        updateWebcamStream(stream);
        // The PiP being closed is what turned the camera off, so re-opening it is
        // what makes the camera visible again. No-op when one is already open.
        // requestWindow needs transient user activation: this runs after the
        // getUserMedia await, which still holds activation on the re-enable path
        // (camera permission is already granted, so it resolves immediately).
        // If activation is lost anyway, reopenPipWindow resolves false and logs —
        // Source B still records; only the floating window is missing.
        // Only in the floating-camera model: there the window IS the camera
        // view. With it off the canvas shows the camera again by itself.
        if (FLOATING_CAMERA_WINDOW && !isPipOpen()) {
          const opened = await reopenPipWindow();
          if (!opened) {
            console.warn('[page] PiP reopen skipped/failed — recording continues, camera still composited.');
          }
        }
      }
    } catch (err) {
      console.error('[page] Webcam access denied:', err);
      setProcessingStatus('Could not access webcam. Please check browser permissions.');
    }
  }, [isRecording, updateWebcamStream, isPipOpen, reopenPipWindow]);

  const toggleWebcam = useCallback(async () => {
    if (webcamActive) stopWebcam();
    else await startWebcam();
  }, [webcamActive, startWebcam, stopWebcam]);

  const startMic = useCallback(async () => {
    if (iosDeviceNow()) {
      setProcessingStatus("On iPhone the page does not open the microphone: use the iPhone Screen Recording's mic (long-press the record button in Control Center).");
      return;
    }
    try {
      // Recording constraints, not the browser's call-tuned defaults — this is the
      // track startRecording prefers above every other source.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: RECORDING_AUDIO_CONSTRAINTS });
      micStreamRef.current = stream;
      setMicActive(true);
      setMicMuted(false);
    } catch (err) {
      console.error('[page] Mic access denied:', err);
      setProcessingStatus('Could not access microphone. Please check browser permissions.');
    }
  }, []);

  const stopMic = useCallback(() => {
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (!webcamActive) {
      setMicActive(false);
      setMicMuted(false);
    }
  }, [webcamActive]);

  const toggleMic = useCallback(() => {
    if (!micActive && !webcamActive) {
      void startMic();
      return;
    }
    setAudioMuted(!micMuted);
  }, [micActive, micMuted, webcamActive, startMic, setAudioMuted]);

  // ── Screenshot ────────────────────────────────────────────────────────────
  const handleScreenshotEntireArea = useCallback(() => {
    const canvas = canvasRef.current?.getCanvas();
    if (!canvas) return;
    downloadDataURL(canvas.toDataURL('image/png'), `angle-motion-screenshot-${Date.now()}.png`);
  }, []);

  const handleScreenshotSelectArea = useCallback((region: ViewportRegion) => {
    const canvas = canvasRef.current?.getCanvas();
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ix = Math.max(region.x, rect.left);
    const iy = Math.max(region.y, rect.top);
    const ix2 = Math.min(region.x + region.w, rect.right);
    const iy2 = Math.min(region.y + region.h, rect.bottom);
    if (ix2 <= ix || iy2 <= iy) return;

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const sx = (ix - rect.left) * scaleX;
    const sy = (iy - rect.top) * scaleY;
    const sw = (ix2 - ix) * scaleX;
    const sh = (iy2 - iy) * scaleY;

    const crop = document.createElement('canvas');
    crop.width = Math.max(1, Math.round(sw));
    crop.height = Math.max(1, Math.round(sh));
    crop.getContext('2d')?.drawImage(canvas, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
    downloadDataURL(crop.toDataURL('image/png'), `angle-motion-screenshot-${Date.now()}.png`);
  }, []);

  // (Recording completion now flows through the global RecordingProvider →
  // the completedRecording consumption effect above.)

  const handleResetRecordingSettings = useCallback(() => {
    setLayoutMode('youtube');
    if (webcamActive) void toggleWebcam();
    if (micActive) toggleMic();
  }, [webcamActive, micActive, toggleWebcam, toggleMic]);

  const downloadBlob = useCallback((blob: Blob, ext: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `angle-motion-recording-${Date.now()}.${ext}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, []);

  const handleRecordingReviewCancel = useCallback(() => {
    setRecordingSession(null);
  }, []);

  const handleRecordingDownloadFull = useCallback(() => {
    const session = recordingSession;
    if (!session?.videoBlob) return;
    setRecordingSession((s) => (s ? { ...s, cropRegion: null } : s));
    downloadBlob(session.videoBlob, session.ext);
    setRecordingSession(null);
  }, [recordingSession, downloadBlob]);

  const handleRecordingUploadYoutube = useCallback((blob: Blob) => {
    return uploadVideoToYouTube(blob, `AngleMotion recording ${localDateTimeForFolder()}`);
  }, []);

  const handleRecordingExportCrop = useCallback(
    async (region: PixelRegion, aspect: CropAspect) => {
      const session = recordingSession;
      const src = session?.videoBlob;
      if (!src) return;

      setRecordingSession((s) =>
        s
          ? {
              ...s,
              cropRegion: {
                x: Math.round(region.x),
                y: Math.round(region.y),
                width: Math.round(region.w),
                height: Math.round(region.h),
                aspectRatio: aspect,
              },
            }
          : s,
      );

      const result = await exportCroppedVideo(src, region);
      if (!result.ok) {
        throw new Error(result.error || 'Could not crop the recording.');
      }
      downloadBlob(result.blob, result.ext);
      setRecordingSession(null);
    },
    [recordingSession, downloadBlob],
  );

  const handleRecordingUploadYoutubeCropped = useCallback(
    async (region: PixelRegion) => {
      const session = recordingSession;
      const src = session?.videoBlob;
      if (!src) return { ok: false, error: 'No recording to upload.' };

      const cropped = await exportCroppedVideo(src, region);
      if (!cropped.ok) return { ok: false, error: cropped.error || 'Could not crop the recording.' };

      return uploadVideoToYouTube(cropped.blob, `AngleMotion recording ${localDateTimeForFolder()}`);
    },
    [recordingSession],
  );

  const handleScreenRecordDownloadYes = useCallback(() => {
    const pack = screenRecordBlobRef.current;
    if (!pack) return;
    const url = URL.createObjectURL(pack.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `angle-motion-recording-${Date.now()}.${pack.ext}`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    screenRecordBlobRef.current = null;
    setScreenRecordDownloadPending(false);
  }, []);

  const handleScreenRecordDownloadNo = useCallback(() => {
    screenRecordBlobRef.current = null;
    setScreenRecordDownloadPending(false);
  }, []);

  const handleDismissCaptureDownload = useCallback(() => {
    setCaptureDownloadStatus('idle');
    sessionCaptureBlobRef.current = null;
    sessionMp4BlobRef.current = null;
  }, []);

  // ── getCanvas / getWebcamStream for ScreenRecorder ────────────────────────
  const getCanvas        = useCallback(() => canvasRef.current?.getCanvas() ?? null, []);
  const getWebcamStream  = useCallback(() => webcamStreamRef.current, []);
  const getMicStream     = useCallback(() => micStreamRef.current, []);

  // Canvas publishes its live PiP presentation (background-removal cutout,
  // shape, rect, opacity) here; the recording engine reads it once per encoded
  // frame. `owner` guards the handover: the A/B canvases each unregister on
  // unmount, and without the identity check a stale cleanup could clear the
  // registration the other one just made.
  const webcamPipPresentationRef = useRef<WebcamPipPresentation | null>(null);
  const webcamPipPresentationOwnerRef = useRef<object | null>(null);
  const registerWebcamPipPresentation = useCallback(
    (presentation: WebcamPipPresentation | null, owner: object) => {
      if (presentation) {
        webcamPipPresentationRef.current = presentation;
        webcamPipPresentationOwnerRef.current = owner;
        return;
      }
      if (webcamPipPresentationOwnerRef.current === owner) {
        webcamPipPresentationRef.current = null;
        webcamPipPresentationOwnerRef.current = null;
      }
    },
    [],
  );
  const getWebcamPipPresentation = useCallback(() => webcamPipPresentationRef.current, []);

  // Register this page's webcam/mic sources with the global recorder. The
  // engine snapshots the actual tracks at start() time, so these getters going
  // stale after navigation is harmless.
  useEffect(() => {
    // onWebcamClosedByPip: the coach closed the floating PiP mid-recording, which
    // turns Source B off inside the engine. Run the SAME teardown the Hub's
    // toggle-off runs so the button state (and the camera itself) match reality.
    registerRecordingSources({
      getWebcamStream,
      getMicStream,
      getWebcamPipPresentation,
      onWebcamClosedByPip: stopWebcam,
    });
    return () => registerRecordingSources(null);
  }, [registerRecordingSources, getWebcamStream, getMicStream, getWebcamPipPresentation, stopWebcam]);

  // Consume finished recordings (also covers "stopped while on another page" —
  // the blob waits in the provider until this page mounts again).
  useEffect(() => {
    if (!completedRecording) return;
    setRecordingSession({ videoBlob: completedRecording.blob, ext: completedRecording.ext, cropRegion: null });
    clearCompletedRecording();
  }, [completedRecording, clearCompletedRecording]);

  const removeVideoA = useCallback(() => {
    revokeBlobUrl(lastBlobUrlARef.current);
    lastBlobUrlARef.current = null;
    setVideoSrc(null);
    setYoutubeVideoIdA(null);
    setGenericEmbedSrcA(null);
    ytPlayerARef.current = null;
    setShowTapToPlay(false);
    setVideoLoadErrorA(null);
    sessionCaptureBlobRef.current = null;
    sessionMp4BlobRef.current = null;
    setCaptureDownloadStatus('idle');
    cleanupVideoEl(videoRef.current);
    canvasRef.current?.clearAll();
    setCaptureError(null);
  }, [cleanupVideoEl, revokeBlobUrl]);

  const handleAddVideoB = useCallback(() => {
    setUrlTarget('B');
    triggerVideoUploadB();
  }, [triggerVideoUploadB]);

  const removeVideoB = useCallback(() => {
    revokeBlobUrl(lastBlobUrlBRef.current);
    lastBlobUrlBRef.current = null;
    setVideoSrcB(null);
    setYoutubeVideoIdB(null);
    setGenericEmbedSrcB(null);
    ytPlayerBRef.current = null;
    setVideoBLoaded(false);
    cleanupVideoEl(videoRefB.current);
    canvasRefB.current?.clearAll();
    setCaptureError(null);
  }, [cleanupVideoEl, revokeBlobUrl]);

  const markEmbedReadyA = useCallback(() => {
    if (iframeLoadTimerARef.current) {
      clearTimeout(iframeLoadTimerARef.current);
      iframeLoadTimerARef.current = null;
    }
    setEmbedReadyA(true);
  }, []);

  const markEmbedReadyB = useCallback(() => {
    if (iframeLoadTimerBRef.current) {
      clearTimeout(iframeLoadTimerBRef.current);
      iframeLoadTimerBRef.current = null;
    }
    setEmbedReadyB(true);
  }, []);

  const iframeLoadTimerARef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onGenericEmbedIframeLoadA = useCallback(() => {
    if (!youtubeVideoIdA && genericEmbedSrcA) {
      if (iframeLoadTimerARef.current) clearTimeout(iframeLoadTimerARef.current);
      const delay = hubCaptureTarget === 'A' ? HUB_EMBED_READY_MS : 200;
      iframeLoadTimerARef.current = setTimeout(() => markEmbedReadyA(), delay);
    }
  }, [youtubeVideoIdA, genericEmbedSrcA, hubCaptureTarget, markEmbedReadyA]);

  const iframeLoadTimerBRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onGenericEmbedIframeLoadB = useCallback(() => {
    if (!youtubeVideoIdB && genericEmbedSrcB) {
      if (iframeLoadTimerBRef.current) clearTimeout(iframeLoadTimerBRef.current);
      const delay = hubCaptureTarget === 'B' ? HUB_EMBED_READY_MS : 200;
      iframeLoadTimerBRef.current = setTimeout(() => markEmbedReadyB(), delay);
    }
  }, [youtubeVideoIdB, genericEmbedSrcB, hubCaptureTarget, markEmbedReadyB]);

  /**
   * STYLE MODE, behaviour (a): route the Style panel's controls to the mark the
   * coach selected on the canvas, instead of to the next-draw defaults.
   *
   * Only the three properties a committed mark actually carries are diverted
   * (colour, thickness, dash). Anything else in the same patch — text size,
   * arrow-at-end — has no meaning for an already-drawn mark and still updates
   * the defaults. With no selection this is a plain pass-through, so the
   * choose-style-before-drawing flow is byte-for-byte unchanged.
   */
  const handleOptionsChange = useCallback((opts: Partial<DrawingOptions>) => {
    if (styleSelection) {
      const patch: Partial<ContextualStyleSnapshot> = {};
      if (opts.color !== undefined) patch.color = opts.color;
      if (opts.lineWidth !== undefined) patch.lineWidth = opts.lineWidth;
      if (opts.dashed !== undefined) patch.dashed = opts.dashed;
      if (Object.keys(patch).length > 0) {
        // Routed the same way every other markup op is (see
        // applyMarkupToTargets), but inlined: that helper is declared ~1000
        // lines below this callback, and naming it in this dep array would
        // evaluate it during render, before its `const` is initialised.
        let applied = false;
        const targets =
          markupTarget === 'both'
            ? [canvasRef, canvasRefB]
            : [markupTarget === 'B' ? canvasRefB : canvasRef];
        for (const t of targets) {
          if (t.current?.applyStyleToSelection?.(patch)) applied = true;
        }
        if (applied) {
          // Keep the panel's swatches in step with the mark it just changed.
          setStyleSelection((prev) => (prev ? { ...prev, ...patch } : prev));
          const rest = { ...opts };
          delete rest.color;
          delete rest.lineWidth;
          delete rest.dashed;
          if (Object.keys(rest).length > 0) setDrawingOptions((prev) => ({ ...prev, ...rest }));
          return;
        }
      }
    }
    setDrawingOptions(prev => ({ ...prev, ...opts }));
  }, [styleSelection, markupTarget]);

  /**
   * STYLE MODE, behaviour (a) extended to Highlight pulse: same diversion as
   * handleOptionsChange, kept as its own callback because "Highlight pulse"
   * is wired through ToolPalette's own onCircleSpinningChange prop rather
   * than through onOptionsChange — circleSpinning has always been a sibling
   * of DrawingOptions, not a field on it (see the `circleSpinning` useState
   * below vs. the `drawingOptions` one), so it never passed through
   * handleOptionsChange's patch-building at all. That's the actual reason
   * toggling Pulse on a selected mark did nothing: the toggle was reaching
   * setCircleSpinning (the next-draw default) unconditionally, never
   * applyStyleToSelection, regardless of whether a mark was selected.
   */
  const handleCircleSpinningChange = useCallback((spinning: boolean) => {
    if (styleSelection) {
      let applied = false;
      const targets =
        markupTarget === 'both'
          ? [canvasRef, canvasRefB]
          : [markupTarget === 'B' ? canvasRefB : canvasRef];
      for (const t of targets) {
        if (t.current?.applyStyleToSelection?.({ spinning })) applied = true;
      }
      if (applied) {
        setStyleSelection((prev) => (prev ? { ...prev, spinning } : prev));
        return;
      }
    }
    setCircleSpinning(spinning);
  }, [styleSelection, markupTarget]);

  /** Angle differential: arm the two-arrow flow and tell the coach what to do. */
  const handleAngleDifferentialStart = useCallback(() => {
    handleToolChange('arrowAngle');
    // The result lands in the data column, and onMeasurementCommit drops every
    // measurement while the column is hidden — so arming the tool has to open it
    // or the whole flow is silently inert.
    setDataColumnActive(true);
    setAngleDiffState({ first: null });
    emitTourSignal('angle-diff-armed');
  }, [handleToolChange]);

  /** Abandon the two-arrow flow (tool change, or the coach cancelling). */
  const cancelAngleDifferential = useCallback(() => setAngleDiffState(null), []);

  /** Style button: enter/leave style mode. Leaving always drops the selection. */
  const handleStyleModeToggle = useCallback(() => {
    setStyleMode((on) => {
      if (on) setStyleSelection(null);
      return !on;
    });
  }, []);

  // ── Auto Swing Detection ──────────────────────────────────────────────────
  const handleAutoSwing = useCallback(async () => {
    const video = videoRef.current;
    const ctrl = playbackControllerARef.current;
    const dur = youtubeVideoIdA ? ctrl?.getDuration() : video?.duration;
    if (!Number.isFinite(dur) || !dur || dur <= 0) {
      setProcessingStatus('No video loaded. Upload a video first.');
      return;
    }

    setProcessingStatus('Analyzing motion…');
    let swings: Array<{ startTime: number; endTime: number; wristPositions: Array<{ time: number; x: number; y: number }> }> = [];
    try {
      if (!youtubeVideoIdA && video && Number.isFinite(video.duration) && video.duration > 0) {
        const { detectSwingsFromVideo } = await import('@/lib/swingDetection');
        swings = await detectSwingsFromVideo(video);
      }
    } catch {
      swings = [];
    } finally {
      setProcessingStatus(null);
    }

    // Fall back to skeleton-based detection if motion detection found nothing
    if (swings.length === 0) {
      swings = canvasRef.current?.getDetectedSwings() ?? [];
    }

    if (swings.length === 0) {
      setProcessingStatus('No swings detected. Play the video first, or enable Skeleton tool for AI-based detection.');
      return;
    }
    const items = swings.map((s, i) =>
      `${i + 1}. ${s.startTime.toFixed(2)}s – ${s.endTime.toFixed(2)}s`
    ).join('\n');
    const choice = window.prompt(`Detected ${swings.length} swing(s):\n${items}\n\nEnter swing number to draw (1–${swings.length}):`);
    if (!choice) return;
    const idx = parseInt(choice, 10) - 1;
    if (isNaN(idx) || idx < 0 || idx >= swings.length) return;
    canvasRef.current?.drawSwingFromSegment(swings[idx], '#FF8C00');
  }, [videoRef, youtubeVideoIdA]);

  // ── Auto swing path ── the coach picks the section, the app draws the path as a normal swing path (hooks/useAutoSwingPath).
  const [racketTry, setRacketTry] = useState(false);
  useEffect(() => { setRacketTry(tryFeature('racket')); }, []);
  const autoSwingOn = ENABLE_AUTO_SWING_PATH || AUTO_SWING_PATH_DEMO || racketTry;
  const autoSwingOffered = autoSwingOn && stroMotionHtml5Only && !stroMotionActive;
  const [autoSwingPath, setAutoSwingPath] = useState<{ open: boolean; toggle: () => void }>({ open: false, toggle: () => undefined });

  // ── Racket Multiplier ─────────────────────────────────────────────────────
  const handleRacketMultiplier = useCallback(async () => {
    const swings = canvasRef.current?.getDetectedSwings() ?? [];
    if (swings.length === 0) {
      setProcessingStatus('No swings detected yet. Enable Skeleton tool and play the video first.');
      return;
    }
    const items = swings.map((s, i) =>
      `${i + 1}. ${s.startTime.toFixed(2)}s – ${s.endTime.toFixed(2)}s`
    ).join('\n');
    const choice = window.prompt(`Detected ${swings.length} swing(s):\n${items}\n\nEnter swing number to show racket trail (1–${swings.length}), or 0 to clear:`);
    if (!choice) return;
    const idx = parseInt(choice, 10);
    if (idx === 0) {
      canvasRef.current?.setRacketTrail(null);
      return;
    }
    const swingIdx = idx - 1;
    if (isNaN(swingIdx) || swingIdx < 0 || swingIdx >= swings.length) return;
    const frames = canvasRef.current?.getSkeletonFrames() ?? [];
    if (frames.length === 0) {
      setProcessingStatus('No skeleton frames available. Play the video with Skeleton tool enabled first.');
      return;
    }
    const { extractRacketTrail } = await import('@/lib/racketMultiplier');
    const swing = swings[swingIdx];
    const trail = extractRacketTrail(frames, swing.startTime, swing.endTime);
    if (trail.positions.length === 0) {
      setProcessingStatus('No wrist positions found in this swing segment.');
      return;
    }
    canvasRef.current?.setRacketTrail(trail);
  }, []);

  // ── Object Multiplier ─────────────────────────────────────────────────────
  const handleObjMultiplierCapture = useCallback(async () => {
    const region = canvasRef.current?.getObjMultiplierRegion();
    if (!region) {
      setProcessingStatus('Draw a rectangle on the video first to select a region.');
      return;
    }
    setObjMultiplierProgress('Capturing…');
    try {
      const count = await canvasRef.current?.runObjMultiplierCapture(
        objMultiplierFrameCount,
        (done, total) => setObjMultiplierProgress(`Capturing ${done}/${total}…`),
      );
      setObjMultiplierProgress(count ? `${count} frames captured` : null);
    } catch {
      setObjMultiplierProgress(null);
      setProcessingStatus('Object multiplier capture failed. Try again.');
    }
  }, [objMultiplierFrameCount]);

  const handleObjMultiplierClear = useCallback(() => {
    canvasRef.current?.clearObjMultiplier();
    setObjMultiplierHasRegion(false);
    setObjMultiplierProgress(null);
  }, []);

  // ── URL Input handler ────────────────────────────────────────────────────

  const [urlLoadError, setUrlLoadError] = useState<string | null>(null);
  const [urlLoadPhase, setUrlLoadPhase] = useState<string | null>(null);
  const urlLoadAbortRef = useRef<AbortController | null>(null);

  const applyVideoStream = useCallback(
    (streamUrl: string, target: 'A' | 'B') => {
      if (target === 'A') {
        setYoutubeVideoIdA(null);
        setGenericEmbedSrcA(null);
        setVideoSrc(streamUrl);
        if (videoRef.current) {
          cleanupVideoEl(videoRef.current);
          videoRef.current.crossOrigin = 'anonymous';
          videoRef.current.src = streamUrl;
          videoRef.current.load();
        }
      } else {
        setYoutubeVideoIdB(null);
        setGenericEmbedSrcB(null);
        setVideoSrcB(streamUrl);
        if (videoRefB.current) {
          cleanupVideoEl(videoRefB.current);
          videoRefB.current.crossOrigin = 'anonymous';
          videoRefB.current.src = streamUrl;
          videoRefB.current.load();
        }
        setVideoBLoaded(false);
      }
    },
    [cleanupVideoEl],
  );

  // V2: importing from a pasted link is abandoned (founder, 2026-11). No field or button calls this any more;
  // kept, not deleted, as a deferred feature. Upload and Google Drive are the supported ways in.
  const handleUrlSubmit = useCallback(async () => {
    const raw = normalizeWebUrlInput(urlInput);
    if (!raw) return;

    urlLoadAbortRef.current?.abort();
    const abort = new AbortController();
    urlLoadAbortRef.current = abort;

    // Reset current session state before loading a new URL source.
    if (urlTarget === 'A') {
      revokeBlobUrl(lastBlobUrlARef.current);
      lastBlobUrlARef.current = null;
      setVideoSrc(null);
      setYoutubeVideoIdA(null);
      setGenericEmbedSrcA(null);
      if (videoRef.current) cleanupVideoEl(videoRef.current);
    } else {
      revokeBlobUrl(lastBlobUrlBRef.current);
      lastBlobUrlBRef.current = null;
      setVideoSrcB(null);
      setYoutubeVideoIdB(null);
      setGenericEmbedSrcB(null);
      if (videoRefB.current) cleanupVideoEl(videoRefB.current);
      setVideoBLoaded(false);
    }
    setShowTapToPlay(false);
    sessionCaptureBlobRef.current = null;
    sessionMp4BlobRef.current = null;
    captureMp4ConversionGenRef.current += 1;
    setCaptureDownloadStatus('idle');
    setShowCaptureSaveToast(false);
    setCaptureBusy(false);
    // Detect YouTube playlist-only URLs (no video ID) and surface a clear error.
    try {
      const parsedUrl = new URL(raw.includes('://') ? raw : `https://${raw}`);
      const host = parsedUrl.hostname.replace(/^www\./i, '');
      if (host.includes('youtube.com') && parsedUrl.pathname === '/playlist') {
        setUrlLoadPhase(null);
        setUrlLoadError('YouTube playlists are not supported. Open a specific video from the playlist and paste that URL instead.');
        return;
      }
    } catch {
      // ignore URL parse errors; let downstream handle them
    }
    setUrlLoadError(null);
    setUrlLoadPhase('Loading video\u2026');
    setProcessingStatus(null);
    resetStroMotion();
    (urlTarget === 'A' ? canvasRef.current : canvasRefB.current)?.clearAll();

    // Fast path: direct video URL \u2192 proxy same-origin for Canvas/ML
    const looksLikeDirectFile = raw.match(/\.(mp4|webm|mov)(\?.*)?$/i);
    const lowerRaw = raw.toLowerCase();
    const looksLikeYouTubeDirectStream =
      lowerRaw.includes('googlevideo.com/') || lowerRaw.includes('/videoplayback?') || lowerRaw.includes('mime=video');

    if (looksLikeDirectFile || looksLikeYouTubeDirectStream) {
      const streamUrl = `/api/video/stream?url=${encodeURIComponent(raw)}`;
      setUrlLoadPhase(null);
      applyVideoStream(streamUrl, urlTarget);
      return;
    }

    // YouTube URL \u2192 resolve + stream via Cloudflare Worker
    const resolved = resolveEmbedTarget(raw);
    const isYouTube = resolved?.kind === 'youtube';

    if (isYouTube) {
      const videoId = resolved.videoId;
      const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;

      const slowTimer = window.setTimeout(() => {
        if (!abort.signal.aborted) setUrlLoadPhase('Still working on it \u2014 almost there\u2026');
      }, 5000);
      const verySlowTimer = window.setTimeout(() => {
        if (!abort.signal.aborted) setUrlLoadPhase('Taking a bit longer than usual\u2026');
      }, 15000);

      try {
        // Layer 1: Cloudflare Worker stream proxy (resolve + proxy same IP)
        const workerBase = process.env.NEXT_PUBLIC_YT_RESOLVER_URL;
        if (workerBase) {
          const streamUrl = `${workerBase}/stream?url=${encodeURIComponent(watchUrl)}`;
          try {
            const checkRes = await fetch(
              `${workerBase}/resolve?url=${encodeURIComponent(watchUrl)}`,
              { signal: abort.signal },
            );
            if (checkRes.ok) {
              clearTimeout(slowTimer);
              clearTimeout(verySlowTimer);
              setUrlLoadPhase(null);
              applyVideoStream(streamUrl, urlTarget);
              return;
            }
          } catch (e) {
            if (abort.signal.aborted) return;
            console.warn('[analysis] Worker resolve failed, trying Vercel fallback', e);
          }
        }

        // Layer 2: Vercel server-side resolve + proxy
        if (abort.signal.aborted) return;
        setUrlLoadPhase('Connecting to stream\u2026');
        const streamResult = await resolveYoutubeForAnalysis(watchUrl);
        if (abort.signal.aborted) return;

        if (streamResult.ok && streamResult.directUrl) {
          const streamUrl = `/api/video/stream?url=${encodeURIComponent(streamResult.directUrl)}`;
          clearTimeout(slowTimer);
          clearTimeout(verySlowTimer);
          setUrlLoadPhase(null);
          applyVideoStream(streamUrl, urlTarget);
          return;
        }

        // All resolution attempts failed — fall back to YouTube embed + capture
        clearTimeout(slowTimer);
        clearTimeout(verySlowTimer);
      } catch (e) {
        clearTimeout(slowTimer);
        clearTimeout(verySlowTimer);
        if (abort.signal.aborted) return;
        console.warn('[analysis] YouTube resolve error:', e);
      }

      // Fallback: load YouTube in an iframe embed so the coach can use Capture
      setUrlLoadPhase(null);
      setShowTapToPlay(true);
      if (urlTarget === 'A') {
        setYoutubeVideoIdA(videoId);
        setGenericEmbedSrcA(null);
      } else {
        setYoutubeVideoIdB(videoId);
        setGenericEmbedSrcB(null);
      }
      return;
    }

    // Non-YouTube embed (generic iframe)
    if (resolved) {
      setUrlLoadPhase(null);
      setShowTapToPlay(false);
      if (urlTarget === 'A') {
        setYoutubeVideoIdA(null);
        setGenericEmbedSrcA(resolved.src);
      } else {
        setYoutubeVideoIdB(null);
        setGenericEmbedSrcB(resolved.src);
      }
      return;
    }

    // Unrecognized URL
    setUrlLoadPhase(null);
    setUrlLoadError(
      'We couldn\u2019t open that link. Try a YouTube address, a social clip link, or paste a direct video link \u2014 then tap Load again.',
    );
  }, [applyVideoStream, cleanupVideoEl, resetStroMotion, revokeBlobUrl, urlInput, urlTarget, videoBDuration]);

  const buildEmbedCaptureBundle = useCallback(
    async (
      panel: 'A' | 'B',
      opts: { mode: 'full' | 'section'; startSec: number | null; endSec: number | null },
    ): Promise<EmbedCaptureShareBundle | null> => {
      const videoEl = panel === 'A' ? videoRef.current : videoRefB.current;
      if (!videoEl) {
        throw new Error('video element missing');
      }

      const ready = panel === 'A' ? embedReadyA : embedReadyB;
      const hasEmbedOnly =
        panel === 'A'
          ? !!(youtubeVideoIdA || genericEmbedSrcA) && !videoSrc
          : !!(youtubeVideoIdB || genericEmbedSrcB) && !videoSrcB;
      if (hasEmbedOnly && !ready) {
        throw new Error('embed not ready');
      }

      let isoRestore: (() => void) | null = null;
      let ytSnap: any = null;
      let nulledYtRef = false;
      let youtubeDurationHintSec: number | null = null;
      let ytHardDestroyed = false;

      const ytRef = panel === 'A' ? ytPlayerARef.current : ytPlayerBRef.current;
      const isYt = panel === 'A' ? !!youtubeVideoIdA : !!youtubeVideoIdB;

      captureLog('isolate-begin', panel);

      if (isYt && ytRef) {
        youtubeDurationHintSec = safeYoutubePlayerDuration(ytRef);
        destroyYouTubeEmbedHard(ytRef);
        ytHardDestroyed = true;
        if (panel === 'A') {
          ytPlayerARef.current = null;
          setEmbedYtKilledA(true);
        } else {
          ytPlayerBRef.current = null;
          setEmbedYtKilledB(true);
        }
      } else {
        const iso = isolateYouTubePlayerSync(null);
        isoRestore = iso.restore;
        ytSnap = ytRef;
        if (isYt && ytRef) {
          if (panel === 'A') ytPlayerARef.current = null;
          else ytPlayerBRef.current = null;
          nulledYtRef = true;
        }
      }

      await flushCaptureIsolationMs(80);

      if (embedCaptureCancelRef.current) {
        return null;
      }

      return {
        panel,
        opts,
        isoRestore,
        ytSnap,
        nulledYtRef,
        isYt,
        ytHardDestroyed,
        youtubeDurationHintSec,
      };
    },
    [
      youtubeVideoIdA,
      youtubeVideoIdB,
      genericEmbedSrcA,
      genericEmbedSrcB,
      videoSrc,
      videoSrcB,
      embedReadyA,
      embedReadyB,
    ],
  );

  const restoreBundleYouTube = useCallback((bundle: EmbedCaptureShareBundle) => {
    try {
      bundle.isoRestore?.();
    } catch (e) {
      console.warn('[Capture] restore pointer-events:', e);
    }
    if (bundle.ytHardDestroyed) {
      if (bundle.panel === 'A') {
        setEmbedYtKilledA(false);
        setYtPlayerRemountNonceA((n) => n + 1);
      } else {
        setEmbedYtKilledB(false);
        setYtPlayerRemountNonceB((n) => n + 1);
      }
    } else if (bundle.nulledYtRef && bundle.ytSnap) {
      if (bundle.panel === 'A') ytPlayerARef.current = bundle.ytSnap;
      else ytPlayerBRef.current = bundle.ytSnap;
    }
  }, []);

  const clearCapturePrepUi = useCallback((resetPostPhase = false) => {
    setCaptureBusy(false);
    setEmbedCaptureRecording(false);
    setEmbedCapturePanelId(null);
    setCapturePrepPanel(null);
    setEmbedCaptureAwaitingShare(null);
    setEmbedYtKilledA(false);
    setEmbedYtKilledB(false);
    embedCaptureShareBundleRef.current = null;
    setCaptureProgress01(0);
    setCaptureCountdown(null);
    setCaptureStepStatus(null);
    setCaptureCoachBanner(false);
    setCaptureActuallyRecording(false);
    if (resetPostPhase) setCapturePostPhase('hidden');
  }, []);

  const bumpCaptureFailures = useCallback((panel: 'A' | 'B') => {
    const yidAtFail = panel === 'A' ? youtubeVideoIdA : youtubeVideoIdB;
    setEmbedCaptureConsecutiveFailures((n) => {
      const next = n + 1;
      if (next >= 3 && yidAtFail) {
        void (async () => {
          try {
            const r = await resolveYoutubeForAnalysis(
              `https://www.youtube.com/watch?v=${encodeURIComponent(yidAtFail)}`,
            );
            if (r.ok && r.directUrl) {
              setCaptureFallbackStreamUrl(
                `/api/video/stream?url=${encodeURIComponent(r.directUrl)}`,
              );
            }
          } catch {
            /* noop */
          }
        })();
      }
      return next;
    });
  }, [youtubeVideoIdA, youtubeVideoIdB]);

  // Hub alt URL load: clear hub spinner once the embed is ready (coach uses video panel).
  useEffect(() => {
    if (!hubCaptureTarget) return;
    const ready = hubCaptureTarget === 'A' ? embedReadyA : embedReadyB;
    if (!ready) return;
    setHubCaptureLoading(false);
  }, [embedReadyA, embedReadyB, hubCaptureTarget]);

  const completeEmbedCaptureAfterStream = useCallback(
    async (preAcquiredStream: MediaStream) => {
      const bundle = embedCaptureShareBundleRef.current;
      if (!bundle) {
        stopAllTracks(preAcquiredStream);
        setCaptureError(
          handleCaptureError(new Error('Prepare again before sharing'), 'share-step').friendly,
        );
        return;
      }
      const { panel, opts, ytSnap, isYt, ytHardDestroyed, youtubeDurationHintSec } = bundle;

      const restoreYouTubeFromBundle = () => {
        try {
          bundle.isoRestore?.();
        } catch (e) {
          console.warn('[Capture] restore pointer-events:', e);
        }
        if (bundle.ytHardDestroyed) {
          if (bundle.panel === 'A') {
            setEmbedYtKilledA(false);
            setYtPlayerRemountNonceA((n) => n + 1);
          } else {
            setEmbedYtKilledB(false);
            setYtPlayerRemountNonceB((n) => n + 1);
          }
        } else if (bundle.nulledYtRef && bundle.ytSnap) {
          if (bundle.panel === 'A') ytPlayerARef.current = bundle.ytSnap;
          else ytPlayerBRef.current = bundle.ytSnap;
        }
        embedCaptureShareBundleRef.current = null;
        setCaptureCoachBanner(false);
      };

      const clearCaptureUi = (resetPostPhase = false) => {
        setCaptureBusy(false);
        setEmbedCaptureRecording(false);
        setEmbedCapturePanelId(null);
        setCapturePrepPanel(null);
        setEmbedCaptureAwaitingShare(null);
        setEmbedYtKilledA(false);
        setEmbedYtKilledB(false);
        embedCaptureShareBundleRef.current = null;
        setCaptureProgress01(0);
        setCaptureCountdown(null);
        setCaptureStepStatus(null);
        setCaptureCoachBanner(false);
        setCaptureActuallyRecording(false);
        // On error/cancel paths pass resetPostPhase=true so the banner disappears.
        // The success path calls clearCaptureUi(true) then immediately sets 'processing'.
        if (resetPostPhase) setCapturePostPhase('hidden');
      };

      const bumpFailures = () => {
        const yidAtFail = panel === 'A' ? youtubeVideoIdA : youtubeVideoIdB;
        setEmbedCaptureConsecutiveFailures((n) => {
          const next = n + 1;
          if (next >= 3 && yidAtFail) {
            void (async () => {
              try {
                const r = await resolveYoutubeForAnalysis(
                  `https://www.youtube.com/watch?v=${encodeURIComponent(yidAtFail)}`,
                );
                if (r.ok && r.directUrl) {
                  setCaptureFallbackStreamUrl(
                    `/api/video/stream?url=${encodeURIComponent(r.directUrl)}`,
                  );
                }
              } catch {
                /* noop */
              }
            })();
          }
          return next;
        });
      };

      const vtracks = preAcquiredStream.getVideoTracks();
      if (!vtracks || vtracks.length === 0) {
        stopAllTracks(preAcquiredStream);
        restoreYouTubeFromBundle();
        clearCaptureUi(true);
        setCaptureError(handleCaptureError(new Error('no video tracks in stream'), 'stream-tracks').friendly);
        bumpFailures();
        return;
      }
      captureLog('getDisplayMedia-ok');

      setCaptureError(null);
      setEmbedCapturePanelId(panel);
      setCaptureBusy(true);
      setEmbedCaptureRecording(true);
      setCaptureProgress01(0);
      setCaptureCoachBanner(false);

      const videoEl = panel === 'A' ? videoRef.current : videoRefB.current;
      if (!videoEl) {
        stopAllTracks(preAcquiredStream);
        restoreYouTubeFromBundle();
        clearCaptureUi(true);
        setCaptureError(handleCaptureError(new Error('video element missing'), 'video-element').friendly);
        bumpFailures();
        return;
      }

      if (bundle.ytHardDestroyed && isYt) {
        flushSync(() => {
          if (panel === 'A') {
            setEmbedYtKilledA(false);
            setYtPlayerRemountNonceA((n) => n + 1);
          } else {
            setEmbedYtKilledB(false);
            setYtPlayerRemountNonceB((n) => n + 1);
          }
        });
      }

      const shell = panel === 'A' ? captureShellRef.current : captureShellRefB.current;
      const hasGenericEmbed =
        panel === 'A' ? !!genericEmbedSrcA && !youtubeVideoIdA : !!genericEmbedSrcB && !youtubeVideoIdB;
      const durHint =
        bundle.ytHardDestroyed &&
        youtubeDurationHintSec != null &&
        Number.isFinite(youtubeDurationHintSec) &&
        youtubeDurationHintSec > 0.25
          ? youtubeDurationHintSec
          : !isYt &&
              typeof videoEl.duration === 'number' &&
              Number.isFinite(videoEl.duration) &&
              videoEl.duration > 0.25
            ? videoEl.duration
            : null;

      try {
        const result = await runEmbedTabCaptureFlow({
          opts,
          videoEl,
          ytPlayer: bundle.ytHardDestroyed ? null : isYt ? ytSnap : null,
          isYoutube: isYt,
          captureShellEl: shell,
          getYtPlayer: () => (panel === 'A' ? ytPlayerARef.current : ytPlayerBRef.current),
          getCropTargetEl: () =>
            (panel === 'A' ? embedCaptureCropTargetRefA.current : embedCaptureCropTargetRefB.current) ??
            shell,
          getGenericIframe: () =>
            panel === 'A' ? genericEmbedIframeRefA.current : genericEmbedIframeRefB.current,
          genericEmbedReady: panel === 'A' ? embedReadyA : embedReadyB,
          hasGenericEmbed,
          onProgress: setCaptureProgress01,
          onCountdown: setCaptureCountdown,
          onStepStatus: setCaptureStepStatus,
          videoDurationHintSec: durHint,
          preAcquiredStream,
          onPostStreamReady: () => {
            captureLog('ui-overlay-shown');
            setCaptureCoachBanner(true);
          },
          onRecordingStarted: () => {
            captureLog('recorder-started');
            setCaptureActuallyRecording(true);
          },
          getCancelled: () => embedCaptureCancelRef.current,
        });

        restoreYouTubeFromBundle();
        clearCaptureUi(true);

        if (!result.ok) {
          // Silent dismissal when the user pressed New / otherwise cancelled.
          if (!result.cancelled) {
            setCaptureError(result.message);
            bumpFailures();
          }
          return;
        }

        // Recording succeeded — transition the banner to "Processing your video…"
        // before any async blob work begins, so the coach has continuous feedback.
        setCapturePostPhase('processing');

        setEmbedCaptureConsecutiveFailures(0);
        setCaptureFallbackStreamUrl(null);
        captureLog('flow-handler-success-recording');

        try {
          sessionCaptureBlobRef.current = result.blob;
          // No conversion any more: a browser that recorded MP4 (Safari, iPhone browsers, current Chrome) offers that file; otherwise the WebM.
          if (/mp4/i.test(result.blob.type)) {
            sessionMp4BlobRef.current = result.blob;
            setCaptureDownloadStatus('ready_mp4');
          } else {
            sessionMp4BlobRef.current = null;
            setCaptureDownloadStatus('ready_webm');
          }
          captureMp4ConversionGenRef.current += 1;

          if (panel === 'A') ytPlayerARef.current = null;
          else ytPlayerBRef.current = null;

          const url = URL.createObjectURL(result.blob);
          const postEl = panel === 'A' ? videoRef.current : videoRefB.current;

          if (panel === 'A') {
            revokeBlobUrl(lastBlobUrlARef.current);
            lastBlobUrlARef.current = url;
            setGenericEmbedSrcA(null);
            setYoutubeVideoIdA(null);
            setVideoSrc(url);
            if (postEl) {
              cleanupVideoEl(postEl);
              postEl.src = url;
              postEl.load();
              await new Promise<void>((resolve) => {
                if (postEl.readyState >= 2) {
                  resolve();
                  return;
                }
                const done = () => resolve();
                postEl.addEventListener('loadeddata', done, { once: true });
                window.setTimeout(done, 2500);
              });
              await postEl.play().catch(() => {});
            }
          } else {
            revokeBlobUrl(lastBlobUrlBRef.current);
            lastBlobUrlBRef.current = url;
            setGenericEmbedSrcB(null);
            setYoutubeVideoIdB(null);
            setVideoSrcB(url);
            if (postEl) {
              cleanupVideoEl(postEl);
              postEl.src = url;
              postEl.load();
              await new Promise<void>((resolve) => {
                if (postEl.readyState >= 2) {
                  resolve();
                  return;
                }
                const done = () => resolve();
                postEl.addEventListener('loadeddata', done, { once: true });
                window.setTimeout(done, 2500);
              });
              await postEl.play().catch(() => {});
            }
            setVideoBLoaded(false);
          }

          setShowCaptureSaveToast(true);
          setShowTapToPlay(false);
          captureLog('flow-handler-complete');
        } catch (postErr: unknown) {
          const { friendly } = handleCaptureError(postErr, 'apply-captured-video');
          setCaptureError(friendly);
          bumpFailures();
        }
      } catch (outerErr: unknown) {
        stopAllTracks(preAcquiredStream);
        restoreYouTubeFromBundle();
        clearCaptureUi(true);
        // If a thrown error reaches here while the cancel flag is set, treat as
        // a clean dismissal rather than surfacing a confusing toast.
        if (!embedCaptureCancelRef.current) {
          setCaptureError(handleCaptureError(outerErr, 'recording').friendly);
          bumpFailures();
        }
      }
    },
    [cleanupVideoEl, revokeBlobUrl, youtubeVideoIdA, youtubeVideoIdB, genericEmbedSrcA, genericEmbedSrcB, embedReadyA, embedReadyB],
  );

  const startEmbedCaptureRecording = useCallback(
    (panel: 'A' | 'B', opts: { mode: 'full' | 'section'; startSec: number | null; endSec: number | null }) => {
      embedCaptureRetryPayloadRef.current = { panel, opts };
      captureLog('start-recording-click', panel);

      // Never start an embed/tab capture while a screen recording is active —
      // two getDisplayMedia flows would fight and produce duplicate chrome.
      if (isRecording) return;
      if (embedShareInFlightRef.current) return;
      embedShareInFlightRef.current = true;
      embedCaptureCancelRef.current = false;
      embedCaptureShareBundleRef.current = null;
      setEmbedCaptureAwaitingShare(null);
      setCaptureError(null);

      setCaptureStepStatus(
        'Please wait — turn your volume up and remove your headphones if you want audio recorded in the final video.',
      );
      setCapturePrepPanel(panel);
      setCaptureBusy(true);

      getTabCaptureStream()
        .then((stream) => {
          embedShareInFlightRef.current = false;
          if (embedCaptureCancelRef.current) {
            stopAllTracks(stream);
            clearCapturePrepUi(true);
            return;
          }

          void (async () => {
            try {
              const bundle = await buildEmbedCaptureBundle(panel, opts);
              if (embedCaptureCancelRef.current || !bundle) {
                stopAllTracks(stream);
                if (bundle) restoreBundleYouTube(bundle);
                clearCapturePrepUi(true);
                return;
              }
              embedCaptureShareBundleRef.current = bundle;
              setCapturePrepPanel(null);
              await completeEmbedCaptureAfterStream(stream);
            } catch (err: unknown) {
              stopAllTracks(stream);
              const partial = embedCaptureShareBundleRef.current;
              if (partial) restoreBundleYouTube(partial);
              clearCapturePrepUi(true);
              if (!embedCaptureCancelRef.current) {
                setCaptureError(handleCaptureError(err, 'capture-prepare').friendly);
                bumpCaptureFailures(panel);
              }
            }
          })();
        })
        .catch((e: unknown) => {
          embedShareInFlightRef.current = false;
          clearCapturePrepUi(true);
          if (!embedCaptureCancelRef.current) {
            setCaptureError(handleCaptureError(e, 'getDisplayMedia').friendly);
            bumpCaptureFailures(panel);
          }
        });
    },
    [
      buildEmbedCaptureBundle,
      bumpCaptureFailures,
      clearCapturePrepUi,
      completeEmbedCaptureAfterStream,
      restoreBundleYouTube,
      isRecording,
    ],
  );

  const shareEmbedDisplayMediaFromUserGesture = useCallback(() => {
    captureLog('share-screen-click');
    // Atomic guard: a double-tap on the share button must not spawn two
    // getDisplayMedia calls. On Safari this would also consume the user-gesture
    // token twice and reliably fail the second call with a confusing error.
    if (embedShareInFlightRef.current) {
      captureLog('share-screen-click-ignored-duplicate');
      return;
    }
    const bundleSnap = embedCaptureShareBundleRef.current;
    if (!bundleSnap) return;
    embedShareInFlightRef.current = true;

    // IMPORTANT: getTabCaptureStream() MUST be the first await after a user click
    // on Safari/WebKit. Do not insert any awaits before this line.
    getTabCaptureStream()
      .then((stream) => {
        embedShareInFlightRef.current = false;
        // If the user cancelled (pressed New) between the click and the GDM
        // resolution, stop the freshly acquired stream and bail.
        if (embedCaptureCancelRef.current) {
          stopAllTracks(stream);
          return;
        }
        void completeEmbedCaptureAfterStream(stream);
      })
      .catch((e: unknown) => {
        embedShareInFlightRef.current = false;
        const b = bundleSnap;
        const { friendly } = handleCaptureError(e, 'getDisplayMedia');
        try {
          b.isoRestore?.();
        } catch (err) {
          console.warn('[Capture] restore after share cancel:', err);
        }
        if (b.ytHardDestroyed) {
          if (b.panel === 'A') {
            setEmbedYtKilledA(false);
            setYtPlayerRemountNonceA((n) => n + 1);
          } else {
            setEmbedYtKilledB(false);
            setYtPlayerRemountNonceB((n) => n + 1);
          }
        } else if (b.nulledYtRef && b.ytSnap) {
          if (b.panel === 'A') ytPlayerARef.current = b.ytSnap;
          else ytPlayerBRef.current = b.ytSnap;
        }
        embedCaptureShareBundleRef.current = null;
        setEmbedCaptureAwaitingShare(null);
        setEmbedYtKilledA(false);
        setEmbedYtKilledB(false);
        setCapturePrepPanel(null);
        setCaptureBusy(false);
        setEmbedCaptureRecording(false);
        setEmbedCapturePanelId(null);
        // Suppress error toast if the cancellation came from us (e.g. New button).
        if (!embedCaptureCancelRef.current) {
          setCaptureError(friendly);
        }
        const panel = b.panel;
        const yidAtFail = panel === 'A' ? youtubeVideoIdA : youtubeVideoIdB;
        setEmbedCaptureConsecutiveFailures((n) => {
          const next = n + 1;
          if (next >= 3 && yidAtFail) {
            void (async () => {
              try {
                const r = await resolveYoutubeForAnalysis(
                  `https://www.youtube.com/watch?v=${encodeURIComponent(yidAtFail)}`,
                );
                if (r.ok && r.directUrl) {
                  setCaptureFallbackStreamUrl(
                    `/api/video/stream?url=${encodeURIComponent(r.directUrl)}`,
                  );
                }
              } catch {
                /* noop */
              }
            })();
          }
          return next;
        });
      });
  }, [completeEmbedCaptureAfterStream, youtubeVideoIdA, youtubeVideoIdB]);

  const retryLastEmbedCapture = useCallback(() => {
    const p = embedCaptureRetryPayloadRef.current;
    setCaptureError(null);
    setEmbedCaptureAwaitingShare(null);
    embedCaptureShareBundleRef.current = null;
    if (!p) return;
    startEmbedCaptureRecording(p.panel, p.opts);
  }, [startEmbedCaptureRecording]);

  const handleDownloadCaptureBlob = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (captureDownloadStatus === 'preparing') return;

    const mp4 = sessionMp4BlobRef.current;
    const webm = sessionCaptureBlobRef.current;

    const blob =
      captureDownloadStatus === 'ready_mp4' && mp4
        ? mp4
        : captureDownloadStatus === 'ready_webm' && webm
          ? webm
          : null;

    if (!blob) return;

    const ext = captureDownloadStatus === 'ready_mp4' ? 'mp4' : 'webm';
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = `angle-motion-capture.${ext}`;
    a.click();
    URL.revokeObjectURL(href);
  }, [captureDownloadStatus]);

  const handleYoutubeUploadCapture = useCallback(async () => {
    if (captureYoutubeBusy || captureDownloadStatus === 'preparing') return;
    const mp4 = sessionMp4BlobRef.current;
    const webm = sessionCaptureBlobRef.current;
    const blob =
      captureDownloadStatus === 'ready_mp4' && mp4
        ? mp4
        : captureDownloadStatus === 'ready_webm' && webm
          ? webm
          : null;
    if (!blob) return;

    setCaptureYoutubeBusy(true);
    try {
      // Was a direct multipart POST to /api/youtube/upload — the same 4.5 MB
      // Vercel body limit that broke the recording upload, and worse here:
      // `await res.json()` ran BEFORE the res.ok check, so Vercel's HTML 413
      // threw a parse error and the coach saw that instead of anything useful.
      // Shares the resumable path now.
      const result = await uploadVideoToYouTube(
        blob,
        `AngleMotion analysis ${localDateTimeForFolder()}`,
        (f) => setProcessingStatus(`Uploading to YouTube… ${Math.round(f * 100)}%`),
      );
      if (!result.ok) {
        // The grant is missing or was revoked — recoverable in two clicks, so
        // re-read the connection state and let the toast offer Connect rather
        // than reporting a failure the coach cannot act on.
        if (result.needsConnect) {
          await youtubeConn.refresh();
          setProcessingStatus('Connect YouTube first, then upload.');
          return;
        }
        throw new Error(result.error ?? 'Upload failed');
      }
      setCaptureYoutubeUrl(result.url ?? null);
      setShowCaptureSaveToast(false);
      setCaptureSaveModalOpen(true);
    } catch (e: unknown) {
      setProcessingStatus(e instanceof Error ? e.message : 'YouTube upload failed');
    } finally {
      setCaptureYoutubeBusy(false);
    }
  }, [captureDownloadStatus, captureYoutubeBusy, youtubeConn]);

  /** During tab capture, paint & pose-use the live MediaRecorder preview stream — not YouTube thumbnail pose. */
  const embedLiveVideoA = embedCapturePanelId === 'A';
  const embedLiveVideoB = embedCapturePanelId === 'B';

  const lockEmbedInteractionA =
    Boolean(
      (capturePrepPanel === 'A' || (captureBusy && embedCapturePanelId === 'A')) &&
        (youtubeVideoIdA || genericEmbedSrcA) &&
        !videoSrc,
    );
  const lockEmbedInteractionB =
    Boolean(
      (capturePrepPanel === 'B' || (captureBusy && embedCapturePanelId === 'B')) &&
        (youtubeVideoIdB || genericEmbedSrcB) &&
        !videoSrcB,
    );
  const showUrlLoadingOverlayA = Boolean(
    (youtubeVideoIdA || genericEmbedSrcA) && !videoSrc && !embedReadyA,
  );
  const showUrlLoadingOverlayB = Boolean(
    (youtubeVideoIdB || genericEmbedSrcB) && !videoSrcB && !embedReadyB,
  );

  playbackControllerARef.current = youtubeVideoIdA ? ytIframeControllerA : html5ControllerA;
  playbackControllerBRef.current = youtubeVideoIdB ? ytIframeControllerB : html5ControllerB;

  /** Canvas-first layout: toolbar is a flex sibling, not an overlay — no inset padding. */
  const panelToolbarInset = 0;
  const timelineLeadingInset = 16;

  const reelsDesktop = !isMobile && layoutMode === 'reels';

  const canPlaybackSyncBoth = Boolean(
    hasVideoBContent &&
    videoSrc &&
    videoSrcB &&
    !youtubeVideoIdA &&
    !youtubeVideoIdB &&
    !genericEmbedSrcA &&
    !genericEmbedSrcB,
  );

  const applyMarkupToTargets = useCallback(
    (op: (handle: CanvasHandle) => void) => {
      if (markupTarget === 'both') {
        if (canvasRef.current) op(canvasRef.current);
        if (canvasRefB.current) op(canvasRefB.current);
        return;
      }
      const ref = markupTarget === 'B' ? canvasRefB : canvasRef;
      if (ref.current) op(ref.current);
    },
    [markupTarget],
  );

  const handleMarkupUndo = useCallback(() => {
    if (runAiUndo()) return; // AI Analytics' Fix the ball / Contact and bounce are open and have something to undo: that first
    applyMarkupToTargets((c) => c.undo());
  }, [applyMarkupToTargets]);

  const handleMarkupRedo = useCallback(() => {
    applyMarkupToTargets((c) => c.redo());
  }, [applyMarkupToTargets]);

  const handleMarkupClear = useCallback(() => {
    applyMarkupToTargets((c) => {
      c.clearAll();
      c.resetBallTrail();
    });
    softClearStroMotion();
    resetMetrics();
  }, [applyMarkupToTargets, softClearStroMotion, resetMetrics]);

  useEffect(() => {
    if (!hasVideoBContent) {
      setMarkupTarget('A');
      return;
    }
    if (playbackTarget === 'B') setMarkupTarget('B');
    else if (playbackTarget === 'A') setMarkupTarget('A');
  }, [playbackTarget, hasVideoBContent]);

  const syncCompanionBeforePlay = useCallback(() => {
    if (!playBothEnabled) return;
    const vA = videoRef.current;
    const vB = videoRefB.current;
    if (!vA || !vB || !videoBLoaded) return;
    const t = vA.currentTime;
    if (t >= 0 && t <= videoBDuration) {
      vB.playbackRate = vA.playbackRate;
      vB.currentTime = t;
      if (vB.paused) void vB.play().catch(() => {});
      // Self-heal "B plays but A never starts": whatever blocked A's own play,
      // retry it once; if it still refuses, stop B too — the pair either plays
      // together or not at all (never one-sided).
      window.setTimeout(() => {
        const a = videoRef.current, b = videoRefB.current;
        if (!a || !b) return;
        if (a.paused && !b.paused) {
          a.play().catch(() => {
            b.pause();
            setProcessingStatus('Could not start synced playback — press play again');
          });
        }
      }, 250);
    } else if (t < 0) {
      vB.currentTime = 0;
      vB.pause();
    }
  }, [playBothEnabled, videoBLoaded, videoBDuration]);

  const syncCompanionBeforePause = useCallback(() => {
    if (!playBothEnabled) return;
    const vA = videoRef.current;
    const vB = videoRefB.current;
    if (!vA || !vB || !videoBLoaded) return;
    const t = vA.currentTime;
    if (t >= 0 && t <= videoBDuration) {
      vB.currentTime = t;
      vB.playbackRate = vA.playbackRate;
    } else if (t < 0) {
      vB.currentTime = 0;
    }
    // Unconditional — see onPauseA: the paused-guard skipped the pause while a
    // play() promise was pending, leaving B running after Stop.
    vB.pause();
  }, [playBothEnabled, videoBLoaded, videoBDuration]);

  const analysisTimelineExtras = useMemo(() => {
    const stroFrameStopMarkers = stroMotionActive && stroMotionHtml5Only && stroMotionDraft?.frames.length
      ? stroMotionDraft.frames.map((f) => ({
            id: `stro-stop-${f.index}`,
            time: f.timeSec,
            label: String(f.index + 1),
          }))
      : null;

    // Snapshot phase markers (green balls) — shown whenever snapshots exist and
    // we are not in StroMotion mode. Migrated off the removed frame workflow so
    // the Snapshot architecture owns the timeline markers directly.
    if (metricsSectionShown({ stroMotionActive, html5: stroMotionHtml5Only, snapshots: !!biomechPhaseMarkers, skeleton: skeletonEnabled, metricsOpened: metricsSectionOpened })) {
      return {
        // Draggable start/end handles delimiting the section the Metrics replay/
        // recording travels over — and, when the skeleton is on, the range the
        // Precision AI Track pass covers. Each handle moves independently and
        // the timeline does not re-zoom.
        trimRange: displayedSection(metricsSectionStart, metricsSectionEnd, metricsSectionOpened ? stroVideoDuration : 0),
        onTrimChange: (start: number, end: number) => { setMetricsSectionStart(start); setMetricsSectionEnd(end); setMetricsTrimUserAdjusted(true); },
        trimAccent: '#34C759',
        onCurrentTime: undefined as undefined,
        phaseMarkers: biomechPhaseMarkers,
        selectedPhaseMarkerId: biomechSelectedPhaseId,
        onPhaseMarkerSelect: (id: string) => selectSnapshot(id),
        onPhaseMarkerChange: (id: string, time: number) => {
          setSnapshots(prev => prev.map(s => s.id === id ? { ...s, timeSec: time } : s));
        },
        phaseMarkerBounds: null as null,
        sampleMarkers: null as null,
        onSampleMarkerSelect: undefined,
        onSampleMarkerChange: undefined,
        sampleMarkerBounds: null as null,
        defaultZoomToTrim: false,
      };
    }
    if (stroMotionActive && stroMotionHtml5Only) {
      return {
        // Shown as soon as Motion Layer opens (the section is the whole clip from the first
        // metadata read), not only once the draft's frames exist.
        trimRange: motionSectionShown(stroStartFrame, stroEndFrame) ? { start: stroStartFrame, end: stroEndFrame } as { start: number; end: number } : null,
        // Coach can drag the section start/end handles on the timeline.
        onTrimChange: (start: number, end: number) => { setStroStartFrame(start); setStroEndFrame(end); },
        trimAccent: '#FF9500',
        onCurrentTime: setStroVideoTime,
        phaseMarkers: null as null,
        selectedPhaseMarkerId: null as null,
        onPhaseMarkerSelect: undefined,
        onPhaseMarkerChange: undefined,
        phaseMarkerBounds: null as null,
        sampleMarkers: stroFrameStopMarkers,
        onSampleMarkerSelect: (_id: string, time: number) => {
          const idx = Number(_id.replace('stro-stop-', ''));
          setStroVideoTime(time);
          if (Number.isFinite(idx)) setStroActiveFrameIndex(idx);
          void seekStroVideo(time);
        },
        onSampleMarkerChange: (id: string, time: number) => {
          const idx = Number(id.replace('stro-stop-', ''));
          if (!Number.isFinite(idx)) return;
          // Only this stop moves; it can pass the others (Generate orders the frames by time).
          const base = stroSampleTimesOverride ?? [...stroEffectiveSampleTimes];
          const moved = moveSampleTime(base, idx, time, stroStartFrame, stroEndFrame);
          const at = moved[idx] ?? time;
          setStroSampleTimesOverride(moved);
          updateStroFrameTime(idx, at);
          setStroActiveFrameIndex(idx);
          setStroVideoTime(at);
          void seekStroVideo(at);
        },
        sampleMarkerBounds: { start: stroStartFrame, end: stroEndFrame },
        selectedSampleMarkerId: `stro-stop-${stroActiveFrameIndex}`,
        defaultZoomToTrim: true,
      };
    }
    return {
      trimRange: null as null,
      onTrimChange: undefined as undefined,
      trimAccent: '#FF9500',
      onCurrentTime: undefined as undefined,
      phaseMarkers: null as null,
      selectedPhaseMarkerId: null as null,
      onPhaseMarkerSelect: undefined,
      onPhaseMarkerChange: undefined,
      phaseMarkerBounds: null as null,
      sampleMarkers: null as null,
      onSampleMarkerSelect: undefined,
      onSampleMarkerChange: undefined,
      sampleMarkerBounds: null as null,
      defaultZoomToTrim: false,
    };
  }, [
    biomechPhaseMarkers,
    biomechSelectedPhaseId,
    selectSnapshot,
    stroMotionActive,
    stroMotionHtml5Only,
    stroMotionDraft,
    stroStartFrame,
    stroEndFrame,
    stroEffectiveSampleTimes,
    stroSampleTimesOverride,
    stroActiveFrameIndex,
    seekStroVideo,
    updateStroFrameTime,
    setStroActiveFrameIndex,
    metricsSectionStart,
    metricsSectionEnd,
    skeletonEnabled,
    metricsSectionOpened,
    stroVideoDuration,
  ]);

  const renderTimelineDock = () => (
    <div style={{ width: '100%', pointerEvents: 'auto', display: 'flex', flexDirection: 'column', gap: isMobile ? 4 : 8, minHeight: isMobile ? 108 : 120 }}>
      {!(capturePrepPanel || (captureBusy && embedCaptureRecording)) && (hasVideoBContent ? (
        playbackTarget === 'B'
          ? (videoSrcB || youtubeVideoIdB || genericEmbedSrcB) && (
              <PreciseTimeline
                source={
                  youtubeVideoIdB
                    ? { kind: 'youtube', playerRef: ytPlayerBRef }
                    : { kind: 'html', videoRef: videoRefB }
                }
                defaultFps={30}
                accent="#34C759"
                leadingInsetPx={0}
                compact
                overlay
                phoneChrome={isMobile || reelsDesktop}
                compareSlot={hasVideoBContent ? playbackTarget : undefined}
                onCompareSlotChange={hasVideoBContent ? setPlaybackTarget : undefined}
                compareAbDisabled={!canPlaybackSyncBoth}
                onPlayBlocked={handlePlayBlocked}
              />
            )
          : (videoSrc || youtubeVideoIdA || genericEmbedSrcA) && (
              <PreciseTimeline
                source={
                  youtubeVideoIdA
                    ? { kind: 'youtube', playerRef: ytPlayerARef }
                    : { kind: 'html', videoRef }
                }
                defaultFps={30}
                accent={layoutMode === 'reels' ? '#FF3B30' : 'rgba(0,113,227,0.9)'}
                leadingInsetPx={0}
                compact
                overlay
                phoneChrome={isMobile || reelsDesktop}
                compareSlot={hasVideoBContent ? playbackTarget : undefined}
                onCompareSlotChange={hasVideoBContent ? setPlaybackTarget : undefined}
                compareAbDisabled={!canPlaybackSyncBoth}
                beforePlay={playBothEnabled ? syncCompanionBeforePlay : undefined}
                beforePause={playBothEnabled ? syncCompanionBeforePause : undefined}
                onPlayBlocked={handlePlayBlocked}
                sound
                trimRange={analysisTimelineExtras.trimRange}
onTrimChange={analysisTimelineExtras.onTrimChange}
                trimAccent={analysisTimelineExtras.trimAccent}
                onCurrentTime={analysisTimelineExtras.onCurrentTime}
                phaseMarkers={analysisTimelineExtras.phaseMarkers}
                selectedPhaseMarkerId={analysisTimelineExtras.selectedPhaseMarkerId}
                onPhaseMarkerSelect={analysisTimelineExtras.onPhaseMarkerSelect}
                onPhaseMarkerChange={analysisTimelineExtras.onPhaseMarkerChange}
                phaseMarkerBounds={analysisTimelineExtras.phaseMarkerBounds}
                sampleMarkers={analysisTimelineExtras.sampleMarkers}
                onSampleMarkerSelect={analysisTimelineExtras.onSampleMarkerSelect}
                onSampleMarkerChange={analysisTimelineExtras.onSampleMarkerChange}
                sampleMarkerBounds={analysisTimelineExtras.sampleMarkerBounds}
            selectedSampleMarkerId={'selectedSampleMarkerId' in analysisTimelineExtras ? analysisTimelineExtras.selectedSampleMarkerId : null}
                defaultZoomToTrim={analysisTimelineExtras.defaultZoomToTrim}
              />
            )
      ) : (
        hasVideoAContent && (
          <PreciseTimeline
            source={
              youtubeVideoIdA
                ? { kind: 'youtube', playerRef: ytPlayerARef }
                : { kind: 'html', videoRef }
            }
            defaultFps={30}
            accent={layoutMode === 'reels' ? '#FF3B30' : 'rgba(0,113,227,0.9)'}
            leadingInsetPx={0}
            compact
            overlay
            phoneChrome={isMobile || reelsDesktop}
            compareSlot={hasVideoBContent ? playbackTarget : undefined}
            onCompareSlotChange={hasVideoBContent ? setPlaybackTarget : undefined}
            compareAbDisabled={!canPlaybackSyncBoth}
            beforePlay={playBothEnabled ? syncCompanionBeforePlay : undefined}
            beforePause={playBothEnabled ? syncCompanionBeforePause : undefined}
            onPlayBlocked={handlePlayBlocked}
                sound
            trimRange={analysisTimelineExtras.trimRange}
onTrimChange={analysisTimelineExtras.onTrimChange}
            trimAccent={analysisTimelineExtras.trimAccent}
            onCurrentTime={analysisTimelineExtras.onCurrentTime}
            phaseMarkers={analysisTimelineExtras.phaseMarkers}
            selectedPhaseMarkerId={analysisTimelineExtras.selectedPhaseMarkerId}
            onPhaseMarkerSelect={analysisTimelineExtras.onPhaseMarkerSelect}
            onPhaseMarkerChange={analysisTimelineExtras.onPhaseMarkerChange}
            phaseMarkerBounds={analysisTimelineExtras.phaseMarkerBounds}
            sampleMarkers={analysisTimelineExtras.sampleMarkers}
            onSampleMarkerSelect={analysisTimelineExtras.onSampleMarkerSelect}
            onSampleMarkerChange={analysisTimelineExtras.onSampleMarkerChange}
            sampleMarkerBounds={analysisTimelineExtras.sampleMarkerBounds}
            selectedSampleMarkerId={'selectedSampleMarkerId' in analysisTimelineExtras ? analysisTimelineExtras.selectedSampleMarkerId : null}
            defaultZoomToTrim={analysisTimelineExtras.defaultZoomToTrim}
          />
        )
      ))}
    </div>
  );

  // ── Centralized ToolPalette prop assembly ──────────────────────────────
  // Single source of truth: edit here and all three toolbar instances
  // (desktop left, mobile strip, desktop-reels) pick up the change.
  // The phone closed the page during an analysis (docs/IPHONE_MEMORY.md): the drawings and the section are kept with the video, and
  // "Carry on" (CarryOn.tsx) puts them back once the video is open.
  const [aaOpen, setAaOpen] = useState(0);
  const [aaCarryOn, setAaCarryOn] = useState<SavedSettings | null>(null);
  const getPageForAnalytics = useCallback((): SavedPage => ({
    strokes: canvasRef.current?.exportStrokes?.() ?? '[]', angles: canvasRef.current?.exportAngles?.() ?? '[]',
    section: metricsSectionStart != null && metricsSectionEnd != null ? { start: metricsSectionStart, end: metricsSectionEnd } : null,
  }), [metricsSectionStart, metricsSectionEnd]);
  const carryOnAnalysis = (w: OpenWork) => {
    setRestartNotice(null);
    const copy = new File([w.file], w.name, { type: w.file.type });
    if (w.source) noteSource(copy, w.source);
    loadVideoFileIntoSlotNow(copy, 'A'); // the working copy itself: not shrunk again, so it is the same file
    const t0 = performance.now();
    const wait = () => {
      const v = videoRef.current;
      if (!(v && v.readyState >= 2 && v.videoWidth && v.currentSrc === lastBlobUrlARef.current)) { if (performance.now() - t0 < 20000) window.setTimeout(wait, 150); return; }
      window.setTimeout(() => {
        canvasRef.current?.importStrokes?.(w.page.strokes);
        canvasRef.current?.importAngles?.(w.page.angles);
        if (w.page.section) { setMetricsSectionStart(w.page.section.start); setMetricsSectionEnd(w.page.section.end); setMetricsTrimUserAdjusted(true); setMetricsSectionOpened(true); }
        ownKeptWork(w.fp); // the drawings are back on screen: changes from here are kept again
        setAaOpen((n) => n + 1);
        setAaCarryOn(w.settings);
      }, 500);
    };
    wait();
  };

  // After an analysis the phone keeps the video; drawings and ball fixes made since are written next to it (docs/IPHONE_MEMORY.md).
  // On the end of a tap and when the page is hidden, never on a timer.
  const getPageRef = useRef(getPageForAnalytics);
  getPageRef.current = getPageForAnalytics;
  useEffect(() => {
    if (!phoneGate || !videoSrc) return;
    let timer = 0, fp: string | null = null;
    const save = async () => {
      window.clearTimeout(timer);
      const file = localFile(videoSrc);
      if (!file || !ownedWork()) return;
      fp ??= await fingerprintBlob(file).catch(() => null);
      const { options, court, manual } = getAiAnalytics();
      if (fp) await updateKeptPage(fp, getPageRef.current(), { options, court, manual });
    };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void save(), 800); };
    const hidden = () => { if (document.visibilityState === 'hidden') void save(); };
    window.addEventListener('pointerup', soon, true);
    document.addEventListener('visibilitychange', hidden);
    return () => { window.clearTimeout(timer); window.removeEventListener('pointerup', soon, true); document.removeEventListener('visibilitychange', hidden); };
  }, [phoneGate, videoSrc]);

  // AI Analytics (components/aiAnalytics/AiAnalyticsPanel): its own tool. It only hands the canvas a READ-ONLY
  // draw function (Canvas setAiAnalyticsOverlay) and seeks the main video; it never touches Metrics, AI Track's
  // bake or any pose display.
  const aiAnalyticsPanelEl = (
    <LazyPanelBoundary label="AI Analytics">
      <AiAnalyticsPanel
        videoSrc={videoSrc && !youtubeVideoIdA && !genericEmbedSrcA ? videoSrc : null}
        blockedReason={youtubeVideoIdA || genericEmbedSrcA
          ? 'This is a YouTube or embedded video, so it can’t be analysed here. Upload the video file to use AI Analytics.'
          : null}
        getCurrentTime={getMainVideoTime}
        onSeek={seekMainVideoPaused}
        onPlay={playMainVideo}
        onPause={pauseMainVideo}
        getFrame={getMainVideoFrame}
        setOverlay={setAiAnalyticsOverlay}
        setPicker={setAiAnalyticsPicker}
        showLabels={panelShowLabels}
        onCollapsePanel={() => setToolbarLabelsExpanded(false)}
        onExpandPanel={() => setToolbarLabelsExpanded(true)}
        section={selectedSection(metricsSectionStart, metricsSectionEnd, stroVideoDuration)}
        drawExportOverlay={(ctx, t, w, h, o) => canvasRef.current?.drawExportOverlay?.(ctx, t, w, h, o)
          ?? { box: { dx: 0, dy: 0, dw: 0, dh: 0 }, videoW: 0, videoH: 0, drawingCount: 0, strokes: [], angles: [] }}
        getLiveColumn={() => ({
          rows: analysisModeRef.current.kind === 'live'
            ? measurementColumnRef.current.filter((m) => m.type !== 'skeleton-angle')
            : [],
          title: 'Data Column',
        })}
        // AI Analytics' skeleton is AI Track's frame-exact pass (KNOWN_ISSUES 108): run through the same handler as the toolbar's.
        runAiTrack={async (start, end, quality, onFrac, chosen) => {
          const v = videoRef.current;
          const dur = v && Number.isFinite(v.duration) ? v.duration : 0;
          const e = Math.min(dur, end ?? dur), s0 = Math.max(0, start);
          if (e - s0 < 0.2) return 0;
          return runAiTrackRange(s0, e, quality, true, onFrac, chosen ?? null);
        }}
        cancelAiTrack={() => { precisionAbortRef.current = true; }}
        findPlayers={findPlayersForAnalytics}
        getPage={getPageForAnalytics}
        carryOn={aaCarryOn}
        onCarriedOn={() => setAaCarryOn(null)}
        isRangeBaked={(start, end) => {
          const v = videoRef.current;
          const dur = v && Number.isFinite(v.duration) ? v.duration : 0;
          return !!canvasRef.current?.isRangeBaked?.(Math.max(0, start), Math.min(dur, end ?? dur));
        }}
        getBakedPoseAt={(t) => canvasRef.current?.getBakedPoseNear?.(t, 0.12) ?? null}
        // A look at what the skeleton pass sees, and forgetting its track when that was one frozen picture (KNOWN_ISSUES 116).
        samplePicture={() => {
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.seeking || !v.videoWidth) return null;
          const c = (aaSampleCanvasRef.current ??= document.createElement('canvas'));
          if (c.width !== 64) { c.width = 64; c.height = 64; }
          const g = c.getContext('2d', { willReadFrequently: true });
          if (!g) return null;
          try { g.drawImage(v, 0, 0, 64, 64); return { t: v.currentTime, grey: toGrey(g.getImageData(0, 0, 64, 64).data) }; } catch { return null; }
        }}
        dropAiTrack={(start, end) => {
          const v = videoRef.current;
          canvasRef.current?.dropBakedRange?.(Math.max(0, start), end ?? (v && Number.isFinite(v.duration) ? v.duration : Infinity));
        }}
        // "Include the data column": the column shows on the picture at once, so the coach can move and size it before
        // generating (2026-12-20: it only existed in the video, at its default place). Off hides it only if this opened it.
        onColumnInVideo={setColumnInVideo}
        columnClosed={aaColumnClosed}
        onIncludeColumn={(on) => {
          // On a phone the open menu lies over the column: it folds, so the coach sees the column and can drag it.
          if (on && (isMobile || phoneGate)) { setToolbarLabelsExpanded(false); setProcessingStatus('Drag the data column where you want it. Pull its corner to resize.'); }
          if (on) { if (!dataColumnActive) aaOpenedColumnRef.current = true; columnOpenedBySkeletonRef.current = false; setDataColumnActive(true); }
          else if (aaOpenedColumnRef.current) { aaOpenedColumnRef.current = false; setDataColumnActive(false); }
        }}
      />
    </LazyPanelBoundary>
  );

  const toolPaletteBaseProps = {
    canUseFeature,
    onLockedFeature:                 setUpgradeFeature,
    activeTool,
    onToolChange:                    handleToolChange,
    // ── Pan / Zoom tool ────────────────────────────────────────────────────
    // The pan screen owns every viewport control, so all four route through
    // the same canvas handle the in-canvas zoom buttons already use.
    onZoomIn:                        () => canvasRef.current?.zoomIn(),
    onZoomOut:                       () => canvasRef.current?.zoomOut(),
    onZoomReset:                     () => canvasRef.current?.resetZoomPan(),
    panDragEnabled:                  panModeEnabled,
    onPanDragToggle:                 () => setPanModeEnabled((p) => !p),
    compact:                         true as const,
    drawingOptions,
    onOptionsChange:                 handleOptionsChange,
    onUndo:                          handleMarkupUndo,
    onRedo:                          handleMarkupRedo,
    onClear:                         handleMarkupClear,
    markupTarget,
    onMarkupTargetChange:            setMarkupTarget,
    hasCompareVideo:                 hasVideoBContent,
    onResetSkeleton:                 () => canvasRef.current?.resetSkeleton(),
    onResetBallTrail:                () => canvasRef.current?.resetBallTrail(),
    ballTrailMode,
    onBallTrailModeChange:           setBallTrailMode,
    onAutoSwing:                     handleAutoSwing,
    onAutoSwingPath:                 autoSwingOffered ? autoSwingPath.toggle : undefined,
    autoSwingPathActive:             autoSwingPath.open,
    onRacketMultiplier:              handleRacketMultiplier,
    circleSpinning,
    onCircleSpinningChange:          handleCircleSpinningChange,
    outlineEraserSize:               eraserSize,
    onOutlineEraserSizeChange:       setEraserSize,
    styleMode,
    onStyleModeToggle:               handleStyleModeToggle,
    onAngleDifferentialStart:        handleAngleDifferentialStart,
    styleSelection,
    skeletonShowAngles,
    onSkeletonShowAnglesChange:      setSkeletonShowAngles,
    skeletonShowHeadLine,
    onSkeletonShowHeadLineChange:    setSkeletonShowHeadLine,
    skeletonShowHeadDirection,
    onSkeletonShowHeadDirectionChange: setSkeletonShowHeadDirection,
    skeletonShowFootLine: footLineChecked({ liveFlag: skeletonShowFootLine, aiTrackFlag: aiTrackFootLines, bakedReady: precisionTrackState === 'ready' }),
    onSkeletonShowFootLineChange:    handleFootLineCheckbox,
    skeletonActive:                  skeletonOn,
    onSkeletonActiveChange:          () => setSkeletonOn((v) => !v),
    precisionTrackState,
    onOpenPrecisionTrack:            handleOpenPrecisionTrack,
    onPrecisionTrackCancel:          handlePrecisionTrackCancel,
    onPrecisionTrackClear:           handlePrecisionTrackClear,
    skeletonClassicColors,
    onSkeletonClassicColorsChange:   setSkeletonClassicColors,
    skeletonShowRightArm,
    onSkeletonShowRightArmChange:    setSkeletonShowRightArm,
    skeletonShowLeftArm,
    onSkeletonShowLeftArmChange:     setSkeletonShowLeftArm,
    skeletonShowRightLeg,
    onSkeletonShowRightLegChange:    setSkeletonShowRightLeg,
    skeletonShowLeftLeg,
    onSkeletonShowLeftLegChange:     setSkeletonShowLeftLeg,
    stroMotionPanel: stroMotionPanelEl,
    aiAnalyticsPanel: aiAnalyticsPanelEl,
    openAiAnalytics: aaOpen,
    authContent: <AuthButton iconOnly={compactToolbarRail} />,
    // Back to the toolbar's home screen: Metrics was left, its green handles hide again
    // (they still show when snapshots exist or the skeleton is on, as before).
    onNavigateBack: (screen) => { if (screen === 'home') setMetricsSectionOpened(false); },
    onNavigate: (screen) => {
      if (screen === 'stromotion') {
        setStroMotionActive(true);
        // Import phase markers as StroMotion frame times ONLY if phases exist
        // Do NOT create default frames — user must explicitly add phases first
        if (biomechPhaseMarkers && biomechPhaseMarkers.length > 0) {
          const phaseTimes = biomechPhaseMarkers.map(m => m.time).sort((a, b) => a - b);
          const first = phaseTimes[0];
          const last = phaseTimes[phaseTimes.length - 1];
          if (first < last) {
            const count = Math.min(phaseTimes.length, 15);
            setStroStartFrame(Math.max(0, first - 0.5));
            setStroEndFrame(last + 0.5);
            setStroFrameCount(count as any);
            setStroSampleTimesOverride(phaseTimes.slice(0, 15));
            setProcessingStatus(`Imported ${count} phase markers as Motion Layer frames`);
          }
        }
        // SPEC: opening StroMotion only opens the toolbar. The coach configures
        // frame count + section first, then presses "AI auto-detect" — nothing
        // runs by itself.
      } else if (screen === 'aianalytics') {
        // Like Metrics: Motion Layer stops owning the canvas while another tool's screen is open. The timeline's
        // green section handles show (the same section AI Track and Metrics use).
        setStroMotionActive(false);
        setMetricsSectionOpened(true);
      } else if (screen === 'aimetrics') {
        setStroMotionActive(false);
        setMetricsSectionOpened(true);
      } else if (screen === 'skeleton') {
        // SPEC: pressing "Skeleton" only OPENS this toolbar (plus first-time
        // activation). It must never reset, relock, or hide a running
        // skeleton — deactivation and refresh are explicit rows inside.
        handleToolChange('skeleton');
        setSkeletonOverlayPaused(false);
        setSkeletonOn(true); // idempotent — first open activates, re-open is a no-op
      } else if (screen === 'home') {
        setStroMotionActive(false);
      }
    },
    skeletonOverlayPaused,
    onSkeletonOverlayPausedChange:   () => setSkeletonOverlayPaused((p) => !p),
    ballSampleMode,
    onBallSampleModeChange:          setBallSampleMode,
    onResetCropZoom:                 () => canvasRef.current?.resetCropZoom(),
    objMultiplierFrameCount,
    onObjMultiplierFrameCountChange: setObjMultiplierFrameCount,
    onObjMultiplierCapture:          handleObjMultiplierCapture,
    onObjMultiplierClear:            handleObjMultiplierClear,
    objMultiplierActive:             objMultiplierHasRegion,
    objMultiplierProgress,
    iconOnlyLayout:                  toolbarIconOnlyLayout,
    collapsed:                       !isMobile && toolbarCollapsed,
    onToggleCollapsed:               !isMobile ? toggleToolbarCollapsed : undefined,
    showCollapseControl:             !isMobile,
    onCleanSession:                  resetSession,
    dataColumnActive,
    skeletonLocked,
    onSkeletonLockToggle:            () => { setSkeletonLocked(false); setSkeletonWaitingForClick(true); canvasRef.current?.setSkeletonWaitingForClick(true); setProcessingStatus('Click on the player to refocus skeleton'); },
    // Data Column is a LIVE display toggle only. It never creates a snapshot —
    // snapshots come only from Create Snapshot / AI Detect (spec §4).
    onDataColumnToggle:              () => { columnOpenedBySkeletonRef.current = false; setDataColumnActive(v => !v); },
    onUndoMeasurement:               () => {
      setMeasurementColumn(prev => {
        const last = prev[prev.length - 1];
        if (last?.type === 'arrowAngle' || last?.type === 'angle' || last?.type === 'differential' || last?.type === 'ruler') {
          const aiTypes = new Set(['angle', 'arrowAngle', 'differential', 'ruler']);
          const nonAi = prev.filter(m => !aiTypes.has(m.type));
          setShowMeasurementOverlays(false);
          return nonAi;
        }
        return prev.slice(0, -1);
      });
    },
    onClearMeasurements:             () => { setMeasurementColumn([]); setProcessingStatus('Data column cleared'); },
    onAddNote:                       () => {
      const note = askNote((q) => prompt(q));
      if (!note) return;
      setMeasurementColumn(prev => [...prev, {
        id: `note-${Date.now()}`,
        ...note,
        type: 'note',
      }]);
    },
    measurementColumnItems:          measurementColumn,
    onDeleteMeasurement:             (id: string) => setMeasurementColumn(prev => prev.filter(m => m.id !== id)),
    onOpenPhases:                    () => { createSnapshotFromLive(); },
    onMetricsGenerate:               () => { setMetricsExportOpen(true); },
    onAutoDetectMeasurements:        async () => {
      // Prefer the Precision-AI-Track pose at the CURRENT frame (video-time
      // exact); fall back to the live cache — BY TIME, never by position.
      const vDet = videoRef.current;
      const bakedKps = vDet ? canvasRef.current?.getBakedPoseAt?.(vDet.currentTime) ?? null : null;
      const skFrames = canvasRef.current?.getSkeletonFrames?.() ?? [];
      if (!vDet) { setProcessingStatus('Load a video first'); return; }
      if (!bakedKps && skFrames.length === 0) { setProcessingStatus('Enable Skeleton and play the video first'); return; }
      // This used to take `skFrames[skFrames.length - 1]` — the newest entry by
      // ARRAY POSITION, with no check that it belongs to the frame on screen.
      // Detection on a paused frame is asynchronous (the 'seeked' handler starts
      // it; it lands 30-100 ms later), and this handler reads the cache
      // synchronously on click. So a coach who scrubbed to the next phase and hit
      // AI Detect straight away stored the PREVIOUS phase's pose into the new
      // snapshot: invisible live (the live/baked pose is what's displayed), but it
      // is the pose a Generate hold freezes — the misplaced skeleton from the
      // second snapshot onward. The cache is time-indexed; use the time.
      let kps = bakedKps ?? nearestCachedPose(skFrames, vDet.currentTime);
      if (!kps?.length) {
        // The detection for this frame may simply still be in flight — the 'seeked'
        // handler starts it and it lands 30-100 ms later, which is the whole reason
        // this bug existed. Give it one beat and re-check before detecting again:
        // waiting is both cheaper and safer than a second detection, which in
        // main-thread-fallback mode would contend for the same MoveNet instance
        // (lib/sharedPoseDetector is a module singleton and TFJS detectors are not
        // re-entrant). Same "give it one beat" the precision pass uses.
        setProcessingStatus('Reading the pose on this frame…');
        await new Promise((r) => setTimeout(r, 120));
        kps = nearestCachedPose(canvasRef.current?.getSkeletonFrames?.() ?? [], vDet.currentTime);
      }
      if (!kps?.length) {
        // Still nothing for THIS frame. Detect it on demand rather than storing a
        // pose from another moment. Time-boxed like every other AI Detect step, so
        // a cold model can never hang the button.
        const exact = await Promise.race([
          canvasRef.current?.detectPoseAtTime?.(vDet.currentTime) ?? Promise.resolve(null),
          new Promise<null>((res) => setTimeout(() => res(null), 3000)),
        ]);
        kps = exact ?? undefined;
      }
      if (!kps?.length) { setProcessingStatus('No skeleton on this frame — let the skeleton track the player here, then AI Detect'); return; }
      // Enrich with REAL foot keypoints (MediaPipe heel + toe) when the pose has
      // none — one-shot on the current frame, time-boxed so AI Detect never hangs.
      if (skeletonShowFootLine && videoRef.current && !kps.some((k) => k?.name === 'left_foot_index' || k?.name === 'right_foot_index')) {
        try {
          setProcessingStatus('Detecting feet…');
          const feet = await Promise.race([
            import('@/lib/mediapipePose').then((m) => m.detectFeetOnFrame(videoRef.current!)),
            new Promise<null>((res) => setTimeout(() => res(null), 2000)),
          ]);
          if (feet) {
            const { footPointsToKeypoints } = await import('@/lib/mediapipePose');
            const extra = footPointsToKeypoints(feet);
            if (extra.length) kps = [...kps, ...extra];
          }
        } catch { /* feet unavailable — the anatomical estimate still applies */ }
      }
      // Capture the LIVE column before snapshot creation (spec §6 step 1).
      const liveCol = scrubRetiredLabels(persistableRows(measurementColumnRef.current));
      // Step 2: compute AI measurements on the frozen pose.
      const { computePhaseMeasurements } = require('@/lib/biomechanics/measurements');
      const meas = computePhaseMeasurements('auto', 'AI Detect', 0, kps);
      const items: Array<(typeof measurementColumn)[number] & { value: number }> = [];
      if (meas.jointAngles.leftElbowDeg != null) items.push({ id: `ai-le-${Date.now()}`, label: 'L Elbow', value: Math.round(meas.jointAngles.leftElbowDeg), unit: '°', type: 'angle' });
      if (meas.jointAngles.rightElbowDeg != null) items.push({ id: `ai-re-${Date.now()}`, label: 'R Elbow', value: Math.round(meas.jointAngles.rightElbowDeg), unit: '°', type: 'angle' });
      if (meas.jointAngles.leftKneeDeg != null) items.push({ id: `ai-lk-${Date.now()}`, label: 'L Knee', value: Math.round(meas.jointAngles.leftKneeDeg), unit: '°', type: 'angle' });
      if (meas.jointAngles.rightKneeDeg != null) items.push({ id: `ai-rk-${Date.now()}`, label: 'R Knee', value: Math.round(meas.jointAngles.rightKneeDeg), unit: '°', type: 'angle' });
      // L/R Foot direction takes the slot the (retired, not-useful) L/R Shoulder
      // joint angles used to occupy. Included only when the Foot line skeleton
      // toggle is ON — AI Detect mirrors what the coach chose to display.
      if (skeletonShowFootLine) {
        if (meas.footDirection.leftFootDeg != null) items.push({ id: `ai-lf-${Date.now()}`, label: 'L Foot', value: Math.round(meas.footDirection.leftFootDeg), unit: '°', type: 'arrowAngle' });
        if (meas.footDirection.rightFootDeg != null) items.push({ id: `ai-rf-${Date.now()}`, label: 'R Foot', value: Math.round(meas.footDirection.rightFootDeg), unit: '°', type: 'arrowAngle' });
      }
      // Shoulder and hip line angles (L→R direction) + differential
      const lShoulder = kps[5], rShoulder = kps[6], lHip = kps[11], rHip = kps[12];
      let shoulderDeg: number | null = null;
      let hipDeg: number | null = null;
      if (lShoulder?.score >= 0.2 && rShoulder?.score >= 0.2) {
        shoulderDeg = Math.round(Math.atan2(rShoulder.y - lShoulder.y, rShoulder.x - lShoulder.x) * 180 / Math.PI);
        items.push({ id: `ai-sa-${Date.now()}`, label: 'Shoulder (L→R)', value: shoulderDeg, unit: '°', type: 'arrowAngle' });
      }
      if (lHip?.score >= 0.2 && rHip?.score >= 0.2) {
        hipDeg = Math.round(Math.atan2(rHip.y - lHip.y, rHip.x - lHip.x) * 180 / Math.PI);
        items.push({ id: `ai-ha-${Date.now()}`, label: 'Hip (L→R)', value: hipDeg, unit: '°', type: 'arrowAngle' });
      }
      if (shoulderDeg !== null && hipDeg !== null) {
        const diff = angleDifferenceDeg(shoulderDeg, hipDeg); // never more than 180: facing the camera both lie near ±180
        items.push({ id: `ai-shd-${Date.now()}`, label: 'Shoulder-Hip Diff', value: Math.round(diff), unit: '°', type: 'differential' });
      }
      // Head direction — only when its skeleton toggle is ON (mirrors display).
      const nose = kps[0], lEar = kps[3], rEar = kps[4];
      if (skeletonShowHeadDirection && nose?.score >= 0.2 && ((lEar?.score >= 0.2) || (rEar?.score >= 0.2))) {
        const earMidX = lEar?.score >= 0.2 && rEar?.score >= 0.2 ? (lEar.x + rEar.x) / 2 : (lEar?.score >= 0.2 ? lEar.x : rEar!.x);
        const earMidY = lEar?.score >= 0.2 && rEar?.score >= 0.2 ? (lEar.y + rEar.y) / 2 : (lEar?.score >= 0.2 ? lEar.y : rEar!.y);
        const headAngle = Math.round(((Math.atan2(nose.y - earMidY, nose.x - earMidX) * 180 / Math.PI) + 360) % 360);
        items.push({ id: `ai-hd-${Date.now()}`, label: 'Head Direction', value: headAngle, unit: '°', type: 'arrowAngle' });
      }
      if (meas.footSpacing?.absolutePx != null) items.push({ id: `ai-fd-${Date.now()}`, label: 'Foot Distance', value: Math.round(meas.footSpacing.absolutePx), unit: 'px', type: 'ruler' });
      // Racket angle — REAL detection first (COCO-SSD racket/bat near the dominant
      // wrist → wrist-to-implement-tip line), wrist-extension estimate as fallback.
      const rW = kps[10], lW = kps[9], rE = kps[8], lE = kps[7];
      const bodyCenter = (lShoulder?.score >= 0.2 && rShoulder?.score >= 0.2) ? (lShoulder.x + rShoulder.x) / 2 : 0;
      const domW = (rW?.score >= 0.2 && lW?.score >= 0.2) ? (Math.abs(rW.x - bodyCenter) > Math.abs(lW.x - bodyCenter) ? rW : lW) : (rW?.score >= 0.2 ? rW : lW);
      const domE = (rW?.score >= 0.2 && lW?.score >= 0.2) ? (Math.abs(rW.x - bodyCenter) > Math.abs(lW.x - bodyCenter) ? rE : lE) : (rW?.score >= 0.2 ? rE : lE);
      if (domW?.score >= 0.2) {
        let racketAngle: number | null = null;
        const v = videoRef.current;
        if (v && v.videoWidth > 0) {
          try {
            setProcessingStatus('Detecting racket…');
            const { detectTennisRacketNearHint } = await import('@/lib/racketCocoDetect');
            const vw = v.videoWidth, vh = v.videoHeight;
            const r = 0.14; // search square around the wrist (normalized)
            const hint = {
              x: Math.max(0, domW.x / vw - r), y: Math.max(0, domW.y / vh - r),
              w: Math.min(1, 2 * r), h: Math.min(1, 2 * r),
            };
            // Time-boxed: a cold model download must not hang AI Detect.
            const det = await Promise.race([
              detectTennisRacketNearHint(v, hint),
              new Promise<null>((res) => setTimeout(() => res(null), 2500)),
            ]);
            if (det && det.score >= 0.25) {
              // Implement tip = box point farthest from the wrist (corners + edge midpoints).
              const bx = det.box.x * vw, by = det.box.y * vh, bw = det.box.w * vw, bh = det.box.h * vh;
              const cand = [
                { x: bx, y: by }, { x: bx + bw, y: by }, { x: bx, y: by + bh }, { x: bx + bw, y: by + bh },
                { x: bx + bw / 2, y: by }, { x: bx + bw / 2, y: by + bh }, { x: bx, y: by + bh / 2 }, { x: bx + bw, y: by + bh / 2 },
              ];
              let tip = cand[0], dMax = -1;
              for (const c of cand) { const d = Math.hypot(c.x - domW.x, c.y - domW.y); if (d > dMax) { dMax = d; tip = c; } }
              racketAngle = Math.round(((Math.atan2(tip.y - domW.y, tip.x - domW.x) * 180 / Math.PI) + 360) % 360);
            }
          } catch { /* detection unavailable — fall back below */ }
        }
        // Fallback: dominant elbow→wrist extension.
        if (racketAngle == null && domE?.score >= 0.2) {
          racketAngle = Math.round(((Math.atan2(domW.y - domE.y, domW.x - domE.x) * 180 / Math.PI) + 360) % 360);
        }
        if (racketAngle != null) {
          items.push({ id: `ai-ra-${Date.now()}`, label: 'Racket Angle (est.)', value: racketAngle, unit: '°', type: 'arrowAngle' });
        }
      }
      if (items.length === 0) {
        setProcessingStatus('No measurements detected — ensure skeleton is tracking the player');
        return;
      }

      // Step 1: create the snapshot from LIVE — captures the frame screenshot,
      // drawings, and skeleton, and enters SNAPSHOT mode. (AI Detect captures at
      // creation so Generate stays read-only.)
      const newSnapId = createSnapshotFromLive();
      if (!newSnapId) return;
      // Light keeps ONE snapshot: the one AI Detect creates. A new AI Detect
      // replaces it rather than adding a second (multi-phase snapshots are Pro).
      if (!canUseFeature('multiSnapshot')) {
        setSnapshots(prev => prev.filter(s => s.id === newSnapId).map(s => ({ ...s, label: 'Snapshot 1', short: '1' })));
      }

      // Step 3: inject AI results — captured live column + AI measurements.
      const fullCol = [...liveCol, ...items];
      const skSnapshot = kps.map(k => ({ x: k.x, y: k.y, score: k.score ?? 0, name: k.name ?? '' }));
      const aiDetection: Record<string, number> = {};
      const jointAngles: Record<string, number> = {};
      for (const it of items) {
        if (it.type === 'angle') jointAngles[it.label] = it.value;
        aiDetection[it.label] = it.value;
      }
      setDataColumnActive(true);
      // Step 4: editable traced lines — angle arrows on skeleton joints.
      setShowMeasurementOverlays(true);
      setMeasurementColumn(fullCol);
      // Freeze the exact pose the angles were computed from so overlays align.
      canvasRef.current?.setSkeletonKeypoints?.(skSnapshot, 'snapshot');
      setSnapshots(prev => prev.map(s => s.id === newSnapId ? {
        ...s,
        column: fullCol,
        aiDetection,
        jointAngles,
        skeleton: skSnapshot,
        overlaysOn: true,
      } : s));
      setProcessingStatus(`AI detected ${items.length} measurements`);
      emitTourSignal('ai-angles-detected');
    },
    onScreenshotSave:                () => { void handleScreenshotSave(); },
    screenshotSaving,
    onSaveReport:                    () => (canUseFeature('saveToPlayer') ? setSessionSaveModalOpen(true) : setUpgradeFeature('saveToPlayer')),
    saveReportEnabled:               sessionDraftHasContent,
    drawContextActive,
    onExitDrawContext:               exitDrawContext,
    onOpenDrawContext:               () => {
      // Opening Style should also put the canvas in a drawing tool, otherwise
      // the Style row highlights but activeTool stays 'select' and nothing draws.
      if (DRAW_CONTEXT_TOOLS.includes(activeTool)) setDrawContextActive(true);
      else handleToolChange('pen');
    },
    ...(isMobile
      ? {
          precisionDrawEnabled,
          // Withholding the callback is what hides the toolbar's Precision row
          // (ToolPalette renders it only when onPrecisionDrawToggle is present).
          onPrecisionDrawToggle: precisionAvailable ? handlePrecisionDrawToggle : undefined,
          onShowPrecisionInstructions: showPrecisionInstructionsAgain,
        }
      : {}),
    phoneLayout:                     reelsDesktopEarly,
    compactToolbarChrome:            compactToolbarRail,
    // Spec: EVERY layout has the expand/collapse arrow. 9:16 (phone/tablet or
    // desktop-reels) starts collapsed and expands labels via this toggle —
    // previously mobile got no toggle at all.
    toolbarLabelsExpanded,
    onToggleToolbarLabels:             () => setToolbarLabelsExpanded((v) => !v),
    ...(compactToolbarRail
      ? {
          iconOnlyLayout: true,
          denseMobile: true,
          collapsed: true,
          // Keep chevron on desktop-collapsed compact rail so the user can expand back;
          // hide it only when we are truly in a phone/tablet strip layout.
          showCollapseControl: !phoneToolbarLayout && !isMobile,
          onToggleCollapsed: !phoneToolbarLayout && !isMobile ? toggleToolbarCollapsed : undefined,
        }
      : {}),
    recordingHubContent: (
      <RecordingHubContent
        getCanvas={getCanvas}
        layoutMode={layoutMode as 'youtube' | 'reels'}
        onLayoutChange={setLayoutMode}
        onScreenshotEntireArea={handleScreenshotEntireArea}
        onScreenshotSelectArea={handleScreenshotSelectArea}
        webcamActive={webcamActive}
        onWebcamToggle={() => void toggleWebcam()}
        micActive={micActive}
        micMuted={micMuted}
        onMicToggle={toggleMic}
        webcamCutout={webcamCutout}
        onWebcamCutoutChange={setWebcamCutout}
        webcamPipMode={webcamPipMode}
        onWebcamPipModeChange={setWebcamPipMode}
        onResetRecordingSettings={handleResetRecordingSettings}
        hubCaptureLoading={hubCaptureLoading}
        hubCaptureTarget={hubCaptureTarget}
        hubCaptureIsActive={captureBusy && embedCapturePanelId === hubCaptureTarget}
        onHubCaptureCancel={handleHubCaptureCancel}
        captureDownloadStatus={captureDownloadStatus}
        onDownloadCapture={handleDownloadCaptureBlob}
        onDismissCaptureDownload={handleDismissCaptureDownload}
        hubIconOnly={compactToolbarRail && !toolbarLabelsExpanded}
        hubLabelsExpanded={toolbarLabelsExpanded}
        onToggleHubLabels={() => setToolbarLabelsExpanded((v) => !v)}
        captureBusy={captureBusy || embedCaptureRecording}
        onRecordingError={setProcessingStatus}
      />
    ),
  } satisfies React.ComponentProps<typeof ToolPalette>;

  const hasVideoAContent = useMemo(
    () => !!(videoSrc || youtubeVideoIdA || genericEmbedSrcA),
    [videoSrc, youtubeVideoIdA, genericEmbedSrcA],
  );

  /** Uploaded MP4/WebM — native <video> shows frames; canvas composites StroMotion layers when masks exist. */
  const html5FileUpload = Boolean(videoSrc && !youtubeVideoIdA && !genericEmbedSrcA);
  const stroDraftPreviewActive = Boolean(
    stroMotionActive &&
    stroMotionHtml5Only &&
    stroMotionDraft &&
    countFramesWithPreviewMask(stroMotionDraft.frames) > 0 &&
    !stroSelectingObject &&
    stroEditingFrameIndex === null,
  );
  const stroCompositeActive = stroDraftPreviewActive;
  // During StroMotion "Select Area" the rubber-band box is drawn on the overlay
  // canvas; if the native <video> underlay stays on top (zIndex 1) the box is
  // hidden behind it. Paint the video onto the canvas instead so the selection
  // is visible and the click/drag lands on the canvas.
  const useNativeHtml5Video = html5FileUpload && !stroCompositeActive && !stroSelectingObject && !exportForceVideoPaint;
  const paintVideoOnCanvasA = Boolean(
    (html5FileUpload && stroCompositeActive) ||
    (html5FileUpload && stroSelectingObject) ||
    (html5FileUpload && exportForceVideoPaint) ||
    (embedLiveVideoA && (!!youtubeVideoIdA || !!genericEmbedSrcA)),
  );
  const html5VideoStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    pointerEvents: 'none',
    zIndex: useNativeHtml5Video ? 1 : 0,
    transform: 'translateZ(0)',
    WebkitTransform: 'translateZ(0)',
  };

  /** Enter AB sync as soon as slot B is filled so compare mode is obvious. */
  useEffect(() => {
    if (hasVideoAContent && hasVideoBContent) {
      setPlaybackTarget('AB');
    }
  }, [hasVideoAContent, hasVideoBContent]);

  const slotActionsOnDark = layoutMode === 'reels';

  const slotPillStyle = (variant: 'remove' | 'add'): React.CSSProperties => ({
    pointerEvents: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 34,
    minWidth: variant === 'add' ? 34 : undefined,
    padding: variant === 'add' ? '6px 10px' : '6px 12px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
    touchAction: 'manipulation',
    border:
      variant === 'add'
        ? '1px solid rgba(52,199,89,0.65)'
        : '1px solid rgba(255,255,255,0.35)',
    // PERF: no backdrop-filter anywhere over the video. A live blur makes the
    // compositor re-blur its backdrop on EVERY presented video frame, which is
    // what made playback stutter and scrubbing/stepping feel unresponsive.
    // A slightly more opaque translucent fill reads the same over moving video.
    background:
      variant === 'add' ? 'rgba(52,199,89,0.78)' : 'rgba(0,0,0,0.72)',
    color: '#fff',
    boxShadow: '0 2px 10px rgba(0,0,0,0.35)',
  });

  /**
   * The top-right action row of video panel A — the same spot on every tool
   * screen. Holds the recording controls while a recording runs (even with no
   * video loaded, since recording can start from an empty canvas) and the
   * Remove A / Add B slot actions whenever there is a video.
   */
  const renderVideoSlotPills = () => {
    if (!hasVideoAContent && !recordingControlsActive) return null;
    return (
      <div
        role="group"
        aria-label="Video slot actions"
        data-tour-id="tour-video-ab"
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          zIndex: 110,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          justifyContent: 'flex-end',
          pointerEvents: 'none',
          maxWidth: 'calc(100% - 16px)',
        }}
      >
        <RecordingControls iconOnly={phoneToolbarLayout} />
        {hasVideoAContent ? (
          <button
            type="button"
            onClick={removeVideoA}
            title="Remove Video A"
            style={slotPillStyle('remove')}
          >
            <Trash2 size={16} strokeWidth={2.25} aria-hidden />
            {phoneToolbarLayout ? null : 'Remove A'}
          </button>
        ) : null}
        {hasVideoAContent && !hasVideoBContent ? (
          <button
            type="button"
            onClick={handleAddVideoB}
            title="Add Video B"
            style={slotPillStyle('add')}
          >
            <Plus size={16} strokeWidth={2.5} aria-hidden />
            {phoneToolbarLayout ? '+B' : 'Add B'}
          </button>
        ) : null}
      </div>
    );
  };

  const renderToolbarRail = () => {
    if (!showToolbarRail) return null;
    const phoneExpanded = compactToolbarRail && toolbarLabelsExpanded;
    const paletteProps = {
      ...toolPaletteBaseProps,
      mobileChrome: isMobile && showMobileToolStrip,
    };
    // PHONE ONLY: the rail keeps a fixed footprint in the layout and the labels open OVER
    // the video. Growing the rail in the flow resized the canvas on every frame of the 200 ms
    // width transition, and each resize re-composited every Motion Layer at native size
    // (measured: 5 composites, 79 MiB of readbacks and a 2 s block per tap).
    // Not only on a phone: any device that gets the narrow phone-style rail (a touch tablet up to 1024 px wide, a narrow desktop
    // window, the desktop 9:16 preview) needs the labels to open OVER the video too. With `phoneGate` alone (the phone memory
    // check) an iPad in portrait kept the 60 px rail with overflow hidden: the button flipped and the labels were cut off.
    const railOverlay = (phoneGate || phoneToolbarLayout) && compactToolbarRail;
    return (
      <aside
        ref={tempDebugAsideElRef} /* TEMP-DEBUG: direct handle to read real rendered rail width — remove later */
        data-tour-id="video-toolbar"
        className="anglemotion-video-toolbar"
        style={{
          flexShrink: 0,
          width: railOverlay ? TOOLBAR_MOBILE_W : toolbarWidthPx,
          transition: railOverlay ? 'none' : 'width 200ms ease',
          position: railOverlay ? 'relative' : undefined,
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          overflow: railOverlay ? 'visible' : 'hidden',
          zIndex: 80,
          background: '#FFFFFF',
          borderRight: '1px solid #D1D1D6',
          boxShadow: 'none',
        }}
      >
        <div
          data-testid={phoneExpanded ? 'toolbar-expanded-overlay' : undefined}
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            padding: isMobile ? '4px 4px' : '6px 4px',
            ...(railOverlay
              ? {
                  position: 'absolute' as const,
                  top: 0,
                  // Ends above the timeline / play controls under it (measured; 0 when nothing is under the rail).
                  bottom: toolbarOverlayBottom,
                  left: 0,
                  // Expanded labels open at their own width: toolbarWidthPx is the 60 px rail on a phone, which is
                  // what made the expanded toolbar a 60 px strip with its labels cut off (since #119).
                  width: railOverlayWidth(toolbarLabelsExpanded, toolbarWidthPx, TOOLBAR_COMPACT_EXPANDED_W),
                  boxSizing: 'border-box' as const,
                  background: '#FFFFFF',
                  borderRight: '1px solid #D1D1D6',
                  boxShadow: toolbarLabelsExpanded ? '2px 0 12px rgba(0,0,0,0.18)' : 'none',
                  transition: 'width 200ms ease',
                }
              : null),
          }}
        >
          <ToolPalette {...paletteProps} />
        </div>
      </aside>
    );
  };

  return (
    <div
      className="anglemotion-analysis-root"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100dvh',
        minHeight: 0,
        overflow: 'hidden',
        // Installed app only: keep the toolbar and the right-hand controls clear of the camera island
        // in landscape (browser tabs already do this themselves; see lib/standaloneDisplay.ts).
        ...(standaloneApp ? { paddingLeft: 'env(safe-area-inset-left, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)', boxSizing: 'border-box' as const } : null),
        background: '#FFFFFF',
        color: '#1D1D1F',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
    >
      {restartNotice && (
        <div
          role="status"
          // Tap anywhere on the notice to dismiss it. It sits BELOW the status bar / camera island (safe area): at top: 8 the
          // close button was under the status bar on an iPhone Home Screen app, where taps do not reach the page.
          onClick={() => setRestartNotice(null)}
          style={{
            position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 8px)', left: 8, right: 8, zIndex: 100000,
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 4px 8px 12px', borderRadius: 10, cursor: 'pointer',
            background: 'rgba(255,255,255,0.97)', color: '#1D1D1F',
            border: '1px solid #D1D1D6', boxShadow: '0 2px 10px rgba(0,0,0,0.2)',
            fontSize: 13, lineHeight: 1.35,
          }}
        >
          <span style={{ flex: 1 }}>{restartNotice}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={(e) => { e.stopPropagation(); setRestartNotice(null); }}
            style={{ border: 'none', background: 'transparent', fontSize: 24, lineHeight: 1, width: 44, height: 44, flexShrink: 0, cursor: 'pointer', color: '#1D1D1F' }}
          >
            ×
          </button>
        </div>
      )}
      {phoneGate && !videoSrc && <React.Suspense fallback={null}><CarryOn closed={!!restartNotice} onCarryOn={carryOnAnalysis} /></React.Suspense>}
      {autoSwingOn && (
        <AutoSwingPathHost
          videoSrc={autoSwingOffered ? videoSrc : null}
          getVideo={() => videoRef.current}
          section={selectedSection(metricsSectionStart, metricsSectionEnd, stroVideoDuration)}
          setSection={(r) => { setMetricsSectionStart(r.start); setMetricsSectionEnd(r.end); setMetricsTrimUserAdjusted(true); }}
          showHandles={() => setMetricsSectionOpened(true)}
          addSwingPath={(pts, times) => canvasRef.current?.addSwingPath(pts, times) ?? false}
          addSwingPieces={(pts, times, breaks) => canvasRef.current?.addSwingPieces(pts, times, breaks) ?? false}
          poseAt={(t) => canvasRef.current?.getBakedPoseNear?.(t, 0.1) ?? null}
          lockedBox={() => (skeletonLockedRef.current ? canvasRef.current?.getLockTarget?.()?.box ?? null : null)}
          setRacketOverlay={(draw) => canvasRef.current?.setRacketOverlay(draw)}
          onDone={setProcessingStatus}
          onState={setAutoSwingPath}
        />
      )}
      {precisionDialog && (
        <PrecisionTrackDialog
          sectionSec={precisionDialog.sectionSec}
          wholeSec={precisionDialog.wholeSec}
          onConfirm={handleConfirmPrecisionTrack}
          onCancel={() => setPrecisionDialog(null)}
        />
      )}

      {/* ── Hidden decoders — slot B + webcam; slot A video lives in the panel ── */}
      <video
        ref={videoRefB}
        src={videoSrcB ?? undefined}
        crossOrigin={videoSrcB?.startsWith('/api/') ? 'anonymous' : undefined}
        playsInline
        {...WEBKIT_PLAYSINLINE}
        muted
        preload="auto"
        style={hiddenDecoderVideoStyle}
        onLoadedMetadata={() => {
          const v = videoRefB.current;
          if (v) {
            setVideoBDuration(v.duration);
            setVideoBLoaded(true);
          }
        }}
      />
      <video
        ref={webcamVideoRef}
        playsInline
        muted
        style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 1, height: 1, top: -9999, left: -9999 }}
      />

      {/* ── Main layout: toolbar rail + canvas (no overlay) ── */}
      <div
        style={{
          display: 'flex',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          background: layoutMode === 'reels' ? '#000' : '#0b0b0c',
        }}
      >
        <ReelsDesktopShell enabled={reelsDesktop}>
          {renderToolbarRail()}
          <main
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              minWidth: 0,
              paddingTop: 'env(safe-area-inset-top, 0px)',
              width: '100%',
            }}
          >
          {contextPlayerId ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '8px 14px',
                background: 'rgba(0,122,255,0.12)',
                borderBottom: '1px solid rgba(0,122,255,0.25)',
                flexShrink: 0,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>
                Session for {contextPlayerName ?? 'player'}
                {contextSessionId ? (
                  <span style={{ marginLeft: 8, fontWeight: 400, opacity: 0.75, fontSize: 11 }}>
                    (draft)
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => router.push(`/players/${contextPlayerId}`)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.2)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                View player
              </button>
            </div>
          ) : null}
          <div
            style={{
              flex: layoutMode === 'reels' ? '0 0 auto' : 1,
              position: 'relative',
              minHeight: 0,
              background: '#000',
              display: 'flex',
              flexDirection: layoutMode === 'reels' ? 'column' : 'row',
              justifyContent: layoutMode === 'reels' ? 'center' : undefined,
              alignItems: layoutMode === 'reels' ? 'center' : undefined,
              alignSelf: layoutMode === 'reels' ? 'center' : undefined,
              overflow: reelsDesktop ? 'hidden' : layoutMode === 'reels' ? 'auto' : 'hidden',
              padding: 0,
              ...(layoutMode === 'reels'
                ? isMobile
                  ? {
                      // Fill the space left by the toolbar rail in the flex row.
                      // (100dvw here overflowed by the rail width, clipping the
                      // canvas and adding horizontal scroll.)
                      width: '100%',
                      minWidth: 0,
                      height: '100dvh',
                      maxHeight: '100dvh',
                      borderRadius: 0,
                      border: 'none',
                      boxShadow: 'none',
                      margin: 0,
                    }
                  : reelsDesktop
                    ? {
                        width: '100%',
                        height: '100%',
                        maxHeight: '100%',
                        borderRadius: 0,
                        border: 'none',
                        boxShadow: 'none',
                        margin: 0,
                      }
                    : {
                        width: 'calc(100dvh * 9 / 16)',
                        maxWidth: '100vw',
                        height: '100dvh',
                        maxHeight: '100dvh',
                        aspectRatio: '9 / 16',
                        borderRadius: 0,
                        border: 'none',
                        boxShadow: 'none',
                        margin: '0 auto',
                      }
                : { width: '100%' }),
              // In desktop reels A/B compare the playback dock (absolute, bottom:0
              // of this container) would otherwise overlay the lower panel. Reserve
              // its measured height so both stacked panels stay clear of the dock.
              // Always present (0 when unused) — removing the property mid-rerender
              // alongside the `padding` shorthand triggers React style warnings.
              paddingBottom: reelsDesktop && hasVideoBContent ? toolbarBottomReservePx : 0,
            }}
          >
            <div
              style={{
                flex: 1,
                minHeight: 0,
                minWidth: 0,
                width: '100%',
                display: 'flex',
                flexDirection: layoutMode === 'reels' ? 'column' : 'row',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
            {/* Slot A: video panel + side-by-side actions when B is empty */}
            <div
              style={{
                flex: layoutMode === 'reels' ? '1 1 0' : 1,
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0,
                minHeight: layoutMode === 'reels' ? 0 : undefined,
                overflow: 'hidden',
              }}
            >
            <div
              style={{
                flex: 1,
                position: 'relative',
                minWidth: 0,
                minHeight: 0,
                overflow: 'hidden',
              }}
            >
              <div
                ref={attachPanelAContainer}
                style={{
                  width: '100%',
                  height: '100%',
                  position: 'relative',
                  paddingLeft: panelToolbarInset,
                }}
                onDragOver={handleDragOverA}
                onDragLeave={handleDragLeaveA}
                onDrop={handleDropA}
              >
                {/* In-panel decoder — visible for uploads; canvas composites embeds / StroMotion */}
                <video
                  ref={videoRef}
                  src={videoSrc ?? undefined}
                  crossOrigin={videoSrc?.startsWith('/api/') ? 'anonymous' : undefined}
                  playsInline
                  {...WEBKIT_PLAYSINLINE}
                  muted
                  preload="auto"
                  style={html5VideoStyle}
                />
                <CanvasOverlay
                  ref={canvasRef}
                  videoRef={videoRef}
                  webcamVideoRef={webcamVideoRef}
                  renderVideo={paintVideoOnCanvasA}
                  nativeVideoUnderlay={useNativeHtml5Video}
                  transparentWhenNoVideo={
                    useNativeHtml5Video ||
                    (!paintVideoOnCanvasA &&
                      (!hasVideoAContent ||
                        ((!!youtubeVideoIdA || !!genericEmbedSrcA) && !embedLiveVideoA)))
                  }
                  youtubePose={
                    youtubeVideoIdA && !embedLiveVideoA
                      ? { videoId: youtubeVideoIdA, controllerRef: playbackControllerARef }
                      : undefined
                  }
                  activeTool={activeTool}
                  drawingOptions={drawingOptions}
                  containerWidth={canvasSize.width}
                  containerHeight={canvasSize.height}
                  ballTrailMode={ballTrailMode}
                  skeletonEnabled={skeletonEnabled && markupTarget === 'A'}
                  parkLiveEngines={stroMotionActive && racketWorkerEnabled() && !skeletonConfirmOpen && !skeletonWaitingForClick && !(typeof window !== 'undefined' && (window as unknown as { __noPark?: boolean }).__noPark)}
                  /* NOT while the coach is aiming the skeleton ("Click the player — Lock"): that step needs the live engine; parked, the skeleton ignored the click (real iPhone 2026-11-10). */
                  skeletonDrawEnabled={skeletonEnabled && markupTarget === 'A' && !skeletonOverlayPaused}
                  ballTrailEnabled={ballTrailEnabled}
                  onProcessingStatus={setProcessingStatus}
                  skeletonKeepAlive={skeletonOn}
                  skeletonLocked={skeletonLocked}
                  skeletonWaitingForClick={skeletonWaitingForClick}
                  onSkeletonFocusSet={() => { setSkeletonWaitingForClick(false); setSkeletonConfirmOpen(false); setSkeletonLocked(true); }}
                  onSkeletonAnglesUpdate={handleSkeletonAnglesUpdate}
                  poseMode={analysisMode.kind}
                  showMeasurementOverlays={showMeasurementOverlays && isNearActivePhase}
                  measurementColumnItems={dataColumnVisible ? columnOnPicture : null}
                  columnInVideo={videoColumnShown}
                  measurementColumnTitle={measurementColumnTitle}
                  measurementColumnPos={measurementColumnPos}
                  onMeasurementColumnDrag={setMeasurementColumnPos}
                  onMeasurementColumnRect={setMeasurementColumnRect}
                  columnDeleteMode={columnDeleteMode}
                  hiddenOverlayIds={hiddenOverlayIds}
                  onActiveOverlayChange={setSelectedOverlayId}
                  onMeasurementItemDelete={(id) => {
                    setMeasurementColumn(prev => {
                      const next = prev.filter(m => m.id !== id);
                      if (next.length === 0) setColumnDeleteMode(false);
                      return next;
                    });
                  }}
                  onMeasurementItemEdit={(id, newValue) => {
                    setMeasurementColumn(prev => prev.map(m =>
                      m.id === id ? { ...m, value: newValue } : m
                    ));
                  }}
                  onOverlayAngleEdit={(overlayId, deg) => {
                    // BUG 1: dragging an AI overlay line updates its column value
                    // (+ the derived Shoulder-Hip Diff). The column→snapshot
                    // auto-save persists it to the active snapshot only.
                    const labelMap: Record<string, string> = {
                      shoulder: 'Shoulder (L→R)', hip: 'Hip (L→R)', head: 'Head Direction',
                      lfoot: 'L Foot', rfoot: 'R Foot', racket: 'Racket Angle (est.)',
                    };
                    const label = labelMap[overlayId];
                    if (!label) return;
                    setMeasurementColumn(prev => {
                      let next = prev.map(m => m.label === label ? { ...m, value: deg } : m);
                      const sh = next.find(m => m.label === 'Shoulder (L→R)')?.value;
                      const hp = next.find(m => m.label === 'Hip (L→R)')?.value;
                      if (sh != null && hp != null) {
                        next = next.map(m => m.label === 'Shoulder-Hip Diff' ? { ...m, value: angleDifferenceDeg(sh, hp) } : m);
                      }
                      return next;
                    });
                  }}
                  onMeasurementAdd={() => {
                    if (askAboutLastDrawing()) return;
                    const note = askNote((q) => prompt(q));
                    if (note) setMeasurementColumn(prev => [...prev, { id: `n-${Date.now()}`, ...note, type: 'note' }]);
                  }}
                  onMeasurementRemoveLast={() => setMeasurementColumn(prev => prev.slice(0, -1))}
                  onMeasurementCommit={(m) => {
                    // ANGLE DIFFERENTIAL owns the next two angle arrows: capture
                    // them straight into the column, no naming modal, and emit
                    // the difference automatically once the second one lands.
                    if (angleDiffState && m.type === 'arrowAngle') {
                      if (angleDiffState.first === null) {
                        setMeasurementColumn(prev => [...prev, {
                          id: `ad-${Date.now()}-1`, label: 'Angle 1',
                          value: m.value, unit: '°', type: 'arrowAngle',
                        }]);
                        setAngleDiffState({ first: m.value });
                        emitTourSignal('angle-diff-first');
                      } else {
                        const diff = angleDifferenceDeg(angleDiffState.first, m.value);
                        setMeasurementColumn(prev => [
                          ...prev,
                          { id: `ad-${Date.now()}-2`, label: 'Angle 2', value: m.value, unit: '°', type: 'arrowAngle' },
                          { id: `ad-${Date.now()}-d`, label: 'Angle differential', value: diff, unit: '°', type: 'differential' },
                        ]);
                        setAngleDiffState(null);
                        emitTourSignal('angle-diff-done');
                      }
                      return;
                    }
                    // No modal per drawing: remember it, the column's "+" asks about the last one (lib/columnPrompt.ts).
                    if (dataColumnVisible) setLastMeasurement(m);
                  }}
                  isRecording={isRecording}
                  suppressWebcamPipWhileRecording={suppressWebcamPipWhileRecording}
                  registerWebcamPipPresentation={registerWebcamPipPresentation}
                  circleSpinning={circleSpinning}
                  outlineEraserSize={outlineEraserSize}
                  styleMode={styleMode}
                  onStyleSelectionChange={setStyleSelection}
                  webcamPipMode={webcamPipMode}
                  webcamOpacity={webcamOpacity}
                  webcamActive={webcamActive && markupTarget !== 'B'}
                  stroMotionResult={null}
                  stroMotionDraft={stroMotionDraft}
                  stroMotionCanvasPreview={stroDraftPreviewActive}
                  stroMotionUseExportMasks={stroAllFramesExportReady || stroMotionStatus === 'ready'}
                  stroMotionBackground={stroBackground}
                  stroMotionVideoOrder={stroVideoOrder}
                  stroMotionGhostOpacity={stroGhostOpacity}
                  stroMotionLayerMode={stroLayerMode}
                  stroMotionLayersBehind={stroLayersBehind}
                  stroMotionEndPlate={stroEndPlate}
                  stroMotionSubjectBox={null}
                  stroMotionFrameStops={stroMotionFrameStopsForCanvas}
                  stroMotionVisibleCount={stroVisibleCount}
                  stroMotionShowSkeleton={stroShowSkeleton}
                  skeletonShowAngles={skeletonShowAngles}
                  skeletonShowHeadLine={skeletonShowHeadLine}
                  skeletonShowHeadDirection={skeletonShowHeadDirection}
                  skeletonShowFootLine={skeletonShowFootLine}
                  aiTrackFootLines={aiTrackFootLines}
                  onFootLineLiveUnsupported={handleFootLineLiveUnsupported}
                  skeletonClassicColors={skeletonClassicColors}
                  skeletonParts={skeletonParts}
                  ballSampleMode={ballSampleMode}
                  suppressTabCaptureMirror={
                    embedLiveVideoA && (!!youtubeVideoIdA || !!genericEmbedSrcA)
                  }
                  webcamCutout={webcamCutout}
                  precisionTouchDraw={precisionAvailable && precisionDrawEnabled}
                  onPrecisionHoldActivate={precisionAvailable ? handlePrecisionHoldActivate : undefined}
                  onPrecisionDeactivate={precisionAvailable ? handlePrecisionDeactivate : undefined}
                  webcamPipMobileChrome={isMobile}
                  webcamPipBottomInsetPx={toolbarBottomReservePx}
                  showTourHelpInZoomCluster={toursEnabled}
                  poseFrameSkip={hasVideoBContent ? 1 : 0}
                  compareMode={hasVideoBContent}
                  watermarkMode={hasVideoBContent ? 'small' : 'full'}
                  panModeEnabled={panModeEnabled}
                  handPanActive={handPanActive}
                  onHandPanToggle={toggleHandPan}
                  onPrecisionToggle={precisionAvailable ? handlePrecisionButton : undefined}
                  onPanModeToggle={() => setPanModeEnabled((p) => !p)}
                  onObjMultiplierRegionSelected={() => setObjMultiplierHasRegion(true)}
                  videoSourceKey={videoSrc}
                />
                {/* Stays mounted while it has measurement lines, display only once the ruler is closed. Keyed by the clip so a new video starts clean. */}
                {(activeTool === 'ruler' || rulerLineCount > 0) && (
                  <RulerOverlay
                    key={videoSrc ?? 'no-video'}
                    active={activeTool === 'ruler'}
                    getView={rulerGetView}
                    onLinesChange={setRulerLineCount}
                    precisionRequested={precisionDrawEnabled}
                    containerWidth={canvasSize.width}
                    containerHeight={canvasSize.height}
                    onClose={() => setActiveTool('select')}
                    calibration={rulerCalibration}
                    onCalibrationChange={(cal) =>
                      setRulerCalibration(cal ? { ...cal, videoKey: videoSrc } : null)}
                    unitSystem={rulerUnitSystem}
                    onUnitSystemChange={setRulerUnitSystem}
                    compact={isMobile}
                    precisionAvailable={precisionAvailable}
                    onMeasurement={(value, unit) => {
                      if (dataColumnActive) setLastMeasurement({ type: 'ruler', value, unit });
                    }}
                  />
                )}
                {/* One clear Delete for the selected snapshot or AI angle, and the Undo toast after it. */}
                <SelectedItemDeleteBar
                  selectedLabel={selectedAngleRow ? (OVERLAY_LABEL[selectedOverlayId ?? ''] ?? selectedAngleRow.row.label) : (activeSnapshot ? activeSnapshot.label : null)}
                  blockedReason={deleteBlocked}
                  onDelete={deleteSelected}
                  deletedLabel={lastDeleted ? lastDeleted.label : null}
                  onUndo={undoDelete}
                />
                {/* Data column HTML overlay buttons — anchored to the live
                    canvas-drawn column rect so they track drag + resize exactly. */}
                {dataColumnVisible && measurementColumnRect && (
                  <div style={{
                    position: 'absolute',
                    left: measurementColumnRect.x,
                    // Under a narrow column these buttons took the touch meant for its resize corner: they start below the corner's 22 px (KNOWN_ISSUES 119).
                    top: measurementColumnRect.y + measurementColumnRect.h + (isMobile && measurementColumnRect.w < 3 * 34 + 22 ? 22 : 4),
                    zIndex: 15,
                    pointerEvents: 'none',
                  }}>
                    {/* + and − toggle buttons — sit just under the column */}
                    <div style={{
                      display: 'flex', gap: isMobile ? 0 : 4, marginLeft: isMobile ? -6 : 0, pointerEvents: 'auto',
                    }}>
                      <button type="button" title={lastMeasurement ? 'Add your last drawing to the column' : 'Add a note to the column'} aria-label={lastMeasurement ? 'Add last drawing to the column' : 'Add a note to the column'} onClick={() => {
                        setColumnDeleteMode(false);
                        if (askAboutLastDrawing()) return;
                        const note = askNote((q) => prompt(q));
                        if (note) setMeasurementColumn(prev => [...prev, { id: `n-${Date.now()}`, ...note, type: 'note' }]);
                      }} style={columnButton}><span style={{ ...columnChip, background: lastMeasurement ? '#007AFF' : 'rgba(0,0,0,0.6)', color: '#fff' }}>+</span></button>
                      <button type="button" title="Remove a row" aria-label="Remove a row" aria-pressed={columnDeleteMode} onClick={() => setColumnDeleteMode(d => !d)} style={columnButton}><span style={{ ...columnChip, background: columnDeleteMode ? '#FF3B30' : 'rgba(0,0,0,0.6)', color: columnDeleteMode ? '#fff' : '#FF6961' }}>−</span></button>
                      <button type="button" title="Hide the data column" aria-label="Hide the data column" onClick={() => { columnOpenedBySkeletonRef.current = false; setDataColumnActive(false); if (videoColumnShown) setAaColumnClosed((n) => n + 1); }} style={columnButton}><span style={{ ...columnChip, background: 'rgba(0,0,0,0.6)', color: '#fff' }}>×</span></button>
                    </div>
                    {columnDeleteMode && (
                      <div style={{ marginTop: 4, fontSize: 10, color: '#FF9F9F', pointerEvents: 'none', whiteSpace: 'nowrap' }}>
                        Tap a row to delete
                      </div>
                    )}
                  </div>
                )}
                {!(videoSrc || youtubeVideoIdA || genericEmbedSrcA) ? (
                  urlLoadPhase && urlTarget === 'A' ? (
                    <div style={{
                      position: 'absolute', inset: layoutMode === 'reels' ? 0 : 16,
                      display: 'flex', flexDirection: 'column',
                      alignItems: 'center', justifyContent: 'center',
                      gap: 16,
                      pointerEvents: 'none',
                      zIndex: 10,
                      background: 'transparent',
                    }}>
                      <div style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                        gap: 16, borderRadius: layoutMode === 'reels' ? 0 : 20,
                        background: layoutMode === 'reels' ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.96)',
                        padding: 24, pointerEvents: 'none',
                      }}>
                      <svg width="40" height="40" viewBox="0 0 40 40" style={{ animation: 'spin 1s linear infinite' }}>
                        <circle cx="20" cy="20" r="16" fill="none" stroke="#007AFF" strokeWidth="3" strokeDasharray="75" strokeDashoffset="20" strokeLinecap="round" />
                      </svg>
                      <span style={{ fontSize: 15, fontWeight: 500, color: layoutMode === 'reels' ? '#fff' : '#1D1D1F', textAlign: 'center', maxWidth: 280 }}>
                        {urlLoadPhase}
                      </span>
                      </div>
                    </div>
                  ) : urlLoadError && urlTarget === 'A' ? (
                    <div style={{
                      position: 'absolute', inset: layoutMode === 'reels' ? 0 : 16,
                      display: 'flex', flexDirection: 'column',
                      alignItems: 'center', justifyContent: 'center',
                      gap: 14,
                      pointerEvents: 'none',
                      zIndex: 10,
                      background: 'transparent',
                    }}>
                      <div style={{
                        display: 'flex', flexDirection: 'column',
                        alignItems: 'center', justifyContent: 'center',
                        gap: 14,
                        borderRadius: layoutMode === 'reels' ? 0 : 20,
                        background: layoutMode === 'reels' ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.96)',
                        padding: 24,
                        pointerEvents: 'none',
                      }}>
                      <div style={{ fontSize: 14, color: '#CC3333', textAlign: 'center', lineHeight: 1.5, maxWidth: 320 }}>
                        {urlLoadError}
                      </div>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <button
                          onClick={() => { setUrlLoadError(null); handleUrlSubmit(); }}
                          style={{ padding: '8px 20px', borderRadius: 10, border: 'none', background: '#007AFF', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer', pointerEvents: 'auto' }}
                        >
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => { setUrlLoadError(null); triggerVideoUploadA(); }}
                          style={{ padding: '8px 20px', borderRadius: 10, border: '1px solid #D1D1D6', background: '#fff', color: '#1D1D1F', fontSize: 14, fontWeight: 500, cursor: 'pointer', pointerEvents: 'auto' }}
                        >
                          Upload instead
                        </button>
                      </div>
                      </div>
                    </div>
                  ) : (
                  <div style={{
                    position: 'absolute', inset: layoutMode === 'reels' ? 0 : 16,
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center',
                    pointerEvents: 'none',
                    zIndex: 120,
                    background: 'transparent',
                  }}>
                    {webcamActive ? (
                      <button
                        type="button"
                        data-tour-id="tour-load"
                        onClick={triggerVideoUploadA}
                        style={{
                          position: 'absolute',
                          top: layoutMode === 'reels' ? 12 : 0,
                          left: '50%',
                          transform: 'translateX(-50%)',
                          minHeight: 40,
                          padding: '0 16px',
                          borderRadius: 12,
                          border: '1px solid rgba(255,255,255,0.2)',
                          background: 'rgba(0,0,0,0.72)',
                          color: '#fff',
                          fontSize: 13,
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          pointerEvents: 'auto',
                        }}
                      >
                        <Upload size={16} /> Upload Video
                      </button>
                    ) : (
                    <div data-tour-id="tour-load" style={{
                      display: 'flex', flexDirection: 'column',
                      alignItems: 'center', justifyContent: 'center',
                      gap: 16,
                      borderRadius: layoutMode === 'reels' ? 0 : 20,
                      border: layoutMode === 'reels' ? 'none' : '1px solid #D1D1D6',
                      background: layoutMode === 'reels' ? 'rgba(0,0,0,0.72)' : '#FAFAFA',
                      padding: 24,
                      pointerEvents: 'none',
                      maxWidth: 420,
                    }}>
                    <button
                      type="button"
                      data-tour-id="tour-upload"
                      onClick={triggerVideoUploadA}
                      style={{
                        minHeight: 52,
                        minWidth: 200,
                        padding: '0 24px',
                        borderRadius: 14,
                        border: '1px solid #D1D1D6',
                        background: '#FFFFFF',
                        fontSize: 15,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        pointerEvents: 'auto',
                      }}
                    >
                      <Upload size={20} /> Upload Video
                    </button>
                    <button
                      type="button"
                      onClick={loadBundledCourt}
                      style={{
                        minHeight: 44,
                        minWidth: 200,
                        padding: '0 24px',
                        borderRadius: 14,
                        border: layoutMode === 'reels' ? '1px solid rgba(255,255,255,0.25)' : '1px solid #D1D1D6',
                        background: 'transparent',
                        color: layoutMode === 'reels' ? '#fff' : '#1D1D1F',
                        fontSize: 14,
                        fontWeight: 500,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        pointerEvents: 'auto',
                      }}
                    >
                      <ImageIcon size={18} /> Tennis court (strategy board)
                    </button>
                    {courtLoadError && (
                      <span style={{ fontSize: 12, color: '#CC3333', textAlign: 'center', maxWidth: 320 }}>
                        {courtLoadError}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={loadBundledDemo}
                      disabled={demoLoading}
                      aria-busy={demoLoading}
                      style={{
                        minHeight: 44,
                        minWidth: 200,
                        padding: '0 24px',
                        borderRadius: 14,
                        border: layoutMode === 'reels' ? '1px solid rgba(255,255,255,0.25)' : '1px solid #D1D1D6',
                        background: 'transparent',
                        color: layoutMode === 'reels' ? '#fff' : '#1D1D1F',
                        fontSize: 14,
                        fontWeight: 500,
                        cursor: demoLoading ? 'progress' : 'pointer',
                        opacity: demoLoading ? 0.65 : 1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        pointerEvents: 'auto',
                      }}
                    >
                      {demoLoading ? (
                        <>
                          <svg width="18" height="18" viewBox="0 0 40 40" style={{ animation: 'spin 1s linear infinite' }}>
                            <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" strokeWidth="4" strokeDasharray="75" strokeDashoffset="20" strokeLinecap="round" />
                          </svg>
                          {demoProgress !== null && demoProgress > 0
                            ? `Loading demo… ${demoProgress}%`
                            : 'Loading demo…'}
                        </>
                      ) : (
                        <><PlayCircle size={18} /> Demo (Tutorial)</>
                      )}
                    </button>
                    {demoLoadError && (
                      <span style={{ fontSize: 12, color: '#CC3333', textAlign: 'center', maxWidth: 320 }}>
                        {demoLoadError}
                      </span>
                    )}
                    <span style={{ fontSize: 12, color: layoutMode === 'reels' ? 'rgba(255,255,255,0.45)' : '#8E8E93', textAlign: 'center', maxWidth: 320 }}>
                      or drag and drop a video file here. See AngleMotion Academy in the Control Panel for import workflows.
                    </span>
                    </div>
                    )}
                  </div>
                  )
                ) : (
                  <>
                    {youtubeVideoIdA ? (
                      <div
                        ref={embedCaptureCropTargetRefA}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          zIndex: 0,
                          background: '#000',
                        }}
                      >
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            pointerEvents: lockEmbedInteractionA ? 'none' : 'auto',
                            opacity: lockEmbedInteractionA ? 0.96 : 1,
                          }}
                        >
                          {embedYtKilledA ? (
                            <div
                              style={{
                                width: '100%',
                                height: '100%',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#e5e5e5',
                                padding: 16,
                                textAlign: 'center',
                                fontSize: 14,
                                fontWeight: 600,
                                gap: 8,
                              }}
                            >
                              <div>Video paused for capture</div>
                              <div style={{ fontSize: 12, fontWeight: 500, opacity: 0.88, maxWidth: 280 }}>
                                Tap Share Screen when you are ready. The YouTube player reloads if you cancel.
                              </div>
                            </div>
                          ) : (
                            <YouTubeEmbed
                              key={`yt-a-${youtubeVideoIdA}-${ytPlayerRemountNonceA}`}
                              videoId={youtubeVideoIdA}
                              onPlayer={(p) => { ytPlayerARef.current = p; }}
                              onEmbedReady={markEmbedReadyA}
                            />
                          )}
                        </div>
                        {showUrlLoadingOverlayA ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 4,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'rgba(0,0,0,0.72)',
                              color: '#fff',
                              fontSize: 15,
                              fontWeight: 600,
                              pointerEvents: 'none',
                            }}
                          >
                            Loading video…
                          </div>
                        ) : null}
                        {lockEmbedInteractionA ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 6,
                              background: 'transparent',
                              cursor: 'not-allowed',
                            }}
                            aria-hidden
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {genericEmbedSrcA && !youtubeVideoIdA ? (
                      <div
                        ref={embedCaptureCropTargetRefA}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          zIndex: 0,
                          background: '#000',
                        }}
                      >
                        <iframe
                          ref={genericEmbedIframeRefA}
                          title="Embedded video"
                          src={genericEmbedSrcA}
                          onLoad={onGenericEmbedIframeLoadA}
                          style={{
                            width: '100%',
                            height: '100%',
                            border: 'none',
                            pointerEvents: lockEmbedInteractionA ? 'none' : 'auto',
                          }}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                          referrerPolicy="strict-origin-when-cross-origin"
                        />
                        {showUrlLoadingOverlayA ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 4,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'rgba(0,0,0,0.72)',
                              color: '#fff',
                              fontSize: 15,
                              fontWeight: 600,
                              pointerEvents: 'none',
                            }}
                          >
                            Loading video…
                          </div>
                        ) : null}
                        {lockEmbedInteractionA ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 6,
                              background: 'transparent',
                              cursor: 'not-allowed',
                            }}
                            aria-hidden
                          />
                        ) : null}
                      </div>
                    ) : null}
                    <EmbedCapturePanel
                      visible={!!(youtubeVideoIdA || genericEmbedSrcA) && !videoSrc}
                      embedReady={embedReadyA}
                      sectionSeekSupported={!!youtubeVideoIdA}
                      genericIframeNote={
                        genericEmbedSrcA && !youtubeVideoIdA
                          ? 'If you don’t see the video, it may be blocked from embedding — keep it playing in this tab, tap Capture, then choose This tab when your browser asks what to share.'
                          : undefined
                      }
                      busy={
                        isRecording ||
                        capturePrepPanel === 'A' ||
                        (captureBusy && (embedCapturePanelId === 'A' || hubCaptureTarget === 'A'))
                      }
                      progress01={embedCapturePanelId === 'A' ? captureProgress01 : 0}
                      recordingElapsedSec={embedCapturePanelId === 'A' ? captureRecordingElapsedSec : 0}
                      errorMessage={
                        embedCapturePanelId === 'A' ||
                        capturePrepPanel === 'A' ||
                        (!embedCapturePanelId && !capturePrepPanel)
                          ? captureError
                          : null
                      }
                      countdown={embedCapturePanelId === 'A' ? captureCountdown : null}
                      stepStatus={
                        capturePrepPanel === 'A' || embedCapturePanelId === 'A' ? captureStepStatus : null
                      }
                      videoDurationSec={safeYoutubePlayerDuration(ytPlayerARef.current)}
                      onRetry={retryLastEmbedCapture}
                      showCaptureDownloadFallback={embedCaptureConsecutiveFailures >= 3}
                      captureFallbackDownloadHref={captureFallbackStreamUrl}
                      onStartRecording={(o) => startEmbedCaptureRecording('A', o)}
                      onUploadInstead={triggerVideoUploadA}
                    />
                  </>
                )}
                {/* Outside the ternary: with no video loaded it still carries the
                    recording controls during a recording. */}
                {renderVideoSlotPills()}
                {/* Drag-over overlay for Video A */}
                {isDragOverA && (
                  <div style={{
                    position: 'absolute', inset: 0, zIndex: 50, pointerEvents: 'none',
                    background: layoutMode === 'reels' ? 'rgba(0,0,0,0.6)' : 'rgba(250, 249, 247, 0.92)',
                    border: layoutMode === 'reels' ? '3px dashed rgba(255,255,255,0.4)' : '3px dashed #D1D1D6',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    borderRadius: layoutMode === 'reels' ? 0 : '16px',
                  }}>
                    <span style={{ color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F', fontSize: '17px', fontWeight: 600 }}>
                      Drop Video A here
                    </span>
                  </div>
                )}
                {/* ── Safari "Tap to Play" overlay ─────────────────────────────── */}
                {videoLoadErrorA ? (
                  <div
                    style={{
                      position: 'absolute', inset: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'rgba(0,0,0,0.72)',
                      zIndex: 130,
                      padding: 24,
                    }}
                  >
                    <div style={{
                      maxWidth: 320,
                      textAlign: 'center',
                      color: '#fff',
                      fontSize: 14,
                      lineHeight: 1.5,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                    }}>
                      <div>{videoLoadErrorA}</div>
                      {/* ?vdebug=1: the cause on the same screenshot as the error. */}
                      {vdebug ? <VideoDebugBox videoRef={videoRef} inline /> : null}
                      <button
                        type="button"
                        onClick={triggerVideoUploadA}
                        style={{
                          padding: '10px 18px',
                          borderRadius: 10,
                          border: 'none',
                          background: '#007AFF',
                          color: '#fff',
                          fontSize: 14,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Try another file
                      </button>
                    </div>
                  </div>
                ) : null}
                {tapHintVisible({ waitingForTap: firstFrameTapNeededA, hasVideo: !!videoSrc, loadError: !!videoLoadErrorA, tapToPlay: showTapToPlay }) ? (
                  <FirstFrameTapHint insetLeft={panelToolbarInset} />
                ) : null}
                {showTapToPlay && videoSrc && !videoLoadErrorA ? (
                  <div
                    role="button"
                    aria-label="Tap to play video"
                    style={{
                      position: 'absolute', inset: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'rgba(0,0,0,0.55)',
                      zIndex: 130,
                      cursor: 'pointer',
                      touchAction: 'manipulation',
                    }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void attemptHtml5Play('A');
                    }}
                  >
                    <div style={{
                      background: layoutMode === 'reels' ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.92)',
                      borderRadius: layoutMode === 'reels' ? 0 : '14px',
                      padding: '14px 28px',
                      fontSize: '17px',
                      fontWeight: 700,
                      color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F',
                      display: 'flex', alignItems: 'center', gap: '10px',
                      boxShadow: '0 4px 24px rgba(0,0,0,0.25)',
                      pointerEvents: 'none',
                    }}>
                      ▶ Tap to Play
                    </div>
                  </div>
                ) : null}
                {(videoSrcB || youtubeVideoIdB || genericEmbedSrcB) && (
                  <div style={{
                    position: 'absolute', top: 4, left: !isMobile ? panelToolbarInset + 4 : 8,
                    fontSize: '11px', fontWeight: 700,
                    color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F',
                    background: layoutMode === 'reels' ? 'rgba(0,0,0,0.62)' : 'rgba(250,249,247,0.97)',
                    border: layoutMode === 'reels' ? 'none' : '1px solid #D1D1D6',
                    padding: '2px 8px',
                    borderRadius: layoutMode === 'reels' ? 0 : '8px',
                  }}>A</div>
                )}
              </div>
            </div>
            </div>

            {layoutMode === 'reels' && hasVideoBContent && (
              <div
                style={{
                  height: 1,
                  flexShrink: 0,
                  width: '100%',
                  background: 'rgba(255,255,255,0.14)',
                }}
              />
            )}
            {layoutMode !== 'reels' && hasVideoBContent && (
              <div style={{ width: '1px', background: '#333', flexShrink: 0 }} />
            )}
            {hasVideoBContent ? (
              <>
                <div style={{
                  flex: layoutMode === 'reels' ? '1 1 0' : 1,
                  position: 'relative',
                  minWidth: 0,
                  minHeight: layoutMode === 'reels' ? 0 : undefined,
                  overflow: 'hidden',
                }}>
                  <div
                    ref={attachPanelBContainer}
                    style={{
                      width: '100%',
                      height: '100%',
                      position: 'relative',
                      paddingLeft: panelToolbarInset,
                    }}
                    onDragOver={handleDragOverB}
                    onDragLeave={handleDragLeaveB}
                    onDrop={handleDropB}
                  >
                    {youtubeVideoIdB ? (
                      <div
                        ref={embedCaptureCropTargetRefB}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          zIndex: 0,
                          background: '#000',
                        }}
                      >
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            pointerEvents: lockEmbedInteractionB ? 'none' : 'auto',
                            opacity: lockEmbedInteractionB ? 0.96 : 1,
                          }}
                        >
                          {embedYtKilledB ? (
                            <div
                              style={{
                                width: '100%',
                                height: '100%',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#e5e5e5',
                                padding: 16,
                                textAlign: 'center',
                                fontSize: 14,
                                fontWeight: 600,
                                gap: 8,
                              }}
                            >
                              <div>Video paused for capture</div>
                              <div style={{ fontSize: 12, fontWeight: 500, opacity: 0.88, maxWidth: 280 }}>
                                Tap Share Screen when you are ready. The YouTube player reloads if you cancel.
                              </div>
                            </div>
                          ) : (
                            <YouTubeEmbed
                              key={`yt-b-${youtubeVideoIdB}-${ytPlayerRemountNonceB}`}
                              videoId={youtubeVideoIdB}
                              onPlayer={(p) => { ytPlayerBRef.current = p; }}
                              onEmbedReady={markEmbedReadyB}
                            />
                          )}
                        </div>
                        {showUrlLoadingOverlayB ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 4,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'rgba(0,0,0,0.72)',
                              color: '#fff',
                              fontSize: 15,
                              fontWeight: 600,
                              pointerEvents: 'none',
                            }}
                          >
                            Loading video…
                          </div>
                        ) : null}
                        {lockEmbedInteractionB ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 6,
                              background: 'transparent',
                              cursor: 'not-allowed',
                            }}
                            aria-hidden
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {genericEmbedSrcB && !youtubeVideoIdB ? (
                      <div
                        ref={embedCaptureCropTargetRefB}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          zIndex: 0,
                          background: '#000',
                        }}
                      >
                        <iframe
                          ref={genericEmbedIframeRefB}
                          title="Embedded video B"
                          src={genericEmbedSrcB}
                          onLoad={onGenericEmbedIframeLoadB}
                          style={{
                            width: '100%',
                            height: '100%',
                            border: 'none',
                            pointerEvents: lockEmbedInteractionB ? 'none' : 'auto',
                          }}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                          referrerPolicy="strict-origin-when-cross-origin"
                        />
                        {showUrlLoadingOverlayB ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 4,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'rgba(0,0,0,0.72)',
                              color: '#fff',
                              fontSize: 15,
                              fontWeight: 600,
                              pointerEvents: 'none',
                            }}
                          >
                            Loading video…
                          </div>
                        ) : null}
                        {lockEmbedInteractionB ? (
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              zIndex: 6,
                              background: 'transparent',
                              cursor: 'not-allowed',
                            }}
                            aria-hidden
                          />
                        ) : null}
                      </div>
                    ) : null}
                    <CanvasOverlay
                      ref={canvasRefB}
                      videoRef={videoRefB}
                      webcamVideoRef={webcamVideoRef}
                      renderVideo={embedLiveVideoB || (!youtubeVideoIdB && !genericEmbedSrcB)}
                      transparentWhenNoVideo={(!!youtubeVideoIdB || !!genericEmbedSrcB) && !embedLiveVideoB}
                      youtubePose={
                        youtubeVideoIdB && !embedLiveVideoB
                          ? { videoId: youtubeVideoIdB, controllerRef: playbackControllerBRef }
                          : undefined
                      }
                      activeTool={activeTool}
                      drawingOptions={drawingOptions}
                      containerWidth={canvasSizeB.width}
                      containerHeight={canvasSizeB.height}
                      ballTrailMode={ballTrailMode}
                      skeletonEnabled={skeletonEnabled && markupTarget === 'B'}
                      skeletonDrawEnabled={skeletonEnabled && markupTarget === 'B' && !skeletonOverlayPaused}
                      ballTrailEnabled={ballTrailEnabled}
                      onProcessingStatus={setProcessingStatus}
                      poseMode={analysisMode.kind}
                      isRecording={isRecording}
                      suppressWebcamPipWhileRecording={suppressWebcamPipWhileRecording}
                      registerWebcamPipPresentation={registerWebcamPipPresentation}
                      circleSpinning={circleSpinning}
                      outlineEraserSize={outlineEraserSize}
                      styleMode={styleMode}
                      onStyleSelectionChange={setStyleSelection}
                      webcamPipMode={webcamPipMode}
                      webcamOpacity={webcamOpacity}
                      webcamActive={webcamActive && markupTarget === 'B'}
                      skeletonShowAngles={skeletonShowAngles}
                      skeletonShowHeadLine={skeletonShowHeadLine}
                      skeletonClassicColors={skeletonClassicColors}
                      skeletonParts={skeletonParts}
                      ballSampleMode={ballSampleMode}
                      suppressTabCaptureMirror={
                        embedLiveVideoB && (!!youtubeVideoIdB || !!genericEmbedSrcB)
                      }
                      webcamCutout={webcamCutout}
                      precisionTouchDraw={precisionAvailable && precisionDrawEnabled}
                      onPrecisionHoldActivate={precisionAvailable ? handlePrecisionHoldActivate : undefined}
                  onPrecisionDeactivate={precisionAvailable ? handlePrecisionDeactivate : undefined}
                      webcamPipMobileChrome={isMobile}
                      webcamPipBottomInsetPx={toolbarBottomReservePx}
                      poseFrameSkip={1}
                      compareMode
                      watermarkMode="off"
                      panModeEnabled={panModeEnabled}
                  handPanActive={handPanActive}
                  onHandPanToggle={toggleHandPan}
                  onPrecisionToggle={precisionAvailable ? handlePrecisionButton : undefined}
                      onPanModeToggle={() => setPanModeEnabled((p) => !p)}
                      videoSourceKey={videoSrcB}
                    />
                    <EmbedCapturePanel
                      visible={!!(youtubeVideoIdB || genericEmbedSrcB) && !videoSrcB}
                      embedReady={embedReadyB}
                      sectionSeekSupported={!!youtubeVideoIdB}
                      genericIframeNote={
                        genericEmbedSrcB && !youtubeVideoIdB
                          ? 'If you don’t see the video, it may be blocked from embedding — keep it playing in this tab, tap Capture, then choose This tab when your browser asks what to share.'
                          : undefined
                      }
                      busy={
                        isRecording ||
                        capturePrepPanel === 'B' ||
                        (captureBusy && (embedCapturePanelId === 'B' || hubCaptureTarget === 'B'))
                      }
                      progress01={embedCapturePanelId === 'B' ? captureProgress01 : 0}
                      recordingElapsedSec={embedCapturePanelId === 'B' ? captureRecordingElapsedSec : 0}
                      errorMessage={
                        embedCapturePanelId === 'B' ||
                        capturePrepPanel === 'B' ||
                        (!embedCapturePanelId && !capturePrepPanel)
                          ? captureError
                          : null
                      }
                      countdown={embedCapturePanelId === 'B' ? captureCountdown : null}
                      stepStatus={
                        capturePrepPanel === 'B' || embedCapturePanelId === 'B' ? captureStepStatus : null
                      }
                      videoDurationSec={safeYoutubePlayerDuration(ytPlayerBRef.current)}
                      onRetry={retryLastEmbedCapture}
                      showCaptureDownloadFallback={embedCaptureConsecutiveFailures >= 3}
                      captureFallbackDownloadHref={captureFallbackStreamUrl}
                      onStartRecording={(o) => startEmbedCaptureRecording('B', o)}
                      onUploadInstead={triggerVideoUploadB}
                    />
                    <button
                      type="button"
                      onClick={removeVideoB}
                      title="Remove Video B from this session"
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        zIndex: 92,
                        padding: '6px 10px',
                        borderRadius: layoutMode === 'reels' ? 0 : 10,
                        border: layoutMode === 'reels' ? 'none' : '1px solid #D1D1D6',
                        background: layoutMode === 'reels' ? 'rgba(0,0,0,0.62)' : 'rgba(250, 249, 247, 0.97)',
                        color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                        boxShadow: layoutMode === 'reels' ? 'none' : '0 6px 20px rgba(0,0,0,0.08)',
                      }}
                    >
                      Remove Video B
                    </button>
                    <div style={{
                      position: 'absolute', top: 4, left: !isMobile ? panelToolbarInset + 4 : 8,
                      fontSize: '11px', fontWeight: 700,
                      color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F',
                      background: layoutMode === 'reels' ? 'rgba(0,0,0,0.62)' : 'rgba(250,249,247,0.97)',
                      border: layoutMode === 'reels' ? 'none' : '1px solid #D1D1D6',
                      padding: '2px 8px',
                      borderRadius: layoutMode === 'reels' ? 0 : '8px',
                    }}>B</div>
                    {/* Drag-over overlay for Video B */}
                    {isDragOverB && (
                      <div style={{
                        position: 'absolute', inset: 0, zIndex: 50, pointerEvents: 'none',
                        background: layoutMode === 'reels' ? 'rgba(0,0,0,0.6)' : 'rgba(250, 249, 247, 0.92)',
                        border: layoutMode === 'reels' ? '3px dashed rgba(255,255,255,0.4)' : '3px dashed #D1D1D6',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: layoutMode === 'reels' ? 0 : '16px',
                      }}>
                        <span style={{ color: layoutMode === 'reels' ? '#FFFFFF' : '#1D1D1F', fontSize: '17px', fontWeight: 600 }}>
                          Drop Video B here
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : null}
            </div>
            {/* Playback controls overlay — positioned inside the video container */}
            <div
              ref={setPlaybackDock}
              data-tour-id="playback-dock"
              onPointerMove={showControls}
              onPointerDown={showControls}
              onTouchStart={showControls}
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                zIndex: 50,
                background: 'linear-gradient(transparent, rgba(0,0,0,0.6))',
                padding: isMobile
                  ? `6px 12px calc(8px + env(safe-area-inset-bottom, 0px))`
                  : '12px 16px 16px',
                pointerEvents: 'none',
                opacity: controlsVisible ? 1 : 0.3,
                transition: 'opacity 0.4s ease',
                minHeight: isMobile ? 108 : 120,
                boxSizing: 'border-box',
              }}
            >
              {renderTimelineDock()}
            </div>
          </div>

          {/* Hint bar */}
          {false && <div />}
        </main>
        </ReelsDesktopShell>
      </div>

      <UpgradeSheet feature={upgradeFeature} onClose={() => setUpgradeFeature(null)} />

      {captureError ? (
        <div
          role="alert"
          style={{
            position: 'fixed',
            // Stack below the recording pill (z250) and processing banner (z240)
            // when those are visible, so the three top-center banners never overlap.
            top: `calc(env(safe-area-inset-top, 0px) + 12px + ${isRecording ? 52 : 0}px + ${processingStatus || stroMotionProcessing ? 56 : 0}px)`,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 205,
            maxWidth: 'min(440px, calc(100vw - 24px))',
            padding: '14px 16px',
            borderRadius: 14,
            background: 'rgba(250, 249, 247, 0.97)',
            border: '1px solid #D1D1D6',
            color: '#1D1D1F',
            boxShadow: '0 16px 44px rgba(0,0,0,0.12)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 12,
            fontSize: 13,
            lineHeight: 1.45,
            pointerEvents: 'auto',
          }}
        >
          <span style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span>{captureError}</span>
            {embedCaptureConsecutiveFailures >= 3 ? (
              <span style={{ fontSize: 12, color: '#57534e', lineHeight: 1.5 }}>
                Having trouble with screen capture? You can download this video directly and upload it to
                AngleMotion — it only takes a moment.
                {captureFallbackStreamUrl ? (
                  <>
                    {' '}
                    <a
                      href={captureFallbackStreamUrl}
                      download
                      style={{ color: '#007AFF', fontWeight: 600 }}
                    >
                      Get a playable copy
                    </a>
                  </>
                ) : null}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={() => retryLastEmbedCapture()}
            style={{
              padding: '10px 16px',
              borderRadius: 10,
              border: '1px solid #D1D1D6',
              background: '#1D1D1F',
              color: '#FFFFFF',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* ── Capture coach banner — visible across all 5 states ─────────────────
           State 1: "Preparing…"         captureBusy && captureCoachBanner && !captureCountdown && !captureActuallyRecording
           State 2: "Starting video…"    captureStepStatus contains 'Starting video'
           State 3: "Recording…"         captureActuallyRecording
           State 4: "Processing…"        capturePostPhase === 'processing'
           State 5: "Your video is ready" capturePostPhase === 'ready'
      ────────────────────────────────────────────────────────────────────────── */}
      {((embedCaptureRecording && captureCoachBanner) || capturePostPhase !== 'hidden') ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
            zIndex: 240,
            width: 'min(520px, calc(100vw - 24px))',
            pointerEvents: 'none',
            padding: '14px 18px',
            borderRadius: 16,
            background: capturePostPhase === 'ready'
              ? 'rgba(22,101,52,0.92)'         // dark green for "ready"
              : 'rgba(0,0,0,0.88)',
            color: '#FFFFFF',
            boxShadow: '0 14px 40px rgba(0,0,0,0.35)',
            transition: 'background 0.3s ease',
          }}
        >
          <style>{`
            @keyframes cl-rec-dot  { 0%,100%{opacity:1}  50%{opacity:0.25} }
            @keyframes cl-proc-spin { to { transform: rotate(360deg); } }
          `}</style>

          {/* ── Post-recording: "Processing your video…" or "Your video is ready" ── */}
          {capturePostPhase !== 'hidden' ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {capturePostPhase === 'processing' ? (
                <>
                  <span style={{
                    width: 14, height: 14,
                    border: '2px solid rgba(255,255,255,0.3)',
                    borderTopColor: '#FFFFFF',
                    borderRadius: '50%',
                    animation: 'cl-proc-spin 0.8s linear infinite',
                    flexShrink: 0,
                  }} />
                  <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.35 }}>
                    Processing your video…
                  </span>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 18, lineHeight: 1 }}>✓</span>
                  <span style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.35 }}>
                    Your video is ready
                  </span>
                </>
              )}
            </div>
          ) : (
            <>
              {/* ── Active recording headline ── */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 10 }}>
                {captureActuallyRecording ? (
                  <>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: '#FF3B30',
                        animation: 'cl-rec-dot 1.2s ease-in-out infinite',
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.35 }}>
                      Recording in progress — do not switch tabs
                    </span>
                  </>
                ) : captureCountdown != null ? (
                  <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.35 }}>
                    Video is playing — starting in {captureCountdown}…
                  </span>
                ) : captureStepStatus?.startsWith('Starting video') ? (
                  <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.35 }}>
                    Starting video…
                  </span>
                ) : (
                  <span style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.35 }}>
                    Preparing…
                  </span>
                )}
              </div>

              {/* Timer: only shown once recorder has actually started */}
              {captureActuallyRecording && (
                <div
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    fontSize: 26,
                    fontWeight: 800,
                    letterSpacing: 0.5,
                    textAlign: 'center',
                    marginBottom: 10,
                  }}
                >
                  {Math.floor(captureRecordingElapsedSec / 60)}:
                  {String(captureRecordingElapsedSec % 60).padStart(2, '0')}
                </div>
              )}

              {/* Countdown big number during 3-2-1 */}
              {!captureActuallyRecording && captureCountdown != null && (
                <div
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    fontSize: 52,
                    fontWeight: 900,
                    textAlign: 'center',
                    lineHeight: 1,
                    marginBottom: 10,
                    opacity: 0.95,
                  }}
                >
                  {captureCountdown}
                </div>
              )}

              {/* Progress bar */}
              <div style={{ width: '100%', height: 8, borderRadius: 6, background: 'rgba(255,255,255,0.25)' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${Math.round(Math.min(1, Math.max(0, captureProgress01)) * 100)}%`,
                    background: captureActuallyRecording ? '#34C759' : 'rgba(255,255,255,0.55)',
                    borderRadius: 6,
                    transition: 'width 0.15s ease-out',
                  }}
                />
              </div>
            </>
          )}
        </div>
      ) : null}

      {showCaptureSaveToast && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 210,
            maxWidth: 'min(440px, calc(100vw - 24px))',
            padding: '14px 16px',
            borderRadius: 14,
            background: 'rgba(250, 249, 247, 0.97)',
            border: '1px solid #D1D1D6',
            color: '#1D1D1F',
            boxShadow: '0 16px 44px rgba(0,0,0,0.12)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 12,
            fontSize: 13,
          }}
        >
          <span style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontWeight: 600 }}>Your video is ready to analyse.</span>
            <span style={{ color: '#6e6e73' }}>
              {!ENABLE_YOUTUBE_UPLOAD
                ? 'Download a copy, or dismiss.'
                : youtubeConn.connected
                  ? 'Download a copy, upload to your YouTube as unlisted, or dismiss.'
                  : 'Download a copy, or connect YouTube to upload it as unlisted.'}
            </span>
            {captureDownloadStatus === 'preparing' && (
              <span style={{ fontSize: 11, color: '#6e6e73', fontWeight: 500 }}>
                Processing your video… almost ready.
              </span>
            )}
            {captureDownloadStatus === 'ready_webm' && (
              <span style={{ fontSize: 11, fontWeight: 500, color: '#b45309' }}>
                We couldn&apos;t prepare the usual save file — your download will still play in most video apps.
              </span>
            )}
          </span>
          <button
            type="button"
            disabled={captureDownloadStatus === 'preparing'}
            onClick={() => {
              handleDownloadCaptureBlob();
              setShowCaptureSaveToast(false);
            }}
            style={{
              padding: '10px 16px',
              borderRadius: 10,
              border: '1px solid #D1D1D6',
              background: captureDownloadStatus === 'preparing' ? '#F5F5F5' : '#1D1D1F',
              color: captureDownloadStatus === 'preparing' ? '#9ca3af' : '#FFFFFF',
              fontWeight: 600,
              cursor: captureDownloadStatus === 'preparing' ? 'not-allowed' : 'pointer',
            }}
          >
            {captureDownloadStatus === 'ready_webm' ? 'Download video' : 'Download MP4'}
          </button>
          {/* Gated like every other export surface, and — since YouTube is its own
              grant — split by whether THIS coach has authorized it. An upload
              button that 403s is worse than a connect button that works. */}
          {ENABLE_YOUTUBE_UPLOAD && !youtubeConn.loading && (
          <button
            type="button"
            disabled={
              captureDownloadStatus === 'preparing' || captureYoutubeBusy || youtubeConn.connecting
            }
            onClick={() => {
              if (youtubeConn.connected) void handleYoutubeUploadCapture();
              else void youtubeConn.connect();
            }}
            title={youtubeConn.connected
              ? 'Upload this video to your YouTube channel as Unlisted'
              : 'Authorize AngleMotion to upload to your YouTube channel. Opens a Google window; your recording is not affected.'}
            style={{
              padding: '10px 16px',
              borderRadius: 10,
              border: '1px solid #D1D1D6',
              background: captureYoutubeBusy || youtubeConn.connecting ? '#F5F5F5' : '#FFFFFF',
              color: '#1D1D1F',
              fontWeight: 600,
              cursor:
                captureDownloadStatus === 'preparing' || captureYoutubeBusy || youtubeConn.connecting
                  ? 'not-allowed'
                  : 'pointer',
            }}
          >
            {captureYoutubeBusy
              ? 'Uploading…'
              : youtubeConn.connecting
                ? 'Connecting…'
                : youtubeConn.connected
                  ? 'Upload to YouTube (Unlisted)'
                  : 'Connect YouTube'}
          </button>
          )}
          <button
            type="button"
            onClick={() => setShowCaptureSaveToast(false)}
            style={{
              padding: '10px 16px',
              borderRadius: 10,
              border: '1px solid #D1D1D6',
              background: '#FFFFFF',
              color: '#1D1D1F',
              cursor: 'pointer',
              fontWeight: 500,
            }}
          >
            Not now
          </button>
        </div>
      )}

      {stroEditingFrameIndex !== null && stroMotionDraft ? (() => {
        const frame = stroMotionDraft.frames[stroEditingFrameIndex];
        const isProposingThisFrame =
          stroProposingFrame && stroProposingFrameIndex === stroEditingFrameIndex;
        const workingMask = frame?.working ?? frame?.aiSnapshot ?? frame?.readyMask ?? null;

        // Gate on whether there is anything to EDIT, not on whether a proposal is
        // running. Those came to the same thing once, and the difference matters:
        // swapping the editor out mid-re-propose unmounts it, and the undo stack
        // lives in a ref INSIDE it — so the snapshot "Redo mask" takes for Ctrl+Z
        // was being destroyed by the very act of running the redo. A frame that
        // already has a sourceFrame and a mask keeps showing them (buttons disable
        // themselves via `isRegenerating`); only a frame with nothing yet falls
        // through to the modal, which is the first-proposal case that wording is
        // actually for.
        if (!frame?.sourceFrame || !workingMask) {
          return (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 10050,
                background: 'rgba(0,0,0,0.78)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
              }}
            >
              <div
                style={{
                  width: 'min(480px, 100%)',
                  background: '#1c1c1e',
                  borderRadius: 14,
                  border: '1px solid rgba(255,255,255,0.12)',
                  padding: 24,
                  color: '#fff',
                  textAlign: 'center',
                }}
              >
                <strong style={{ display: 'block', fontSize: 16, marginBottom: 8 }}>
                  {isProposingThisFrame ? 'Removing background…' : 'This frame has no selection yet'}
                </strong>
                <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.65)' }}>
                  {isProposingThisFrame
                    ? 'Auto background removal runs on the selected area. The editor opens when ready.'
                    : 'Draw a box around the player with Select Area to isolate them, then the mask editor opens.'}
                </p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 16 }}>
                  {!isProposingThisFrame && (
                    <button
                      type="button"
                      onClick={() => { setStroEditingFrameIndex(null); handleStroSelectArea(stroEditingFrameIndex); }}
                      style={{
                        padding: '8px 16px', borderRadius: 8, border: 'none',
                        background: '#007AFF', color: '#fff', fontWeight: 700, cursor: 'pointer',
                      }}
                    >
                      Select Area
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleStroCloseFrameEditor}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 8,
                      border: '1px solid rgba(255,255,255,0.18)',
                      background: 'rgba(255,255,255,0.06)',
                      color: '#fff',
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          );
        }

        return (
          <LazyPanelBoundary overlay label="the frame editor">
          <FrameMaskEditor
            key={frame.index}
            sourceFrame={frame.sourceFrame}
            mask={workingMask}
            frameLabel={frame.label}
            frameIndex={frame.index}
            frameTotal={stroMotionDraft.frames.length}
            frameStatus={frame.status}
            proposalEmpty={!maskHasContent(frame.aiSnapshot) && !maskHasContent(frame.working)}
            backgroundPlate={stroMotionDraft.backgroundPlate}
            selectionBox={frame.selectionBox}
            videoNativeSize={{ width: stroMotionDraft.videoWidth, height: stroMotionDraft.videoHeight }}
            // SAM racket embedding key. This is the only place that holds both
            // the frame index and its timeSec, so the key is built here rather
            // than reconstructed inside the editor from partial information.
            racketKey={samRacketFrameKey(frame.index, frame.timeSec)}
            onMaskChange={(mask) => updateFrameMask(frame.index, mask)}
            onReset={() => resetFrameMask(frame.index)}
            onRegenerate={async () => {
              // Auto BG / Re-propose = auto-detect for this frame, same path,
              // driven by the app's existing skeleton at this frame's time.
              //
              // SINGLE CAPTURE. The frame is grabbed ONCE here and handed to both
              // the pose detection and the mask proposal, so the skeleton, the
              // segmentation and the picture are the same bitmap — not three
              // separate seeks to the same timestamp that ought to agree. It also
              // removes a seek+decode from the click.
              //
              // Ownership transfers to the draft (it closes `sourceFrame`), so this
              // must NOT close the bitmap on the success path. If anything before
              // the hand-off throws, the catch below releases it instead of leaking.
              //
              // Same exact-pose discipline as the batch: hold the lock so nothing
              // fast can paint over the answer, show an empty overlay while the
              // pose settles, then display exactly the pose the mask uses.
              const video = videoRef.current;
              let shot: ImageBitmap | null = null;
              // `name?` so the MediaPipe foot landmarks survive to the display.
              let kps: Array<{ x: number; y: number; score: number; name?: string }> | null = null;
              canvasRef.current?.setExactPoseLock?.(true);
              try {
                if (video && video.videoWidth > 0) {
                  shot = await captureVideoFrameAtTime(video, frame.timeSec);
                }
                // ── POSE RETRY LADDER — Redo mask only ────────────────────────
                //
                // Redo mask ALREADY re-detected the pose on every click; what it
                // could not do is get a DIFFERENT answer, because the landmarker
                // runs in IMAGE mode and `detect()` is a stateless forward pass —
                // same pixels, same twenty joints, however many times you click.
                //
                // So instead of re-rolling one dice, this tries four genuinely
                // different computations (plain / mirrored / heavy / heavy+mirrored)
                // and keeps whichever recovers the most gated joints. Mirroring is
                // the one that matters for a dropped FAR arm: it cancels the model's
                // left/right bias on an occluded limb. See poseRetryLadder.ts.
                //
                // ONLY on this path. The batch keeps its single fast pass — this is
                // a coach-initiated, one-frame action, so it can afford four.
                if (shot && video && video.videoWidth > 0) {
                  const { detectBestPoseOnBitmap } = await import('@/lib/stroMotionDraft/poseRetryLadder');
                  const best = await detectBestPoseOnBitmap(
                    shot, video.videoWidth, video.videoHeight, { label: `frame ${frame.index}` },
                  );
                  // Normalized to [0,1] — the space proposeFrameMask documents for
                  // `skeletonKeypoints`, matching readExistingSkeletonNorm's contract.
                  kps = best
                    ? best.keypoints.map((k) => ({
                        x: k.x / video.videoWidth,
                        y: k.y / video.videoHeight,
                        score: k.score ?? 0,
                        name: k.name,
                      }))
                    : null;
                }
                // No bitmap (or the ladder found nothing) — the original resolver.
                if (!kps) kps = await readExistingSkeletonNorm(frame.timeSec, shot);
              } catch (err) {
                if (shot) { try { shot.close(); } catch { /* already released */ } shot = null; }
                console.warn('[StroMotion] single-capture pose read failed; falling back', err);
                kps = await readExistingSkeletonNorm(frame.timeSec);
              }
              // `readExistingSkeletonNorm` normalizes to [0,1]; the overlay draws in
              // video-native pixels, so scale back before showing it.
              const vw = video?.videoWidth ?? 0;
              const vh = video?.videoHeight ?? 0;
              canvasRef.current?.setSkeletonKeypoints?.(
                kps && vw && vh
                  // `name` carried: readExistingSkeletonNorm now returns real
                  // foot landmarks, and blanking here would drop them from the
                  // editor's displayed pose exactly as showExactPose did.
                  ? kps.map((k) => ({ x: k.x * vw, y: k.y * vh, score: k.score ?? 0, name: k.name ?? '' }))
                  : null,
                'snapshot',
              );
              let ok = false;
              try {
                ok = await reproposeFrameMask(frame.index, { keypoints: kps, frame: shot });
              } finally {
                // The editor goes back to the app's normal skeleton sources once the
                // proposal is committed — released on every path, including a throw.
                canvasRef.current?.setExactPoseLock?.(false);
              }
              void canvasRef.current?.waitForRender?.();
              // False = the pipeline declined to replace the mask; the editor
              // surfaces that instead of looking like the click did nothing.
              return ok;
            }}
            onMarkReady={() => {
              if (!handleStroMarkReady(frame.index)) return;
              void canvasRef.current?.waitForRender?.();
            }}
            onMarkReadyAndNext={() => {
              handleStroMarkReadyAndNext(frame.index);
              void canvasRef.current?.waitForRender?.();
            }}
            onClose={handleStroCloseFrameEditor}
            isRegenerating={stroProposingFrame && stroProposingFrameIndex === frame.index}
            isMobile={isMobile}
          />
          </LazyPanelBoundary>
        );
      })() : null}

      {/* Mounted only while OPEN. It used to render unconditionally, so this
          React.lazy chunk was fetched on every /analysis mount and suspended the
          page-root boundary (fallback={null}) before first paint. */}
      {stroPreviewModalOpen ? (
      <LazyPanelBoundary overlay label="the preview">
      <StroMotionPreviewModal
        open={stroPreviewModalOpen}
        onClose={() => {
          recordStage('Motion Layer preview closed (Done)');
          setStroPreviewModalOpen(false);
          setStroPreviewError(null);
        }}
        pngUrl={stroPreviewPngUrl}
        videoUrl={stroPreviewVideoUrl}
        videoExportSupported={stroVideoExportSupported}
        isGenerating={stroGenerating}
        isBuildingVideo={stroIsBuildingVideoPreview}
        errorMessage={stroPreviewError}
        onBuildVideo={() => { void handleStroBuildVideoPreview(); }}
        onDownloadPng={handleStroDownloadPng}
        onDownloadVideo={handleStroDownloadVideo}
        frames={stroMotionDraft?.frames.map((f) => ({
          index: f.index,
          label: `F${f.index + 1}`,
          included: !stroExcludedFrames.has(f.index),
        }))}
        onToggleFrame={(i) => {
          const next = new Set(stroExcludedFrames);
          if (next.has(i)) next.delete(i); else next.add(i);
          // Never exclude every frame — the composite needs at least one.
          if (stroMotionDraft && next.size >= stroMotionDraft.frames.length) return;
          setStroExcludedFrames(next);
          void rebuildStroPreview({ excluded: next });
        }}
        videoOrder={stroVideoOrder}
        onVideoOrderChange={(o) => {
          setStroVideoOrder(o);
          clearStroVideoPreview();
          void rebuildStroPreview({ videoOrder: o });
        }}
        ghostOpacity={stroGhostOpacity}
        onGhostOpacityChange={(v) => {
          setStroGhostOpacity(v);
          clearStroVideoPreview();
          void rebuildStroPreview({ opacity: { value: v } });
        }}
        videoSpeed={stroVideoSpeed}
        onVideoSpeedChange={(s) => {
          setStroVideoSpeed(s);
          clearStroVideoPreview();
        }}
        layerMode={stroLayerMode}
        onLayerModeChange={(m) => {
          setStroLayerMode(m);
          clearStroVideoPreview();
        }}
        layersBehind={stroLayersBehind}
        onLayersBehindChange={(on) => {
          setStroLayersBehind(on);
          clearStroVideoPreview();
        }}
        videoBlob={stroPreviewVideoBlobRef.current}
        settingsLines={[
          `Frames: ${stroMotionDraft?.frames.length ?? 0}${stroExcludedFrames.size > 0 ? ` (${(stroMotionDraft?.frames.length ?? 0) - stroExcludedFrames.size} included in still image)` : ''}`,
          `Direction: ${stroVideoOrder}`,
          `Layers: ${stroLayersBehind ? 'behind the player' : 'in front of the player'}`,
          `Ghost layers: ${stroLayerMode === 'appear' ? 'Build up' : stroLayerMode === 'vanish' ? 'Fade behind' : 'All on'}`,
          `Ghost transparency: ${stroGhostOpacity !== undefined ? `${Math.round(stroGhostOpacity * 100)}%` : 'Auto'}`,
          `Video speed: ${stroVideoSpeed}×`,
          `Background: ${stroBackground} frame`,
          `Clip: ${stroStartFrame.toFixed(2)}s – ${stroEndFrame.toFixed(2)}s`,
        ]}
      />
      </LazyPanelBoundary>
      ) : null}

      {/* ── Screenshot player picker ─────────────────────────────────── */}
      {screenshotPickerOpen && screenshotDataUrl && createPortal(
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: 'rgba(0,0,0,0.55)', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => { setScreenshotPickerOpen(false); setScreenshotDataUrl(null); setScreenshotDocUrl(null); setScreenshotSavedTo(null); }}
        >
          <div
            style={{
              background: '#fff', borderRadius: 18, padding: 24,
              width: '100%', maxWidth: 400, boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
              display: 'flex', flexDirection: 'column', gap: 16,
              ...(REPORTS_IN_APP ? { maxHeight: 'calc(100dvh - 40px)', overflowY: 'auto' as const } : {}),
            }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: '#1D1D1F' }}>Save Screenshot</span>
              <button
                type="button"
                onClick={() => { setScreenshotPickerOpen(false); setScreenshotDataUrl(null); setScreenshotDocUrl(null); setScreenshotSavedTo(null); }}
                style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#6E6E73', lineHeight: 1 }}
              >×</button>
            </div>
            <img src={screenshotDataUrl} alt="Screenshot preview" style={{ width: '100%', borderRadius: 10, objectFit: 'cover', maxHeight: 180 }} />
            {REPORTS_IN_APP && (
              <input
                type="text"
                data-screenshot-note
                value={screenshotNote}
                onChange={(e) => setScreenshotNote(e.target.value)}
                maxLength={200}
                placeholder="Add a note (optional)"
                aria-label="Note for this screenshot (optional)"
                style={{ minHeight: 44, borderRadius: 10, border: '1px solid rgba(0,0,0,0.15)', padding: '0 12px', fontSize: 16, width: '100%', boxSizing: 'border-box' }}
              />
            )}
            {REPORTS_IN_APP && screenshotMessage?.kind === 'error' && !screenshotSaving && (
              <div role="alert" style={{
                padding: '12px 14px', borderRadius: 10, background: 'rgba(255,59,48,0.08)',
                border: '1px solid rgba(255,59,48,0.4)', color: '#B91C1C', fontSize: 13, fontWeight: 600, lineHeight: 1.4,
                display: 'flex', flexDirection: 'column', gap: 10,
              }}>
                <span>{screenshotMessage.text}</span>
                {screenshotMessage.reconnect && (
                  <button
                    type="button"
                    data-reconnect-drive
                    onClick={() => { void handleReconnectGoogleDrive(); }}
                    style={{ minHeight: 44, borderRadius: 10, border: 'none', background: '#007AFF', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Reconnect Google Drive
                  </button>
                )}
              </div>
            )}
            {REPORTS_IN_APP && screenshotMessage?.kind === 'info' && !screenshotSaving && (
              <div role="status" style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(0,122,255,0.08)', border: '1px solid rgba(0,122,255,0.3)', color: '#1D1D1F', fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>
                {screenshotMessage.text}
              </div>
            )}
            {screenshotDocUrl && (
              <div style={{
                display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px',
                borderRadius: 10, background: 'rgba(52,199,89,0.08)', border: '1px solid rgba(52,199,89,0.35)',
              }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#1D1D1F' }}>
                  {REPORTS_IN_APP
                    ? 'Saved to report'
                    : screenshotSavedTo ? `Saved to ${screenshotSavedTo}` : 'Saved'}
                </span>
                <a
                  href={screenshotDocUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: 13, fontWeight: 600, color: '#007AFF', textDecoration: 'none' }}
                >
                  {REPORTS_IN_APP ? 'View report →' : 'Open in Google Doc →'}
                </a>
              </div>
            )}
            {screenshotSaving && REPORTS_IN_APP ? (
              <SavingNotice label={screenshotStage === 'uploading' ? 'Saving… uploading the image' : 'Saving… adding it to the report'} />
            ) : screenshotSaving ? (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
                borderRadius: 10, background: 'rgba(0,122,255,0.08)', border: '1px solid rgba(0,122,255,0.3)',
              }}>
                <span className="animate-spin" style={{
                  width: 14, height: 14, borderRadius: '50%', flexShrink: 0,
                  border: '2px solid rgba(0,122,255,0.3)', borderTopColor: '#007AFF',
                }} />
                <span style={{ fontSize: 12, fontWeight: 600, color: '#007AFF' }}>
                  {ENABLE_GOOGLE_EXPORTS
                    ? `Saving… this takes a few seconds (upload + player record${REPORTS_IN_APP ? '' : ' + Google Doc'}).`
                    : 'Saving… this takes a few seconds.'}
                </span>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: '#6E6E73' }}>
                {ENABLE_GOOGLE_EXPORTS
                  ? (REPORTS_IN_APP
                    ? "Save to a player's report, create a new player, or download directly."
                    : "Save to a player's docs, create a new player, or download directly.")
                  : "Save to a player, create a new player, or download directly."}
              </p>
            )}
            {/* Create new player inline */}
            {!screenshotNewPlayerName && (
              <button type="button" onClick={() => setScreenshotNewPlayerName(' ')} style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10,
                border: '1px dashed #007AFF', background: 'rgba(0,122,255,0.04)',
                color: '#007AFF', fontSize: 13, fontWeight: 600, cursor: 'pointer', width: '100%',
              }}>
                <Plus size={16} /> Create new player
              </button>
            )}
            {screenshotNewPlayerName !== null && (
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="text" placeholder="Player name..." autoFocus
                  value={screenshotNewPlayerName.trim() ? screenshotNewPlayerName : ''}
                  onChange={e => setScreenshotNewPlayerName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && screenshotNewPlayerName.trim()) handleScreenshotCreateAndSave(); }}
                  style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: '1px solid #D1D1D6', fontSize: 13 }}
                />
                <button type="button" disabled={!screenshotNewPlayerName.trim() || screenshotSaving}
                  onClick={handleScreenshotCreateAndSave}
                  style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#007AFF', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  Save
                </button>
              </div>
            )}
            {screenshotPlayerList.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                {screenshotPlayerList.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={screenshotSaving}
                    onClick={() => { void handleScreenshotSaveToPlayer(p.id, p.display_name); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '10px 14px', borderRadius: 10,
                      border: '1px solid #D1D1D6', background: '#F9F9F9',
                      color: '#1D1D1F', fontSize: 13, fontWeight: 500,
                      cursor: screenshotSaving ? 'not-allowed' : 'pointer', textAlign: 'left',
                      opacity: screenshotSaving ? 0.6 : 1,
                    }}
                  >
                    <span style={{ width: 28, height: 28, borderRadius: '50%', background: '#007AFF', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                      {p.display_name.charAt(0).toUpperCase()}
                    </span>
                    <span style={{ flex: 1 }}>{p.display_name}</span>
                    <span style={{ fontSize: 11, color: '#6E6E73' }}>{REPORTS_IN_APP ? '→ save to report' : ENABLE_GOOGLE_EXPORTS ? '→ save to docs' : '→ save'}</span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => handleScreenshotDownload()}
              style={{
                padding: '10px 0', borderRadius: 10,
                border: '1px solid #D1D1D6', background: '#F2F2F7',
                color: '#1D1D1F', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              }}
            >
              Download without player
            </button>
          </div>
        </div>,
        document.body,
      )}

      {/* Measurement naming prompt */}
      {pendingMeasurement && createPortal(
        <div style={{
          position: 'fixed', bottom: 140, left: '50%', transform: 'translateX(-50%)',
          zIndex: 9500, background: '#1D1D1F', borderRadius: 16,
          padding: '16px 20px', boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
          display: 'flex', flexDirection: 'column', gap: 10, width: 280,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>
              {pendingMeasurement.value}{pendingMeasurement.unit}
            </span>
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)' }}>{pendingMeasurement.type}</span>
          </div>
          <input
            type="text"
            placeholder="Name this measurement..."
            value={pendingMeasurementName}
            onChange={e => setPendingMeasurementName(e.target.value)}
            autoFocus
            onKeyDown={e => {
              if (e.key === 'Enter' && pendingMeasurementName.trim()) {
                setMeasurementColumn(prev => [...prev, {
                  id: `m-${Date.now()}`,
                  label: pendingMeasurementName.trim(),
                  value: pendingMeasurement.value,
                  unit: pendingMeasurement.unit,
                  type: pendingMeasurement.type,
                }]);
                setPendingMeasurement(null);
                setPendingMeasurementName('');
              }
            }}
            style={{
              padding: '8px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.1)', color: '#fff', fontSize: 13, outline: 'none',
            }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => {
              if (pendingMeasurementName.trim()) {
                setMeasurementColumn(prev => [...prev, {
                  id: `m-${Date.now()}`,
                  label: pendingMeasurementName.trim(),
                  value: pendingMeasurement.value,
                  unit: pendingMeasurement.unit,
                  type: pendingMeasurement.type,
                }]);
              }
              setPendingMeasurement(null);
              setPendingMeasurementName('');
            }} style={{
              flex: 1, padding: '8px 0', borderRadius: 8, border: 'none',
              background: '#007AFF', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            }}>
              Add to column
            </button>
            <button type="button" onClick={() => { setPendingMeasurement(null); setPendingMeasurementName(''); }} style={{
              padding: '8px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)',
              background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, cursor: 'pointer',
            }}>
              Skip
            </button>
          </div>
          {/* Differential: if there's a previous arrowAngle in the column, offer to compute difference */}
          {pendingMeasurement.type === 'arrowAngle' && measurementColumn.some(m => m.type === 'arrowAngle') && (() => {
            const lastAngle = [...measurementColumn].reverse().find(m => m.type === 'arrowAngle');
            if (!lastAngle || lastAngle.value == null) return null;
            // Bearings are 0..360 now, so a raw subtraction wraps (350 vs 10
            // would read 340, not 20). Same helper the automatic flow uses.
            const diff = angleDifferenceDeg(pendingMeasurement.value, lastAngle.value);
            return (
              <button type="button" onClick={() => {
                setMeasurementColumn(prev => [
                  ...prev,
                  { id: `m-${Date.now()}-a`, label: pendingMeasurementName.trim() || 'Angle 2', value: pendingMeasurement.value, unit: '°', type: 'arrowAngle' },
                  { id: `m-${Date.now()}-d`, label: `${lastAngle.label} ↔ ${pendingMeasurementName.trim() || 'Angle 2'} diff`, value: Math.round(diff), unit: '°', type: 'differential' },
                ]);
                setPendingMeasurement(null);
                setPendingMeasurementName('');
              }} style={{
                width: '100%', padding: '8px 0', borderRadius: 8, border: 'none',
                background: '#5856D6', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer',
              }}>
                Differential with "{lastAngle.label}": {Math.round(diff)}°
              </button>
            );
          })()}
        </div>,
        document.body,
      )}

      {/* Skeleton confirmation popup */}
      {footLineNoticeOpen && createPortal(
        <div
          style={{
            position: 'fixed', bottom: 140, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9500, background: '#1D1D1F', borderRadius: 16,
            padding: '16px 24px', boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
            maxWidth: 380, width: '92%',
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 600, color: '#fff', textAlign: 'center' }}>
            Foot lines use the full-body model
          </span>
          <span style={{ fontSize: 13, color: '#C7C7CC', textAlign: 'center', lineHeight: 1.45 }}>
            Joint angles may read slightly differently, and live playback may be less
            smooth. For smooth playback with feet, run AI&nbsp;Track.
          </span>
          <div style={{ display: 'flex', gap: 10, width: '100%' }}>
            <button
              type="button"
              onClick={() => setFootLineNoticeOpen(false)}
              style={{
                flex: 1, padding: '10px 0', borderRadius: 10, border: 'none',
                background: '#0A84FF', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
              }}
            >
              Got it
            </button>
            <button
              type="button"
              onClick={() => {
                try { localStorage.setItem(FOOT_LINE_NOTICE_KEY, '1'); } catch { /* blocked */ }
                setFootLineNoticeOpen(false);
              }}
              style={{
                flex: 1, padding: '10px 0', borderRadius: 10, border: '1px solid #555',
                background: 'transparent', color: '#C7C7CC', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              }}
            >
              Don&apos;t show again
            </button>
          </div>
        </div>,
        document.body,
      )}

      {footLineUnsupported && createPortal(
        <div
          style={{
            position: 'fixed', bottom: 140, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9500, background: '#3A2A1D', border: '1px solid #FF9500', borderRadius: 16,
            padding: '16px 24px', boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
            maxWidth: 380, width: '92%',
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 700, color: '#FFB340', textAlign: 'center' }}>
            This device can&apos;t run foot lines smoothly live
          </span>
          <span style={{ fontSize: 13, color: '#E9DCCB', textAlign: 'center', lineHeight: 1.45 }}>
            The live skeleton has switched back to the fast model. Run AI&nbsp;Track to get
            real feet with smooth playback.
          </span>
          <button
            type="button"
            onClick={() => setFootLineUnsupported(null)}
            style={{
              width: '100%', padding: '10px 0', borderRadius: 10, border: 'none',
              background: '#FF9500', color: '#1D1D1F', fontSize: 14, fontWeight: 700, cursor: 'pointer',
            }}
          >
            OK
          </button>
        </div>,
        document.body,
      )}

      {skeletonConfirmOpen && createPortal(
        <div
          data-tour-id="skeleton-confirm"
          style={{
            position: 'fixed', bottom: 140, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9500, background: '#1D1D1F', borderRadius: 16,
            padding: '16px 24px', boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
            maxWidth: 320, width: '90%',
          }}
        >
          <span style={{ fontSize: 14, fontWeight: 600, color: '#fff', textAlign: 'center' }}>
            Is the skeleton over the player?
          </span>
          <div style={{ display: 'flex', gap: 10, width: '100%' }}>
            <button
              type="button"
              onClick={() => { setSkeletonConfirmOpen(false); setSkeletonWaitingForClick(false); setSkeletonLocked(true); canvasRef.current?.setSkeletonWaitingForClick(false); canvasRef.current?.captureLockTarget?.(false); }}
              style={{
                flex: 1, padding: '10px 0', borderRadius: 10, border: 'none',
                background: '#34C759', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
              }}
            >
              Yes ✓
            </button>
            <button
              type="button"
              onClick={() => {
                setSkeletonConfirmOpen(false);
                setSkeletonLocked(false);
                setSkeletonWaitingForClick(true);
                canvasRef.current?.setSkeletonWaitingForClick(true);
                setProcessingStatus('Click on the player to focus the skeleton');
              }}
              style={{
                flex: 1, padding: '10px 0', borderRadius: 10, border: 'none',
                background: '#FF3B30', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
              }}
            >
              No — click player
            </button>
          </div>
        </div>,
        document.body,
      )}

      {/* Waiting for click indicator */}
      {skeletonWaitingForClick && createPortal(
        <div
          style={{
            position: 'fixed', bottom: 140, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9500, background: '#007AFF', borderRadius: 12,
            padding: '10px 12px 10px 18px', boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
            display: 'flex', alignItems: 'center', gap: 14,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>
            👆 Click the player to aim — adjust as often as you like
          </span>
          <button
            type="button"
            onClick={() => {
              // Explicit confirm: the ONLY way to exit the click-to-focus session.
              setSkeletonWaitingForClick(false);
              setSkeletonLocked(true);
              // AI Track's lock target: the last click + the skeleton shown now.
              canvasRef.current?.captureLockTarget?.(true);
              canvasRef.current?.setSkeletonWaitingForClick(false);
              setProcessingStatus('Skeleton locked on player');
            }}
            style={{
              padding: '6px 14px', borderRadius: 8, border: 'none', background: '#fff',
              color: '#007AFF', fontSize: 13, fontWeight: 700, cursor: 'pointer', flexShrink: 0,
            }}
          >
            Lock ✓
          </button>
        </div>,
        document.body,
      )}


      <SaveReportModal
        open={captureSaveModalOpen}
        onClose={() => {
          setCaptureSaveModalOpen(false);
          setCaptureYoutubeUrl(null);
        }}
        folderLabel={`${localDateTimeForFolder()} — Analysis recording`}
        bodyText=""
        youtubeUrl={captureYoutubeUrl}
        source="analysis_capture"
      />

      <SaveSessionModal
        open={sessionSaveModalOpen}
        onClose={() => setSessionSaveModalOpen(false)}
        draft={sessionDraft}
        defaultTitle={sessionDraft.title || `${localDateTimeForFolder()} — Analysis`}
        fixedPlayerId={contextPlayerId ?? undefined}
        fixedPlayerName={contextPlayerName ?? undefined}
        existingSessionId={contextSessionId ?? undefined}
        onSaved={(_sessionId, playerId) => {
          resetSessionDraft();
          router.push(`/players/${playerId}`);
        }}
      />

      <PrecisionDrawInstructions
        open={precisionInstructionsOpen}
        onDismiss={dismissPrecisionInstructions}
      />

      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        style={{ display: 'none' }}
        onChange={handleVideoUpload}
      />
      <input
        ref={fileInputRefB}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        style={{ display: 'none' }}
        onChange={handleVideoUploadB}
      />

      {/* Guided tour: floating "?" + spotlight overlay (portaled to body). */}
      {/* Recording engine + floating Play/Pause/Stop widget are GLOBAL now
          (RecordingProvider + FloatingRecordingIndicator in app/layout.tsx) —
          they survive navigation to any page, so nothing to mount here. */}

      {shrinkState && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 250,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 14px',
            borderRadius: 12,
            background: 'rgba(20,20,22,0.92)',
            color: '#fff',
            fontSize: 13,
            maxWidth: 'calc(100vw - 24px)',
          }}
        >
          <span>Shrinking to {shrinkState.label}… {shrinkState.pct}%</span>
          <button
            type="button"
            title="Opens the video at its full size instead"
            onClick={() => shrinkHandleRef.current.cancel()}
            style={{ border: '1px solid rgba(255,255,255,0.4)', background: 'transparent', color: '#fff', borderRadius: 8, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
          >
            Cancel shrinking
          </button>
        </div>
      )}

      {(processingStatus || stroMotionProcessing || angleDiffState) && (
        <div
          data-testid="status-toast"
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: `calc(env(safe-area-inset-top, 0px) + 12px + ${isRecording ? 52 : 0}px)`,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 240,
            maxWidth: 'min(480px, calc(100vw - 24px))',
            padding: stroSelectingObject ? '10px 12px 10px 16px' : '10px 16px',
            borderRadius: 12,
            background: 'rgba(250, 249, 247, 0.97)',
            border: '1px solid #D1D1D6',
            color: '#1D1D1F',
            fontSize: 13,
            fontWeight: 600,
            lineHeight: 1.45,
            boxShadow: '0 12px 36px rgba(0,0,0,0.12)',
            pointerEvents: stroSelectingObject || angleDiffState || showStatusClose ? 'auto' : 'none',
            textAlign: 'center',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            opacity: statusFading ? 0 : 1,
            transition: `opacity ${FADE_MS}ms ease`,
            overflow: 'hidden',
          }}
        >
          {(() => { const pc = percentFromStatus(processingStatus); return pc === null ? null : <div aria-hidden style={{ position: 'absolute', left: 0, bottom: 0, height: 3, width: `${pc}%`, background: '#007AFF', transition: 'width 200ms linear' }} />; })()}
          <span style={{ flex: 1 }}>
            {angleDiffState
              ? angleDiffState.first === null
                ? 'Draw two angle arrows to measure the angle differential between them'
                : `First angle captured (${angleDiffState.first}°) — now draw the second angle arrow`
              : stroMotionProcessing
                ? stroProposingFrame
                  ? `Motion Layer: proposing mask… ${stroMotionProgress.current} / ${stroMotionProgress.total}`
                  : stroGenerating
                    ? 'Motion Layer: generating composite…'
                    : processingStatus
                : processingStatus}
          </span>
          {angleDiffState ? (
            <button
              type="button"
              onClick={cancelAngleDifferential}
              style={{
                flexShrink: 0,
                padding: '4px 10px',
                borderRadius: 7,
                border: '1px solid #D1D1D6',
                background: 'transparent',
                color: '#1D1D1F',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          ) : null}
          {showStatusClose ? (
            <button
              type="button"
              aria-label="Close message"
              data-testid="status-close"
              onClick={() => setProcessingStatus(null)}
              style={{
                flexShrink: 0,
                width: 28,
                height: 28,
                borderRadius: 14,
                border: '1px solid #D1D1D6',
                background: 'transparent',
                color: '#1D1D1F',
                fontSize: 14,
                lineHeight: 1,
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          ) : null}
          {stroSelectingObject ? (
            <button
              type="button"
              onClick={() => {
                canvasRef.current?.cancelStroMotionRegionSelect?.();
              }}
              style={{
                flexShrink: 0,
                padding: '4px 10px',
                borderRadius: 7,
                border: '1px solid #D1D1D6',
                background: 'transparent',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
                color: '#1D1D1F',
              }}
            >
              Cancel
            </button>
          ) : null}
        </div>
      )}

      {recordingSession?.videoBlob &&
        typeof document !== 'undefined' &&
        createPortal(
          <PostRecordingCropModal
            blob={recordingSession.videoBlob}
            ext={recordingSession.ext}
            onCancel={handleRecordingReviewCancel}
            onDownloadFull={handleRecordingDownloadFull}
            onExportCrop={handleRecordingExportCrop}
            youtube={ENABLE_YOUTUBE_UPLOAD ? youtubeConn : undefined}
            onUploadYouTube={ENABLE_YOUTUBE_UPLOAD ? handleRecordingUploadYoutube : undefined}
            onUploadYoutubeCropped={ENABLE_YOUTUBE_UPLOAD ? handleRecordingUploadYoutubeCropped : undefined}
          />,
          document.body,
        )}

      <GuidedTour suppressFloatingHelp />

      {snapshotPanelOpen && (
        <React.Suspense fallback={null}>
          <SnapshotScrollPanel
            snapshots={orderedSnapshots}
            activeIndex={replayIndex}
            replaying={replayActive || generateRecording}
            videoUrl={generateVideoUrl}
            onSelectIndex={(i) => { const s = orderedSnapshots[i]; if (s) selectSnapshot(s.id); }}
            onDeleteIndex={(i) => { const s = orderedSnapshots[i]; if (s) deleteSnapshot(s.id); }}
            onReplay={() => { void recordReplayToMp4(); }}
            onDownloadVideo={() => {
              if (!generateVideoUrl) return;
              const a = document.createElement('a');
              a.href = generateVideoUrl;
              // Extension from the blob (see videoFileExtForBlob) — a failed MP4
              // conversion delivers WebM, and naming it `.mp4` is unplayable.
              a.download = `anglemotion-replay-${Date.now()}.${videoFileExtForBlob(generateVideoBlob)}`;
              a.click();
            }}
            onClose={() => { replayAbortRef.current = true; setSnapshotPanelOpen(false); }}
          />
        </React.Suspense>
      )}

      {generateWorkspaceMounted && (
        <React.Suspense fallback={null}>
          <GenerateWorkspace
            open={generateWorkspaceOpen}
            hidden={replayActive || generateRecording}
            onClose={() => { recordStage('Generate result closed (Done)'); setGenerateWorkspaceOpen(false); }}
            snapshots={orderedSnapshots}
            videoUrl={generateVideoUrl}
            videoBlob={generateVideoBlob}
            conversionNotice={generateConversionNotice}
            recording={generateRecording}
            replaying={replayActive}
            playbackRate={generateReplayRate}
            onPlaybackRateChange={setGenerateReplayRate}
            holdSeconds={generateHoldSec}
            onHoldSecondsChange={setGenerateHoldSec}
            onReplay={(ids) => { void handleWorkspaceReplay(ids); }}
            onRecordVideo={(ids) => { void recordReplayToMp4(ids); }}
            isMobile={isMobile}
          />
        </React.Suspense>
      )}

      {vdebug ? <VideoDebugBox videoRef={videoRef} getAppZoom={() => canvasRef.current?.getZoom?.() ?? null} /> : null}

      {/* Mounted only while open: closing it frees its preview and export URLs. */}
      {metricsExportOpen && (
        <MetricsExportPanel
          videoSrc={html5FileUpload ? videoSrc : null}
          original={exportOriginal}
          exportBlockedReason={youtubeVideoIdA || genericEmbedSrcA
            ? 'This is a YouTube or embedded video, so it can’t be exported here. Upload the video file to export it.'
            : null}
          sectionStart={metricsSectionStart}
          sectionEnd={metricsSectionEnd}
          snapshotCount={snapshots.length}
          // This video's snapshots, for the hold count and the trim bar's ticks.
          snapshotMarks={sortSnapshots(snapshots)
            .filter(s => !s.mediaId || !currentMediaIdRef.current || s.mediaId === currentMediaIdRef.current)
            .map(s => ({ id: s.id, timeSec: s.timeSec }))}
          // At export start: each snapshot's strokes, box and frozen pose. The
          // ACTIVE snapshot is read from the canvas (its latest strokes and pose,
          // edits not yet saved into `snapshots` included). Read-only.
          getSnapshotsForExport={() => {
            const activeId = biomechSelectedPhaseIdRef.current;
            const media = currentMediaIdRef.current;
            return sortSnapshots(snapshots)
              .filter(s => !s.mediaId || !media || s.mediaId === media)
              .map(s => {
                const active = s.id === activeId;
                let strokes: unknown[] = [];
                try {
                  const parsed = JSON.parse((active ? canvasRef.current?.exportStrokes?.() : null) ?? (s.drawingsJson || '[]'));
                  if (Array.isArray(parsed)) strokes = parsed;
                } catch { /* unreadable drawings: hold the frame without them */ }
                const skeleton = (active ? canvasRef.current?.getSkeletonKeypoints?.() : null) ?? s.skeleton ?? null;
                // On-canvas strokes follow resizes, so the active one is in today's box.
                const box = (active ? strokesBoxOf(canvasRef.current) : null) ?? s.drawingsBox ?? null;
                // Its own data column (the active one: as on screen now, edits included), for its hold.
                const column = active
                  ? measurementColumnRef.current.filter(m => m.type !== 'skeleton-angle')
                  : s.column;
                return { id: s.id, timeSec: s.timeSec, strokes, box, skeleton, column, label: s.label };
              });
          }}
          // The coach's own LIVE column rows (no skeleton angles: the export computes those per
          // frame). In SNAPSHOT mode the column on screen is the snapshot's, so none.
          getLiveColumnForExport={() => ({
            rows: analysisModeRef.current.kind === 'live'
              ? measurementColumnRef.current.filter(m => m.type !== 'skeleton-angle')
              : [],
            title: 'Data Column',
          })}
          onSnapshotReport={() => {
            if (snapshots.length > 0) setMetricsExportOpen(false);
            void handleGenerateSnapshots();
          }}
          timelineRate={() => videoRef.current?.playbackRate ?? null}
          pauseAnalysisVideo={() => { const v = videoRef.current; if (v && !v.paused) v.pause(); }}
          onClose={() => setMetricsExportOpen(false)}
          isMobile={isMobile}
          overlay={{
            trackRunning: precisionTrackState === 'running',
            passStatus: processingStatus,
            // The export's skeleton analysis IS the existing AI Track pass, unchanged
            // ('fast' = the toolbar's 0.5×) through the toolbar AI Track's own handler
            // (runAiTrackRange), with the real Skeleton switch on: turned on the way the
            // toolbar's Skeleton button does, and left on. KNOWN_ISSUES 061.
            analyzeRange: (a, b) => analyzeForExport({
              skeletonOn: () => skeletonEnabledRef.current,
              turnSkeletonOn: () => {
                firstFrameLog('analysis', 'Skeleton was off: turned on (as the toolbar Skeleton button does)');
                setSkeletonOverlayPaused(false);
                setSkeletonOn(true);
              },
              skeletonCommitted: () => new Promise<void>((resolve) => {
                const t0 = performance.now();
                const tick = () => (skeletonEnabledRef.current || performance.now() - t0 > 2000 ? resolve() : requestAnimationFrame(tick));
                tick();
              }),
              track: (start, end) => runAiTrackRange(start, end, 'fast'),
              watch: () => {
                const v = videoRef.current;
                firstFrameLog('analysis', `start ${a.toFixed(3)}–${b.toFixed(3)} s (AI Track handler, 'fast')`);
                return v ? watchPassFrames(v, (line) => firstFrameLog('analysis', line)) : () => {};
              },
            }, a, b),
            cancelAnalysis: () => { precisionAbortRef.current = true; },
            // The export's analysis by playing (lib/playbackAnalysis.ts) hands its poses here: stored as an
            // AI Track section through the same bake storage (centred smoothing), so the render and any
            // later export read them like any AI Track. Returns the poses kept.
            trackInfo: () => canvasRef.current?.getBakedTrackInfo?.() ?? null,
            storeTrack: (samples, range) => {
              const c = canvasRef.current;
              if (!c) return 0;
              c.startBakeCapture?.(false);
              for (const smp of samples) c.addBakeSample?.(smp.t, smp.kps);
              const kept = c.finishBakeCapture?.(range) ?? 0;
              setPrecisionTrackState(c.getBakedTrackInfo?.() ? 'ready' : 'idle');
              return kept;
            },
            snapshotMode: analysisMode.kind === 'snapshot',
            getBakedPoseAt: (t) => canvasRef.current?.getBakedPoseAt?.(t) ?? null,
            isRangeBaked: (a, b) => canvasRef.current?.isRangeBaked?.(a, b) ?? false,
            hasBakedTrack: () => !!canvasRef.current?.getBakedTrackInfo?.(),
            clearBakedTrack: () => { canvasRef.current?.clearBakedTrack?.(); setPrecisionTrackState('idle'); setAiTrackFootLines(false); },
            drawExportOverlay: (ctx, t, w, h, o) =>
              canvasRef.current?.drawExportOverlay?.(ctx, t, w, h, o)
              ?? { box: { dx: 0, dy: 0, dw: 0, dh: 0 }, videoW: 0, videoH: 0, drawingCount: 0, strokes: [], angles: [] },
            // The picture of the video the pass seeks (object-fit: contain), so the
            // panel's analysis bar can dock outside it.
            getVideoRect: () => {
              const v = videoRef.current;
              if (!v || !v.videoWidth || !v.videoHeight) return null;
              const r = v.getBoundingClientRect();
              const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
              const w = v.videoWidth * s, h = v.videoHeight * s;
              return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h };
            },
          }}
        />
      )}

    </div>
  );
}

export default function AnalysisPage() {
  return (
    <React.Suspense fallback={null}>
      <Home />
    </React.Suspense>
  );
}
