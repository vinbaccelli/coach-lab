'use client';

import { pictureBox, type PictureBox } from '@/lib/ruler/picture';
import { readNumber } from '@/lib/noteValue';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { ToolType, DrawingOptions } from '@/lib/drawingTools';
import { calcAngleDeg, angleArcGeometry, arrowBearingDeg, clampColumnPos, dataColumnHit, arrowHeadGeometry, arrowHeadLength, ARROW_HEAD, swingPathVisibleAt, type ArrowHeadGeometry } from '@/lib/drawingTools';
import { drawVideoWatermark } from '@/lib/videoWatermark';
import { computeSkeletonAngles, formatAngleValue } from '@/lib/skeletonAngles';
import { emitTourSignal, reportTourState } from '@/lib/tourSignals';
import type { BallPosition } from '@/lib/ballDetection';
import type { AiOverlayDraw } from '@/lib/analytics/overlay';
import type { BallTrailMode, WebcamPipMode } from '@/components/ToolPalette';
import type { SwingSegment } from '@/lib/swingDetection';
import { detectSwingSegments } from '@/lib/swingDetection';
import type { RacketTrail } from '@/lib/racketMultiplier';
import type { VideoController } from '@/lib/videoController';
import {
  bufferSmoothKeypoints,
  loadYoutubeThumbnailImage,
  smoothPoseKeypoints,
  type PoseKeypoint,
} from '@/lib/youtubeThumbnailPose';
import { WebcamSegmenter } from '@/lib/webcamSegmentation';
import type { WebcamPipPresentation } from '@/lib/webcamPipPresentation';
import { PoseWorkerBridge, terminateGlobalPoseWorker, type PoseResultMeta } from '@/lib/poseWorkerBridge';
import { poseDbg } from '@/lib/tempDebugPose'; // TEMP-DEBUG-POSE
import { counterZoomScale } from '@/lib/precisionCursorScale';
import { constantSizeContext, getMarkScale, setMarkScale } from '@/lib/markScale';
import { PRECISION_HOLD_MS as _PRECISION_HOLD_MS, PRECISION_HOLD_SLOP_PX as _PRECISION_HOLD_SLOP_PX, PRECISION_HOLD_MAX_TRAVEL_PX as _PRECISION_HOLD_MAX_TRAVEL_PX, DoubleTapDetector as _DoubleTapDetector } from '@/lib/precisionHold';
import { getPoseDetector } from '@/lib/poseDetection';
import { refineBakedTrack, isLegacySkeleton } from '@/lib/skeletonRefine';
import { continuePose } from '@/lib/liveDisplay';
import { DrawPace, LiveTrack, pictureOnScreen } from '@/lib/liveTrack';
import { tryFeature } from '@/lib/tryFeature';
import { AheadBuffer, LookAheadVideo, leadSeconds, lookAheadDisabled, sampleHiddenNow, coverageDegraded, type AheadKp } from '@/lib/lookAheadPose';
import { modeLabel, lookAheadDecodeOnly, lookAheadLeadOverride, liveEngineSwitch } from '@/lib/skeletonSwitches';
import { poseBox, splitAtGaps, type LockTarget } from '@/lib/aiTrackLock';
import { liveGateStep, type LiveGateState } from '@/lib/liveLockGate';
import { eraseUnderRing } from '@/lib/eraser';
import { LIVE_ANGLE_ROWS, liveColumnRows, overlayTransform, placeColumn, type ColumnRow, type Rect, type VideoBox } from '@/lib/exportOverlay';
import { HelpCircle, Hand, Crosshair } from 'lucide-react';
import { renderStroMotionComposite, exportStroMotionVideo, pickStroVideoMime, canvasSupportsVideoExport, temporalGhostOpacity, hashCanvasContent, recordExportParity, setStroMotionPreviewHash, type StroMotionResult, type StroMotionSubjectBox } from '@/lib/stroMotion';
import { recordStage } from '@/lib/restartBreadcrumb';
import { buildMedianBackgroundPlate } from '@/lib/stroMotionDraft/backgroundPlate';
import { createLiveOcclusion, type LiveOcclusionBuilder } from '@/lib/stroMotionDraft/liveOcclusionCanvas';
import { createFixedFpsEncoder, exportSize } from '@/lib/stroMotionDraft/fixedFpsEncoder';
import { renderStroMotionDraftComposite, captureVideoFrameAtTime, type StroMotionDraft } from '@/lib/stroMotionDraft';
import { isPhoneBudgetActive } from '@/lib/stroMotionDraft/phoneBudget';
import { PhoneFirstComposite } from '@/lib/stroMotionDraft/phoneFinalize';
import type { ContextualStyleSnapshot } from '@/components/ContextualStyleBar';

/** Poll interval while waiting for a ref-backed <video> to mount. */
const WEBCAM_VIDEO_REF_RETRY_MS = 50;
const WEBCAM_VIDEO_REF_RETRY_MAX = 200;

/** Throttle interval for real-time skeleton pose detection (~30fps) */
const POSE_DETECTION_INTERVAL = 1 / 30;
/** Throttle interval for real-time ball detection (~20fps) */
const BALL_DETECTION_INTERVAL = 1 / 20;
/** Maximum skeleton frames to keep in memory (~10s at 30fps) */
const MAX_SKELETON_FRAMES = 300;
/** Window (seconds) for matching a skeleton frame to current video time */
const SKELETON_TIME_TOLERANCE = 0.15;
/** Time window (seconds) used to skip duplicate ball detections at the same video position */
const BALL_DETECT_TIME_TOLERANCE = 0.08;
/** How many seconds of ball positions to keep in the real-time trail */
const BALL_TRAIL_WINDOW_SECONDS = 1.5;
/** Threshold (pixels) for detecting a pointer-down near an existing circle */
const CIRCLE_DRAG_THRESHOLD = 20;
/** Radius (pixels) of each racket trail dot */
const RACKET_TRAIL_CIRCLE_RADIUS = 8;
/** Maximum alpha for the most-recent racket trail position */
const RACKET_TRAIL_MAX_ALPHA = 0.65;
/** Radians per animFrame for spinning shapes */
const SHAPE_SPIN_SPEED = 0.025;
/**
 * Live auto-focus crop (MoveNet worker) — how the focus window is sized.
 *
 * The crop used to be a fixed 0.6 of the frame centred on the TORSO centroid
 * (shoulders + hips). On a full-body shot that centroid sits near 0.375H, so the
 * window covered y in [0.075H, 0.675H] and the ANKLES (~0.95H) fell outside it.
 * MoveNet never saw them, their score stayed under the 0.2 draw gate, and the
 * knee->ankle bones stopped drawing: the calf lines had no data, not a drawing
 * bug. Sizing the window from the FULL joint bounding box keeps the whole
 * athlete inside it while still cropping in on them.
 */
/** Minimum score for a joint to count toward the auto-focus bounding box. */
const AUTO_FOCUS_MIN_SCORE = 0.3;
/** Never crop tighter than this fraction of the frame (keeps model pixels high). */
const AUTO_FOCUS_MIN_RATIO = 0.6;
/** Head-room around the joint bbox, as a fraction of its larger span, so a foot
 *  leaving the ground or an arm extending does not immediately fall outside. */
const AUTO_FOCUS_MARGIN = 0.25;
/**
 * Vertical offset from finger to precision crosshair, as a FRACTION of canvas
 * height — not a fixed pixel count.
 *
 * This was 120px flat. On a 375x812 phone the analysis canvas is ~421px tall, so
 * a fixed 120px put the crosshair off the top of the canvas for any touch in the
 * upper 29% of the video — the coach held a finger down and no cursor ever
 * appeared. The same 120px is a negligible nudge on a tall desktop canvas.
 * A ratio keeps the gesture proportionally identical on phone, tablet and
 * desktop. Deliberately NOT clamped: near the very top edge the crosshair may
 * still leave the canvas, which is accepted behaviour.
 */
/** 0.12 left too little space between the finger and the crosshair on a phone (user report 2026-12-14); 0.2 is about 140 px on a 700 px canvas. */
const PRECISION_CURSOR_OFFSET_RATIO = 0.2;
/**
 * Tools under which the OUTLINE ERASER may act, and therefore under which its
 * cursor must be tracked and drawn.
 *
 * This existed as three divergent inline lists: the pointerdown branches
 * accepted nine tools, hover tracking eight, and the cursor renderer only the
 * four shape tools. So erasing part of a LINE drew no cursor at all, and with
 * the Select tool active (which is the state a coach is in right after tapping
 * a drawing to edit it) the cursor position was never even updated — the
 * feature looked completely dead while the pointerdown handler was in fact
 * still willing to erase. One list, used everywhere.
 */
/** Still-hold duration (ms) that activates precision mode without the toolbar (one definition: lib/precisionHold.ts). */
const PRECISION_HOLD_MS = _PRECISION_HOLD_MS;
/**
 * Travel BETWEEN CONSECUTIVE MOVE SAMPLES that cancels the hold — past this the
 * finger is stroking, not holding.
 *
 * This used to be measured from the press ORIGIN and never re-anchored, which
 * is why the gesture failed on a real phone while passing every synthetic test:
 * a finger settling on glass slides several millimetres before it comes to
 * rest, and once it had drifted 10px from where it first landed the hold was
 * dead even if it then sat perfectly still for the remaining 1.8 seconds.
 * Measured in a phone-sized touch context: a 5px settle armed precision, while
 * a 12px settle over 600ms, a 15px settle over 500ms and a 20px creep across
 * the full 2.4s all silently failed — with the finger motionless afterwards in
 * every one of those cases.
 */
const PRECISION_HOLD_SLOP_PX = _PRECISION_HOLD_SLOP_PX;
/**
 * Total travel from the press origin that cancels the hold regardless of how
 * slowly it accumulated. Without this, re-anchoring per sample would let an
 * arbitrarily slow deliberate drag arm precision mid-stroke. 44px is the
 * tap-target size used throughout this UI — about a fingertip, comfortably
 * above any settle and far below a real mark.
 */
const PRECISION_HOLD_MAX_TRAVEL_PX = _PRECISION_HOLD_MAX_TRAVEL_PX;
/**
 * Tools where a 2-second still hold arms precision mode. Drawing tools only:
 * holding still over a pan, zoom, skeleton-focus or region-select gesture means
 * something else entirely, and precision has no meaning there.
 */
const PRECISION_HOLD_TOOLS: ReadonlySet<string> = new Set([
  'line', 'arrow', 'arrowAngle', 'circle', 'rect', 'triangle',
  'bodyCircle', 'text', 'angle', 'jointChain',
]);

/**
 * WHY 'ruler' IS ABSENT: RulerOverlay renders its own SVG at inset:0 / zIndex:50
 * with pointerEvents:'auto' ON TOP of this canvas, so a ruler touch never
 * reaches this handler — an entry here could never fire. Ruler precision lives
 * in that component, behind ENABLE_RULER_PRECISION (lib/featureFlags.ts).
 *
 * WHY 'pen', 'manualSwing' AND 'swingPath' ARE DELIBERATELY ABSENT ABOVE.
 *
 * They are CONTINUOUS FREEHAND tools: the coach presses, often dwells while
 * lining the stroke up, then traces. A stationary press is the BEGINNING OF A
 * STROKE for them, not a request to change mode — so arming the hold there made
 * a careful pen stroke silently turn into a mode switch after two seconds. The
 * timer discarded the in-progress stroke and latched precision on, and because
 * precision is sticky and consumes every single-finger touch as an anchor, the
 * pen then drew nothing at all until the coach found the toolbar toggle again.
 *
 * The placement tools above are press→drag→release or discrete taps, where a
 * two-second stationary press means nothing else and the slop check cancels the
 * hold the instant a real drag starts.
 *
 * Precision is still available for the pen — via the toolbar toggle, which is
 * unchanged and is the deliberate, explicit way in.
 */

const OUTLINE_ERASER_TOOLS: ReadonlySet<string> = new Set([
  'select', 'line', 'arrow', 'arrowAngle', 'pen',
  'circle', 'bodyCircle', 'rect', 'triangle',
]);
/**
 * Stroke KINDS the outline eraser can cut. Distinct from OUTLINE_ERASER_TOOLS
 * above, which is the set of ACTIVE TOOLS under which the eraser may act:
 * 'select' is a tool you can erase under but never a stroke you can erase.
 */
const OUTLINE_ERASER_STROKES: ReadonlySet<string> = new Set([
  'line', 'arrow', 'arrowAngle', 'pen',
  'circle', 'bodyCircle', 'rect', 'triangle',
]);
/** Fade-out duration when anchor finger lifts (ms) */
const PRECISION_CURSOR_FADE_MS = 220;
/** Ripple duration at synthetic click (ms) */
const PRECISION_RIPPLE_MS = 420;

/**
 * Dark yellow used for AI-detected angle/measurement overlays. Deliberately
 * darker than the skeleton's bright #FFD700 (classic) / cyan so the AI overlay
 * reads as a separate layer rather than merging with the skeleton.
 */
const AI_OVERLAY_COLOR = '#B8860B';

// ── Types ──────────────────────────────────────────────────────────────────

type Pt = { x: number; y: number };

interface StrokePen     { tool: 'pen';                              pts: Pt[]; color: string; lw: number; opacity?: number; dashed?: boolean; spinning?: boolean; eraserStrokes?: EraserDot[] }
interface StrokeLine    { tool: 'line';                             p1: Pt; p2: Pt; color: string; lw: number; opacity?: number; dashed?: boolean; spinning?: boolean; eraserStrokes?: EraserDot[] }
interface StrokeArrow   { tool: 'arrow' | 'arrowAngle';             p1: Pt; p2: Pt; color: string; lw: number; opacity?: number; dashed?: boolean; spinning?: boolean; eraserStrokes?: EraserDot[] }
type EraserDot = { x: number; y: number; radius: number };
interface StrokeEllipse {
  tool: 'circle' | 'bodyCircle';
  cx: number; cy: number; rx: number; ry: number;
  color: string; lw: number; opacity?: number; dashed?: boolean;
  spinning?: boolean;
  spinSpeed?: number;
  eraserStrokes?: EraserDot[];
}
interface StrokeRect {
  tool: 'rect';
  cx: number; cy: number; rx: number; ry: number;
  color: string; lw: number; opacity?: number; dashed?: boolean;
  spinning?: boolean;
  eraserStrokes?: EraserDot[];
}
interface StrokeTriangle {
  tool: 'triangle';
  cx: number; cy: number; rx: number; ry: number;
  color: string; lw: number; opacity?: number; dashed?: boolean;
  spinning?: boolean;
  eraserStrokes?: EraserDot[];
}
interface StrokeSwing   {
  tool: 'swingPath' | 'manualSwing';
  pts: Pt[]; color: string; lw: number; opacity?: number; dashed?: boolean; arrowAtEnd?: boolean; spinning?: boolean;
  /** Video time (s) of each click, parallel to `pts`: the path is drawn only between the first and the last (lib/drawingTools.ts swingPathVisibleAt). Absent on paths drawn before times were stored, and on sources with no video clock: always drawn, as before. */
  times?: number[];
  /** Indices of `pts` where a new piece begins: the racket was not seen in between, so nothing is drawn there. */
  breaks?: number[];
}
interface StrokeJointChain {
  tool: 'jointChain';
  nodes: Pt[];
  color: string;
  lw: number;
  opacity?: number;
  dashed?: boolean;
  /** Animated kinetic-flow along the chain (dashed flow + pulsing joint balls). */
  spinning?: boolean;
}
interface StrokeText    { tool: 'text';                             pos: Pt; text: string; color: string; fontSize: number }

type Stroke = StrokePen | StrokeLine | StrokeArrow | StrokeEllipse | StrokeRect | StrokeTriangle | StrokeSwing | StrokeJointChain | StrokeText;

interface AngleMeas {
  v: Pt; p1: Pt; p2: Pt; deg: number;
  color?: string; lw?: number; opacity?: number;
  dashed?: boolean; spinning?: boolean;
}
interface LiveAngle { phase: 1 | 2; v: Pt; p1: Pt; cursor: Pt }

type Selection =
  | { kind: 'stroke'; idx: number; start: Pt; orig: Stroke }
  | { kind: 'angle'; idx: number; start: Pt; orig: AngleMeas }
  | { kind: 'jointNode'; idx: number; nodeIdx: number; start: Pt; orig: StrokeJointChain }
  | { kind: 'textResize'; idx: number; start: Pt; orig: StrokeText; corner: 'tl' | 'tr' | 'bl' | 'br' }
  | null;

// ── Public handle ──────────────────────────────────────────────────────────

/** What drawExportOverlay captured at export start (opaque to callers except the counts). */
export interface ExportOverlayFrozen {
  box: VideoBox;
  videoW: number;
  videoH: number;
  /** The racket on the picture when the export began (?try=racket). */
  racket?: AiOverlayDraw | null;
  /** Strokes + locked angles on the canvas when captured. */
  drawingCount: number;
  readonly strokes: readonly unknown[];
  readonly angles: readonly unknown[];
  /** The data column's place and size on screen at capture (fractions of the canvas, scale, canvas logical size). */
  readonly column?: { x: number; y: number; scale: number; canvasW: number; canvasH: number };
}

export interface CanvasHandle {
  clearAll: () => void;
  resetSkeleton: () => void;
  resetBallTrail: () => void;
  getOverlayAdjustments: () => Record<string, { dx1: number; dy1: number; dx2: number; dy2: number }>;
  setOverlayAdjustments: (adj: Record<string, { dx1: number; dy1: number; dx2: number; dy2: number }>) => void;
  getCanvas: () => HTMLCanvasElement | null;
  /**
   * The video's rect INSIDE the overlay canvas, in BACKING-STORE pixels, with
   * the current zoom/pan already applied — i.e. exactly the source rect a
   * `drawImage(canvas, sx, sy, sw, sh, …)` needs to lift the annotations that
   * sit over the video. Returns null when no video rect is established.
   *
   * Callers must NOT recompute this from videoWidth/videoHeight: the canvas is
   * letterboxed AND DPR-scaled AND zoom/pan-transformed, and missing any one of
   * those silently offsets every annotation.
   */
  getVideoBounds: () => { dx: number; dy: number; dw: number; dh: number } | null;
  /** Zoom, pan and the canvas's size in CSS px: lets an overlay keep its marks on the picture when the view changes. */
  getView?: () => { zoom: number; panX: number; panY: number; w: number; h: number; picture: PictureBox | null } | null;
  /** Backward-compat alias for ExportModal */
  getCompositeCanvas: () => HTMLCanvasElement | null;
  captureStream: (fps?: number) => MediaStream | null;
  /**
   * Style mode: apply a style patch to the currently selected mark.
   *
   * Returns false when nothing is selected, which is the toolbar's signal to
   * treat the change as a next-draw default instead.
   */
  applyStyleToSelection: (patch: Partial<ContextualStyleSnapshot>) => boolean;
  undo: () => void;
  redo: () => void;
  getDetectedSwings: () => SwingSegment[];
  drawSwingFromSegment: (segment: SwingSegment, color: string) => void;
  /**
   * Add a finished swing path from points in VIDEO pixels and their video times (Auto swing path): the same stroke, in the
   * current style, as the one the coach's own taps make. False when there is no picture to place it on.
   */
  addSwingPath: (pts: ReadonlyArray<{ x: number; y: number }>, times: readonly number[]) => boolean;
  /** The same path with holes (?try=racket): `breaks` are the indices where a new piece begins; nothing is drawn between pieces. */
  addSwingPieces: (pts: ReadonlyArray<{ x: number; y: number }>, times: readonly number[], breaks: readonly number[]) => boolean;
  /** The racket on the picture (?try=racket), drawn in video pixels like the AI Analytics effects and apart from them. Null = nothing. */
  setRacketOverlay: (draw: AiOverlayDraw | null) => void;
  setRacketTrail: (trail: RacketTrail | null) => void;
  getSkeletonFrames: () => Array<{ timeSeconds: number; keypoints: Array<{ x: number; y: number; score: number; name: string }> }>;
  /** Run pose detection ON DEMAND at a specific video time (for StroMotion
   *  auto-detect when the coach hasn't played through with the skeleton on). */
  /** `frame`: an already-captured bitmap for this same time. Caller keeps ownership. */
  detectPoseAtTime: (timeSec: number, frame?: ImageBitmap) => Promise<Array<{ x: number; y: number; score: number; name: string }> | null>;
  /**
   * EXACT-POSE LOCK — hands the skeleton to whoever is pushing exact per-frame
   * poses, and shuts every fast source out for the duration.
   *
   * While locked:
   *   - the live worker no longer owns the displayed pose,
   *   - no live poses are written into the time-indexed cache, and
   *   - the draw path stops preferring the baked (interpolated + smoothed) track.
   *
   * So the ONLY thing that can appear on screen is what `setSkeletonKeypoints`
   * puts there — which is the same pose the mask is built from. Used by Motion
   * Layer, where a fast approximate skeleton is both visually alarming and the
   * thing that kept leaking into the mask.
   */
  setExactPoseLock: (on: boolean) => void;
  /** Current frame's pose keypoints (for snapshot capture). */
  getSkeletonKeypoints: () => Array<{ x: number; y: number; score: number; name: string }> | null;
  /** Restore skeleton keypoints from a snapshot (for phase switching). */
  setSkeletonKeypoints: (kps: Array<{ x: number; y: number; score: number; name: string }> | null, provenance?: 'snapshot' | 'frame') => void;
  /** Precision AI Track: begin collecting a dense video-time pose track.
   *  collectFromBridge=false → samples come ONLY via addBakeSample (the
   *  frame-stepped MediaPipe pass); live MoveNet results are ignored so the
   *  two models' coordinates never mix in one track. */
  startBakeCapture: (collectFromBridge?: boolean) => void;
  /** Push one frame-exact sample (frame-stepped pass; MediaPipe 17+feet pose). */
  addBakeSample: (t: number, kps: Array<{ x: number; y: number; score: number; name: string }>) => void;
  /** Abort the in-flight pass without touching already-baked sections. */
  discardBakeCapture: () => void;
  /** Finish the tracking pass (applies offline outlier repair + zero-lag
   *  smoothing); returns the number of samples kept (0 = failed). */
  finishBakeCapture: (range: { start: number; end: number }, opts?: { splitGapSec?: number; locked?: boolean; joined?: boolean }) => number;
  clearBakedTrack: () => void;
  /** Forget the tracked sections that touch [start, end] (AI Analytics: a pass that read a frozen picture, KNOWN_ISSUES 116). */
  dropBakedRange: (start: number, end: number) => void;
  /** The locked player as captured when the coach locked (lib/aiTrackLock.ts), or null. */
  getLockTarget: () => LockTarget | null;
  /** Re-capture the lock from the skeleton shown now. keepPoint=false drops the click ("Yes ✓"). */
  captureLockTarget: (keepPoint: boolean) => void;
  /** Read-only overlay: the box AI Track is following during a locked pass (video px), or null. */
  setAiTrackFollow: (f: { box: { x0: number; y0: number; x1: number; y1: number }; label: string } | null) => void;
  /** AI Analytics effects (components/aiAnalytics): a READ-ONLY draw function the render loop calls with the
   *  video's on-screen rect; null draws nothing. Never writes a pose or any mode state. */
  setAiAnalyticsOverlay: (draw: AiOverlayDraw | null) => void;
  /**
   * AI Analytics "Fix the ball": while a picker is set, a tap or click on the picture is NOT handed to the drawing tools;
   * it is reported (video pixels + the video's time) to the picker instead. Pinch zoom and the toolbar still work. `cursor`
   * is the CSS cursor over the picture while it is set. Pass null to hand the canvas back to the tools.
   */
  setAiAnalyticsPicker: (pick: ((p: { x: number; y: number; time: number }) => void) | null, cursor?: string) => void;
  getBakedTrackInfo: () => { samples: number; start: number; end: number } | null;
  getBakedPoseAt: (t: number) => Array<{ x: number; y: number; score: number; name: string }> | null;
  /**
   * Like getBakedPoseAt, but null unless the baked track has a real sample within `maxGapS` of t (no snapping across a stretch
   * where the player was not found). AI Analytics reads the skeleton this way (KNOWN_ISSUES 111: one sample snapped over the
   * whole clip drew a frozen skeleton). Read-only.
   */
  getBakedPoseNear: (t: number, maxGapS: number) => Array<{ x: number; y: number; score: number; name: string }> | null;
  isRangeBaked: (start: number, end: number) => boolean;
  /**
   * Metrics export (components/metrics/MetricsExportPanel.tsx): draw the LIVE
   * drawings and the AI-tracked skeleton for `mediaTime` onto `ctx`, a canvas
   * that is the whole video frame (outW × outH). READ-ONLY: writes no ref, mode
   * or pose state. The first call (pass `frozen` = undefined) captures the video
   * box, strokes and angles and returns them; pass that back on every later call
   * so a resize mid-export cannot move anything. `ctx` = null only captures.
   *
   * `hold` (a snapshot hold): draw THAT snapshot's strokes, mapped from the
   * video box they were drawn in (`box`; null = today's box), and its frozen
   * pose — and nothing else: no live drawings, no AI Track skeleton.
   */
  drawExportOverlay: (
    ctx: CanvasRenderingContext2D | null,
    mediaTime: number,
    outW: number,
    outH: number,
    opts: {
      skeleton: boolean;
      drawings: boolean;
      frozen?: ExportOverlayFrozen;
      /** Where no AI Track covers the time: the pose detected while exporting (lib/exportPose.ts). */
      livePose?: (mediaTime: number) => Array<{ x: number; y: number; score: number; name: string }> | null;
      /** AI Analytics Generate: draw `livePose` first, the stored AI Track only where it has none (default: the reverse). */
      preferLivePose?: boolean;
      hold?: {
        strokes: readonly unknown[];
        box: VideoBox | null;
        skeleton: ReadonlyArray<{ x: number; y: number; score: number; name: string }> | null;
        /** Data column on: this snapshot's own rows and title (lib/exportOverlay.ts holdColumnRows). */
        column?: readonly ColumnRow[];
        columnTitle?: string;
      } | null;
      /**
       * Data column, OFF unless given (the export is then exactly as before). Normal frames:
       * `ownRows` + the joint angles of the baked pose at that time (liveColumnRows), "—" where
       * there is none. Drawn where the coach placed it on screen, kept inside the video.
       */
      dataColumn?: { ownRows: readonly ColumnRow[]; title: string; /** What the column keeps clear of, for a w x h picture. */ avoid?: (w: number, h: number) => Rect[] } | null;
    },
  ) => ExportOverlayFrozen;
  /** Begin rubber-band region selection for StroMotion; callback receives region in video-normalized 0..1 coords, or null if cancelled/too small */
  startStroMotionRegionSelect: (cb: (region: { x: number; y: number; w: number; h: number } | null) => void) => void;
  /** Cancel an in-progress StroMotion region selection; fires the pending callback with null */
  cancelStroMotionRegionSelect: () => void;
  /** Enable skeleton click-to-focus mode (next click on video sets focus point) */
  setSkeletonWaitingForClick: (v: boolean) => void;
  resetCropZoom: () => void;
  /** Crop region (canvas-normalized 0..1) for export/recording */
  getCropRegion: () => { x: number; y: number; w: number; h: number } | null;
  clearCropRegion: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoomPan: () => void;
  /** The canvas zoom (1 = 100%) — read-only, for the ?vdebug=1 box. */
  getZoom: () => number;
  startObjMultiplierRegionSelect: () => void;
  getObjMultiplierRegion: () => { x: number; y: number; w: number; h: number } | null;
  runObjMultiplierCapture: (frameCount: number, onProgress?: (done: number, total: number) => void) => Promise<number>;
  clearObjMultiplier: () => void;
  getObjMultiplierFrameCount: () => number;
  /** Wait until the next canvas paint completes */
  waitForRender: () => Promise<void>;
  waitForVideoPaint: (maxTries?: number) => Promise<boolean>;
  /**
   * Stamp auto-generated angle/line measurements from skeleton keypoints onto
   * the drawing canvas. Each line/angle is a regular editable stroke/angle-meas.
   * Keypoints use MediaPipe pixel coords (relative to videoNativeW/H).
   */
  stampAutoMeasurements: (
    keypoints: Array<{ x: number; y: number; score: number; name: string }>,
    videoNativeW: number,
    videoNativeH: number,
  ) => void;
  /** Export current strokes as a serializable JSON array for per-frame persistence */
  exportStrokes: () => string;
  /** Import strokes from a previously exported JSON string, replacing current strokes */
  importStrokes: (json: string) => void;
  /** The drawn angles (they are kept apart from the strokes), to put a drawing back after the phone closed the page. */
  exportAngles: () => string;
  importAngles: (json: string) => void;
  /** Record animated Stromotion build-up to a downloadable video (Chrome/desktop) */
  exportStroMotionVideo: (options?: { speed?: number; finalHoldMs?: number }) => Promise<{ ok: boolean; reason?: string; blob?: Blob; url?: string }>;
  canvasSupportsStroMotionVideoExport: () => boolean;
  /** Set visible ghost count immediately (bypasses React prop lag for export) */
  setStroMotionVisibleCount: (count: number | undefined) => void;
  /** Force canvas preview mode on/off immediately (bypasses React prop lag during video export) */
  setStroMotionCanvasPreview: (on: boolean) => void;
}

// ── Props ──────────────────────────────────────────────────────────────────

export interface CanvasProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  webcamVideoRef?: React.RefObject<HTMLVideoElement | null>;
  /** When false, Canvas does NOT draw the video frame (overlay-only). */
  renderVideo?: boolean;
  /** Uploaded HTML5 file plays in a native <video> under this canvas — skip canvas video compositing. */
  nativeVideoUnderlay?: boolean;
  activeTool: ToolType;
  drawingOptions: DrawingOptions;
  containerWidth: number;
  containerHeight: number;
  ballTrailMode?: BallTrailMode;
  skeletonEnabled?: boolean;
  /** PHONES, while Motion Layer is open: stop the live skeleton's engines (MoveNet worker, RTMPose) and free their memory. They come back as MoveNet when it closes. */
  parkLiveEngines?: boolean;
  ballTrailEnabled?: boolean;
  /** When false, skeleton pose may still run but overlay is not drawn. */
  skeletonDrawEnabled?: boolean;
  onProcessingStatus?: (msg: string | null) => void;
  onSkeletonFocusSet?: () => void;
  /** Called each frame with live skeleton angle values for the data column */
  onSkeletonAnglesUpdate?: (angles: Array<{ label: string; deg: number | null }>) => void;
  /**
   * Step 1 Mode Guard: when false (snapshot/frame domain active), live pose
   * detection still feeds the time-indexed cache but must NOT write the
   * displayed keypoints — the active domain owns the displayed pose.
   */
  /**
   * Active analysis mode → pose-display ownership (provenance). Live sources
   * (worker + cache) may write the *displayed* skeleton only while 'live';
   * snapshot/frame poses are restored once and stay visually immutable. Does
   * NOT affect cache writes — only display writes.
   */
  poseMode?: 'live' | 'snapshot' | 'frame';
  /** When true, draw live measurement overlays (shoulder/hip lines, foot direction) from skeleton */
  showMeasurementOverlays?: boolean;
  /** Called when a drawing measurement is committed (angle, ruler, etc.) */
  onMeasurementCommit?: (measurement: { type: 'angle' | 'ruler' | 'arrowAngle'; value: number; unit: string }) => void;
  /** Measurements to render in the right-side column overlay */
  measurementColumnItems?: Array<{ id: string; label: string; value: number | null; unit: string }> | null;
  /**
   * The column on the screen is the one AI Analytics puts in the generated video: it shows the video's rows (the coach's rows and the
   * four joint angles), stays on the picture, and keeps clear of `avoid` (the map, the stats card). KNOWN_ISSUES 119.
   */
  columnInVideo?: { avoid: (w: number, h: number) => Rect[] } | null;
  /**
   * Header label for the data column. Reflects the locked owner: the phase
   * label in snapshot mode, "FRAME N" in frame mode, or "DATA COLUMN" when live.
   * Visual-only — does not affect column data.
   */
  measurementColumnTitle?: string;
  /** Position of the measurement column (normalized 0-1). Default: top-right */
  measurementColumnPos?: { x: number; y: number };
  onMeasurementColumnDrag?: (pos: { x: number; y: number }) => void;
  /** Live column rect in CSS pixels (x,y,w,h) so HTML overlays (the +/- buttons)
   *  can anchor to the exact drawn column, tracking drag + resize in real time. */
  onMeasurementColumnRect?: (rect: { x: number; y: number; w: number; h: number } | null) => void;
  onMeasurementItemEdit?: (id: string, newValue: number) => void;
  /** When true, a column row-click deletes that row (delete-mode). */
  columnDeleteMode?: boolean;
  onMeasurementItemDelete?: (id: string) => void;
  /** AI overlay lines (shoulder, hip, head, lfoot, rfoot, racket) the coach deleted: not drawn and not grabbable. */
  hiddenOverlayIds?: ReadonlySet<string>;
  /** Which AI overlay line is selected (a column-row tap or a tap on the line); null when none. */
  onActiveOverlayChange?: (id: string | null) => void;
  /** Dragging an AI measurement overlay line recomputes its angle; the dependent
   *  column value updates automatically (BUG 1). */
  onOverlayAngleEdit?: (overlayId: string, deg: number) => void;
  onMeasurementAdd?: () => void;
  onMeasurementRemoveLast?: () => void;
  /** When true, skeleton click-to-focus works even when skeleton isn't the active tool */
  skeletonKeepAlive?: boolean;
  /** When true, skeleton is locked on player — clicks don't change focus */
  skeletonLocked?: boolean;
  /** When true, an active "click-to-focus" session is open: every click on the
   *  video re-aims the focus and the session stays open until explicit confirm. */
  skeletonWaitingForClick?: boolean;
  isRecording?: boolean;
  /**
   * Whether an active recording should HIDE this canvas-drawn webcam PiP.
   *
   * True (the default) for a tab/window screen share: the recording engine
   * stamps the webcam into its own composite, so drawing it here as well would
   * put TWO webcams in the file whenever the shared tab happens to be this one
   * (the browser reports the surface TYPE, never its identity, so self-capture
   * cannot be detected).
   *
   * False for an entire-screen ('monitor') share: there the screen grab already
   * contains this canvas, so this PiP — the only renderer that honors
   * background removal and the PiP shape — IS the webcam in the recording, and
   * the engine skips its own stamp. Keeping it visible is what carries
   * background removal into a full-screen recording.
   */
  suppressWebcamPipWhileRecording?: boolean;
  /**
   * Publishes this canvas's live PiP presentation (cutout canvas, shape, rect,
   * opacity) so the recording engine can reproduce it in the encoded composite
   * instead of stamping the raw webcam stream. `owner` identifies the caller so
   * a second Canvas unmounting cannot clear the active one's registration.
   */
  registerWebcamPipPresentation?: (presentation: WebcamPipPresentation | null, owner: object) => void;
  circleSpinning?: boolean;
  outlineEraserSize?: number;
  onOutlineEraserSizeChange?: (size: number) => void;
  /**
   * Explicit Style mode ("edit style after drawing"). While true, a canvas
   * click NEVER draws or pans — it selects the mark under the pointer so the
   * toolbar's style controls edit THAT mark instead of the next-draw defaults.
   */
  styleMode?: boolean;
  /** Fires with the selected mark's current style, or null when nothing is selected. */
  onStyleSelectionChange?: (snapshot: ContextualStyleSnapshot | null) => void;
  webcamPipMode?: WebcamPipMode;
  webcamOpacity?: number;
  stroMotionResult?: StroMotionResult | null;
  /** Coach-editable draft — preferred over raw result when present */
  stroMotionDraft?: StroMotionDraft | null;
  /** When false, always paint the live video even if StroMotion output exists */
  stroMotionCanvasPreview?: boolean;
  /** When true, composite uses export-ready masks only (post-Generate). */
  stroMotionUseExportMasks?: boolean;
  /** Background plate selection for composite ('start' = first frame, 'end' = last frame). */
  stroMotionBackground?: 'start' | 'end';
  /** Animation order for composite frames. */
  stroMotionVideoOrder?: 'forward' | 'reverse';
  /** Uniform ghost transparency (0–1). Undefined keeps the default temporal fade. */
  stroMotionGhostOpacity?: number;
  /** Exported-video ghost timing: build-up / fade-behind / all-on. */
  stroMotionLayerMode?: 'appear' | 'vanish' | 'all';
  /** Exported video: draw the ghost layers BEHIND the live player (needs a still camera), instead of over it. */
  stroMotionLayersBehind?: boolean;
  /** End-frame bitmap — required when stroMotionBackground === 'end'. */
  stroMotionEndPlate?: ImageBitmap | null;
  /** Subject box preview before generate (video-normalized 0..1) */
  stroMotionSubjectBox?: StroMotionSubjectBox | null;
  /** Per-frame object boxes during coach verification */
  stroMotionFrameStops?: Array<{
    box: StroMotionSubjectBox;
    active: boolean;
    autoDetected: boolean;
    userConfirmed: boolean;
  }> | null;
  stroMotionVisibleCount?: number;
  /** Overlay skeleton on each StroMotion ghost position */
  stroMotionShowSkeleton?: boolean;
  skeletonShowAngles?: boolean;
  skeletonShowHeadLine?: boolean;
  skeletonShowHeadDirection?: boolean;
  skeletonShowFootLine?: boolean;
  /** AI Track's draw-only foot-line flag (baked tracks). Never used to pick the live pose model. */
  aiTrackFootLines?: boolean;
  /**
   * Fired ONCE when live MediaPipe is engaged but this device cannot sustain it
   * (GPU delegate unavailable, or measured inference over the live budget), and
   * the live skeleton has been auto-reverted to MoveNet. The page shows the
   * "run AI Track for feet" notice.
   */
  onFootLineLiveUnsupported?: (reason: 'cpu-delegate' | 'too-slow' | 'init-failed') => void;
  skeletonClassicColors?: boolean;
  skeletonParts?: SkeletonPartVisibility;
  ballSampleMode?: boolean;
  /** When videoRef has no playable video (e.g. YouTube embed), keep canvas transparent */
  transparentWhenNoVideo?: boolean;
  /** Changes when the HTML video src changes — triggers first-frame redraw */
  videoSourceKey?: string | null;
  /**
   * YouTube iframe mode: pose uses CDN thumbnail + playback timing (iframe pixels are not readable).
   */
  youtubePose?: {
    videoId: string;
    controllerRef: React.MutableRefObject<VideoController | null>;
  };
  /**
   * When tab-capture is recording a MediaStream into videoRef, drawing that stream on canvas
   * creates an infinite on-screen mirror. Skip painting the stream while still running pose on it.
   */
  suppressTabCaptureMirror?: boolean;
  /** Selfie segmentation mask for webcam PiP — coach-only cutout over the canvas */
  webcamCutout?: boolean;
  /** When true, webcam PiP is drawn whenever the stream is ready (not only while screen-recording). */
  webcamActive?: boolean;
  /** Mobile: DOM PiP layer above playback controls for touch + visibility. */
  webcamPipMobileChrome?: boolean;
  /** Keep PiP above playback dock (logical canvas px). */
  webcamPipBottomInsetPx?: number;
  /**
   * Precision draw: crosshair offset (touch) and visible cursor; second-finger tap injects at crosshair.
   * Zoom / object-multiplier bypass precision routing.
   */
  precisionTouchDraw?: boolean;
  /**
   * Fired when a still 2s hold on a drawing tool should switch precision mode
   * on. The canvas does not own that state — the page does, and the toolbar
   * toggle writes the same state — so this only asks; the crosshair is armed
   * locally so it appears on the very next frame rather than waiting for the
   * prop round-trip.
   */
  onPrecisionHoldActivate?: () => void;
  /** One-finger double-tap while precision drawing is on → turn precision drawing off. */
  onPrecisionDeactivate?: () => void;
  /** Fires after a drawable shape is committed — parent opens toolbar draw-context mode. */
  onDrawCommitted?: () => void;
  poseFrameSkip?: number;
  /** When true, one-finger touch / click-drag pans the canvas instead of drawing */
  panModeEnabled?: boolean;
  /** The hand toggle in the zoom controls: while on, a one-finger / mouse drag moves the video with ANY tool. */
  handPanActive?: boolean;
  onHandPanToggle?: () => void;
  /** Phone: the Precision toggle (crosshair above the finger, a second finger's tap places the point), always at hand under the Hand button. */
  onPrecisionToggle?: () => void;
  /** Callback to toggle pan mode from the on-canvas UI */
  onPanModeToggle?: () => void;
  /** When true, render guided-tour ? at top of zoom cluster (analysis mobile/desktop). */
  showTourHelpInZoomCluster?: boolean;
  /**
   * Two videos are open (A and B): each pane is short, so the zoom buttons become one small column at the
   * top-right of the pane (never the wide row used on a phone held sideways), without the extra
   * "Reset zoom" pill and the tour help button.
   */
  compareMode?: boolean;
  /** The AngleMotion mark on this canvas: normal, smaller (A of an A/B pair), or none (B of the pair: one mark is enough). */
  watermarkMode?: 'full' | 'small' | 'off';
  /** Fires when a region is selected in objectMultiplier mode */
  onObjMultiplierRegionSelected?: () => void;
}

const WEBCAM_PIP_ASPECT = 11 / 9;
const WEBCAM_PIP_HANDLE = 16;
/** Invisible hit target for corner resize (larger than visible handle). */
const WEBCAM_PIP_HANDLE_HIT = 24;

/**
 * How far the selection box — and so the corner resize handles drawn on it —
 * sits OUTSIDE a mark's bounding box.
 *
 * Shared by the drawing code and the hit test on purpose. They used to disagree:
 * the handles were drawn at the corners inflated by this much while the hit test
 * accepted clicks only within 8px of the UN-inflated corners, and hypot(6, 6) is
 * 8.49, so clicking a handle dead centre missed its own target. Anything that
 * draws a handle and anything that hits one must read the same number.
 */
const SEL_BOX_PAD = 6;
/** Hit radius around a text resize handle. Sized for a fingertip, not a mouse. */
const TEXT_HANDLE_HIT_R = 10;

function clampWebcamPip(
  p: { x: number; y: number; w: number; h: number },
  cw: number,
  ch: number,
  bottomInset = 0,
): { x: number; y: number; w: number; h: number } {
  const minW = 72;
  const maxW = Math.min(cw, ch) * 0.58;
  let { x, y, w, h } = p;
  w = Math.max(minW, Math.min(maxW, w));
  h = Math.round(w / WEBCAM_PIP_ASPECT);
  if (h > ch * 0.58) {
    h = Math.round(ch * 0.58);
    w = Math.round(h * WEBCAM_PIP_ASPECT);
  }
  const maxY = Math.max(0, ch - h - bottomInset);
  x = Math.max(0, Math.min(cw - w, x));
  y = Math.max(0, Math.min(maxY, y));
  return { x, y, w, h };
}

function defaultWebcamPipRect(cw: number, ch: number, bottomInset = 0) {
  const margin = 12;
  const w = Math.round(cw * 0.18);
  const h = Math.round(w / WEBCAM_PIP_ASPECT);
  const y = Math.max(margin, ch - h - margin - bottomInset);
  return clampWebcamPip({ x: cw - w - margin, y, w, h }, cw, ch, bottomInset);
}

// ── Standalone skeleton renderer ───────────────────────────────────────────

/** Body-part visibility flags */
export type SkeletonPartVisibility = {
  rightArm?: boolean;
  leftArm?: boolean;
  rightLeg?: boolean;
  leftLeg?: boolean;
};

const RIGHT_ARM_JOINTS = new Set([6, 8, 10]);
const LEFT_ARM_JOINTS  = new Set([5, 7, 9]);
const RIGHT_LEG_JOINTS = new Set([12, 14, 16]);
const LEFT_LEG_JOINTS  = new Set([11, 13, 15]);

function isJointVisible(idx: number, parts: SkeletonPartVisibility, jointName?: string): boolean {
  const n = (jointName ?? '').toLowerCase();
  if (n) {
    if (/right_(shoulder|elbow|wrist)/.test(n) && parts.rightArm === false) return false;
    if (/left_(shoulder|elbow|wrist)/.test(n) && parts.leftArm === false) return false;
    if (/right_(hip|knee|ankle)/.test(n) && parts.rightLeg === false) return false;
    if (/left_(hip|knee|ankle)/.test(n) && parts.leftLeg === false) return false;
  }
  if (RIGHT_ARM_JOINTS.has(idx) && parts.rightArm === false) return false;
  if (LEFT_ARM_JOINTS.has(idx) && parts.leftArm === false) return false;
  if (RIGHT_LEG_JOINTS.has(idx) && parts.rightLeg === false) return false;
  if (LEFT_LEG_JOINTS.has(idx) && parts.leftLeg === false) return false;
  return true;
}

/**
 * Blue of the skeleton's joint dots (blue colour mode). Joint-chain balls use
 * the same constant so the two read as one family of markers.
 */
const SKELETON_JOINT_BLUE = '#007AFF';
/** Dark rim drawn round a blue joint dot. */
const SKELETON_JOINT_RIM = '#234978';
const SKELETON_JOINT_RIM_W = 1.5;
/**
 * Radius (logical px) of a skeleton joint dot for a video drawn at w x h.
 * Joint-chain balls share it, so a ball and a skeleton joint are the same size.
 */
function skeletonJointRadius(w: number, h: number): number {
  return Math.max(1, Math.min(3, Math.round(Math.min(w, h) / 375)));
}

function drawSkeletonOverlay(
  ctx: CanvasRenderingContext2D,
  keypoints: Array<{ x: number; y: number; score: number; name: string; a?: number }>,
  nativeW: number,
  nativeH: number,
  canvasW: number,
  canvasH: number,
  opts?: {
    showAngles?: boolean;
    showHeadLine?: boolean;
    showHeadDirection?: boolean;
    classicColors?: boolean;
    showFootLine?: boolean;
    parts?: SkeletonPartVisibility;
  },
): void {
  const sx = canvasW / nativeW;
  const sy = canvasH / nativeH;

  const showAngles    = opts?.showAngles   !== false;
  const showHeadLine  = opts?.showHeadLine === true;
  const showHeadDirection = opts?.showHeadDirection === true;
  const classicColors = opts?.classicColors !== false;
  const showFootLine  = opts?.showFootLine !== false;
  const parts: SkeletonPartVisibility = opts?.parts ?? {};
  const jointRadius = skeletonJointRadius(canvasW, canvasH);
  const scoreThreshold = 0.2;

  // Limb bones: solid yellow lines (arms + legs)
  const LIMB_BONES: [number, number][] = [
    [5, 7], [7, 9],   // left arm
    [6, 8], [8, 10],  // right arm
    [11, 13], [13, 15], // left leg
    [12, 14], [14, 16], // right leg
  ];
  // Structural bones: shoulders + hips (solid yellow, same as limbs)
  const STRUCT_BONES: [number, number][] = [
    [5, 6],   // shoulders
    [11, 12], // hips
  ];

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 2;

  // Draw limb + structural bones in solid yellow (or blue monochrome in alternative mode)
  ctx.strokeStyle = classicColors ? '#FFD700' : '#007AFF';
  ctx.lineWidth = 1;

  const base = ctx.globalAlpha; // a joint may carry its own strength `a` while it fades (lib/liveTrack.ts)
  for (const [a, b] of [...LIMB_BONES, ...STRUCT_BONES]) {
    if (!isJointVisible(a, parts, keypoints[a]?.name) || !isJointVisible(b, parts, keypoints[b]?.name)) continue;
    const ka = keypoints[a];
    const kb = keypoints[b];
    if (!ka || !kb || ka.score < scoreThreshold || kb.score < scoreThreshold) continue;
    ctx.globalAlpha = base * Math.min(ka.a ?? 1, kb.a ?? 1);
    ctx.beginPath();
    ctx.moveTo(ka.x * sx, ka.y * sy);
    ctx.lineTo(kb.x * sx, kb.y * sy);
    ctx.stroke();
  }

  ctx.globalAlpha = base;

  // Central spine: dotted green line from midpoint of shoulders to midpoint of hips
  const lShoulder = keypoints[5], rShoulder = keypoints[6];
  const lHip = keypoints[11], rHip = keypoints[12];
  if (
    lShoulder && rShoulder && lHip && rHip &&
    lShoulder.score >= scoreThreshold && rShoulder.score >= scoreThreshold &&
    lHip.score >= scoreThreshold && rHip.score >= scoreThreshold
  ) {
    const midShoulderX = ((lShoulder.x + rShoulder.x) / 2) * sx;
    const midShoulderY = ((lShoulder.y + rShoulder.y) / 2) * sy;
    const midHipX = ((lHip.x + rHip.x) / 2) * sx;
    const midHipY = ((lHip.y + rHip.y) / 2) * sy;
    ctx.save();
    ctx.strokeStyle = classicColors ? '#39FF14' : '#007AFF';
    ctx.lineWidth = classicColors ? 2 : 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(midShoulderX, midShoulderY);
    ctx.lineTo(midHipX, midHipY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Head line (off by default — checkbox in skeleton panel)
  if (showHeadLine) {
    const headIdxs = [0, 1, 2, 3, 4];
    const ys = headIdxs
      .map((i) => keypoints[i])
      .filter((kp) => kp && kp.score >= scoreThreshold)
      .map((kp) => kp.y * sy);
    if (ys.length > 0) {
      const headY = Math.min(...ys);
      ctx.save();
      ctx.strokeStyle = classicColors ? '#39FF14' : '#007AFF';
      ctx.lineWidth = 1;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(0, headY);
      ctx.lineTo(canvasW, headY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  // Head direction (neck → nose forward line)
  if (showHeadDirection) {
    const nose = keypoints[0], lEar = keypoints[3], rEar = keypoints[4];
    const midShoulder = (keypoints[5] && keypoints[6] && keypoints[5].score >= scoreThreshold && keypoints[6].score >= scoreThreshold)
      ? { x: (keypoints[5].x + keypoints[6].x) / 2 * sx, y: (keypoints[5].y + keypoints[6].y) / 2 * sy } : null;
    if (nose && nose.score >= scoreThreshold && midShoulder) {
      const noseX = nose.x * sx, noseY = nose.y * sy;
      const earMidX = (lEar?.score >= scoreThreshold && rEar?.score >= scoreThreshold)
        ? ((lEar.x + rEar.x) / 2) * sx
        : (lEar?.score >= scoreThreshold ? lEar.x * sx : rEar?.score >= scoreThreshold ? rEar.x * sx : noseX);
      const earMidY = (lEar?.score >= scoreThreshold && rEar?.score >= scoreThreshold)
        ? ((lEar.y + rEar.y) / 2) * sy
        : (lEar?.score >= scoreThreshold ? lEar.y * sy : rEar?.score >= scoreThreshold ? rEar.y * sy : noseY);
      const dirX = noseX - earMidX, dirY = noseY - earMidY;
      const dirLen = Math.hypot(dirX, dirY);
      if (dirLen > 1) {
        const ext = dirLen * 1.2;
        ctx.save();
        ctx.strokeStyle = classicColors ? '#FFD700' : '#007AFF';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(midShoulder.x, midShoulder.y);
        ctx.lineTo(noseX, noseY);
        ctx.lineTo(noseX + (dirX / dirLen) * ext, noseY + (dirY / dirLen) * ext);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }
  }

  // FEET — drawn exactly as MediaPipe draws them.
  //
  // Verified against a from-scratch reference renderer (app/dev/mediapipe-
  // reference), which runs PoseLandmarker + PoseLandmarker.POSE_CONNECTIONS with
  // no app code in the path. That comparison established two things:
  //
  //   1. the coordinates reaching here are BYTE-EXACT against the native ones
  //      (0.000 px on all six ankle/heel/toe landmarks) — the COCO-17 round trip
  //      never moved them, so nothing here needs to "correct" a position; and
  //   2. every visible difference was in the DRAWING. MediaPipe's foot is a
  //      CLOSED TRIANGLE — connections 27-29 (ankle→heel), 29-31 (heel→toe) and
  //      27-31 (ankle→toe). We drew only the first two, an open V, and the edge
  //      we omitted is precisely the one that reads as foot DIRECTION. We also
  //      extended the tip 15% past the toe, drawing off the shoe onto the ground;
  //      MediaPipe ends exactly on the landmark.
  //
  // There is deliberately NO estimate here any more. The shin-perpendicular
  // fallback measured up to 121° wrong and collapsed to a flat backward line
  // whenever its perpendicular pointed above the ankle. It only ever ran on poses
  // with no MediaPipe feet (live MoveNet), where a real foot simply is not
  // available — and a confidently wrong foot is worse than none.
  if (showFootLine) {
    /** Below this the landmark is noise; above VIS_SOLID it is drawn full strength. */
    const VIS_MIN = 0.1;
    const VIS_SOLID = 0.3;

    /** Appended MediaPipe foot landmark (index 17+) by name — NO score gate here. */
    const namedFoot = (nm: string) => {
      for (let fi = 17; fi < keypoints.length; fi++) {
        const cand = keypoints[fi];
        if (cand?.name === nm) return cand;
      }
      return null;
    };

    for (const [ankleIdx, kneeIdx, heelName, toeName] of [
      [15, 13, 'left_heel', 'left_foot_index'],
      [16, 14, 'right_heel', 'right_foot_index'],
    ] as Array<[number, number, string, string]>) {
      if (!isJointVisible(kneeIdx, parts, keypoints[kneeIdx]?.name) || !isJointVisible(ankleIdx, parts, keypoints[ankleIdx]?.name)) continue;
      const ankle = keypoints[ankleIdx];
      if (!ankle || ankle.score < scoreThreshold) continue;

      const heelKp = namedFoot(heelName);
      const toeKp = namedFoot(toeName);
      const toe = toeKp && toeKp.score >= VIS_MIN ? toeKp : null;
      const heel = heelKp && heelKp.score >= VIS_MIN ? heelKp : null;
      // No usable MediaPipe foot ⇒ draw nothing. Live MoveNet poses land here.
      if (!toe && !heel) continue;

      const ax = ankle.x * sx, ay = ankle.y * sy;
      ctx.save();
      ctx.strokeStyle = classicColors ? '#FFD700' : '#007AFF';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      // A landmark the model was unsure of is shown FAINT rather than hidden —
      // it is still a real observation, and hiding it is what used to hand the
      // frame to the estimate.
      const weakest = Math.min(toe?.score ?? 1, heel?.score ?? 1);
      if (weakest < VIS_SOLID) ctx.globalAlpha *= 0.45;

      ctx.beginPath();
      if (heel && toe) {
        // MediaPipe's native closed foot triangle: ankle→heel→toe→ankle.
        ctx.moveTo(ax, ay);
        ctx.lineTo(heel.x * sx, heel.y * sy);
        ctx.lineTo(toe.x * sx, toe.y * sy);
        ctx.closePath();           // the 27-31 ankle→toe edge
      } else if (toe) {
        ctx.moveTo(ax, ay);        // connection 27-31 alone
        ctx.lineTo(toe.x * sx, toe.y * sy);
      } else if (heel) {
        ctx.moveTo(ax, ay);        // connection 27-29 alone
        ctx.lineTo(heel!.x * sx, heel!.y * sy);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Joint dots — skip head keypoints (0-4), respect body-part visibility
  for (let i = 5; i < keypoints.length; i++) {
    if (!isJointVisible(i, parts, keypoints[i]?.name)) continue;
    const kp = keypoints[i];
    if (!kp || kp.score < scoreThreshold) continue;
    ctx.globalAlpha = base * (kp.a ?? 1);
    ctx.beginPath();
    ctx.arc(kp.x * sx, kp.y * sy, jointRadius, 0, Math.PI * 2);
    if (classicColors) {
      ctx.fillStyle = i % 2 === 0 ? '#FF4444' : '#4488FF';
    } else {
      ctx.fillStyle = SKELETON_JOINT_BLUE;
    }
    ctx.fill();
    if (classicColors) {
      ctx.strokeStyle = i % 2 === 0 ? '#FF4444' : '#4488FF';
    } else {
      ctx.strokeStyle = SKELETON_JOINT_RIM;
    }
    ctx.lineWidth = SKELETON_JOINT_RIM_W;
    ctx.stroke();
  }
  ctx.globalAlpha = base;

  if (showAngles) {
    const ANGLE_DEFS: { indices: [number, number, number]; label: string }[] = [
      { indices: [7, 5, 9], label: 'L Elbow' },
      { indices: [8, 6, 10], label: 'R Elbow' },
      { indices: [13, 11, 15], label: 'L Knee' },
      { indices: [14, 12, 16], label: 'R Knee' },
    ];

    // Find rightmost keypoint to position the measurement column
    let maxX = 0;
    for (const kp of keypoints) {
      if (kp && kp.score >= scoreThreshold) maxX = Math.max(maxX, kp.x * sx);
    }
    const colX = Math.min(maxX + 50, canvasW - 110);
    let colY = 0;
    // Find top of player
    for (const kp of keypoints) {
      if (kp && kp.score >= scoreThreshold && (colY === 0 || kp.y * sy < colY)) colY = kp.y * sy;
    }
    colY = Math.max(10, colY - 10);

    const measurements: { name: string; value: string }[] = [];

    for (const { indices: [vi, ai, bi], label } of ANGLE_DEFS) {
      if (!isJointVisible(vi, parts, keypoints[vi]?.name) || !isJointVisible(ai, parts, keypoints[ai]?.name) || !isJointVisible(bi, parts, keypoints[bi]?.name)) continue;
      const v = keypoints[vi];
      const a = keypoints[ai];
      const b = keypoints[bi];
      if (!v || !a || !b || v.score < scoreThreshold || a.score < scoreThreshold || b.score < scoreThreshold) continue;

      const vx = v.x * sx, vy = v.y * sy;
      const ax = a.x * sx, ay = a.y * sy;
      const bx = b.x * sx, by = b.y * sy;

      const v1 = { x: ax - vx, y: ay - vy };
      const v2 = { x: bx - vx, y: by - vy };
      const dot = v1.x * v2.x + v1.y * v2.y;
      const mag = Math.sqrt(v1.x ** 2 + v1.y ** 2) * Math.sqrt(v2.x ** 2 + v2.y ** 2);
      if (mag < 1) continue;

      const deg = Math.round(Math.acos(Math.min(1, Math.max(-1, dot / mag))) * 180 / Math.PI);

      // Draw thin line from joint to column
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 0.5;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.lineTo(colX, colY + measurements.length * 22 + 8);
      ctx.stroke();
      ctx.setLineDash([]);

      measurements.push({ name: label, value: `${deg}°` });
    }

    // Draw measurement column panel
    if (measurements.length > 0) {
      const panelH = measurements.length * 22 + 12;
      const panelW = 90;

      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.beginPath();
      ctx.roundRect(colX - 4, colY - 6, panelW, panelH, 8);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.font = 'bold 11px -apple-system, sans-serif';
      for (let i = 0; i < measurements.length; i++) {
        const y = colY + i * 22 + 12;
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.fillText(measurements[i].name, colX + 2, y);
        ctx.fillStyle = classicColors ? '#FFD700' : '#93C5FD';
        ctx.font = 'bold 13px -apple-system, sans-serif';
        ctx.fillText(measurements[i].value, colX + 55, y);
        ctx.font = 'bold 11px -apple-system, sans-serif';
      }
    }
  }

  ctx.restore();
}

// ── Standalone ball detector ────────────────────────────────────────────────

function findBallInImageData(
  imageData: ImageData,
  width: number,
  height: number,
  targetHue?: { hMin: number; hMax: number } | null,
): { x: number; y: number } | null {
  const data = imageData.data;
  const mask = new Uint8Array(width * height);
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) continue;
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;

    if (h * 360 >= (targetHue?.hMin ?? 50) && h * 360 <= (targetHue?.hMax ?? 82) && s >= 0.40 && l >= 0.35 && l <= 0.75) {
      mask[i >> 2] = 1;
      count++;
    }
  }

  // Too few pixels → no ball; too many → probably a large green surface (grass court, banner)
  if (count < 8 || count > 5000) return null;

  let sumX = 0, sumY = 0, n = 0;
  for (let idx = 0; idx < mask.length; idx++) {
    if (!mask[idx]) continue;
    sumX += idx % width;
    sumY += Math.floor(idx / width);
    n++;
  }

  if (n < 8) return null;
  return { x: Math.round(sumX / n), y: Math.round(sumY / n) };
}

// ── Drawing helpers ────────────────────────────────────────────────────────

/** Fill an arrowhead (lib/drawingTools.ts arrowHeadGeometry). */
function fillArrowHead(ctx: CanvasRenderingContext2D, g: ArrowHeadGeometry): void {
  ctx.beginPath();
  ctx.moveTo(g.tip.x, g.tip.y);
  ctx.lineTo(g.left.x, g.left.y);
  ctx.lineTo(g.right.x, g.right.y);
  ctx.closePath();
  ctx.fill();
}

/**
 * Clip the head's area out of everything drawn until the caller's restore(), so an
 * arrow's line (its round end cap, a translucent stroke, a dash) never shows through
 * the head. The caller wraps it in save()/restore().
 */
function clipOutArrowHead(ctx: CanvasRenderingContext2D, g: ArrowHeadGeometry): void {
  ctx.beginPath();
  ctx.rect(-1e6, -1e6, 2e6, 2e6);
  ctx.moveTo(g.tip.x, g.tip.y);
  ctx.lineTo(g.left.x, g.left.y);
  ctx.lineTo(g.right.x, g.right.y);
  ctx.closePath();
  ctx.clip('evenodd');
}

/** The data column's base width (CSS px at scale 1). */
const MC_BASE_W = 150;

/** The data column's size for `n` rows at scale `s` (logical px). */
function dataColumnSize(n: number, s: number): { w: number; h: number } {
  const w = Math.round(MC_BASE_W * s);
  const lineH = Math.round(22 * s);
  return { w, h: n > 0 ? n * lineH + Math.round(28 * s) : Math.round(48 * s) };
}

/** The smallest the coach can make it: 60 px, about a sixth of a phone's picture. */
const MC_MIN_SCALE = 0.4;

/** The column on the screen: its size for `own` rows and its top-left (logical canvas px). `inVideo`: see the prop columnInVideo. */
function columnOnScreen(
  pos: { x: number; y: number }, s: number, own: number, W: number, H: number,
  inVideo: { avoid: (w: number, h: number) => Rect[] } | null, box: VideoBox,
): { x: number; y: number; w: number; h: number } {
  const { w, h } = dataColumnSize(own + (inVideo ? LIVE_ANGLE_ROWS.length : 0), s);
  const at = { x: Math.min(pos.x * W, W - w - 4), y: Math.min(pos.y * H, H - h - 4) };
  return { ...(inVideo && box.dw > 0 && box.dh > 0 ? placeColumn(at, { w, h }, box, inVideo.avoid(box.dw, box.dh)) : at), w, h };
}

/**
 * Draw the data column at (mcX, mcY), scale `s`: the screen's column, and the generated
 * video's (`handles` false: no drag dots / resize grip there). A row whose value is null
 * (generated video, not computable for that frame) shows "—".
 */
function drawDataColumnBox(
  ctx: CanvasRenderingContext2D,
  mcItems: ReadonlyArray<{ label: string; value: number | null; unit: string }>,
  title: string,
  mcX: number,
  mcY: number,
  s: number,
  handles: boolean,
): void {
  const { w: mcW, h: mcH } = dataColumnSize(mcItems.length, s);
  const mcLineH = Math.round(22 * s);
  const pad = Math.round(8 * s);
  const hasItems = mcItems.length > 0;
  const f = (px: number) => `${Math.round(px * s)}px`;

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(mcX, mcY, mcW, mcH, 10);
  else ctx.rect(mcX, mcY, mcW, mcH);
  ctx.fill();

  // Header — reflects the locked owner (phase / frame / live).
  ctx.font = `bold ${f(10)} -apple-system, sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  const mcTitle = (title || 'DATA COLUMN').toUpperCase();
  ctx.fillText(mcTitle.length > 22 ? mcTitle.slice(0, 21) + '…' : mcTitle, mcX + pad, mcY + Math.round(14 * s));

  // Drag handle dots + resize knob: only while the column is selected (pressed) on the screen.
  if (handles) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    for (let d = 0; d < 3; d++) ctx.fillRect(mcX + mcW - Math.round(18 * s) + d * Math.round(5 * s), mcY + Math.round(10 * s), 2, 2);
  }

  if (hasItems) {
    for (let i = 0; i < mcItems.length; i++) {
      const item = mcItems[i];
      const y = mcY + Math.round(28 * s) + i * mcLineH;
      if (item.value == null) {
        // Not computable for this frame (generated video only): a dash, never a made-up number.
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = `${f(11)} -apple-system, sans-serif`;
        ctx.fillText(item.label, mcX + pad, y);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.font = `bold ${f(12)} -apple-system, sans-serif`;
        ctx.fillText('—', mcX + mcW - pad - ctx.measureText('—').width, y);
      } else if (item.value === 0 && !item.unit) {
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.font = `italic ${f(11)} -apple-system, sans-serif`;
        ctx.fillText(item.label, mcX + pad, y);
      } else if (item.unit === '' && item.value !== 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = `${f(11)} -apple-system, sans-serif`;
        ctx.fillText(item.label, mcX + pad, y);
        ctx.fillStyle = '#93C5FD';
        ctx.font = `bold ${f(12)} -apple-system, sans-serif`;
        ctx.fillText(`${item.value}`, mcX + mcW - pad - ctx.measureText(`${item.value}`).width, y);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = `${f(11)} -apple-system, sans-serif`;
        ctx.fillText(item.label, mcX + pad, y);
        ctx.fillStyle = '#93C5FD';
        ctx.font = `bold ${f(12)} -apple-system, sans-serif`;
        const valText = formatAngleValue(item.value, item.unit);
        ctx.fillText(valText, mcX + mcW - pad - ctx.measureText(valText).width, y);
      }
    }
  } else {
    ctx.font = `${f(11)} -apple-system, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillText('Draw to add measurements', mcX + pad, mcY + Math.round(34 * s));
  }

  // Resize handle — bottom-right corner: a round knob (its touch area is 44 px,
  // lib/drawingTools.ts dataColumnHit) with the diagonal grip lines.
  if (handles) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc(mcX + mcW, mcY + mcH, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.5;
    for (let g = 0; g < 2; g++) {
      const off = 3 + g * 4;
      ctx.beginPath();
      ctx.moveTo(mcX + mcW - off, mcY + mcH + 3);
      ctx.lineTo(mcX + mcW + 3, mcY + mcH - off);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function labelPill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.save();
  ctx.font = 'bold 12px Inter, sans-serif';
  const m = ctx.measureText(text);
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(x - 3, y - 13, m.width + 6, 16);
  ctx.fillStyle = '#FFD700';
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** The one dash pattern a "dashed" mark is drawn with. */
const DASHED_PATTERN: number[] = [8, 6];

/**
 * Apply a mark's dash + pulse to the context.
 *
 * `dashed` OWNS the pattern; `spinning` (Highlight pulse) only ANIMATES it, and
 * supplies a pattern of its own solely when the mark is otherwise solid.
 *
 * Every one of these sites used to read `if (spinning) … else if (dashed) …`,
 * which made pulse silently swallow dash: a pulsing mark could not be shown
 * dashed, so toggling Solid/Dashed on it changed the stored stroke and nothing
 * on screen. That is the whole of the "solid/dashed does nothing after drawing"
 * bug — the style plumbing was writing the value correctly all along.
 */
function applyMarkDash(
  ctx: CanvasRenderingContext2D,
  dashed: boolean | undefined,
  spinning: boolean | undefined,
  pulsePattern: number[],
  pulseSpeedDivisor: number,
): void {
  if (dashed) ctx.setLineDash(DASHED_PATTERN);
  else if (spinning) ctx.setLineDash(pulsePattern);
  else ctx.setLineDash([]);
  if (spinning) ctx.lineDashOffset = -((Date.now() / pulseSpeedDivisor) % 1000);
}

function drawSmoothPath(
  ctx: CanvasRenderingContext2D,
  points: Pt[],
  color: string,
  width: number,
  opacity: number,
  dashed: boolean,
  arrowAtEnd = false,
  spinning = false,
): void {
  if (points.length < 2) return;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyMarkDash(ctx, dashed, spinning, [3, 10], 20);

  const n = points.length;
  const last = points[n - 1];
  // Arrow at the end: the head of the last segment's direction (the path's final piece is
  // straight along it). The line stops at the head's base and the head's area is clipped
  // out of it, so nothing shows through the head.
  const head = arrowAtEnd ? arrowHeadGeometry(points[n - 2], last, arrowHeadLength(width, ARROW_HEAD.swing.min, ARROW_HEAD.swing.per) * getMarkScale()) : null;
  if (head) { ctx.save(); clipOutArrowHead(ctx, head); }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  for (let i = 1; i < n - 1; i++) {
    const xMid = (points[i].x + points[i + 1].x) / 2;
    const yMid = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, xMid, yMid);
  }
  if (!head) {
    ctx.lineTo(last.x, last.y);
  } else {
    // The straight final piece: the whole path for 2 points, else from the last midpoint.
    const prev = points[n - 2];
    const straight = Math.hypot(last.x - prev.x, last.y - prev.y) / (n === 2 ? 1 : 2);
    const back = Math.hypot(head.tip.x - head.base.x, head.tip.y - head.base.y);
    if (straight > back) ctx.lineTo(head.base.x, head.base.y);
  }
  ctx.stroke();
  if (head) ctx.restore();

  if (head) {
    ctx.setLineDash([]);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    fillArrowHead(ctx, head);
  }

  ctx.restore();
}

function drawJointChainStroke(
  ctx: CanvasRenderingContext2D,
  s: StrokeJointChain,
  _animFrame: number,
  ballR: number,
): void {
  const { nodes, color, lw, dashed, spinning } = s;
  if (nodes.length === 0) return;

  ctx.save();
  const alpha = strokeOpacity(s);

  if (nodes.length >= 2) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'miter';
    applyMarkDash(ctx, dashed, spinning, [3, 10], 20);
    ctx.beginPath();
    ctx.moveTo(nodes[0].x, nodes[0].y);
    for (let i = 1; i < nodes.length; i++) {
      ctx.lineTo(nodes[i].x, nodes[i].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // The balls are drawn exactly like the skeleton's blue joint dots (same
  // colour, radius and rim), whatever colour the chain line has.
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const pulse = spinning ? 1 + 0.1 * Math.sin(Date.now() / 110 + i * 0.75) : 1;
    const r = ballR * pulse;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.fillStyle = SKELETON_JOINT_BLUE;
    ctx.fill();
    ctx.strokeStyle = SKELETON_JOINT_RIM;
    ctx.lineWidth = SKELETON_JOINT_RIM_W;
    ctx.stroke();
  }

  ctx.restore();
}

/** Returns true if point (px,py) falls within any eraser dot */
function isErasedAt(px: number, py: number, eraserStrokes: EraserDot[]): boolean {
  for (const d of eraserStrokes) {
    const dx = px - d.x;
    const dy = py - d.y;
    if (dx * dx + dy * dy <= d.radius * d.radius) return true;
  }
  return false;
}

function drawThickSegmentWithEraser(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  eraser: EraserDot[] | undefined,
): void {
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 0.25) return;
  if (!eraser?.length) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    return;
  }
  const steps = Math.max(16, Math.ceil(len / 2));
  let inStroke = false;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    if (isErasedAt(px, py, eraser)) {
      if (inStroke) {
        ctx.stroke();
        inStroke = false;
      }
    } else if (!inStroke) {
      ctx.beginPath();
      ctx.moveTo(px, py);
      inStroke = true;
    } else {
      ctx.lineTo(px, py);
    }
  }
  if (inStroke) ctx.stroke();
}

function strokeHasSpinning(s: Stroke | null | undefined): boolean {
  if (!s) return false;
  return (s as { spinning?: boolean }).spinning === true;
}

function strokeOpacity(s: { opacity?: number }): number {
  const o = s.opacity;
  return o !== undefined && o > 0 ? Math.min(1, o) : 1;
}

const CONTEXTUAL_STROKE_TOOLS = new Set([
  'line', 'arrow', 'arrowAngle', 'circle', 'bodyCircle', 'rect', 'triangle', 'jointChain',
]);

/** How close (logical px) a pointer must be to claim an existing mark. */
const SELECT_HIT_T = 28;

/**
 * While playing, a live pose with no newer detection for this long — or for three
 * of this device's own detection intervals, whichever is longer — is treated as
 * stale and hidden (with a short hint) instead of being drawn off the player.
 * Healthy detection lands every 30-120 ms on a GPU; this only trips on a stall.
 */
const LIVE_POSE_STALE_MS = 600;
/**
 * Paused or scrubbing: a live pose detected more than this far (video seconds)
 * from the frame on screen belongs to another moment, so it is hidden with the
 * hint until the pose for this frame lands. 0.25 s is ~15 frames at 60 fps.
 */
const PAUSED_POSE_MAX_DRIFT_S = 0.25;
/**
 * A touch drag on the timeline fires a seek per move. Wait this long after the
 * LAST one before asking for the paused frame's pose, so one detection is spent
 * on the frame the coach stopped on rather than on frames already left behind.
 */
const SEEK_SETTLE_MS = 120;
/** If the frame is not decodable yet when the seek settles, try once more after this. */
const SEEK_RETRY_MS = 200;

/** A small centred pill at the top of the video, for overlay status hints. */
function drawCanvasHint(ctx: CanvasRenderingContext2D, dx: number, dy: number, dw: number, text: string): void {
  ctx.save();
  ctx.translate(dx, dy);
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const padX = 10;
  const boxH = 24;
  const boxW = ctx.measureText(text).width + padX * 2;
  const boxX = Math.max(6, Math.round((dw - boxW) / 2));
  const boxY = 10;
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = 'rgba(0,0,0,0.62)';
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 12);
    ctx.fill();
  } else {
    ctx.fillRect(boxX, boxY, boxW, boxH);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(text, boxX + padX, boxY + boxH / 2);
  ctx.restore();
}

/**
 * Visual radius of a joint ball (logical px) for a video drawn at w x h: the
 * skeleton's joint-dot radius (Vin, 2026-10-07: "ideally the same as the
 * skeleton"). It used to be max(8, lw*1.5+4)*0.2, which tied it to the line
 * width instead. Every drawing path — live preview, committed mark,
 * export/replay — goes through drawJointChainStroke with this value, and the
 * selection ring and the chain's hit-test read it too, so they stay in step.
 */
function jointNodeRadius(w: number, h: number): number {
  return skeletonJointRadius(w, h);
}
/** Gap between a selected ball and its gold ring (logical px). */
const JOINT_NODE_RING_GAP = 6;
/**
 * Hit target for dragging a joint (touch gets a larger target). Deliberately
 * independent of the visual radius — like TEXT_HANDLE_HIT_R for text handles —
 * so the smaller ball is exactly as easy to grab as the old one.
 */
const JOINT_NODE_HIT_TOUCH = 24;
const JOINT_NODE_HIT_POINTER = 16;

function isContextualStrokeTool(tool: string): boolean {
  return CONTEXTUAL_STROKE_TOOLS.has(tool);
}

/**
 * Which committed strokes Style mode can actually restyle.
 *
 * Mirrors the early-outs inside applyContextualChange / buildContextualSnapshot:
 * text carries fontSize rather than lw (it has its own edit affordance). The swing
 * paths carry colour, thickness, dash, opacity and pulse like any other mark and are
 * restyled the same way (they used to be excluded, so they could not be picked).
 */
function isStyleableStrokeTool(tool: string): boolean {
  return tool !== 'text';
}

type ContextualTarget =
  | { kind: 'stroke'; idx: number }
  | { kind: 'angle'; idx: number };

const DEFAULT_CONTEXTUAL_SNAPSHOT: ContextualStyleSnapshot = {
  color: '#FFFFFF',
  lineWidth: 1,
  opacity: 1,
  dashed: false,
  spinning: false,
  outlineEraserEnabled: false,
  outlineEraserSize: 0,
};

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
/**
 * iOS zooms the whole page when it focuses a text field under 16 px and does
 * not zoom back. The text-tool boxes keep their on-screen size but render with
 * a ≥ 16 px font, scaled down; `k` converts the box's own px sizes to match.
 */
function iosSafeTextStyle(fontSize: number): { style: React.CSSProperties; k: number } {
  if (!(fontSize < 16)) return { style: { fontSize }, k: 1 };
  const k = 16 / Math.max(1, fontSize);
  return { style: { fontSize: 16, transform: `scale(${1 / k})`, transformOrigin: '0 0' }, k };
}
/**
 * Pinch distances below this (CSS px) count as this: two fingers that land close
 * together (a drawing finger plus an accidental second touch) start from a tiny
 * distance, and a small spread multiplied the zoom straight to the 500% cap.
 * Normal pinches (fingers further apart) are unchanged.
 */
const PINCH_MIN_DIST = 60;
/** Trackpad-friendly wheel zoom gain (exp(delta * gain)). */
const ZOOM_WHEEL_GAIN = 0.0011;
const ZOOM_BUTTON_STEP = 0.2;

/** Keep pan inside the zoomed video rect — no letterbox gutters, full edge reach. */
function clampPanToLetterbox(
  panX: number,
  panY: number,
  zoom: number,
  W: number,
  H: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  /** The hand toggle is on: the video may be dragged even when it is not zoomed in. */
  free = false,
): { x: number; y: number } {
  if (zoom <= ZOOM_MIN + 0.001 || dw <= 1 || dh <= 1) {
    if (!free || dw <= 1 || dh <= 1) return { x: 0, y: 0 };
    // Not zoomed: any drag is allowed as long as a good part of the video stays in view.
    const keepX = Math.min(dw, 120);
    const keepY = Math.min(dh, 120);
    return {
      x: Math.max(keepX - (dx + dw), Math.min(W - keepX - dx, panX)),
      y: Math.max(keepY - (dy + dh), Math.min(H - keepY - dy, panY)),
    };
  }

  const clampAxis = (
    pan: number,
    origin: number,
    size: number,
    viewport: number,
  ): number => {
    const leading = (origin - viewport / 2) * zoom + viewport / 2;
    const trailing = (origin + size - viewport / 2) * zoom + viewport / 2;
    const panMax = -leading;
    const panMin = viewport - trailing;
    // When span <= viewport, panMax < panMin — valid slide range is [panMax, panMin].
    const lo = Math.min(panMax, panMin);
    const hi = Math.max(panMax, panMin);
    return Math.max(lo, Math.min(hi, pan));
  };

  return {
    x: clampAxis(panX, dx, dw, W),
    y: clampAxis(panY, dy, dh, H),
  };
}

function applyZoomPanAt(
  zoomRef: { current: number },
  panXRef: { current: number },
  panYRef: { current: number },
  videoBounds: { dx: number; dy: number; dw: number; dh: number },
  W: number,
  H: number,
  nextZoom: number,
  focalX: number,
  focalY: number,
): void {
  const oldZoom = zoomRef.current;
  const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nextZoom));
  if (Math.abs(z - oldZoom) < 0.0001) return;

  if (z <= ZOOM_MIN + 0.001) {
    zoomRef.current = ZOOM_MIN;
    panXRef.current = 0;
    panYRef.current = 0;
    return;
  }

  const lx = (focalX - W / 2 - panXRef.current) / oldZoom + W / 2;
  const ly = (focalY - H / 2 - panYRef.current) / oldZoom + H / 2;
  zoomRef.current = z;
  panXRef.current = focalX - (lx - W / 2) * z - W / 2;
  panYRef.current = focalY - (ly - H / 2) * z - H / 2;
  const c = clampPanToLetterbox(
    panXRef.current,
    panYRef.current,
    z,
    W,
    H,
    videoBounds.dx,
    videoBounds.dy,
    videoBounds.dw,
    videoBounds.dh,
  );
  panXRef.current = c.x;
  panYRef.current = c.y;
}

/**
 * The video's letterbox rect inside a W×H logical canvas — the SAME rule the
 * render loop applies before it draws the frame. Kept as one function so the
 * stroke re-projection below can never drift from what is actually painted.
 */
function letterboxRect(W: number, H: number, vW: number, vH: number) {
  const scale = Math.min(W / vW, H / vH);
  const dw = vW * scale;
  const dh = vH * scale;
  return { dx: (W - dw) / 2, dy: (H - dh) / 2, dw, dh };
}

/**
 * Re-projection of canvas-space annotation geometry from one letterbox rect to
 * another.
 *
 * WHY THIS EXISTS. Strokes and angle measurements store ABSOLUTE logical-canvas
 * coordinates (see StrokeLine / AngleMeas above) while the video is re-fitted to
 * the canvas on every resize. So the moment the analysis panel changes width —
 * expanding the toolbar labels, collapsing the rail, a window resize, a phone
 * rotation, adding the B panel — the frame moves underneath marks that do not,
 * and every annotation desyncs from the thing it was drawn on. Measured at 240px
 * → 60px of toolbar: the marks stayed at identical canvas pixels while the video
 * rect went 1260→1440 wide, drifting the marks ~5.5% of frame width.
 *
 * The scale is UNIFORM by construction: both rects have the video's aspect
 * ratio, so dw/dw' equals dh/dh'. That is what makes it safe to remap an
 * AngleMeas without recomputing `deg` — a uniform similarity transform
 * preserves angles exactly.
 *
 * NOT re-projected: `lw` and `fontSize`, which are style rather than geometry.
 * Eraser-dot radii ARE scaled, because an unscaled radius would resize the hole
 * relative to the mark it was cut from and re-expose erased pixels.
 *
 * This is the minimal fix. The structural one is to store annotation
 * coordinates video-normalized so no re-projection is ever needed — see
 * docs/KNOWN_ISSUES.md #010, which also covers the case this does NOT fix
 * (snapshots persisted via exportStrokes hold canvas pixels too).
 */
interface LetterboxRemap { odx: number; ody: number; ndx: number; ndy: number; s: number }

function remapPt(p: Pt, m: LetterboxRemap): Pt {
  return { x: m.ndx + (p.x - m.odx) * m.s, y: m.ndy + (p.y - m.ody) * m.s };
}

function remapEraserDots(dots: EraserDot[] | undefined, m: LetterboxRemap): EraserDot[] | undefined {
  if (!dots) return dots;
  return dots.map((d) => ({ x: m.ndx + (d.x - m.odx) * m.s, y: m.ndy + (d.y - m.ody) * m.s, radius: d.radius * m.s }));
}

function remapStroke(st: Stroke, m: LetterboxRemap): Stroke {
  switch (st.tool) {
    case 'pen':
      return { ...st, pts: st.pts.map((p) => remapPt(p, m)), eraserStrokes: remapEraserDots(st.eraserStrokes, m) };
    case 'swingPath':
    case 'manualSwing':
      return { ...st, pts: st.pts.map((p) => remapPt(p, m)) };
    case 'jointChain':
      return { ...st, nodes: st.nodes.map((p) => remapPt(p, m)) };
    case 'line':
    case 'arrow':
    case 'arrowAngle':
      return { ...st, p1: remapPt(st.p1, m), p2: remapPt(st.p2, m), eraserStrokes: remapEraserDots(st.eraserStrokes, m) };
    case 'circle':
    case 'bodyCircle':
    case 'rect':
    case 'triangle': {
      const c = remapPt({ x: st.cx, y: st.cy }, m);
      return { ...st, cx: c.x, cy: c.y, rx: st.rx * m.s, ry: st.ry * m.s, eraserStrokes: remapEraserDots(st.eraserStrokes, m) };
    }
    case 'text':
      return { ...st, pos: remapPt(st.pos, m) };
  }
}

function remapAngle(a: AngleMeas, m: LetterboxRemap): AngleMeas {
  return { ...a, v: remapPt(a.v, m), p1: remapPt(a.p1, m), p2: remapPt(a.p2, m) };
}

function drawCircleStroke(
  ctx: CanvasRenderingContext2D,
  s: StrokeEllipse,
  _animFrame: number,
): void {
  ctx.save();
  ctx.globalAlpha = strokeOpacity(s);
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.lw;
  applyMarkDash(ctx, s.dashed, s.spinning, [2, 8], 20);

  const rx = Math.max(1, s.rx);
  const ry = Math.max(1, s.ry);
  const eraser = s.eraserStrokes;

  if (eraser && eraser.length > 0) {
    const steps = Math.max(120, Math.ceil(Math.PI * (rx + ry)));
    let inStroke = false;
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const px = s.cx + rx * Math.cos(angle);
      const py = s.cy + ry * Math.sin(angle);
      if (isErasedAt(px, py, eraser)) {
        if (inStroke) { ctx.stroke(); inStroke = false; }
      } else {
        if (!inStroke) { ctx.beginPath(); ctx.moveTo(px, py); inStroke = true; }
        else ctx.lineTo(px, py);
      }
    }
    if (inStroke) ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(s.cx, s.cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function rectOutlineArcLen(rx: number, ry: number): number {
  return 4 * rx + 4 * ry;
}

/** Arc length u from top-left corner, clockwise */
function rectPointAtArcU(cx: number, cy: number, rx: number, ry: number, u: number): Pt {
  const P = rectOutlineArcLen(rx, ry);
  let uu = ((u % P) + P) % P;
  const top = 2 * rx;
  const right = 2 * ry;
  const bottom = 2 * rx;
  if (uu <= top) return { x: cx - rx + uu, y: cy - ry };
  uu -= top;
  if (uu <= right) return { x: cx + rx, y: cy - ry + uu };
  uu -= right;
  if (uu <= bottom) return { x: cx + rx - uu, y: cy + ry };
  uu -= bottom;
  return { x: cx - rx, y: cy + ry - uu };
}


function triEdgeLens(rx: number, ry: number): { e0: number; e1: number; e2: number; P: number } {
  const rxr = Math.max(1e-6, rx);
  const ryr = Math.max(1e-6, ry);
  const e0 = Math.hypot(rxr, 2 * ryr);
  const e1 = 2 * rxr;
  const e2 = Math.hypot(rxr, 2 * ryr);
  return { e0, e1, e2, P: e0 + e1 + e2 };
}

function triPointAtArcU(cx: number, cy: number, rx: number, ry: number, u: number): Pt {
  const rxr = Math.max(1e-6, rx);
  const ryr = Math.max(1e-6, ry);
  const { e0, e1, e2, P } = triEdgeLens(rxr, ryr);
  const v0 = { x: cx, y: cy - ryr };
  const v1 = { x: cx + rxr, y: cy + ryr };
  const v2 = { x: cx - rxr, y: cy + ryr };
  let uu = ((u % P) + P) % P;
  if (uu <= e0) {
    const t = uu / e0;
    return { x: v0.x + t * (v1.x - v0.x), y: v0.y + t * (v1.y - v0.y) };
  }
  uu -= e0;
  if (uu <= e1) {
    const t = uu / e1;
    return { x: v1.x + t * (v2.x - v1.x), y: v1.y + t * (v2.y - v1.y) };
  }
  uu -= e1;
  const t = uu / e2;
  return { x: v2.x + t * (v0.x - v2.x), y: v2.y + t * (v0.y - v2.y) };
}



function drawRectStroke(
  ctx: CanvasRenderingContext2D,
  s: StrokeRect,
  _animFrame: number,
): void {
  ctx.save();
  ctx.globalAlpha = strokeOpacity(s);
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.lw;
  applyMarkDash(ctx, s.dashed, s.spinning, [2, 10], 18);

  const drawRectAt = (cx: number, cy: number) => {
    ctx.strokeRect(cx - s.rx, cy - s.ry, s.rx * 2, s.ry * 2);
  };

  const eraser = s.eraserStrokes;
  if (eraser && eraser.length > 0) {
    const P = rectOutlineArcLen(Math.max(1, s.rx), Math.max(1, s.ry));
    const steps = Math.max(80, Math.ceil(P / 2));
    let inStroke = false;
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * P;
      const pt = rectPointAtArcU(s.cx, s.cy, Math.max(1, s.rx), Math.max(1, s.ry), u);
      if (isErasedAt(pt.x, pt.y, eraser)) {
        if (inStroke) { ctx.stroke(); inStroke = false; }
      } else {
        if (!inStroke) { ctx.beginPath(); ctx.moveTo(pt.x, pt.y); inStroke = true; }
        else ctx.lineTo(pt.x, pt.y);
      }
    }
    if (inStroke) ctx.stroke();
  } else {
    drawRectAt(s.cx, s.cy);
  }

  ctx.restore();
}

function drawTriangleStroke(
  ctx: CanvasRenderingContext2D,
  s: StrokeTriangle,
  _animFrame: number,
): void {
  ctx.save();
  ctx.globalAlpha = strokeOpacity(s);
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.lw;
  applyMarkDash(ctx, s.dashed, s.spinning, [2, 10], 18);

  ctx.translate(s.cx, s.cy);
  const drawTri = (ox: number, oy: number) => {
    ctx.beginPath();
    ctx.moveTo(ox, oy - s.ry);
    ctx.lineTo(ox + s.rx, oy + s.ry);
    ctx.lineTo(ox - s.rx, oy + s.ry);
    ctx.closePath();
    ctx.stroke();
  };

  const eraser = s.eraserStrokes;
  if (eraser && eraser.length > 0) {
    const { P } = triEdgeLens(Math.max(1, s.rx), Math.max(1, s.ry));
    const steps = Math.max(80, Math.ceil(P / 2));
    let inStroke = false;
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * P;
      const pt = triPointAtArcU(0, 0, Math.max(1, s.rx), Math.max(1, s.ry), u);
      const worldX = s.cx + pt.x;
      const worldY = s.cy + pt.y;
      if (isErasedAt(worldX, worldY, eraser)) {
        if (inStroke) { ctx.stroke(); inStroke = false; }
      } else {
        if (!inStroke) { ctx.beginPath(); ctx.moveTo(pt.x, pt.y); inStroke = true; }
        else ctx.lineTo(pt.x, pt.y);
      }
    }
    if (inStroke) ctx.stroke();
  } else {
    drawTri(0, 0);
  }

  ctx.restore();
}

/** `jointBallR`: joint-chain ball radius for this canvas (see jointNodeRadius). */
/**
 * `mediaTime`: the video time the frame shows (screen and export), used only by the swing
 * path's time range; undefined = no time known, drawn as before.
 */
function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, animFrame = 0, jointBallR = 1, mediaTime?: number): void {
  if ((s.tool === 'swingPath' || s.tool === 'manualSwing') && !swingPathVisibleAt((s as StrokeSwing).times, mediaTime)) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.tool !== 'text') {
    ctx.globalAlpha = strokeOpacity(s as { opacity?: number });
  }

  if (s.tool === 'pen') {
    const sp = s as StrokePen;
    const { pts, color, lw, dashed, spinning, eraserStrokes } = sp;
    if (pts.length === 0) { ctx.restore(); return; }
    if (pts.length === 1) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, lw / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      applyMarkDash(ctx, dashed, spinning, [3, 10], 20);
      if (eraserStrokes?.length) {
        // Erased: the stroke is deliberately broken into pieces, so it has to be
        // drawn piece by piece.
        for (let i = 0; i < pts.length - 1; i++) {
          drawThickSegmentWithEraser(ctx, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, eraserStrokes);
        }
      } else {
        // ONE sub-path for the whole freehand stroke.
        //
        // Drawing it as N separate beginPath()/stroke() segments restarted the
        // DASH PHASE at every segment, and a freehand stroke's segments are only
        // a few px long (one per pointermove). With an 8-on/6-off pattern every
        // segment under 8px is therefore drawn entirely within the first "on"
        // dash — i.e. solid. Slow, curvy parts of a stroke came out solid and
        // only the fast, long-segment parts looked dashed, which is the partly
        // dashed pen stroke. A single sub-path lets the phase run continuously
        // along the whole stroke.
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

  } else if (s.tool === 'line') {
    const sl = s as StrokeLine;
    const { p1, p2, color, lw, dashed, spinning, eraserStrokes } = sl;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    applyMarkDash(ctx, dashed, spinning, [3, 10], 20);
    drawThickSegmentWithEraser(ctx, p1.x, p1.y, p2.x, p2.y, eraserStrokes);
    ctx.setLineDash([]);

  } else if (s.tool === 'swingPath' || s.tool === 'manualSwing') {
    const sw = s as StrokeSwing;
    const cuts = sw.breaks?.length ? [0, ...sw.breaks, sw.pts.length] : null;
    if (cuts) for (let i = 0; i + 1 < cuts.length; i++) drawSmoothPath(ctx, sw.pts.slice(cuts[i], cuts[i + 1]), sw.color, sw.lw, strokeOpacity(sw), sw.dashed ?? false, sw.arrowAtEnd === true && i + 2 === cuts.length, sw.spinning === true);
    else drawSmoothPath(ctx, sw.pts, sw.color, sw.lw, strokeOpacity(sw), sw.dashed ?? false, sw.arrowAtEnd === true, sw.spinning === true);
    ctx.restore();
    return;

  } else if (s.tool === 'jointChain') {
    ctx.restore();
    drawJointChainStroke(ctx, s as StrokeJointChain, animFrame, jointBallR);
    return;

  } else if (s.tool === 'arrow' || s.tool === 'arrowAngle') {
    const sa = s as StrokeArrow;
    const { p1, p2, color, lw, dashed, spinning, eraserStrokes } = sa;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    applyMarkDash(ctx, dashed, spinning, [3, 10], 20);
    // The line stops at the head's base, with the head's area clipped out of it, so it
    // never shows through or past the head (any width, opacity, dash, angle).
    const head = arrowHeadGeometry(p1, p2, arrowHeadLength(lw, ARROW_HEAD.arrow.min, ARROW_HEAD.arrow.per) * getMarkScale());
    if (!head) {
      drawThickSegmentWithEraser(ctx, p1.x, p1.y, p2.x, p2.y, eraserStrokes);
    } else if (head.shaftEnd) {
      ctx.save();
      clipOutArrowHead(ctx, head);
      drawThickSegmentWithEraser(ctx, p1.x, p1.y, head.shaftEnd.x, head.shaftEnd.y, eraserStrokes);
      ctx.restore();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    if (head) fillArrowHead(ctx, head);
    if (s.tool === 'arrowAngle') {
      // Same helper the data-column value uses, so the pill and the column can
      // never disagree about the same arrow again.
      const deg = arrowBearingDeg(p1, p2);
      labelPill(ctx, `${deg}°`, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 12);
    }

  } else if (s.tool === 'circle' || s.tool === 'bodyCircle') {
    ctx.restore();
    drawCircleStroke(ctx, s as StrokeEllipse, animFrame);
    return;

  } else if (s.tool === 'rect') {
    ctx.restore();
    drawRectStroke(ctx, s as StrokeRect, animFrame);
    return;

  } else if (s.tool === 'triangle') {
    ctx.restore();
    drawTriangleStroke(ctx, s as StrokeTriangle, animFrame);
    return;

  } else if (s.tool === 'text') {
    const { pos, text, color, fontSize } = s;
    ctx.font = `bold ${fontSize}px Inter, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(text, pos.x, pos.y);
  }

  ctx.restore();
}

function drawAngleMeas(ctx: CanvasRenderingContext2D, m: AngleMeas): void {
  const { v, p1, p2, deg } = m;
  const color = m.color ?? '#FFD700';
  const lw = m.lw ?? 2;
  const { a1, a2, anticlockwise, midA, r, labelDist } = angleArcGeometry(v, p1, p2);
  const alpha = strokeOpacity(m);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  applyMarkDash(ctx, m.dashed, m.spinning, [3, 10], 20);
  ctx.beginPath();
  ctx.moveTo(v.x, v.y);
  ctx.arc(v.x, v.y, r, a1, a2, anticlockwise);
  ctx.closePath();
  ctx.globalAlpha = alpha * 0.12;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(v.x, v.y); ctx.lineTo(p1.x, p1.y);
  ctx.moveTo(v.x, v.y); ctx.lineTo(p2.x, p2.y);
  ctx.stroke();
  labelPill(ctx, `${deg}°`, v.x + labelDist * Math.cos(midA), v.y + labelDist * Math.sin(midA));
  ctx.restore();
}

function drawLiveAnglePrev(ctx: CanvasRenderingContext2D, live: LiveAngle): void {
  const { v, p1, cursor } = live;
  const { a1, a2, anticlockwise, midA, r, labelDist } = angleArcGeometry(v, p1, cursor);
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(255,215,0,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(v.x, v.y); ctx.lineTo(p1.x, p1.y);
  ctx.moveTo(v.x, v.y); ctx.lineTo(cursor.x, cursor.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,165,0,0.18)';
  ctx.beginPath();
  ctx.moveTo(v.x, v.y);
  ctx.arc(v.x, v.y, r, a1, a2, anticlockwise);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,0,0.6)';
  ctx.stroke();
  const deg = calcAngleDeg(p1, v, cursor);
  labelPill(ctx, `${deg}°`, v.x + labelDist * Math.cos(midA), v.y + labelDist * Math.sin(midA));
  ctx.restore();
}

function drawBallTrailOnCanvas(
  ctx: CanvasRenderingContext2D,
  track: BallPosition[],
  currentFrameIdx: number,
  mode: BallTrailMode,
  dx: number, dy: number, dw: number, dh: number,
): void {
  if (track.length === 0) return;
  const SHORT_TAIL = 18;

  ctx.save();
  ctx.lineCap = 'round';

  if (mode === 'comet') {
    const visible = track.filter(p => Math.abs(p.frameIndex - currentFrameIdx) <= SHORT_TAIL);
    if (visible.length >= 2) {
      for (let i = 1; i < visible.length; i++) {
        const alpha = (i / visible.length) * 0.7;
        ctx.strokeStyle = `rgba(204,255,0,${alpha})`;
        ctx.lineWidth = Math.max(2, 6 * (i / visible.length));
        ctx.beginPath();
        ctx.moveTo(dx + visible[i-1].nx * dw, dy + visible[i-1].ny * dh);
        ctx.lineTo(dx + visible[i].nx * dw, dy + visible[i].ny * dh);
        ctx.stroke();
      }
    }
    const cur = track.find(p => Math.abs(p.frameIndex - currentFrameIdx) <= 1);
    if (cur) {
      ctx.shadowColor = '#CCFF00';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#CCFF00';
      ctx.beginPath();
      ctx.arc(dx + cur.nx * dw, dy + cur.ny * dh, 10, 0, Math.PI * 2);
      ctx.fill();
      // highlight dot
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(dx + cur.nx * dw - 3, dy + cur.ny * dh - 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'arc') {
    // past positions: solid line
    const past = track.filter(p => p.frameIndex <= currentFrameIdx);
    const future = track.filter(p => p.frameIndex > currentFrameIdx);
    if (past.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(dx + past[0].nx * dw, dy + past[0].ny * dh);
      for (let i = 1; i < past.length; i++)
        ctx.lineTo(dx + past[i].nx * dw, dy + past[i].ny * dh);
      ctx.strokeStyle = 'rgba(204,255,0,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.stroke();
    }
    if (future.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(dx + future[0].nx * dw, dy + future[0].ny * dh);
      for (let i = 1; i < future.length; i++)
        ctx.lineTo(dx + future[i].nx * dw, dy + future[i].ny * dh);
      ctx.strokeStyle = 'rgba(204,255,0,0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const p of track) {
      ctx.fillStyle = 'rgba(204,255,0,0.6)';
      ctx.beginPath();
      ctx.arc(dx + p.nx * dw, dy + p.ny * dh, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    const cur = track.find(p => Math.abs(p.frameIndex - currentFrameIdx) <= 1);
    if (cur) {
      ctx.shadowColor = '#CCFF00'; ctx.shadowBlur = 16;
      ctx.fillStyle = '#CCFF00';
      ctx.beginPath();
      ctx.arc(dx + cur.nx * dw, dy + cur.ny * dh, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  } else if (mode === 'strobe') {
    // Ghost balls every Nth position
    const step = Math.max(1, Math.floor(track.length / 8));
    for (let i = 0; i < track.length; i += step) {
      const p = track[i];
      const alpha = 0.55;
      ctx.shadowColor = '#CCFF00'; ctx.shadowBlur = 8;
      ctx.fillStyle = `rgba(204,255,0,${alpha})`;
      ctx.beginPath();
      ctx.arc(dx + p.nx * dw, dy + p.ny * dh, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  ctx.restore();
}

// Draw real-time ball positions (stored as absolute coords in video resolution)
function drawRealtimeBallTrail(
  ctx: CanvasRenderingContext2D,
  track: Array<{ timeSeconds: number; x: number; y: number }>,
  currentTime: number,
  mode: BallTrailMode,
  dx: number, dy: number, dw: number, dh: number,
  vW: number, vH: number,
): void {
  if (track.length === 0) return;

  const toCanvasX = (x: number) => dx + (x / vW) * dw;
  const toCanvasY = (y: number) => dy + (y / vH) * dh;

  ctx.save();
  ctx.lineCap = 'round';

  if (mode === 'comet') {
    const TAIL = 0.8;
    const visible = track.filter(p => currentTime - p.timeSeconds <= TAIL && p.timeSeconds <= currentTime + 0.05);
    if (visible.length >= 2) {
      for (let i = 1; i < visible.length; i++) {
        const t = i / visible.length;
        ctx.strokeStyle = `rgba(204,255,0,${t * 0.85})`;
        ctx.lineWidth = Math.max(2, 7 * t);
        ctx.beginPath();
        ctx.moveTo(toCanvasX(visible[i-1].x), toCanvasY(visible[i-1].y));
        ctx.lineTo(toCanvasX(visible[i].x), toCanvasY(visible[i].y));
        ctx.stroke();
      }
    }
    const cur = visible[visible.length - 1];
    if (cur && currentTime - cur.timeSeconds < 0.08) {
      ctx.shadowColor = '#CCFF00'; ctx.shadowBlur = 18;
      ctx.fillStyle = '#CCFF00';
      ctx.beginPath();
      ctx.arc(toCanvasX(cur.x), toCanvasY(cur.y), 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(toCanvasX(cur.x) - 3, toCanvasY(cur.y) - 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'arc') {
    const past   = track.filter(p => p.timeSeconds <= currentTime);
    const future = track.filter(p => p.timeSeconds >  currentTime);
    if (past.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(toCanvasX(past[0].x), toCanvasY(past[0].y));
      for (let i = 1; i < past.length; i++)
        ctx.lineTo(toCanvasX(past[i].x), toCanvasY(past[i].y));
      ctx.strokeStyle = 'rgba(204,255,0,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.stroke();
    }
    if (future.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(toCanvasX(future[0].x), toCanvasY(future[0].y));
      for (let i = 1; i < future.length; i++)
        ctx.lineTo(toCanvasX(future[i].x), toCanvasY(future[i].y));
      ctx.strokeStyle = 'rgba(204,255,0,0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const p of track) {
      ctx.fillStyle = 'rgba(204,255,0,0.6)';
      ctx.beginPath();
      ctx.arc(toCanvasX(p.x), toCanvasY(p.y), 4, 0, Math.PI * 2);
      ctx.fill();
    }
    const cur = track.reduce((a, b) =>
      Math.abs(a.timeSeconds - currentTime) < Math.abs(b.timeSeconds - currentTime) ? a : b,
      track[0]);
    if (cur) {
      ctx.shadowColor = '#CCFF00'; ctx.shadowBlur = 16;
      ctx.fillStyle = '#CCFF00';
      ctx.beginPath();
      ctx.arc(toCanvasX(cur.x), toCanvasY(cur.y), 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  } else if (mode === 'strobe') {
    const step = Math.max(1, Math.floor(track.length / 8));
    for (let i = 0; i < track.length; i += step) {
      const p = track[i];
      ctx.shadowColor = '#CCFF00'; ctx.shadowBlur = 8;
      ctx.fillStyle = 'rgba(204,255,0,0.55)';
      ctx.beginPath();
      ctx.arc(toCanvasX(p.x), toCanvasY(p.y), 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  ctx.restore();
}

// Draw racket motion trail (wrist positions over a swing segment)
function drawRacketMultiplier(
  ctx: CanvasRenderingContext2D,
  trail: RacketTrail,
  videoNativeW: number,
  videoNativeH: number,
  canvasW: number,
  canvasH: number,
): void {
  if (trail.positions.length === 0) return;

  const sx = canvasW / videoNativeW;
  const sy = canvasH / videoNativeH;

  ctx.save();

  for (let i = 0; i < trail.positions.length; i++) {
    const pos = trail.positions[i];
    const alpha = ((i + 1) / trail.positions.length) * RACKET_TRAIL_MAX_ALPHA;

    ctx.fillStyle = `rgba(255, 165, 0, ${alpha})`;
    ctx.beginPath();
    ctx.arc(pos.wristX * sx, pos.wristY * sy, RACKET_TRAIL_CIRCLE_RADIUS, 0, Math.PI * 2);
    ctx.fill();

    if (i > 0) {
      const prev = trail.positions[i - 1];
      ctx.strokeStyle = `rgba(255, 165, 0, ${alpha * 0.5})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(prev.wristX * sx, prev.wristY * sy);
      ctx.lineTo(pos.wristX * sx, pos.wristY * sy);
      ctx.stroke();
    }
  }

  ctx.restore();
}

// ── Component ──────────────────────────────────────────────────────────────

const CanvasOverlay = React.forwardRef<CanvasHandle, CanvasProps>(
  function CanvasOverlay(
    {
      videoRef,
      webcamVideoRef,
      renderVideo = true,
      nativeVideoUnderlay = false,
      activeTool,
      drawingOptions,
      containerWidth,
      containerHeight,
      ballTrailMode = 'comet',
      skeletonEnabled = false,
      parkLiveEngines = false,
      skeletonDrawEnabled = true,
      ballTrailEnabled = false,
      onProcessingStatus,
      onSkeletonFocusSet,
      onSkeletonAnglesUpdate,
      poseMode = 'live',
      showMeasurementOverlays = false,
      onMeasurementCommit,
      measurementColumnItems,
      columnInVideo = null,
      measurementColumnTitle = 'DATA COLUMN',
      measurementColumnPos,
      onMeasurementColumnDrag,
      onMeasurementColumnRect,
      onMeasurementItemEdit,
      columnDeleteMode,
      onMeasurementItemDelete,
      hiddenOverlayIds,
      onActiveOverlayChange,
      onOverlayAngleEdit,
      onMeasurementAdd,
      onMeasurementRemoveLast,
      skeletonKeepAlive = false,
      skeletonLocked = false,
      skeletonWaitingForClick = false,
      isRecording = false,
      suppressWebcamPipWhileRecording = true,
      registerWebcamPipPresentation,
      circleSpinning = false,
      outlineEraserSize = 0,
      onOutlineEraserSizeChange,
      styleMode = false,
      onStyleSelectionChange,
      webcamPipMode = 'rectangle',
      webcamOpacity = 1,
      stroMotionResult,
      stroMotionDraft,
      stroMotionCanvasPreview = false,
      stroMotionUseExportMasks = false,
      stroMotionBackground = 'start',
      stroMotionVideoOrder = 'forward',
      stroMotionGhostOpacity,
      stroMotionLayerMode,
      stroMotionLayersBehind = false,
      stroMotionEndPlate,
      stroMotionSubjectBox,
      stroMotionFrameStops,
      stroMotionVisibleCount,
      stroMotionShowSkeleton = false,
      skeletonShowAngles = true,
      skeletonShowHeadLine = false,
      skeletonShowHeadDirection = false,
      // OFF by default — matches page.tsx's own default and the "pin off on
      // skeleton-enable" reset. This is only a fallback for a caller that omits
      // the prop entirely; page.tsx always passes an explicit value.
      skeletonShowFootLine = false,
      aiTrackFootLines = false,
      onFootLineLiveUnsupported,
      skeletonClassicColors = true,
      skeletonParts,
      ballSampleMode = false,
      transparentWhenNoVideo = false,
      videoSourceKey = null,
      youtubePose,
      suppressTabCaptureMirror = false,
      webcamCutout = false,
      webcamActive = false,
      webcamPipMobileChrome = false,
      webcamPipBottomInsetPx = 0,
      precisionTouchDraw = false,
      onPrecisionHoldActivate,
      onPrecisionDeactivate,
      onDrawCommitted,
      poseFrameSkip = 0,
      panModeEnabled = false,
      handPanActive = false,
      onHandPanToggle,
      onPrecisionToggle,
      onPanModeToggle,
      onObjMultiplierRegionSelected,
      showTourHelpInZoomCluster = false,
      compareMode = false,
      watermarkMode = 'full',
    },
    ref,
  ) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    // Increments whenever the render loop paints an actual video frame onto the
    // canvas — recording waits on this so it never captures a pre-video frame.
    const videoPaintTickRef = useRef(0);

    // ── Precision AI Track ("bake") ─────────────────────────────────────────
    // A slow tracking pass records a dense, VIDEO-TIME-indexed pose track; the
    // render loop then draws the skeleton by interpolating that track at
    // video.currentTime — perfectly aligned at ANY playback speed, because the
    // lookup is keyed to media time, not to live inference wall-clock.
    type BakedSample = { t: number; kps: Array<{ x: number; y: number; score: number; name: string }> };
    // locked: baked by the locked-player pass (lib/aiTrackLock.ts) — gets the result tag.
    type BakedTrack = { samples: BakedSample[]; start: number; end: number; locked?: boolean };
    const bakingRef = useRef(false);
    // When false, the frame-stepped MediaPipe pass owns sample collection and
    // MoveNet bridge results must NOT be mixed into the same track.
    const bakeBridgeCollectRef = useRef(true);
    const bakeSamplesRef = useRef<BakedSample[]>([]);
    // MULTIPLE tracked sections: the coach can AI-Track one section, then
    // another — each pass adds a track (replacing any overlapping one). While
    // any track exists, the skeleton shows ONLY inside tracked sections.
    const bakedTracksRef = useRef<BakedTrack[]>([]);
    /**
     * False from the moment a text draft is created until its focus has settled
     * on the next animation frame. Any blur arriving before that is the browser
     * stealing focus back to the canvas, NOT the coach clicking away — see the
     * textarea's onBlur.
     */
    const newTextFocusReadyRef = useRef(false);
    /** Reached from beginDrawToolAt, which is declared above commitNewTextDraft. */
    const commitNewTextDraftRef = useRef<(() => void) | null>(null);
    /** Mirror of newTextDraft readable from the ref-driven pointer path. */
    const newTextDraftRef = useRef(false);

    const findBakedTrack = (t: number): BakedTrack | null => {
      for (const b of bakedTracksRef.current) {
        if (t >= b.start - 0.1 && t <= b.end + 0.1) return b;
      }
      return null;
    };
    const bakedCovers = (t: number): boolean => findBakedTrack(t) !== null;

    /** Time-interpolated pose from the covering baked track (null when uncovered). */
    const lookupBakedPose = (t: number): BakedSample['kps'] | null => {
      const b = findBakedTrack(t);
      if (!b) return null;
      const s = b.samples;
      if (s.length === 0) return null;
      if (t <= s[0].t) return s[0].kps;
      if (t >= s[s.length - 1].t) return s[s.length - 1].kps;
      let lo = 0, hi = s.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (s[mid].t <= t) lo = mid; else hi = mid;
      }
      const a = s[lo], c = s[hi];
      const span = c.t - a.t;
      // A gap means detection dropped there — snap to the nearest sample
      // rather than interpolating across a hole.
      if (span <= 0 || span > 0.5) return t - a.t < c.t - t ? a.kps : c.kps;
      const f = (t - a.t) / span;
      // MATCH BY NAME, NOT BY INDEX.
      //
      // The COCO-17 slots 0–16 are always present in a fixed order, but the real
      // MediaPipe foot landmarks (left/right heel + foot_index) are APPENDED at
      // 17+ only when their visibility clears 0.3, so a given foot's index moves
      // from sample to sample. Blending by index therefore mixed one sample's
      // LEFT toe with the next sample's RIGHT toe and labelled the result
      // 'left_foot_index' — a foot line pointing at the midpoint between the two
      // feet, flickering as the appended set changed. `smoothBakedTrack` already
      // matches by name (lib/trackSmoothing.ts); this now agrees with it.
      //
      // Indices 0–16 are unaffected: the positional fast path below hits on every
      // one of them (same name at the same index in both samples), so the COCO
      // slots interpolate exactly as before and stay at their fixed indices —
      // which every positional consumer (metrics, the Motion Layer zone) relies on.
      const byName = new Map<string, BakedSample['kps'][number]>();
      for (const k of c.kps) if (k.name) byName.set(k.name, k);

      const out: BakedSample['kps'] = [];
      const usedFromC = new Set<string>();
      const lerp = (p: BakedSample['kps'][number], q: BakedSample['kps'][number]) => ({
        x: p.x + (q.x - p.x) * f,
        y: p.y + (q.y - p.y) * f,
        score: Math.min(p.score, q.score),
        name: p.name,
      });

      for (let i = 0; i < a.kps.length; i++) {
        const p = a.kps[i];
        // Fast path: same name at the same index (always true for 0–16).
        const sameIdx = c.kps[i];
        const q = sameIdx && sameIdx.name === p.name ? sameIdx : (p.name ? byName.get(p.name) : undefined);
        if (q) {
          out.push(lerp(p, q));
          if (p.name) usedFromC.add(p.name);
        } else {
          // Present in A only — a foot whose visibility dipped in the next
          // sample. Carry it rather than dropping it: at bake sampling rates the
          // two samples are ~16–33 ms apart, so holding the one real observation
          // keeps the foot line continuous instead of making it strobe.
          out.push({ x: p.x, y: p.y, score: p.score, name: p.name });
        }
      }
      // Present in C only — same reasoning, appended after the COCO slots so the
      // 0–16 positions are never disturbed.
      for (const q of c.kps) {
        if (!q.name || usedFromC.has(q.name)) continue;
        if (a.kps.some((p) => p.name === q.name)) continue;
        out.push({ x: q.x, y: q.y, score: q.score, name: q.name });
      }
      return out;
    };
    /**
     * Top edge of the playback dock, in CSS pixels relative to this canvas —
     * i.e. the same space as the render loop's W/H (`canvas.width / dpr`).
     *
     * The watermark has to clear the play/pause/scrubber controls, and those are
     * a DOM overlay (`data-tour-id="playback-dock"`, absolutely positioned over
     * the canvas's bottom strip) that this component does not own and is not
     * told about. Measured rather than assumed: its height is content-driven,
     * with a min of 120px on desktop and 108px on mobile, and it measures ~150px
     * in practice.
     *
     * MEASURED ON RESIZE, NOT PER FRAME. getBoundingClientRect forces layout;
     * doing that inside a render loop that already composites video, skeleton,
     * strokes and the data column would be a per-frame layout read for a value
     * that only changes when something resizes. 0 means "not measured / no dock",
     * which the watermark treats as nothing in the way.
     */
    const dockTopRef = useRef(0);

    const measurementColumnRef = useRef<Array<{ id: string; label: string; value: number | null; unit: string }> | null>(null);
    const mcPosRef = useRef<{ x: number; y: number }>({ x: 0.85, y: 0.02 });
    const mcTitleRef = useRef<string>(measurementColumnTitle);
    const mcDraggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
    // Column size multiplier (width + fonts scale together). Coach drags the
    // bottom-right corner to resize; in-session only.
    const mcScaleRef = useRef<number>(1);
    const columnInVideoRef = useRef<typeof columnInVideo>(null);
    /** The place and size of the video's column and of the Metrics column, while the other one is shown. */
    const videoColumnRef = useRef<{ pos: { x: number; y: number }; scale: number } | null>(null);
    const metricsColumnRef = useRef<{ pos: { x: number; y: number }; scale: number } | null>(null);
    const mcResizingRef = useRef<{ startX: number; startY: number; origScale: number } | null>(null);
    /** The column was pressed (its header): drag dots + resize grip show, and the corner resizes. Any other press clears it. */
    const mcSelectedRef = useRef(false);
    // A press on the column body: a tap (no move) presses the row under it, a drag moves the column.
    const mcTapRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const lastMcRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
    const columnDeleteModeRef = useRef(columnDeleteMode);
    useEffect(() => { columnDeleteModeRef.current = columnDeleteMode; }, [columnDeleteMode]);
    const onMeasurementItemDeleteRef = useRef(onMeasurementItemDelete);
    useEffect(() => { onMeasurementItemDeleteRef.current = onMeasurementItemDelete; }, [onMeasurementItemDelete]);
    const skeletonWaitingForClickRef = useRef(false);
    const skeletonKeepAliveRef = useRef(skeletonKeepAlive);
    useEffect(() => { skeletonKeepAliveRef.current = skeletonKeepAlive; }, [skeletonKeepAlive]);
    const skeletonLockedRef = useRef(skeletonLocked);
    useEffect(() => { skeletonLockedRef.current = skeletonLocked; }, [skeletonLocked]);
    // Drive the click-to-focus session flag from the prop so the canvas ref can
    // never drift out of sync with page state (a prior bug: some handlers cleared
    // the page state but not this ref, leaving the canvas stuck swallowing clicks).
    useEffect(() => { skeletonWaitingForClickRef.current = skeletonWaitingForClick; }, [skeletonWaitingForClick]);
    const onMeasurementCommitRef = useRef(onMeasurementCommit);
    useEffect(() => { onMeasurementCommitRef.current = onMeasurementCommit; }, [onMeasurementCommit]);
    const onOverlayAngleEditRef = useRef(onOverlayAngleEdit);
    useEffect(() => { onOverlayAngleEditRef.current = onOverlayAngleEdit; }, [onOverlayAngleEdit]);
    const onSkeletonAnglesUpdateRef = useRef(onSkeletonAnglesUpdate);
    useEffect(() => { onSkeletonAnglesUpdateRef.current = onSkeletonAnglesUpdate; }, [onSkeletonAnglesUpdate]);
    // Perf: the angle math + emit only need to run when the keypoints array
    // reference actually changes (the worker replaces it per result). Skips
    // redundant trig + setState churn on render ticks driven by other sources.
    const lastEmittedKpsRef = useRef<unknown>(null);
    // Step 1 Mode Guard: gates worker pose writes to the *displayed* keypoints.
    // Provenance of the *displayed* pose. Live sources (worker + cache /
    // syncFromCache) may write the display only while provenance is 'live'.
    // A restore (setSkeletonKeypoints) stamps 'snapshot'/'frame' synchronously;
    // mode changes update it via the effect below.
    const poseModeRef = useRef(poseMode);
    const poseProvenanceRef = useRef<'live' | 'snapshot' | 'frame'>(poseMode);
    useEffect(() => {
      poseModeRef.current = poseMode;
      poseProvenanceRef.current = poseMode;
      renderDirtyRef.current = true;
    }, [poseMode]);
    const showMeasurementOverlaysRef = useRef(showMeasurementOverlays);
    useEffect(() => { showMeasurementOverlaysRef.current = showMeasurementOverlays; renderDirtyRef.current = true; }, [showMeasurementOverlays]);
    const overlayAdjustmentsRef = useRef<Record<string, { dx1: number; dy1: number; dx2: number; dy2: number }>>({});
    const draggingOverlayRef = useRef<{ id: string; endpoint: 'start' | 'end' } | null>(null);
    // The AI-overlay line the coach is currently editing (highlighted; it is the
    // priority drag target). Set by column-click or clicking near a line.
    const activeOverlayIdRef = useRef<string | null>(null);
    const hiddenOverlayIdsRef = useRef<ReadonlySet<string> | undefined>(hiddenOverlayIds);
    hiddenOverlayIdsRef.current = hiddenOverlayIds;
    const onActiveOverlayChangeRef = useRef(onActiveOverlayChange);
    onActiveOverlayChangeRef.current = onActiveOverlayChange;
    /** Select (or clear) an AI overlay line and tell the page, which shows the Delete control for it. */
    const setActiveOverlay = (id: string | null) => {
      activeOverlayIdRef.current = id;
      onActiveOverlayChangeRef.current?.(id);
    };
    const onMeasurementAddRef = useRef(onMeasurementAdd);
    useEffect(() => { onMeasurementAddRef.current = onMeasurementAdd; }, [onMeasurementAdd]);
    const onMeasurementRemoveLastRef = useRef(onMeasurementRemoveLast);
    useEffect(() => { onMeasurementRemoveLastRef.current = onMeasurementRemoveLast; }, [onMeasurementRemoveLast]);

    // Drawing state refs
    const strokesRef      = useRef<Stroke[]>([]);
    /**
     * One undo step = a snapshot of BOTH annotation collections.
     *
     * This used to snapshot `strokesRef` alone, which silently broke undo for
     * every annotation that lives in `angleMeasRef` instead — the angle tool
     * writes there and then calls pushHistory (see the 'angle' case in
     * onPointerDown), so the entry it pushed was byte-identical to the previous
     * one. Ctrl+Z then stepped between two identical strokes arrays: nothing
     * moved on screen, and the angle itself was never restored because undo
     * never touched the collection holding it. To the coach that reads as
     * "undo is dead" on a perfectly ordinary drawing.
     *
     * Snapshotting both keeps the two collections in step through undo/redo,
     * which also fixes `stampAutoMeasurements` (adds strokes AND angles in one
     * action — undo used to strip the strokes and strand the angles).
     */
    const historyRef      = useRef<Array<{ strokes: Stroke[]; angles: AngleMeas[] }>>([
      { strokes: [], angles: [] },
    ]);
    const historyIdxRef   = useRef<number>(0);
    const activeStrokeRef = useRef<Stroke | null>(null);
    const angleMeasRef    = useRef<AngleMeas[]>([]);
    /**
     * Canvas logical size + video dimensions that the coordinates currently in
     * `strokesRef` / `angleMeasRef` / `historyRef` are valid for. Written only
     * by the canvas-size effect, which compares it against the new size to
     * re-project annotations onto the frame's new position. null whenever no
     * video frame is being painted, since there is then no frame to anchor to.
     */
    const strokeAnchorRef = useRef<{ w: number; h: number; vW: number; vH: number } | null>(null);
    const liveAngleRef    = useRef<LiveAngle | null>(null);
    const anglePhaseRef   = useRef<0 | 1 | 2>(0);
    const angleVRef       = useRef<Pt | null>(null);
    const angleP1Ref      = useRef<Pt | null>(null);
    const swingPtsRef     = useRef<Pt[]>([]);
    const swingDrawingRef = useRef(false);
    const dragStartRef    = useRef<Pt | null>(null);
    const isDraggingRef   = useRef(false);
    const rafRef          = useRef<number>(0);
    const animTickRef     = useRef<number>(0);
    const longPressRef    = useRef<ReturnType<typeof setTimeout> | null>(null);

    // ── HiDPI (devicePixelRatio) support ───────────────────────────────────
    // The backing store is sized to CSS-px × dpr so the skeleton/overlay render
    // crisp on Retina/mobile (was drawn at CSS res then upscaled → soft). All
    // drawing stays in LOGICAL (CSS) units via a ctx.scale(dpr) base transform,
    // so coordinate reads must convert canvas.width (physical) → logical with
    // cssW()/cssH(). At dpr=1 these are exact no-ops (standard displays unchanged).
    const dprRef = useRef(1);
    const cssW = (c: HTMLCanvasElement) => c.width / (dprRef.current || 1);
    const cssH = (c: HTMLCanvasElement) => c.height / (dprRef.current || 1);
    /** Finger→crosshair offset in CSS px, derived from the live canvas height. */
    const precisionCursorOffsetY = () => {
      const c = canvasRef.current;
      return c ? cssH(c) * PRECISION_CURSOR_OFFSET_RATIO : 0;
    };

    // Precision touch drawing (mobile): anchor finger moves crosshair; second finger injects events at crosshair
    const precisionTouchDrawRef = useRef(false);
    useEffect(() => {
      precisionTouchDrawRef.current = precisionTouchDraw;
      if (!precisionTouchDraw) {
        precisionAnchorPointerIdRef.current = null;
        precisionCrosshairTargetRef.current = null;
        precisionCrosshairDisplayRef.current = null;
        precisionFadeStartRef.current = null;
        precisionRippleRef.current = null;
        precisionHoverActiveRef.current = false;
      } else {
        precisionHoverActiveRef.current = true;
        precisionFadeStartRef.current = null;
      }
    }, [precisionTouchDraw]);

    /**
     * PRECISION MODE: STOP THE BROWSER TAKING THE SECOND FINGER.
     *
     * The precision gesture is "hold one finger, tap with a second to commit".
     * On iOS (both Safari and Chrome, which is WebKit too) the second finger was
     * being consumed by the browser's own pinch-to-zoom instead, so the commit
     * never ran.
     *
     * `touch-action: none` does NOT prevent this. It governs scrolling and
     * zooming of an element's own scroll container; the visual-viewport pinch is
     * a user-agent gesture that ignores it. Nor does `preventDefault()` inside
     * React's `onPointerDown` — by the time a pointer event is dispatched the UA
     * gesture is already claimed. The only things that stop it are
     * `preventDefault()` on WebKit's proprietary `gesture*` events, or on a
     * NON-PASSIVE `touchmove`. React attaches touch listeners passively, so both
     * have to be registered natively, here.
     *
     * Scope is deliberately narrow on both axes:
     *   • TIME  — listeners exist only while the precision tool is switched on,
     *             and each handler re-checks the ref, so nothing is blocked once
     *             the coach leaves the tool.
     *   • PLACE — `touchmove` is blocked on the CANVAS only (never the toolbar,
     *             so panels still scroll). Gesture events are taken on the
     *             document because the coach may land the second finger outside
     *             the canvas ("tap with a second finger anywhere"), and those
     *             only fire for multi-finger gestures — they cannot affect
     *             one-finger scrolling anywhere.
     */
    useEffect(() => {
      if (!precisionTouchDraw || typeof document === 'undefined') return;
      const canvas = canvasRef.current;
      const stopGesture = (ev: Event) => {
        if (precisionTouchDrawRef.current && ev.cancelable) ev.preventDefault();
      };
      const stopMultiTouchScroll = (ev: TouchEvent) => {
        if (precisionTouchDrawRef.current && ev.touches.length > 1 && ev.cancelable) {
          ev.preventDefault();
        }
      };
      // 'gesturestart' & co. are WebKit-only and absent from lib.dom, so they are
      // registered by name rather than through the typed overload.
      const GESTURES = ['gesturestart', 'gesturechange', 'gestureend'];
      GESTURES.forEach((t) => document.addEventListener(t, stopGesture, { passive: false }));
      canvas?.addEventListener('touchmove', stopMultiTouchScroll, { passive: false });
      return () => {
        GESTURES.forEach((t) => document.removeEventListener(t, stopGesture));
        canvas?.removeEventListener('touchmove', stopMultiTouchScroll);
      };
    }, [precisionTouchDraw]);

    /**
     * EVERY TOOL: a two-finger gesture on the canvas is the app's own pinch zoom
     * (or the PiP pinch), never the browser's. Without this, on iOS a pinch on
     * the video zoomed the canvas AND the whole page (the precision effect above
     * blocks it only while that tool is on). Same mechanism, narrower place:
     * `touchmove` with 2+ touches on the canvas, and WebKit `gesture*` events
     * only when they start on the canvas. One-finger scrolling and gestures
     * elsewhere (toolbar, panels) are untouched.
     */
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || typeof document === 'undefined') return;
      let gestureOnCanvas = false;
      const onTouchStart = (ev: TouchEvent) => { gestureOnCanvas = ev.touches.length >= 1; };
      const onTouchEnd = (ev: TouchEvent) => { if (ev.touches.length === 0) gestureOnCanvas = false; };
      const stopMultiTouch = (ev: TouchEvent) => {
        if (ev.touches.length > 1 && ev.cancelable) ev.preventDefault();
      };
      const stopGesture = (ev: Event) => {
        if ((gestureOnCanvas || (ev.target instanceof Node && canvas.contains(ev.target))) && ev.cancelable) ev.preventDefault();
      };
      const GESTURES = ['gesturestart', 'gesturechange', 'gestureend'];
      canvas.addEventListener('touchstart', onTouchStart, { passive: true });
      canvas.addEventListener('touchend', onTouchEnd, { passive: true });
      canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });
      canvas.addEventListener('touchmove', stopMultiTouch, { passive: false });
      GESTURES.forEach((t) => document.addEventListener(t, stopGesture, { passive: false }));
      return () => {
        canvas.removeEventListener('touchstart', onTouchStart);
        canvas.removeEventListener('touchend', onTouchEnd);
        canvas.removeEventListener('touchcancel', onTouchEnd);
        canvas.removeEventListener('touchmove', stopMultiTouch);
        GESTURES.forEach((t) => document.removeEventListener(t, stopGesture));
      };
    }, []);

    /** Live ref to the activation callback so the timer never closes over a stale prop. */
    const onPrecisionHoldActivateRef = useRef(onPrecisionHoldActivate);
    useEffect(() => { onPrecisionHoldActivateRef.current = onPrecisionHoldActivate; }, [onPrecisionHoldActivate]);
    const onPrecisionDeactivateRef = useRef(onPrecisionDeactivate);
    useEffect(() => { onPrecisionDeactivateRef.current = onPrecisionDeactivate; }, [onPrecisionDeactivate]);
    const precisionTapRef = useRef(new _DoubleTapDetector());
    /**
     * In-flight 2s hold. `clientX/clientY` is the press ORIGIN (for the total
     * travel cap) and `lastX/lastY` is the most recent sample (for the per-move
     * stillness test, re-anchored on every move).
     */
    const precisionHoldRef = useRef<
      {
        timer: ReturnType<typeof setTimeout>;
        pointerId: number;
        clientX: number; clientY: number;
        lastX: number; lastY: number;
      } | null
    >(null);

    /** Drop any in-flight hold. Safe to call unconditionally. */
    const cancelPrecisionHold = useCallback((reason?: string) => {
      const h = precisionHoldRef.current;
      if (!h) return;
      clearTimeout(h.timer);
      precisionHoldRef.current = null;
      if (reason) poseDbg.event(`precision hold (canvas) cancelled: ${reason}`); // TEMP-DEBUG-POSE
    }, []);

    /** Never leave a hold timer running past unmount. */
    useEffect(() => () => cancelPrecisionHold(), [cancelPrecisionHold]);

    const precisionAnchorPointerIdRef = useRef<number | null>(null);
    const precisionCrosshairTargetRef = useRef<Pt | null>(null);
    const precisionCrosshairDisplayRef = useRef<Pt | null>(null);
    const precisionFadeStartRef = useRef<number | null>(null);
    const precisionRippleRef = useRef<{ x: number; y: number; t0: number } | null>(null);
    /** Mouse/pen hover: show crosshair without touch anchor. */
    const precisionHoverActiveRef = useRef(false);
    const onDrawCommittedRef = useRef(onDrawCommitted);
    useEffect(() => {
      onDrawCommittedRef.current = onDrawCommitted;
    }, [onDrawCommitted]);
    /** Precision second-finger tap → synchronous commit at the crosshair. */
    const precisionCommitRef = useRef<((ch: Pt) => void) | null>(null);

    // Dragging circle
    const selectionRef     = useRef<Selection>(null);

    // Text editing state
    const textEditingIdxRef = useRef<number>(-1);
    const textEditInputRef  = useRef<HTMLTextAreaElement | null>(null);
    const [textEditing, setTextEditing] = useState<{
      idx: number; left: number; top: number; width: number; fontSize: number; value: string; color: string;
    } | null>(null);
    const [newTextDraft, setNewTextDraft] = useState<{
      pos: Pt; left: number; top: number; fontSize: number; color: string;
    } | null>(null);
    const newTextInputRef = useRef<HTMLTextAreaElement | null>(null);
    const [angleUiPhase, setAngleUiPhase] = useState<0 | 1 | 2>(0);
    const [jointChainUiActive, setJointChainUiActive] = useState(false);

    const contextualTargetRef = useRef<ContextualTarget | null>(null);
    /**
     * Has the OPEN style bar already pushed its undo entry?
     *
     * A style edit is one undo step per selection, not one per slider tick:
     * the first patch pushes a new history entry, every later patch REWRITES
     * that same entry in place. Pushing per patch would blow the 50-entry cap
     * on a single thickness drag and make Ctrl+Z step back one pixel at a time.
     */
    const contextualDirtyRef = useRef(false);
    /** Explicit Style mode: canvas clicks select a mark instead of drawing. */
    const styleModeRef = useRef(false);
    const applyContextualChangeRef = useRef<((patch: Partial<ContextualStyleSnapshot>) => void) | null>(null);
    const onStyleSelectionChangeRef = useRef(onStyleSelectionChange);
    useEffect(() => { onStyleSelectionChangeRef.current = onStyleSelectionChange; }, [onStyleSelectionChange]);
    useEffect(() => {
      styleModeRef.current = styleMode === true;
      // Leaving Style mode drops the selection — the toolbar's style controls
      // go back to setting the NEXT mark's defaults.
      if (styleMode !== true && contextualTargetRef.current) {
        contextualTargetRef.current = null;
        contextualDirtyRef.current = false;
        onStyleSelectionChangeRef.current?.(null);
        renderDirtyRef.current = true;
      }
    }, [styleMode]);
    /** CSS-pixel selection rect on the object-multiplier overlay (relative to overlay box). */
    const [objMultOverlayPx, setObjMultOverlayPx] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
    const objMultOverlayDownRef = useRef<{ cx: number; cy: number } | null>(null);
    const lastTextTapRef = useRef<{ idx: number; t: number; x: number; y: number } | null>(null);

    // Outline eraser: tracks which shape is being erased and the cursor position
    const outlineErasingIdxRef = useRef<number>(-1);
    const outlineEraserPosRef  = useRef<Pt | null>(null);

    // Racket multiplier trail
    const racketTrailRef   = useRef<RacketTrail | null>(null);

    // Real-time skeleton detection (HTML5 bridge path)
    const youtubePoseDetectorRef = useRef<Awaited<ReturnType<typeof getPoseDetector>> | null>(null);
    const latestKeypointsRef  = useRef<Array<{ x: number; y: number; score: number; name: string }> | null>(null);
    // Last two live detections + arrival times — the render loop extrapolates
    // each joint along its velocity between detections, so the skeleton moves
    // at display framerate even when inference runs at ~10 Hz on weak GPUs.
    const posePrevSampleRef = useRef<{ kps: Array<{ x: number; y: number; score: number; name: string }>; ts: number } | null>(null);
    const poseLatestSampleRef = useRef<{ kps: Array<{ x: number; y: number; score: number; name: string }>; ts: number } | null>(null);
    /**
     * When the live pose clock last restarted (play, seek, return to the tab).
     * A live pose is "stale" when neither it nor this is recent — see
     * LIVE_POSE_STALE_MS. Measured from here so resuming after a long pause is not
     * mistaken for a stall before the first fresh detection has had time to land.
     */
    const livePoseClockRef = useRef(0);
    /**
     * performance.now() when the last seek STARTED. A pose requested before it
     * belongs to a frame the coach has scrubbed away from, so it is dropped.
     */
    const lastSeekAtRef = useRef(0);
    /**
     * The video time the live pose currently on display was detected at (from a
     * detection or a cache restore). `kps` identifies it, so a snapshot, a baked
     * track or a restored pose written by anything else is never judged by it.
     */
    const livePoseStampRef = useRef<{ kps: PoseKeypoint[]; t: number; reqAt?: number } | null>(null);
    // ?try=live (OFF by default): the live skeleton is kept by media time and drawn for the picture on screen (lib/liveTrack.ts). null = off, everything as before.
    const liveTrackRef = useRef<LiveTrack | null>(null);
    const shownMediaRef = useRef<number | null>(null); // media time of the last presented picture
    const pushedPoseRef = useRef<unknown>(null);       // a pose pushed by an edit (setSkeletonKeypoints): it stays while the picture is paused
    const liveEmitAtRef = useRef(0);
    const liveDrawAtRef = useRef(0);
    const drawPaceRef = useRef(new DrawPace());
    useEffect(() => { if (tryFeature('live')) liveTrackRef.current = new LiveTrack(); }, []);
    const aheadShownRef = useRef<number | null>(null); // the same for the hidden video that runs ahead (?lookahead=1)
    const pictureT = (v: HTMLVideoElement) => (liveTrackRef.current ? pictureOnScreen(v === aheadVideoRef.current?.video ? aheadShownRef.current : shownMediaRef.current, v) : v.currentTime);
    const traceLastKpsRef = useRef<unknown>(null); // TEMP-DEBUG-POSE: the sample already counted as 'first drawn'
    // Temporary rollback switch (localStorage anglemotion:skeleton-legacy=1, read once at mount): previous live display blend.
    const legacyLiveDisplayRef = useRef(false);
    useEffect(() => { legacyLiveDisplayRef.current = isLegacySkeleton(); }, []);
    // LOOK-AHEAD live skeleton (lib/lookAheadPose.ts): a hidden second video kept one worker round trip ahead
    // is what the pose bridge reads while the main video PLAYS; results are stored by video time and drawn when
    // the playhead arrives. Off with the legacy switch or `anglemotion:lookahead-off=1` (read once at mount).
    const aheadVideoRef = useRef<LookAheadVideo | null>(null);
    const aheadBufRef = useRef(new AheadBuffer());
    const aheadRttRef = useRef(120);
    const aheadLogAtRef = useRef(0);
    const aheadBlockedRef = useRef(false);
    const skeletonPrepSinceRef = useRef(0); // when the 'Preparing the skeleton…' hint first showed (0 = not showing)
    const aheadWatchdogRef = useRef<number | null>(null);
    const aheadEnabledRef = useRef(false);
    // Feasibility probe (?lookahead=decode / ?la_lead=): decode-only flag, lead override, gap end, per-tick counter, 2 s stats window.
    // EXPERIMENT (?live=rtmpose-t|rtmpose-s): RTMPose drives the live skeleton. Default off; every other path is unchanged.
    const rtmLiveRef = useRef<{ eng: import('@/lib/rtmpose/engine').RtmposeEngine | null; initP: Promise<boolean> | null; busy: boolean; failed: boolean; errs: number; lastT: number; smoother: import('@/lib/keypointSmooth').OneEuroKeypointSmoother | null; ms: number[]; since: number; n: number }>({ eng: null, initP: null, busy: false, failed: false, errs: 0, lastT: -1, smoother: null, ms: [], since: 0, n: 0 });
    const aheadDecodeOnlyRef = useRef(false);
    const aheadLeadOverrideRef = useRef<number | null>(null);
    const aheadGapUntilRef = useRef(0);
    const aheadSoftBlockRef = useRef(false); // a coverage release lasts until the next play; a main-video stall release lasts the session
    const aheadTickRef = useRef(0);
    const aheadStatsRef = useRef({ at: 0, dets: 0, draws: 0, hits: 0, dropped: 0, total: 0, startedAt: 0, totDraws: 0, totHits: 0 });
    useEffect(() => {
      aheadEnabledRef.current = !lookAheadDisabled() || (tryFeature('ahead') && tryFeature('live') && !isLegacySkeleton()); // ?try=live,ahead
      aheadDecodeOnlyRef.current = lookAheadDecodeOnly();
      aheadLeadOverrideRef.current = lookAheadLeadOverride();
      poseDbg.event(modeLabel(aheadEnabledRef.current)); // TEMP-DEBUG-POSE: mode line
    }, []);
    /** The pending post-seek request, for the debug panel (TEMP-DEBUG-POSE). */
    const seekRequestRef = useRef<{ t: number; at: number } | null>(null);
    /** Whether the live pose was hidden as stale on the previous frame (log transitions only). */
    const staleHiddenRef = useRef(false);
    const poseLoopActiveRef   = useRef(false);
    const skeletonFramesRef   = useRef<Array<{ timeSeconds: number; keypoints: Array<{ x: number; y: number; score: number; name: string }> }>>([]);
    // When true, skeleton overlay + detection is temporarily suppressed (e.g. after Clear All / Undo).
    const skeletonSuppressedRef = useRef(false);
    /**
     * While true, ONLY explicitly-pushed exact poses may drive the skeleton —
     * see `setExactPoseLock` on the handle. Deliberately a ref: it gates the
     * render loop and the worker callback, both of which read refs, and it must
     * take effect on the very next frame rather than after a re-render.
     */
    const exactPoseLockRef = useRef(false);
    const poseBridgeRef = useRef<PoseWorkerBridge | null>(null);

    // ── LIVE MEDIAPIPE (foot lines ON) ────────────────────────────────────
    // When the foot-line toggle is on, the live skeleton comes from MediaPipe in
    // VIDEO mode instead of the MoveNet worker: ONE model, one coordinate
    // system, body AND feet. MoveNet is not run alongside it — running both
    // would double GPU work for no benefit.
    /** One inference in flight at a time; VIDEO mode is stateful and not re-entrant. */
    const mpLiveBusyRef = useRef(false);
    /** Next allowed detection time — throttles to MP_LIVE_HZ. */
    const mpLiveNextAtRef = useRef(0);
    /** Recent STEADY-STATE inference costs, for the latency guard. */
    const mpLiveSamplesRef = useRef<number[]>([]);
    /** Warmup detections still to discard before the guard starts judging. */
    const mpLiveWarmupLeftRef = useRef(0);
    /** Consecutive over-budget verdict windows (reset by any in-budget window). */
    const mpLiveOverBudgetWindowsRef = useRef(0);
    /** Playing detections still to discard after a seek (cold ROI — see the guard). */
    const mpLivePostSeekSkipRef = useRef(0);
    /**
     * Latched true when this device cannot sustain live MediaPipe → MoveNet again.
     * Cleared by a fresh foot-line opt-in, which is what "re-arms the capability
     * check" means (the page has always claimed that; now it is true).
     */
    const mpLiveDisabledRef = useRef(false);
    /** So the unsupported notice fires once per opt-in, not once per frame. */
    const mpLiveNotifiedRef = useRef(false);
    const pendingFocusRef = useRef<{ x: number; y: number } | null>(null);
    /**
     * The LOCK TARGET for AI Track (lib/aiTrackLock.ts): the click, its video
     * time, and the locked skeleton's box + keypoints. A click stores the point
     * at once; the box/keypoints come from the first live pose that arrives
     * after it and contains the click (lockCapturePendingRef counts down the
     * results we are willing to wait for). Cleared with the click point when a
     * new video loads — never on unlock. Read-only with respect to the display.
     */
    const lockTargetRef = useRef<LockTarget | null>(null);
    const lockCapturePendingRef = useRef(0);
    /** Live skeleton, locked player: the last accepted live pose (lib/liveLockGate.ts). Null until the first one after locking. */
    const liveGateRef = useRef<{ s: LiveGateState | null; seekStamp: number; wasLocked: boolean }>({ s: null, seekStamp: 0, wasLocked: false });
    /** Read-only overlay drawn while a locked AI Track pass runs. */
    const aiTrackFollowRef = useRef<{ box: { x0: number; y0: number; x1: number; y1: number }; label: string } | null>(null);
    const aiAnalyticsOverlayRef = useRef<AiOverlayDraw | null>(null);
    const racketOverlayRef = useRef<AiOverlayDraw | null>(null);
    const aiPickerRef = useRef<((p: { x: number; y: number; time: number }) => void) | null>(null);
    const aiPickCursorRef = useRef<string | null>(null);
    /** Where the video sits in the canvas (the same map the overlay is drawn with), from the last frame. */
    const aiMapRef = useRef<{ dx: number; dy: number; sx: number; sy: number } | null>(null);
    const aiPickDownRef = useRef<{ id: number; x: number; y: number } | null>(null);
    /** The locked track whose "Following locked player" tag is showing, and since when (hidden after 3 s). */
    const lockedTagSeenRef = useRef<{ track: object; since: number } | null>(null);
    /** Fill the pending lock's box/keypoints from a live pose (never writes the display). */
    const noteLivePoseForLock = (kps: Array<{ x: number; y: number; score: number; name: string }> | null) => {
      if (lockCapturePendingRef.current <= 0 || !kps) return;
      const lock = lockTargetRef.current;
      const v = videoRef.current;
      if (!lock || !v || v.videoWidth <= 0) { lockCapturePendingRef.current = 0; return; }
      lockCapturePendingRef.current--;
      const box = poseBox(kps);
      if (!box) return;
      if (lock.point) {
        const px = lock.point.x * v.videoWidth, py = lock.point.y * v.videoHeight;
        const mx = (box.x1 - box.x0) * 0.15, my = (box.y1 - box.y0) * 0.15;
        if (px < box.x0 - mx || px > box.x1 + mx || py < box.y0 - my || py > box.y1 + my) return;
      }
      lockTargetRef.current = { ...lock, box, kps: kps.map((k) => ({ ...k })) };
      lockCapturePendingRef.current = 0;
    };
    // Continuous auto-focus crop target (torso centroid, normalized). Distinct
    // from pendingFocusRef, which is the coach's explicit skeleton-lock click.
    const autoFocusRef = useRef<{ x: number; y: number; ratio: number } | null>(null);
    const renderDirtyRef = useRef(true);
    const renderWaitersRef = useRef<Array<() => void>>([]);
    const lastRenderVideoTimeRef = useRef(-1);
    const lastRenderZoomRef = useRef(1);
    const lastRenderPanRef = useRef({ x: 0, y: 0 });
    // Selection identity at the last render (see selectionChanged in the loop).
    const lastRenderSelectionRef = useRef<Selection>(null);
    const lastRenderContextualRef = useRef<ContextualTarget | null>(null);
    // Frame-accurate "a new video frame was presented" signal. currentTime
    // advances continuously while playing, so it cannot gate to the decoded
    // frame rate; requestVideoFrameCallback fires once per presented frame
    // (playback and seek-while-paused). videoFrameRvfcActiveRef tells the render
    // loop whether RVFC is driving us (so the currentTime delta is only used as
    // a fallback on browsers without RVFC).
    const videoFrameDirtyRef = useRef(false);
    const videoFrameRvfcActiveRef = useRef(false);

    // Real-time ball detection
    const isBallDetectingRef  = useRef(false);
    const ballTrackRef        = useRef<Array<{ timeSeconds: number; x: number; y: number }>>([]);
    const ballDetectRef       = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null);
    const ballColorRef = useRef<{ hMin: number; hMax: number } | null>(null);

    // Legacy AI detection caches (for manual ball shadow tool)
    const cachedBallRef     = useRef<BallPosition[]>([]);
    const ballProcessingRef = useRef(false);

    // Prop mirrors as refs
    const drawingOptsRef      = useRef(drawingOptions);
    const activeToolRef       = useRef(activeTool);
    const skeletonEnabledRef  = useRef(skeletonEnabled);
    const skeletonDrawEnabledRef = useRef(skeletonDrawEnabled);
    const ballTrailEnabledRef = useRef(ballTrailEnabled);
    const ballTrailModeRef    = useRef(ballTrailMode);
    const isRecordingRef      = useRef(isRecording);
    const suppressPipWhileRecordingRef = useRef(suppressWebcamPipWhileRecording);
    const circleSpinningRef   = useRef(circleSpinning);
    const outlineEraserSizeRef = useRef(outlineEraserSize);
    const webcamPipModeRef    = useRef(webcamPipMode);
    const webcamOpacityRef    = useRef(webcamOpacity);
    const stroMotionResultRef = useRef<StroMotionResult | null>(stroMotionResult ?? null);
    const stroMotionDraftRef = useRef<StroMotionDraft | null>(stroMotionDraft ?? null);
    const phoneFirstCompositeRef = useRef<PhoneFirstComposite | null>(null);
    const stroMotionCanvasPreviewRef = useRef(stroMotionCanvasPreview);
    const stroMotionUseExportMasksRef = useRef(stroMotionUseExportMasks);
    const stroMotionBackgroundRef = useRef(stroMotionBackground);
    const stroMotionVideoOrderRef = useRef(stroMotionVideoOrder);
    const stroMotionGhostOpacityRef = useRef<number | undefined>(stroMotionGhostOpacity);
    // Coach-facing ghost-layer timing mode for the exported video (see the
    // export loop). undefined → derive from videoOrder for back-compat.
    const stroMotionLayerModeRef = useRef<'appear' | 'vanish' | 'all' | undefined>(stroMotionLayerMode);
    const stroMotionLayersBehindRef = useRef(stroMotionLayersBehind);
    useEffect(() => { stroMotionLayersBehindRef.current = stroMotionLayersBehind; }, [stroMotionLayersBehind]);
    // The live-player mask of the frame being recorded (export only; null = layers over the live frame).
    const stroMotionBehindMaskRef = useRef<CanvasImageSource | null>(null);
    const stroMotionVisibleStartRef = useRef(0);
    const stroMotionEndPlateRef = useRef<ImageBitmap | null>(stroMotionEndPlate ?? null);
    // Overlay mode: ghost frames drawn over live video (no background plate). Used during video export.
    const stroMotionOverlayModeRef = useRef(false);
    const stroMotionSubjectBoxRef = useRef<StroMotionSubjectBox | null>(stroMotionSubjectBox ?? null);
    const stroMotionFrameStopsRef = useRef(stroMotionFrameStops ?? null);
    const stroMotionVisibleCountRef = useRef(stroMotionVisibleCount);
    const stroMotionShowSkeletonRef = useRef(stroMotionShowSkeleton);
    const skeletonShowAnglesRef   = useRef(skeletonShowAngles);
    const skeletonShowHeadLineRef = useRef(skeletonShowHeadLine);
    const skeletonShowHeadDirectionRef = useRef(skeletonShowHeadDirection);
    const skeletonShowFootLineRef = useRef(skeletonShowFootLine);
    const aiTrackFootLinesRef = useRef(aiTrackFootLines);
    /** DRAW only: foot arrows show for the live flag or AI Track's own flag. The live-engine choice (useMediaPipeLive / useRtmposeLive / the landmarker preload) reads ONLY skeletonShowFootLine. */
    const footLinesDrawOn = () => skeletonShowFootLineRef.current || aiTrackFootLinesRef.current;
    const skeletonClassicColorsRef = useRef(skeletonClassicColors);
    const skeletonPartsRef = useRef(skeletonParts);
    const ballSampleModeRef = useRef(ballSampleMode);
    const transparentWhenNoVideoRef = useRef(transparentWhenNoVideo);
    const renderVideoRef = useRef(renderVideo);
    const nativeVideoUnderlayRef = useRef(nativeVideoUnderlay);
    const youtubePoseRef = useRef(youtubePose);
    const youtubePoseDimsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
    const youtubeSmoothBufRef = useRef<PoseKeypoint[][]>([]);
    const youtubePoseCacheRef = useRef<Map<number, PoseKeypoint[]>>(new Map());

    const suppressTabCaptureMirrorRef = useRef(false);
    const poseSmoothPrevRef = useRef<Array<{ x: number; y: number; score: number; name: string }> | null>(null);
    const poseScheduleRef = useRef<{ kind: 'rvfc' | 'raf'; id: number } | null>(null);
    const watermarkModeRef = useRef(watermarkMode);
    useEffect(() => { watermarkModeRef.current = watermarkMode; }, [watermarkMode]);
    const poseFrameSkipRef = useRef(poseFrameSkip);
    useEffect(() => { poseFrameSkipRef.current = poseFrameSkip; }, [poseFrameSkip]);

    useEffect(() => {
      if (activeTool !== 'objectMultiplier') {
        setObjMultOverlayPx(null);
        objMultOverlayDownRef.current = null;
      }
    }, [activeTool]);

    const webcamCutoutRef = useRef(false);
    const webcamSegmenterRef = useRef<{ dispose: () => void } | null>(null);
    const webcamMaskRef = useRef<HTMLCanvasElement | null>(null);
    const webcamActiveRef = useRef(webcamActive);
    // Set true when a new webcam frame (or a fresh cutout mask) is available so
    // the render loop composites at the webcam's fps instead of display rate.
    const webcamFrameDirtyRef = useRef(false);
    const panModeEnabledRef = useRef(panModeEnabled);
    const handPanActiveRef = useRef(handPanActive);
    /** Pixel rect on the backing canvas; (0,0,0,0) means “use default lower-right” */
    const webcamPipRectRef = useRef({ x: 0, y: 0, w: 0, h: 0 });
    /** Stable identity for registerWebcamPipPresentation (see that prop). */
    const pipPresentationOwnerRef = useRef({});
    type WebcamPipDrag =
      | { kind: 'move'; sx: number; sy: number; orig: { x: number; y: number; w: number; h: number } }
      | {
          kind: 'resize-br' | 'resize-bl' | 'resize-tr' | 'resize-tl';
          sx: number;
          sy: number;
          orig: { x: number; y: number; w: number; h: number };
        };
    const webcamPipDragRef = useRef<WebcamPipDrag | null>(null);
    const webcamPipSelectedRef = useRef(false);
    const webcamPipHoveredRef = useRef(false);
    const webcamPinchRef = useRef<{ dist: number; w: number; cx: number; cy: number } | null>(null);
    // ── Unified input pipeline state ─────────────────────────────────────────
    // Single record of every live pointer (reconstructs multi-touch from
    // concurrent pointer events — touchAction:'none' delivers touch as pointers).
    const activePointersRef = useRef<Map<number, { clientX: number; clientY: number; pointerType: string }>>(new Map());
    // Canvas-zoom pinch consumer; non-null only while a 2-finger zoom owns the gesture.
    const canvasPinchRef = useRef<{ lastDist: number; focalX: number; focalY: number } | null>(null);
    // True while the canvas is zoomed or panned: shows the one-tap reset pill.
    const zoomedUiRef = useRef(false);
    const [zoomedUi, setZoomedUi] = useState(false);
    const applyZoomAtRef = useRef<(nextZoom: number, focalX: number, focalY: number) => void>(() => {});
    applyZoomAtRef.current = (nextZoom, focalX, focalY) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      applyZoomPanAt(
        zoomRef,
        panXRef,
        panYRef,
        videoBoundsRef.current,
        cssW(canvas),
        cssH(canvas),
        nextZoom,
        focalX,
        focalY,
      );
      renderDirtyRef.current = true;
    };
    const webcamPipBottomInsetRef = useRef(webcamPipBottomInsetPx);
    const webcamPipMobileChromeRef = useRef(webcamPipMobileChrome);
    const pipMirrorVideoRef = useRef<HTMLVideoElement>(null);
    const pipUiSyncPendingRef = useRef(false);
    const [pipUiRect, setPipUiRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const lastPipContainerRef = useRef<{ w: number; h: number } | null>(null);

    // Zoom / pan state
    const zoomRef    = useRef(1.0);
    const panXRef    = useRef(0);
    const panYRef    = useRef(0);
    const isPanningRef  = useRef(false);
    const panStartRef   = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
    const spaceHeldRef  = useRef(false);
    /** Letterbox bounds of video in logical canvas space — updated each rAF */
    const videoBoundsRef = useRef({ dx: 0, dy: 0, dw: 1, dh: 1 });

    // StroMotion rubber-band region selection
    const isSelectingStroRegionRef   = useRef(false);
    const stroRegionCallbackRef      = useRef<((r: { x: number; y: number; w: number; h: number } | null) => void) | null>(null);
    const stroRegionStartRef         = useRef<Pt | null>(null);
    const stroRegionCurrentRef       = useRef<Pt | null>(null);

    // Object Multiplier rubber-band region selection
    const isSelectingObjMultRegionRef = useRef(false);
    const objMultRegionStartRef       = useRef<Pt | null>(null);
    const objMultRegionCurrentRef     = useRef<Pt | null>(null);
    const objMultRegionRef            = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
    const objMultiplierRef            = useRef<import('@/lib/objectMultiplier').ObjectMultiplier | null>(null);
    const onObjMultRegionSelectedRef  = useRef(onObjMultiplierRegionSelected);
    /** COCO-SSD suggested racket box (video-normalized); cleared after confirm or manual draw */
    const racketSuggestNormRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
    const racketSuggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [racketHudOpen, setRacketHudOpen] = useState(false);

    const cropRegionRef         = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

    // Manual swing state
    const manualSwingPtsRef     = useRef<Pt[]>([]);
    const manualSwingActiveRef  = useRef(false);
    // Video time of each swing-path click, parallel to swingPtsRef / manualSwingPtsRef.
    const swingTimesRef         = useRef<Array<number | undefined>>([]);
    const manualSwingTimesRef   = useRef<Array<number | undefined>>([]);
    /** The main video's clock for drawings: undefined without a loaded HTML video (YouTube/embed). */
    const drawingVideoTime = (): number | undefined => {
      const v = videoRef.current;
      if (!v || !v.getAttribute('src') || v.readyState < 1) return undefined;
      return Number.isFinite(v.currentTime) ? v.currentTime : undefined;
    };
    /** A finished path's click times, only when every click has one. */
    const clickTimes = (times: Array<number | undefined>, n: number): number[] | undefined =>
      times.length === n && times.every((t) => typeof t === 'number' && Number.isFinite(t)) ? (times as number[]) : undefined;
    const jointChainPtsRef      = useRef<Pt[]>([]);
    const jointChainActiveRef   = useRef(false);
    const jointChainCursorRef   = useRef<Pt | null>(null);
    const lastClickTimeRef      = useRef(0);
    const lastClickPosRef       = useRef<Pt | null>(null);

    useEffect(() => { drawingOptsRef.current      = drawingOptions; },  [drawingOptions]);
    useEffect(() => { activeToolRef.current        = activeTool; },      [activeTool]);
    /**
     * Drop the eraser's red cursor circle whenever the tool changes.
     *
     * The circle is drawn at outlineEraserPosRef under the guard
     * `OUTLINE_ERASER_TOOLS.has(activeTool)` — but that set is nearly every
     * drawing tool, so switching tools almost never falsified it and the circle
     * stayed painted at the last place the eraser touched. Only "Clear all"
     * cleared it, because that zeroes the SIZE ref (the guard's other half).
     *
     * The position is a live-pointer artefact, so the correct lifetime is the
     * gesture, not the session: it is re-set on the next move under an
     * eraser-capable tool, which is exactly when the circle should reappear.
     */
    useEffect(() => {
      if (outlineEraserPosRef.current !== null) {
        outlineEraserPosRef.current = null;
        renderDirtyRef.current = true;
      }
    }, [activeTool]);
    useEffect(() => {
      if (activeTool !== 'angle') {
        setAngleUiPhase(0);
        // The taps of an angle that was not finished go too: the first one used to become the corner of the next angle.
        if (anglePhaseRef.current !== 0) renderDirtyRef.current = true;
        anglePhaseRef.current = 0;
        angleVRef.current = null;
        angleP1Ref.current = null;
        liveAngleRef.current = null;
      }
      // A half-drawn swing path ends with its tool: it used to be joined to the next one.
      if (activeTool !== 'swingPath' && swingDrawingRef.current) {
        if (longPressRef.current) clearTimeout(longPressRef.current);
        swingPtsRef.current = []; swingTimesRef.current = []; swingDrawingRef.current = false; renderDirtyRef.current = true;
      }
      if (activeTool !== 'manualSwing' && manualSwingActiveRef.current) {
        manualSwingPtsRef.current = []; manualSwingTimesRef.current = []; manualSwingActiveRef.current = false; renderDirtyRef.current = true;
      }
    }, [activeTool]);
    useEffect(() => { newTextDraftRef.current = !!newTextDraft; }, [newTextDraft]);
    useEffect(() => {
      if (!newTextDraft) { newTextFocusReadyRef.current = false; return; }
      const input = newTextInputRef.current;
      if (!input) return;
      // THE DRAFT IS CREATED ON POINTER-DOWN, which is the whole problem.
      //
      // Order of events for one click with the Text tool:
      //   pointerdown -> React sets the draft -> textarea mounts and autoFocuses
      //   -> the native MOUSEDOWN then fires, and ITS DEFAULT ACTION moves focus
      //      back to the canvas
      //   -> the textarea blurs -> onBlur committed an empty draft and unmounted
      //      the textarea.
      // So every click appeared to "reposition" the box and typing never landed:
      // by the time the coach typed, the textarea was already gone. The text
      // EDIT textarea never had this bug because it is created on pointer-UP,
      // after that focus default has already run.
      //
      // A rAF callback runs after the mousedown default, so focusing again here
      // takes focus back, and the flag tells onBlur that everything before this
      // point was the steal rather than a real click-away.
      newTextFocusReadyRef.current = false;
      input.focus();
      const id = requestAnimationFrame(() => {
        if (newTextInputRef.current === input) input.focus();
        newTextFocusReadyRef.current = true;
      });
      return () => cancelAnimationFrame(id);
    }, [newTextDraft]);
    useEffect(() => {
      if (activeTool !== 'jointChain' && jointChainActiveRef.current) {
        jointChainPtsRef.current = [];
        jointChainActiveRef.current = false;
        jointChainCursorRef.current = null;
        setJointChainUiActive(false);
        renderDirtyRef.current = true;
      }
    }, [activeTool]);
    useEffect(() => { skeletonEnabledRef.current   = skeletonEnabled; }, [skeletonEnabled]);
    useEffect(() => { skeletonDrawEnabledRef.current = skeletonDrawEnabled; }, [skeletonDrawEnabled]);
    useEffect(() => { ballTrailEnabledRef.current  = ballTrailEnabled; }, [ballTrailEnabled]);
    useEffect(() => { ballTrailModeRef.current     = ballTrailMode; },   [ballTrailMode]);
    useEffect(() => { isRecordingRef.current       = isRecording; },     [isRecording]);
    // Flipping this must repaint: it is what makes the PiP appear/disappear when
    // a monitor-share recording starts or stops.
    useEffect(() => {
      suppressPipWhileRecordingRef.current = suppressWebcamPipWhileRecording;
      renderDirtyRef.current = true;
    }, [suppressWebcamPipWhileRecording]);
    useEffect(() => { circleSpinningRef.current    = circleSpinning; },  [circleSpinning]);
    useEffect(() => { outlineEraserSizeRef.current  = outlineEraserSize; }, [outlineEraserSize]);

    /** Pulse toggle applies to the selected stroke/angle, not only the next mark. */
    useEffect(() => {
      const sel = selectionRef.current;
      if (!sel || (sel.kind !== 'stroke' && sel.kind !== 'angle')) return;
      if (sel.kind === 'stroke') {
        const raw = strokesRef.current[sel.idx];
        if (!raw || raw.tool === 'text') return;
        const next = { ...(raw as StrokeLine), spinning: circleSpinning || undefined } as Stroke;
        strokesRef.current = [
          ...strokesRef.current.slice(0, sel.idx),
          next,
          ...strokesRef.current.slice(sel.idx + 1),
        ];
        selectionRef.current = { ...sel, orig: next };
      } else {
        const angles = [...angleMeasRef.current];
        const m = angles[sel.idx];
        if (!m) return;
        angles[sel.idx] = { ...m, spinning: circleSpinning || undefined };
        angleMeasRef.current = angles;
        selectionRef.current = { ...sel, orig: angles[sel.idx] };
      }
      renderDirtyRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [circleSpinning]);
    useEffect(() => { webcamPipModeRef.current     = webcamPipMode; },   [webcamPipMode]);
    useEffect(() => { webcamOpacityRef.current     = webcamOpacity; },   [webcamOpacity]);
    useEffect(() => { stroMotionResultRef.current = stroMotionResult ?? null; renderDirtyRef.current = true; }, [stroMotionResult]);
    useEffect(() => { stroMotionDraftRef.current = stroMotionDraft ?? null; renderDirtyRef.current = true; }, [stroMotionDraft]);
    useEffect(() => { stroMotionCanvasPreviewRef.current = stroMotionCanvasPreview; renderDirtyRef.current = true; }, [stroMotionCanvasPreview]);
    useEffect(() => { stroMotionUseExportMasksRef.current = stroMotionUseExportMasks; renderDirtyRef.current = true; }, [stroMotionUseExportMasks]);
    useEffect(() => { stroMotionBackgroundRef.current = stroMotionBackground; renderDirtyRef.current = true; }, [stroMotionBackground]);
    useEffect(() => { stroMotionVideoOrderRef.current = stroMotionVideoOrder; renderDirtyRef.current = true; }, [stroMotionVideoOrder]);
    useEffect(() => { stroMotionGhostOpacityRef.current = stroMotionGhostOpacity; renderDirtyRef.current = true; }, [stroMotionGhostOpacity]);
    useEffect(() => { stroMotionLayerModeRef.current = stroMotionLayerMode; renderDirtyRef.current = true; }, [stroMotionLayerMode]);
    useEffect(() => { stroMotionEndPlateRef.current = stroMotionEndPlate ?? null; renderDirtyRef.current = true; }, [stroMotionEndPlate]);
    useEffect(() => { stroMotionSubjectBoxRef.current = stroMotionSubjectBox ?? null; renderDirtyRef.current = true; }, [stroMotionSubjectBox]);
    useEffect(() => { stroMotionFrameStopsRef.current = stroMotionFrameStops ?? null; renderDirtyRef.current = true; }, [stroMotionFrameStops]);
    useEffect(() => { stroMotionVisibleCountRef.current = stroMotionVisibleCount; renderDirtyRef.current = true; }, [stroMotionVisibleCount]);
    useEffect(() => { stroMotionShowSkeletonRef.current = stroMotionShowSkeleton; renderDirtyRef.current = true; }, [stroMotionShowSkeleton]);
    useEffect(() => { skeletonShowAnglesRef.current   = skeletonShowAngles; },   [skeletonShowAngles]);
    // Mark the canvas dirty on every skeleton display toggle — without it the
    // change only became visible on the NEXT video frame (i.e. after pressing
    // play); a paused video never repainted.
    useEffect(() => { skeletonShowHeadLineRef.current  = skeletonShowHeadLine; renderDirtyRef.current = true; },  [skeletonShowHeadLine]);
    useEffect(() => { skeletonShowHeadDirectionRef.current = skeletonShowHeadDirection; renderDirtyRef.current = true; }, [skeletonShowHeadDirection]);
    useEffect(() => { skeletonShowFootLineRef.current  = skeletonShowFootLine; renderDirtyRef.current = true; },  [skeletonShowFootLine]);
    useEffect(() => { aiTrackFootLinesRef.current = aiTrackFootLines; renderDirtyRef.current = true; }, [aiTrackFootLines]);
    const onFootLineLiveUnsupportedRef = useRef(onFootLineLiveUnsupported);
    useEffect(() => { onFootLineLiveUnsupportedRef.current = onFootLineLiveUnsupported; }, [onFootLineLiveUnsupported]);
    /**
     * Toggling foot lines swaps the LIVE pose model, so the stale-sample state
     * from the other model must not survive the switch: the interpolator would
     * otherwise blend a MoveNet pose into a MediaPipe one (or vice-versa) across
     * the boundary, which is exactly the cross-model mixing the AI Track pass
     * refuses to do. Turning the toggle OFF also releases the GPU graph.
     */
    useEffect(() => {
      posePrevSampleRef.current = null;
      poseLatestSampleRef.current = null;
      mpLiveSamplesRef.current = [];
      mpLiveWarmupLeftRef.current = 3; // must match MP_LIVE_WARMUP_SKIP
      mpLiveNextAtRef.current = 0;
      mpLiveBusyRef.current = false;
      mpLiveOverBudgetWindowsRef.current = 0;
      mpLivePostSeekSkipRef.current = 0;
      if (skeletonShowFootLine) {
        // RE-ARM. This effect reset the sample state but left `mpLiveDisabledRef`
        // and `mpLiveNotifiedRef` latched, so once the model had been reverted —
        // including by the not-ready bug above — toggling foot lines off and on
        // could never bring it back; only a page reload could. page.tsx has always
        // documented this toggle as "a fresh opt-in re-arms the capability check",
        // and the notice it clears promises the same. Make it so.
        mpLiveDisabledRef.current = false;
        mpLiveNotifiedRef.current = false;
        // Warm it now so the first playing frame is not the one paying init.
        void import('@/lib/mediapipePose').then((m) => m.preloadLiveLandmarker()).catch(() => {});
      } else {
        void import('@/lib/mediapipePose').then((m) => m.disposeLiveLandmarker()).catch(() => {});
      }
    }, [skeletonShowFootLine]);
    useEffect(() => () => {
      void import('@/lib/mediapipePose').then((m) => m.disposeLiveLandmarker()).catch(() => {});
    }, []);
    useEffect(() => { skeletonClassicColorsRef.current = skeletonClassicColors; renderDirtyRef.current = true; }, [skeletonClassicColors]);
    useEffect(() => { skeletonPartsRef.current = skeletonParts; renderDirtyRef.current = true; }, [skeletonParts]);
    useEffect(() => { ballSampleModeRef.current = ballSampleMode; }, [ballSampleMode]);
    useEffect(() => { transparentWhenNoVideoRef.current = transparentWhenNoVideo; }, [transparentWhenNoVideo]);
    useEffect(() => { renderVideoRef.current = renderVideo; if (renderVideo) renderDirtyRef.current = true; }, [renderVideo]);
    useEffect(() => { nativeVideoUnderlayRef.current = nativeVideoUnderlay; }, [nativeVideoUnderlay]);

    useEffect(() => { youtubePoseRef.current = youtubePose; }, [youtubePose]);
    useEffect(() => { suppressTabCaptureMirrorRef.current = suppressTabCaptureMirror; }, [suppressTabCaptureMirror]);
    useEffect(() => { webcamCutoutRef.current = webcamCutout; }, [webcamCutout]);
    useEffect(() => { webcamActiveRef.current = webcamActive; }, [webcamActive]);
    useEffect(() => { webcamPipBottomInsetRef.current = webcamPipBottomInsetPx; }, [webcamPipBottomInsetPx]);
    useEffect(() => { webcamPipMobileChromeRef.current = webcamPipMobileChrome; }, [webcamPipMobileChrome]);
    useEffect(() => {
      if (activeTool !== 'select') {
        if (webcamPipSelectedRef.current || webcamPipHoveredRef.current) {
          webcamPipSelectedRef.current = false;
          webcamPipHoveredRef.current = false;
          renderDirtyRef.current = true;
        }
      }
    }, [activeTool]);

    /**
     * Drop a selection that is being KEPT on a stroke — which now includes a
     * clicked text label, held after release so its resize handles stay
     * reachable — and a pressed joint-chain node, which its finalize also keeps
     * (it was unreachable before KNOWN_ISSUES 011 was fixed, so it was never
     * listed here). Angle selections clear on release and never reach this.
     *
     * Needed wherever strokesRef is replaced wholesale (undo, redo, Clear all,
     * snapshot import): the selection holds an INDEX, and after the array is
     * swapped that index can name a different mark, or none.
     */
    const dropKeptStrokeSelection = () => {
      const kind = selectionRef.current?.kind;
      if (kind === 'stroke' || kind === 'textResize' || kind === 'jointNode') {
        selectionRef.current = null;
        renderDirtyRef.current = true;
      }
    };
    // Leaving the Select tool deselects. The selection highlight is drawn
    // whenever selectionRef is set, whatever the tool, so a label kept selected
    // would otherwise stay boxed while the coach draws with Pen.
    useEffect(() => {
      if (activeTool !== 'select') dropKeptStrokeSelection();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTool]);
    useEffect(() => {
      if (webcamActive) renderDirtyRef.current = true;
    }, [webcamActive]);
    useEffect(() => {
      const src = webcamVideoRef?.current?.srcObject ?? null;
      const mirror = pipMirrorVideoRef.current;
      if (!mirror || !src) return;
      if (mirror.srcObject !== src) {
        mirror.srcObject = src;
        void mirror.play().catch(() => {});
      }
      // webcamCutout toggles whether the mirror <video> is mounted; re-run so the
      // stream is (re)attached when it remounts after cutout is turned off.
    }, [webcamActive, webcamVideoRef, webcamCutout]);
    useEffect(() => { panModeEnabledRef.current = panModeEnabled; }, [panModeEnabled]);
    useEffect(() => { handPanActiveRef.current = handPanActive; }, [handPanActive]);
    useEffect(() => { onObjMultRegionSelectedRef.current = onObjMultiplierRegionSelected; }, [onObjMultiplierRegionSelected]);

    useEffect(() => {
      if (!skeletonDrawEnabled) {
        latestKeypointsRef.current = null;
        renderDirtyRef.current = true;
      }
    }, [skeletonDrawEnabled]);

    useEffect(() => {
      renderDirtyRef.current = true;
    }, [skeletonClassicColors]);

    /** Racket multiplier: auto-detect tennis racket (COCO-SSD) once per tool activation */
    useEffect(() => {
      if (racketSuggestTimerRef.current) {
        clearTimeout(racketSuggestTimerRef.current);
        racketSuggestTimerRef.current = null;
      }
      racketSuggestNormRef.current = null;
      setRacketHudOpen(false);

      if (activeTool !== 'objectMultiplier') return;
      if (objMultRegionRef.current) return;

      let cancelled = false;
      const v0 = videoRef.current;

      const run = async () => {
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.videoWidth < 32) return;
        if (cancelled || activeToolRef.current !== 'objectMultiplier' || objMultRegionRef.current) return;
        onProcessingStatus?.('Scanning for racket…');
        try {
          const { detectTennisRacketNorm } = await import('@/lib/racketCocoDetect');
          // Anchor the suggestion to the tracked subject's hands (where a racket
          // is held) so a bystander's/opponent's racket isn't picked over the
          // subject's. Wrist keypoints are in video-pixel space → normalize to
          // 0..1. No pose available → no hint → prior first-racket behavior.
          const poseKps = poseLatestSampleRef.current?.kps;
          let subjectHint: { x: number; y: number; w: number; h: number } | null = null;
          if (poseKps && v.videoWidth > 0 && v.videoHeight > 0) {
            const wrists = poseKps.filter((k) => k && k.score >= 0.2 && /wrist/i.test(k.name));
            if (wrists.length > 0) {
              const cx = Math.max(0, Math.min(1, wrists.reduce((s, k) => s + k.x / v.videoWidth, 0) / wrists.length));
              const cy = Math.max(0, Math.min(1, wrists.reduce((s, k) => s + k.y / v.videoHeight, 0) / wrists.length));
              // Only the hint's CENTER is used for nearest-racket selection; the
              // nominal box just carries that centre through the NormRect shape.
              subjectHint = { x: cx - 0.1, y: cy - 0.1, w: 0.2, h: 0.2 };
            }
          }
          const r = await detectTennisRacketNorm(v, subjectHint ? { subjectHint } : undefined);
          if (cancelled || activeToolRef.current !== 'objectMultiplier' || objMultRegionRef.current) return;
          if (r) {
            racketSuggestNormRef.current = r;
            setRacketHudOpen(true);
            renderDirtyRef.current = true;
            racketSuggestTimerRef.current = setTimeout(() => {
              racketSuggestTimerRef.current = null;
              if (
                cancelled ||
                activeToolRef.current !== 'objectMultiplier' ||
                objMultRegionRef.current ||
                !racketSuggestNormRef.current
              ) {
                return;
              }
              const picked = racketSuggestNormRef.current;
              objMultRegionRef.current = { ...picked };
              racketSuggestNormRef.current = null;
              setRacketHudOpen(false);
              onObjMultRegionSelectedRef.current?.();
              renderDirtyRef.current = true;
            }, 2000);
          }
        } catch {
          onProcessingStatus?.('Racket auto-detect unavailable — drag a box on the video.');
        } finally {
          if (!cancelled) onProcessingStatus?.(null);
        }
      };

      const kick = window.setTimeout(() => void run(), 140);
      const onLoaded = () => void run();
      v0?.addEventListener('loadeddata', onLoaded);

      return () => {
        cancelled = true;
        clearTimeout(kick);
        v0?.removeEventListener('loadeddata', onLoaded);
        if (racketSuggestTimerRef.current) {
          clearTimeout(racketSuggestTimerRef.current);
          racketSuggestTimerRef.current = null;
        }
      };
    }, [activeTool, onProcessingStatus, renderVideo, videoRef]);

    useEffect(() => {
      if (!webcamActive) {
        webcamPipRectRef.current = { x: 0, y: 0, w: 0, h: 0 };
        webcamPipDragRef.current = null;
      }
    }, [webcamActive]);

    /** Scale PiP when analysis panel resizes so it stays proportionally placed */
    useEffect(() => {
      const prev = lastPipContainerRef.current;
      const pip = webcamPipRectRef.current;
      if (prev && pip.w > 0 && pip.h > 0 && prev.w > 0 && prev.h > 0) {
        const sx = containerWidth / prev.w;
        const sy = containerHeight / prev.h;
        webcamPipRectRef.current = clampWebcamPip(
          {
            x: pip.x * sx,
            y: pip.y * sy,
            w: pip.w * sx,
            h: pip.h * sy,
          },
          containerWidth,
          containerHeight,
          webcamPipBottomInsetRef.current,
        );
      }
      lastPipContainerRef.current = { w: containerWidth, h: containerHeight };
    }, [containerWidth, containerHeight]);

    const queuePipUiSync = useCallback(() => {
      if (!webcamPipMobileChromeRef.current) return;
      if (pipUiSyncPendingRef.current) return;
      pipUiSyncPendingRef.current = true;
      requestAnimationFrame(() => {
        pipUiSyncPendingRef.current = false;
        const pip = webcamPipRectRef.current;
        if (pip.w > 0 && pip.h > 0) {
          setPipUiRect((prev) =>
            prev && prev.x === pip.x && prev.y === pip.y && prev.w === pip.w && prev.h === pip.h
              ? prev
              : { x: pip.x, y: pip.y, w: pip.w, h: pip.h },
          );
        }
      });
    }, []);

    const applyWebcamPipDragMove = useCallback((pos: Pt) => {
      const pipDrag = webcamPipDragRef.current;
      if (!pipDrag) return;
      const canvas = canvasRef.current;
      // CSS px, NOT canvas.width/height (device px). `pos`, webcamPipRectRef and
      // webcamPipHitTest all live in CSS px; clamping against device px made the
      // bounds dpr× too large on every Retina/phone screen, so a corner drag slid
      // the PiP off the edge instead of resizing against it — and which corner
      // misbehaved depended on which edge the PiP was parked at.
      const cw = canvas ? cssW(canvas) : 0;
      const ch = canvas ? cssH(canvas) : 0;
      const inset = webcamPipBottomInsetRef.current;
      const o = pipDrag.orig;
      let pip: { x: number; y: number; w: number; h: number };
      if (pipDrag.kind === 'move') {
        pip = clampWebcamPip(
          {
            ...o,
            x: o.x + (pos.x - pipDrag.sx),
            y: o.y + (pos.y - pipDrag.sy),
          },
          cw,
          ch,
          inset,
        );
      } else if (pipDrag.kind === 'resize-br') {
        const nw = Math.max(72, pos.x - o.x);
        const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
        pip = clampWebcamPip({ x: o.x, y: o.y, w: nw, h: nh }, cw, ch, inset);
      } else if (pipDrag.kind === 'resize-bl') {
        const nw = Math.max(72, o.x + o.w - pos.x);
        const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
        const nx = o.x + o.w - nw;
        pip = clampWebcamPip({ x: nx, y: o.y, w: nw, h: nh }, cw, ch, inset);
      } else if (pipDrag.kind === 'resize-tr') {
        const nw = Math.max(72, pos.x - o.x);
        const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
        const ny = o.y + o.h - nh;
        pip = clampWebcamPip({ x: o.x, y: ny, w: nw, h: nh }, cw, ch, inset);
      } else {
        const nw = Math.max(72, o.x + o.w - pos.x);
        const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
        const nx = o.x + o.w - nw;
        const ny = o.y + o.h - nh;
        pip = clampWebcamPip({ x: nx, y: ny, w: nw, h: nh }, cw, ch, inset);
      }
      webcamPipRectRef.current = pip;
      renderDirtyRef.current = true;
      queuePipUiSync();
    }, [queuePipUiSync]);

    const beginWebcamPipDragAt = useCallback((pos: Pt, pipHit: 'tl' | 'tr' | 'bl' | 'br' | 'inside') => {
      const canvas = canvasRef.current;
      // CSS px — same reason as applyWebcamPipDragMove above.
      const cw = canvas ? cssW(canvas) : 0;
      const ch = canvas ? cssH(canvas) : 0;
      let pip = webcamPipRectRef.current;
      if (!pip.w || !pip.h) pip = defaultWebcamPipRect(cw, ch, webcamPipBottomInsetRef.current);
      pip = clampWebcamPip(pip, cw, ch, webcamPipBottomInsetRef.current);
      webcamPipRectRef.current = pip;
      if (pipHit === 'inside') {
        webcamPipDragRef.current = { kind: 'move', sx: pos.x, sy: pos.y, orig: { ...pip } };
      } else {
        const rk: WebcamPipDrag['kind'] =
          pipHit === 'tl' ? 'resize-tl' : pipHit === 'tr' ? 'resize-tr' : pipHit === 'bl' ? 'resize-bl' : 'resize-br';
        webcamPipDragRef.current = { kind: rk, sx: pos.x, sy: pos.y, orig: { ...pip } };
      }
      isDraggingRef.current = true;
      renderDirtyRef.current = true;
      queuePipUiSync();
    }, [queuePipUiSync]);

    const applyWebcamPinchScale = useCallback((factor: number) => {
      const pinch = webcamPinchRef.current;
      const canvas = canvasRef.current;
      if (!pinch || !canvas || factor <= 0) return;
      const nw = Math.max(72, Math.round(pinch.w * factor));
      const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
      const nx = pinch.cx - nw / 2;
      const ny = pinch.cy - nh / 2;
      webcamPipRectRef.current = clampWebcamPip(
        { x: nx, y: ny, w: nw, h: nh },
        cssW(canvas),
        cssH(canvas),
        webcamPipBottomInsetRef.current,
      );
      renderDirtyRef.current = true;
      queuePipUiSync();
    }, [queuePipUiSync]);

    const tryStartWebcamPinch = useCallback((t1: Touch, t2: Touch, canvas: HTMLCanvasElement) => {
      if (!webcamActiveRef.current) return false;
      const rect = canvas.getBoundingClientRect();
      const mx = ((t1.clientX + t2.clientX) / 2 - rect.left) * (cssW(canvas) / rect.width);
      const my = ((t1.clientY + t2.clientY) / 2 - rect.top) * (cssH(canvas) / rect.height);
      let pip = webcamPipRectRef.current;
      if (!pip.w || !pip.h) pip = defaultWebcamPipRect(cssW(canvas), cssH(canvas), webcamPipBottomInsetRef.current);
      pip = clampWebcamPip(pip, cssW(canvas), cssH(canvas), webcamPipBottomInsetRef.current);
      webcamPipRectRef.current = pip;
      const inside = mx >= pip.x && mx <= pip.x + pip.w && my >= pip.y && my <= pip.y + pip.h;
      if (!inside) return false;
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      webcamPinchRef.current = { dist, w: pip.w, cx: pip.x + pip.w / 2, cy: pip.y + pip.h / 2 };
      return true;
    }, []);

    // NOTE: The legacy native touch listeners (touchstart/move/end/cancel) that
    // used to live here have been retired as part of the Unified Input Pipeline.
    // The canvas carries `touchAction: 'none'`, so touch is delivered as pointer
    // events and ALL multi-touch (canvas pinch + webcam PiP pinch), precision
    // anchoring, and pan are reconstructed from concurrent pointers inside the
    // single pointer pipeline (onPointerDown/Move/Up/Cancel). Keeping a parallel
    // native path here caused double dispatch (double pinch-zoom, duplicate
    // precision commits), which the pipeline now eliminates.

    // ── History ────────────────────────────────────────────────────────────

    const pushHistory = useCallback(() => {
      const idx = historyIdxRef.current;
      historyRef.current = historyRef.current.slice(0, idx + 1);
      historyRef.current.push({
        strokes: [...strokesRef.current],
        angles: [...angleMeasRef.current],
      });
      if (historyRef.current.length > 50) historyRef.current.shift();
      historyIdxRef.current = historyRef.current.length - 1;
      renderDirtyRef.current = true;
    }, []);

    /**
     * True when the live marks are not the exact objects of the current history
     * entry, i.e. something was edited since it was pushed. Edits always
     * replace the changed mark's object, so identity is enough.
     */
    const liveStateDiffersFromHistoryTop = (): boolean => {
      const top = historyRef.current[historyIdxRef.current];
      if (!top) return true;
      const same = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
      return !same(strokesRef.current, top.strokes) || !same(angleMeasRef.current, top.angles);
    };

    /**
     * Rewrite the CURRENT history entry from live state instead of adding one.
     *
     * Used to coalesce a continuous edit (dragging the thickness/opacity slider
     * on a selected mark) into the single entry its first change already
     * pushed. history[historyIdx] must always equal what is on screen, so an
     * edit that does not push has to update the top entry — otherwise undo
     * would jump back to a stale style before it ever undid the edit.
     */
    const replaceHistoryTop = useCallback(() => {
      historyRef.current[historyIdxRef.current] = {
        strokes: [...strokesRef.current],
        angles: [...angleMeasRef.current],
      };
      renderDirtyRef.current = true;
    }, []);

    // ── Exposed handle ─────────────────────────────────────────────────────

    useImperativeHandle(ref, () => ({
      clearAll: () => {
        dropKeptStrokeSelection();
        contextualTargetRef.current = null;
        contextualDirtyRef.current = false;
        onStyleSelectionChangeRef.current?.(null);
        strokesRef.current = [];
        angleMeasRef.current = [];
        activeStrokeRef.current = null;
        swingPtsRef.current = [];
        swingDrawingRef.current = false;
        manualSwingPtsRef.current = [];
        manualSwingActiveRef.current = false;
        jointChainPtsRef.current = [];
        jointChainActiveRef.current = false;
        jointChainCursorRef.current = null;
        liveAngleRef.current = null;
        renderDirtyRef.current = true;
        anglePhaseRef.current = 0;
        angleVRef.current = null;
        angleP1Ref.current = null;
        // ClearAll should remove *everything* including AI overlays.
        skeletonSuppressedRef.current = true;
        skeletonFramesRef.current = [];
        latestKeypointsRef.current = null;
        poseSmoothPrevRef.current = null;
        youtubePoseCacheRef.current.clear();
        youtubeSmoothBufRef.current = [];
        cachedBallRef.current = [];
        ballProcessingRef.current = false;
        ballTrackRef.current = [];
        isBallDetectingRef.current = false;
        cropRegionRef.current = null;
        overlayAdjustmentsRef.current = {};
        onProcessingStatus?.(null);
        pushHistory();
      },
      resetSkeleton: () => {
        skeletonSuppressedRef.current = false;
        skeletonFramesRef.current = [];
        latestKeypointsRef.current = null;
        poseSmoothPrevRef.current = null;
        renderDirtyRef.current = true;
        onProcessingStatus?.(null);
      },
      getOverlayAdjustments: () => ({ ...overlayAdjustmentsRef.current }),
      setOverlayAdjustments: (adj) => { overlayAdjustmentsRef.current = adj; renderDirtyRef.current = true; },
      resetBallTrail: () => {
        cachedBallRef.current = [];
        ballProcessingRef.current = false;
        ballTrackRef.current = [];
        isBallDetectingRef.current = false;
        onProcessingStatus?.(null);
      },
      getCanvas: () => canvasRef.current,
      getView: () => {
        const c = canvasRef.current;
        if (!c) return null;
        const view = { zoom: zoomRef.current, panX: panXRef.current, panY: panYRef.current, w: cssW(c), h: cssH(c) };
        return { ...view, picture: pictureBox(view, videoRef.current?.videoWidth ?? 0, videoRef.current?.videoHeight ?? 0) };
      },
      getVideoBounds: () => {
        const canvas = canvasRef.current;
        const video = videoRef.current;
        if (!canvas) return null;
        const dpr = dprRef.current || 1;
        // Logical (CSS) px — the space drawings are stored in (clientToLogical).
        const W = canvas.width / dpr;
        const H = canvas.height / dpr;
        const vW = video?.videoWidth ?? 0;
        const vH = video?.videoHeight ?? 0;
        if (W <= 0 || H <= 0 || vW <= 0 || vH <= 0) return null;

        // Recomputed here rather than read from videoBoundsRef ON PURPOSE.
        // That ref is written from five branches of the render loop and two of
        // them fall back to the FULL CONTAINER (dw=W, dh=H) — e.g. the native-
        // underlay branch before videoWidth is known. Lifting a container-sized
        // rect onto a vW×vH frame scales X and Y by DIFFERENT factors, which
        // rotates and shrinks every annotation. Deriving the rect from the
        // video's own aspect makes the scale uniform by construction, so angles
        // and lengths survive the round trip.
        //
        // This is object-fit: contain, matching the <video> element's own
        // letterboxing: uniform scale, centred, bars on ONE axis. When the
        // aspects already match, dx/dy are 0 and this is a no-op.
        const scale = Math.min(W / vW, H / vH);
        const cw = vW * scale;
        const ch = vH * scale;
        const cx = (W - cw) / 2;
        const cy = (H - ch) / 2;

        // Then the zoom/pan transform the render loop applies as:
        //   translate(W/2 + panX, H/2 + panY) · scale(z) · translate(-W/2, -H/2)
        const z = zoomRef.current;
        const px = panXRef.current;
        const py = panYRef.current;
        const x = (cx - W / 2) * z + W / 2 + px;
        const y = (cy - H / 2) * z + H / 2 + py;
        // …and finally to BACKING-STORE px, which drawImage source rects use.
        return { dx: x * dpr, dy: y * dpr, dw: cw * z * dpr, dh: ch * z * dpr };
      },
      getCompositeCanvas: () => canvasRef.current,
      captureStream: (fps = 30) => {
        // ALWAYS a fresh stream. The old cached streamRef was created once and
        // never invalidated — after any canvas.width reallocation (resize, DPR
        // change, workspace open) the stale CanvasCaptureMediaStreamTrack stops
        // delivering frames, so MediaRecorder encoded a single frozen frame
        // ("outputs the picture only"). Callers stop the tracks when done.
        const canvas = canvasRef.current;
        if (!canvas) return null;
        return (canvas as unknown as { captureStream(f: number): MediaStream }).captureStream(fps);
      },
      applyStyleToSelection: (patch) => {
        if (!contextualTargetRef.current) return false;
        applyContextualChangeRef.current?.(patch);
        return true;
      },
      undo: () => {
        // Undo affects DRAWINGS only. It must NOT touch the live skeleton — a
        // previous version suppressed the skeleton and cleared its keypoints
        // here, so undoing a drawing made the skeleton vanish and it could not
        // be re-enabled. The skeleton is a live overlay, not an undo step.
        renderDirtyRef.current = true;
        dropKeptStrokeSelection();
        if (historyIdxRef.current > 0) {
          historyIdxRef.current--;
          const snap = historyRef.current[historyIdxRef.current];
          strokesRef.current = [...snap.strokes];
          angleMeasRef.current = [...snap.angles];
        }
      },
      redo: () => {
        // Same rule as undo above (which was already fixed): the skeleton is a
        // LIVE OVERLAY, not an undo step. Suppressing it here made a redo of a
        // drawing blank the skeleton, and suppression is sticky — nothing on the
        // pose paths ever clears it — so after an AI Track (where live inference
        // is off and the baked track owns the display) the skeleton never came
        // back until the coach toggled Skeleton off and on again.
        dropKeptStrokeSelection();
        if (historyIdxRef.current < historyRef.current.length - 1) {
          historyIdxRef.current++;
          const snap = historyRef.current[historyIdxRef.current];
          strokesRef.current = [...snap.strokes];
          angleMeasRef.current = [...snap.angles];
          renderDirtyRef.current = true;
        }
      },
      getDetectedSwings: () => {
        const frames = skeletonFramesRef.current;
        const video = videoRef.current;
        const vw = video && video.videoWidth > 0 ? video.videoWidth : youtubePoseDimsRef.current.w;
        const vh = video && video.videoHeight > 0 ? video.videoHeight : youtubePoseDimsRef.current.h;
        if (frames.length === 0 || vw <= 0 || vh <= 0) return [];
        return detectSwingSegments(frames, vw, vh);
      },
      drawSwingFromSegment: (segment: SwingSegment, color: string) => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const vW2 = (video && video.videoWidth > 0 ? video.videoWidth : youtubePoseDimsRef.current.w) || cssW(canvas);
        const vH2 = (video && video.videoHeight > 0 ? video.videoHeight : youtubePoseDimsRef.current.h) || cssH(canvas);
        const sc = Math.min(cssW(canvas) / vW2, cssH(canvas) / vH2);
        const dw2 = vW2 * sc;
        const dh2 = vH2 * sc;
        const dx2 = (cssW(canvas) - dw2) / 2;
        const dy2 = (cssH(canvas) - dh2) / 2;

        const points = segment.wristPositions.map((p) => ({
          x: dx2 + p.x * (dw2 / vW2),
          y: dy2 + p.y * (dh2 / vH2),
        }));

        strokesRef.current.push({
          tool: 'swingPath',
          pts: points,
          color,
          lw: 4,
          dashed: false,
          arrowAtEnd: drawingOptsRef.current.arrowAtEnd === true,
          spinning: circleSpinningRef.current || undefined,
        });
        pushHistory();
      },
      addSwingPath: (videoPts, times) => {
        const v = videoRef.current, canvas = canvasRef.current;
        if (!v || !canvas || !v.videoWidth || !v.videoHeight || videoPts.length < 2 || times.length !== videoPts.length) return false;
        const box = letterboxRect(cssW(canvas), cssH(canvas), v.videoWidth, v.videoHeight);
        const k = box.dw / v.videoWidth;
        const opts = drawingOptsRef.current;
        // The same stroke finishManualSwingPath makes.
        strokesRef.current = [
          ...strokesRef.current,
          {
            tool: 'manualSwing',
            pts: videoPts.map((p) => ({ x: box.dx + p.x * k, y: box.dy + p.y * k })),
            color: opts.color,
            lw: opts.lineWidth,
            dashed: opts.dashed ?? false,
            arrowAtEnd: opts.arrowAtEnd === true,
            spinning: circleSpinningRef.current || undefined,
            times: [...times],
          },
        ];
        pushHistory();
        return true;
      },
      addSwingPieces(videoPts, times, breaks) {
        const added = strokesRef.current.length;
        if (!this.addSwingPath(videoPts, times)) return false;
        // Only the new stroke object gets its breaks, before anything else can copy it.
        if (breaks.length) (strokesRef.current[added] as StrokeSwing).breaks = [...breaks];
        return true;
      },
      setRacketOverlay: (draw) => { racketOverlayRef.current = draw; renderDirtyRef.current = true; },
      setRacketTrail: (trail: RacketTrail | null) => {
        racketTrailRef.current = trail;
      },
      getSkeletonFrames: () => (liveTrackRef.current?.size ? liveTrackRef.current.frames() : skeletonFramesRef.current),
      /**
       * Pose for exactly `timeSec`.
       *
       * `frame` is an OPTIONAL bitmap the caller has already captured for this
       * same time. Supplying it makes the skeleton and whatever else that bitmap
       * feeds — the segmenter, in the background-removal path — provably the same
       * frame, instead of two independent seeks that merely ought to agree. It
       * also saves the second seek+decode.
       *
       * OWNERSHIP: a caller-supplied bitmap is NOT closed here; the caller still
       * owns it. Only a bitmap captured inside this function is closed here.
       */
      detectPoseAtTime: async (timeSec: number, frame?: ImageBitmap) => {
        const video = videoRef.current;
        if (!video || video.videoWidth === 0) return null;
        try {
          // PHONE: do NOT start the tfjs/WebGL MoveNet here. Its WebGL backend and model hold ~+400 MB that is never returned, and a real
          // iPhone 14 Pro was killed at the first frame of Auto-detect ("object detection, frame 1/5") by exactly this load. The MediaPipe
          // full landmarker is already loaded for the foot pass, gives the same COCO-17 layout with named feet, and is the more accurate
          // model. A frame it finds nobody on returns null, as before (the batch commits a fallback box). Desktop is unchanged.
          if (isPhoneBudgetActive()) {
            const { detectFullPoseOnBitmap } = await import('@/lib/mediapipePose');
            const bmpPhone = frame ?? await captureVideoFrameAtTime(video, timeSec);
            try {
              const kps = await detectFullPoseOnBitmap(bmpPhone, video.videoWidth, video.videoHeight);
              return kps?.length ? kps.map((k) => ({ x: k.x, y: k.y, score: k.score ?? 0, name: k.name ?? '' })) : null;
            } finally {
              if (!frame) { try { bmpPhone.close?.(); } catch { /* ok */ } }
            }
          }
          const { acquirePoseDetector, markDetectStart, markDetectEnd } = await import('@/lib/sharedPoseDetector');
          const det = await acquirePoseDetector();
          const bmp = frame ?? await captureVideoFrameAtTime(video, timeSec);
          // TEMP-DEBUG-DETECTORRACE — see lib/sharedPoseDetector.ts.
          markDetectStart(`detectPoseAtTime t=${timeSec.toFixed(3)}`);
          let poses;
          try {
            poses = await det.estimatePoses(bmp as unknown as HTMLCanvasElement, { flipHorizontal: false });
          } finally {
            markDetectEnd();
          }
          if (!frame) { try { (bmp as ImageBitmap).close?.(); } catch { /* ok */ } }
          const raw = poses?.[0]?.keypoints as Array<{ x: number; y: number; score?: number; name?: string }> | undefined;
          if (!raw?.length) return null;
          return raw.map((k) => ({ x: k.x, y: k.y, score: k.score ?? 0, name: k.name ?? '' }));
        } catch {
          return null;
        }
      },
      setExactPoseLock: (on: boolean) => {
        exactPoseLockRef.current = on;
        // Releasing hands the skeleton back to the normal sources; holding starts
        // from a clean slate so a stale live pose cannot linger under the lock.
        if (on) {
          latestKeypointsRef.current = null;
          skeletonSuppressedRef.current = true;
        } else if (!skeletonEnabledRef.current || !skeletonDrawEnabledRef.current) {
          // RELEASE MUST CLEAN UP TOO — this was the "skeleton on the last frame"
          // leak.
          //
          // The pass pushes an exact pose per frame via setSkeletonKeypoints,
          // which also clears `skeletonSuppressedRef`. When the pass finishes, the
          // LAST frame's pose is still sitting in `latestKeypointsRef` with
          // suppression off. While the lock was held that was fine: the render
          // gate treats the lock itself as the draw authority (see
          // `lockOwnsSkeleton`) and deliberately bypasses the coach's toggle, so
          // the coach sees the exact pose the mask was built from.
          //
          // The moment the lock drops, that pose has no owner. Nothing switched
          // the coach's skeleton on, so nothing is responsible for switching it
          // off — and the last pushed pose stays live for any later path that
          // authorises a draw, showing a skeleton on the final frame that the
          // coach never enabled.
          //
          // Acquiring already starts from a clean slate; releasing now does the
          // same, so the lock is symmetric and cannot hand its state to anyone.
          // Guarded on the coach's OWN flags: when the skeleton genuinely is on,
          // the pose stays and the normal sources resume untouched.
          latestKeypointsRef.current = null;
          skeletonSuppressedRef.current = true;
        }
        renderDirtyRef.current = true;
      },
      getSkeletonKeypoints: () => latestKeypointsRef.current ? [...latestKeypointsRef.current] : null,
      setSkeletonKeypoints: (kps, provenance) => {
        latestKeypointsRef.current = kps ? [...kps] : null;
        pushedPoseRef.current = latestKeypointsRef.current;
        // Stamp ownership synchronously (caller's mode), so a seek fired right
        // after a restore can't let live/cache overwrite the restored pose.
        poseProvenanceRef.current = provenance ?? poseModeRef.current;
        skeletonSuppressedRef.current = !kps;
        renderDirtyRef.current = true;
      },
      startBakeCapture: (collectFromBridge = true) => {
        bakingRef.current = true;
        bakeBridgeCollectRef.current = collectFromBridge;
        bakeSamplesRef.current = [];
      },
      addBakeSample: (t, kps) => {
        if (!bakingRef.current || !kps.length) return;
        bakeSamplesRef.current.push({ t, kps });
      },
      discardBakeCapture: () => {
        // Abort the in-flight pass WITHOUT touching already-baked sections.
        bakingRef.current = false;
        bakeSamplesRef.current = [];
      },
      finishBakeCapture: (range, opts) => {
        bakingRef.current = false;
        const kept = bakeSamplesRef.current
          .filter((x) => x.t >= range.start - 0.2 && x.t <= range.end + 0.2)
          .sort((a, b) => a.t - b.t);
        bakeSamplesRef.current = [];
        if (kept.length < 2) return 0;
        // Locked-player pass only: one track per stretch the player was in view,
        // so a stretch where they were not stays EMPTY (the lookup would snap
        // across a hole inside one track). Without opts: exactly as before.
        // `joined` (?try=skeleton): our own skeleton is already joined over time; smoothing it again would only blur it.
        if (opts?.splitGapSec !== undefined) {
          const segs = splitAtGaps(kept, opts.splitGapSec).filter((g) => g.length >= 2);
          if (!segs.length) return 0;
          const made = segs.map((g) => ({ samples: opts.joined ? g : refineBakedTrack(g), start: g[0].t, end: g[g.length - 1].t, locked: opts.locked }));
          bakedTracksRef.current = [
            ...bakedTracksRef.current.filter((b) => b.end < range.start - 0.05 || b.start > range.end + 0.05),
            ...made,
          ].sort((a, b) => a.start - b.start);
          renderDirtyRef.current = true;
          return made.reduce((n, b) => n + b.samples.length, 0);
        }
        // Offline post-pass: outlier repair + centered (zero-lag) smoothing —
        // the precision live tracking can mathematically never reach.
        const smoothed = refineBakedTrack(kept);
        // Add as a new tracked section, replacing any overlapping older track.
        bakedTracksRef.current = [
          ...bakedTracksRef.current.filter((b) => b.end < range.start - 0.05 || b.start > range.end + 0.05),
          { samples: smoothed, start: range.start, end: range.end },
        ].sort((a, b) => a.start - b.start);
        renderDirtyRef.current = true;
        return smoothed.length;
      },
      getLockTarget: () => lockTargetRef.current,
      captureLockTarget: (keepPoint) => {
        const v = videoRef.current;
        const kps = latestKeypointsRef.current;
        const box = poseBox(kps);
        const prev = lockTargetRef.current;
        lockCapturePendingRef.current = 0;
        lockTargetRef.current = {
          t: v ? v.currentTime : prev?.t ?? 0,
          point: keepPoint ? prev?.point ?? null : null,
          box,
          kps: box && kps ? kps.map((k) => ({ ...k })) : null,
        };
      },
      setAiTrackFollow: (f) => {
        aiTrackFollowRef.current = f;
        renderDirtyRef.current = true;
      },
      setAiAnalyticsOverlay: (draw) => {
        aiAnalyticsOverlayRef.current = draw;
        renderDirtyRef.current = true;
      },
      setAiAnalyticsPicker: (pick, cursor) => {
        aiPickerRef.current = pick;
        aiPickCursorRef.current = pick ? (cursor ?? 'crosshair') : null;
        aiPickDownRef.current = null;
        if (canvasRef.current) canvasRef.current.style.cursor = aiPickCursorRef.current ?? '';
        renderDirtyRef.current = true;
      },
      dropBakedRange: (start, end) => {
        bakedTracksRef.current = bakedTracksRef.current.filter((b) => b.end < start - 0.05 || b.start > end + 0.05);
        renderDirtyRef.current = true;
      },
      clearBakedTrack: () => {
        bakedTracksRef.current = [];
        bakingRef.current = false;
        bakeSamplesRef.current = [];
        renderDirtyRef.current = true;
      },
      getBakedTrackInfo: () => {
        const tracks = bakedTracksRef.current;
        if (!tracks.length) return null;
        return {
          samples: tracks.reduce((s, b) => s + b.samples.length, 0),
          start: Math.min(...tracks.map((b) => b.start)),
          end: Math.max(...tracks.map((b) => b.end)),
        };
      },
      getBakedPoseAt: (t: number) => lookupBakedPose(t),
      getBakedPoseNear: (t: number, maxGapS: number) => {
        const b = findBakedTrack(t);
        if (!b || !b.samples.length) return null;
        const s = b.samples;
        let lo = 0, hi = s.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid].t < t) lo = mid + 1; else hi = mid; }
        const gap = Math.min(Math.abs(s[lo].t - t), lo > 0 ? Math.abs(s[lo - 1].t - t) : Infinity);
        return gap <= maxGapS ? lookupBakedPose(t) : null;
      },
      /** True when one baked track fully covers [start, end] (small tolerance). */
      isRangeBaked: (start: number, end: number) =>
        bakedTracksRef.current.some((b) => b.start <= start + 0.05 && b.end >= end - 0.05),
      drawExportOverlay: (ctx, mediaTime, outW, outH, opts) => {
        // Capture once (export start): the logical video box the strokes are
        // stored against, plus copies of the stroke/angle lists. Copies of the
        // ARRAYS only — nothing here writes to any ref.
        const frozen: ExportOverlayFrozen = opts.frozen ?? {
          box: { ...videoBoundsRef.current },
          videoW: videoRef.current?.videoWidth ?? 0,
          videoH: videoRef.current?.videoHeight ?? 0,
          drawingCount: strokesRef.current.length + angleMeasRef.current.length + (racketOverlayRef.current ? 1 : 0),
          racket: racketOverlayRef.current,
          strokes: [...strokesRef.current],
          angles: [...angleMeasRef.current],
          column: {
            x: mcPosRef.current.x, y: mcPosRef.current.y, scale: mcScaleRef.current,
            canvasW: canvasRef.current ? cssW(canvasRef.current) : 0, canvasH: canvasRef.current ? cssH(canvasRef.current) : 0,
          },
        };
        // The column in logical canvas px, where the coach put it on screen, kept inside `box`.
        const drawColumn = (c: CanvasRenderingContext2D, box: VideoBox, rows: readonly ColumnRow[], title: string) => {
          const col = frozen.column;
          // Nothing to show (a snapshot with an empty column): no box, not the screen's "Draw to add" hint.
          if (!rows.length || !col || !(col.canvasW > 0) || !(col.canvasH > 0)) return;
          const { w, h } = dataColumnSize(rows.length, col.scale);
          const sx = Math.round(Math.min(col.x * col.canvasW, col.canvasW - w - 4));
          const sy = Math.round(Math.min(col.y * col.canvasH, col.canvasH - h - 4));
          // Inside the picture, and clear of the map and the stats card when the caller draws them.
          const { x, y } = placeColumn({ x: sx, y: sy }, { w, h }, box, opts.dataColumn?.avoid?.(box.dw, box.dh));
          drawDataColumnBox(c, rows, title, x, y, col.scale, false);
        };
        if (ctx && opts.hold) {
          // Snapshot hold: its own strokes in its own box, its frozen pose. Read-only.
          const hold = opts.hold;
          const box = hold.box && hold.box.dw > 0 && hold.box.dh > 0 ? hold.box : frozen.box;
          const htf = overlayTransform(box, outW, outH);
          if (!htf) return frozen;
          ctx.save();
          try {
            ctx.setTransform(htf.sx, 0, 0, htf.sy, htf.tx, htf.ty);
            const tick = Math.round(mediaTime * 60);
            const jointBallR = jointNodeRadius(box.dw, box.dh);
            for (const st of hold.strokes as Stroke[]) drawStroke(ctx, st, tick, jointBallR, mediaTime);
            if (hold.skeleton && hold.skeleton.length && frozen.videoW > 0 && frozen.videoH > 0) {
              ctx.translate(box.dx, box.dy);
              drawSkeletonOverlay(ctx, [...hold.skeleton], frozen.videoW, frozen.videoH, box.dw, box.dh, {
                showAngles: false,
                showHeadLine: skeletonShowHeadLineRef.current,
                showHeadDirection: skeletonShowHeadDirectionRef.current,
                showFootLine: footLinesDrawOn(),
                classicColors: skeletonClassicColorsRef.current,
                parts: skeletonPartsRef.current,
              });
            }
            if (opts.dataColumn && hold.column) {
              ctx.setTransform(htf.sx, 0, 0, htf.sy, htf.tx, htf.ty);
              drawColumn(ctx, box, hold.column, hold.columnTitle ?? opts.dataColumn.title);
            }
          } catch (e) {
            if (process.env.NODE_ENV !== 'production') console.warn('[Canvas] export hold overlay skipped:', e);
          } finally {
            ctx.restore();
          }
          return frozen;
        }
        const tf = overlayTransform(frozen.box, outW, outH);
        if (!ctx || !tf) return frozen;
        const { dx, dy, dw, dh } = frozen.box;
        ctx.save();
        try {
          // Logical canvas px → output px: the on-screen video box becomes the frame.
          ctx.setTransform(tf.sx, 0, 0, tf.sy, tf.tx, tf.ty);
          if (opts.drawings) {
            // Same draw calls as the screen (render loop: completed strokes, then
            // locked angles). The screen's tick advances once per ~60 Hz frame.
            const tick = Math.round(mediaTime * 60);
            const jointBallR = jointNodeRadius(dw, dh);
            for (const st of frozen.strokes as Stroke[]) drawStroke(ctx, st, tick, jointBallR, mediaTime);
            for (const m of frozen.angles as AngleMeas[]) drawAngleMeas(ctx, m);
            // The racket and its speed (?try=racket), in the screen's own size.
            if (frozen.racket && frozen.videoW > 0 && frozen.videoH > 0) {
              ctx.save();
              frozen.racket(ctx, mediaTime, { dx, dy, sx: dw / frozen.videoW, sy: dh / frozen.videoH });
              ctx.restore();
            }
          }
          // Skeleton: the AI-tracked pose for this media time (the screen's
          // track-scope rule), else the pose detected while exporting when the
          // caller passes one (opts.livePose); never mid-bake.
          // Included on request whatever the on-screen Skeleton switch says (the
          // panel decides); the display options still follow the screen. No live
          // pose, no pose worker: lookupBakedPose is a pure read of the stored track.
          if (opts.skeleton && !bakingRef.current && frozen.videoW > 0 && frozen.videoH > 0) {
            const kps = (opts.preferLivePose ? opts.livePose?.(mediaTime) ?? lookupBakedPose(mediaTime) : lookupBakedPose(mediaTime) ?? opts.livePose?.(mediaTime)) ?? null;
            if (kps && kps.length) {
              ctx.translate(dx, dy);
              drawSkeletonOverlay(ctx, kps, frozen.videoW, frozen.videoH, dw, dh, {
                showAngles: false,
                showHeadLine: skeletonShowHeadLineRef.current,
                showHeadDirection: skeletonShowHeadDirectionRef.current,
                showFootLine: footLinesDrawOn(),
                classicColors: skeletonClassicColorsRef.current,
                parts: skeletonPartsRef.current,
              });
            }
          }
          if (opts.dataColumn) {
            // Values of the baked AI Track pose at this time (shared computeJointAngles, unchanged).
            const pose = (opts.preferLivePose ? opts.livePose?.(mediaTime) ?? lookupBakedPose(mediaTime) : lookupBakedPose(mediaTime) ?? opts.livePose?.(mediaTime)) ?? null;
            ctx.setTransform(tf.sx, 0, 0, tf.sy, tf.tx, tf.ty);
            drawColumn(ctx, frozen.box, liveColumnRows(opts.dataColumn.ownRows, pose), opts.dataColumn.title);
          }
        } catch (e) {
          // An overlay error must never stop the export: the video frame is already drawn.
          if (process.env.NODE_ENV !== 'production') console.warn('[Canvas] export overlay skipped:', e);
        } finally {
          ctx.restore();
        }
        return frozen;
      },
      startStroMotionRegionSelect: (cb) => {
        isSelectingStroRegionRef.current = true;
        stroRegionCallbackRef.current = cb;
        stroRegionStartRef.current = null;
        stroRegionCurrentRef.current = null;
      },
      cancelStroMotionRegionSelect: () => {
        if (!isSelectingStroRegionRef.current) return;
        stroRegionCallbackRef.current?.(null);
        isSelectingStroRegionRef.current = false;
        stroRegionCallbackRef.current = null;
        stroRegionStartRef.current = null;
        stroRegionCurrentRef.current = null;
        renderDirtyRef.current = true;
      },
      resetCropZoom: () => {
        zoomRef.current = 1.0;
        panXRef.current = 0;
        panYRef.current = 0;
      },
      getCropRegion: () => cropRegionRef.current,
      clearCropRegion: () => {
        cropRegionRef.current = null;
        zoomRef.current = 1.0;
        panXRef.current = 0;
        panYRef.current = 0;
      },
      zoomIn: () => {
        const canvas = canvasRef.current;
        const next = Math.min(ZOOM_MAX, zoomRef.current + ZOOM_BUTTON_STEP);
        if (!canvas) {
          zoomRef.current = next;
          return;
        }
        applyZoomPanAt(
          zoomRef,
          panXRef,
          panYRef,
          videoBoundsRef.current,
          cssW(canvas),
          cssH(canvas),
          next,
          cssW(canvas) / 2,
          cssH(canvas) / 2,
        );
        renderDirtyRef.current = true;
      },
      zoomOut: () => {
        const canvas = canvasRef.current;
        const next = Math.max(ZOOM_MIN, zoomRef.current - ZOOM_BUTTON_STEP);
        if (!canvas) {
          zoomRef.current = next;
          if (next <= ZOOM_MIN) { panXRef.current = 0; panYRef.current = 0; }
          return;
        }
        applyZoomPanAt(
          zoomRef,
          panXRef,
          panYRef,
          videoBoundsRef.current,
          cssW(canvas),
          cssH(canvas),
          next,
          cssW(canvas) / 2,
          cssH(canvas) / 2,
        );
        renderDirtyRef.current = true;
      },
      resetZoomPan: () => {
        zoomRef.current = ZOOM_MIN;
        panXRef.current = 0;
        panYRef.current = 0;
        renderDirtyRef.current = true;
      },
      getZoom: () => zoomRef.current,
      startObjMultiplierRegionSelect: () => {
        isSelectingObjMultRegionRef.current = true;
        objMultRegionStartRef.current = null;
        objMultRegionCurrentRef.current = null;
      },
      getObjMultiplierRegion: () => objMultRegionRef.current,
      runObjMultiplierCapture: async (frameCount, onProgress) => {
        const video = videoRef.current;
        if (!video || !objMultRegionRef.current) return 0;
        try {
          const { ObjectMultiplier } = await import('@/lib/objectMultiplier');
          if (!objMultiplierRef.current) {
            objMultiplierRef.current = new ObjectMultiplier();
          }
          objMultiplierRef.current.clear();
          await objMultiplierRef.current.autoCaptureSequence(
            video,
            objMultRegionRef.current,
            frameCount,
            0,
            onProgress,
          );
          return objMultiplierRef.current.getFrameCount();
        } catch {
          objMultiplierRef.current?.clear();
          objMultiplierRef.current = null;
          throw new Error('Object multiplier capture failed');
        }
      },
      clearObjMultiplier: () => {
        objMultiplierRef.current?.clear();
        objMultiplierRef.current = null;
        objMultRegionRef.current = null;
        if (racketSuggestTimerRef.current) {
          clearTimeout(racketSuggestTimerRef.current);
          racketSuggestTimerRef.current = null;
        }
        racketSuggestNormRef.current = null;
        setRacketHudOpen(false);
      },
      getObjMultiplierFrameCount: () => objMultiplierRef.current?.getFrameCount() ?? 0,
      waitForRender: () => new Promise<void>((resolve) => {
        renderWaitersRef.current.push(resolve);
        renderDirtyRef.current = true;
      }),
      // Resolve true once the canvas has painted a REAL video frame (see
      // videoPaintTickRef). Recording must not start before this — capturing a
      // pre-video render encoded overlay-only/blank frames.
      waitForVideoPaint: async (maxTries = 45) => {
        const start = videoPaintTickRef.current;
        for (let i = 0; i < maxTries; i++) {
          if (videoPaintTickRef.current > start) return true;
          await new Promise<void>((resolve) => {
            renderWaitersRef.current.push(resolve);
            renderDirtyRef.current = true;
          });
        }
        return videoPaintTickRef.current > start;
      },
      canvasSupportsStroMotionVideoExport: () => {
        const canvas = canvasRef.current;
        return !!canvas && canvasSupportsVideoExport(canvas);
      },
      setStroMotionVisibleCount: (count) => {
        stroMotionVisibleCountRef.current = count;
        renderDirtyRef.current = true;
      },
      setStroMotionCanvasPreview: (on) => {
        stroMotionCanvasPreviewRef.current = on;
        renderDirtyRef.current = true;
      },
      exportStroMotionVideo: async (options?: { speed?: number; finalHoldMs?: number }) => {
        const canvas = canvasRef.current;
        if (!canvas) return { ok: false, reason: 'no-canvas' };
        if (!canvasSupportsVideoExport(canvas)) return { ok: false, reason: 'unsupported' };
        const draft = stroMotionDraftRef.current;
        const video = videoRef.current;
        if (!draft || draft.frames.length === 0 || !video) return { ok: false, reason: 'no-frames' };

        const sampleTimes = draft.sampleTimes;
        const videoOrder = stroMotionVideoOrderRef.current;
        const startTime = Math.min(...sampleTimes);
        const endTime = Math.max(...sampleTimes);
        const fps = 24;
        // speed < 1 slows the traversal (more steps for the same time span).
        const speed = options?.speed && options.speed > 0 ? options.speed : 1;
        const totalSteps = Math.max(1, Math.ceil(((endTime - startTime) * fps) / speed));
        const finalHoldMs = options?.finalHoldMs ?? 2000;
        const intervalMs = Math.round(1000 / fps);

        const vw = draft.videoWidth || video.videoWidth;
        const vh = draft.videoHeight || video.videoHeight;
        if (!vw || !vh) return { ok: false, reason: 'no-video-size' };

        // iOS: MP4 first (the Files app cannot open a WebM); elsewhere WebM first, as before. See pickStroVideoMime.
        const mimeType = pickStroVideoMime((t) => MediaRecorder.isTypeSupported(t), navigator.userAgent);

        // PREFERRED PATH: each step is drawn on an off-screen canvas of the VIDEO's size (1080p at most) and encoded with an exact
        // timestamp, so the file is 1080p and plays at the planned 24 fps. The recorder path below filmed the on-screen canvas (a phone's
        // pane, 660x1332, black bars included) and stamped frames with real time (about 7 fps). It stays as the fallback: no WebCodecs, no
        // encodable codec, or any failure here, and also when the ghost skeletons are on (they are only drawn by the on-screen render).
        const ghostSkeletonsOn = !!(stroMotionShowSkeletonRef.current && stroMotionResultRef.current?.ghostPoses?.length);
        if (!ghostSkeletonsOn) {
          const fixed = await (async () => {
            const size = exportSize(vw, vh);
            const off = document.createElement('canvas');
            off.width = size.w;
            off.height = size.h;
            const octx = off.getContext('2d');
            if (!octx) return null;
            const enc = await createFixedFpsEncoder(off, { fps });
            if (!enc) return null;
            recordStage(`Motion Layer video: preparing (${size.w}x${size.h}, ${fps} fps, ${enc.codec})`);
            let occ: LiveOcclusionBuilder | null = null;
            if (stroMotionLayersBehindRef.current) {
              try {
                const plate = await buildMedianBackgroundPlate(video, startTime, endTime);
                if (plate) occ = createLiveOcclusion(plate);
              } catch { occ = null; }
            }
            try {
              const layerMode = stroMotionLayerModeRef.current ?? (videoOrder === 'reverse' ? 'vanish' : 'appear');
              for (let step = 0; step <= totalSteps; step++) {
                const clampedT = Math.min(startTime + (step / totalSteps) * (endTime - startTime), endTime);
                let liveBitmap: ImageBitmap | null = null;
                try { liveBitmap = await captureVideoFrameAtTime(video, clampedT); } catch { liveBitmap = null; }
                let visibleStart = 0;
                let visibleCount: number;
                if (layerMode === 'all') {
                  visibleCount = sampleTimes.length;
                } else if (layerMode === 'vanish') {
                  visibleStart = sampleTimes.filter((st) => st <= clampedT - 0.001).length;
                  visibleCount = sampleTimes.length;
                } else {
                  visibleCount = sampleTimes.filter((st) => st <= clampedT + 0.001).length;
                }
                octx.setTransform(1, 0, 0, 1, 0, 0);
                octx.clearRect(0, 0, size.w, size.h);
                renderStroMotionDraftComposite(octx, draft, {
                  visibleCount,
                  visibleStart,
                  previewMode: !stroMotionUseExportMasksRef.current,
                  dest: { x: 0, y: 0, w: size.w, h: size.h },
                  background: liveBitmap ? 'end' : 'start',
                  videoOrder: stroMotionVideoOrderRef.current,
                  endPlate: liveBitmap,
                  overlayMode: false,
                  behindMask: liveBitmap && occ ? occ.maskFor(liveBitmap) : null,
                  ...(stroMotionGhostOpacityRef.current !== undefined
                    ? { fadeMode: 'uniform' as const, opacity: stroMotionGhostOpacityRef.current }
                    : {}),
                });
                if (watermarkModeRef.current !== 'off') {
                  drawVideoWatermark(octx, size.w, size.h, { x: 0, y: 0, w: size.w, h: size.h, scale: watermarkModeRef.current === 'small' ? 0.55 : 1 });
                }
                if (liveBitmap) { try { liveBitmap.close(); } catch { /* ok */ } }
                if (step % 20 === 0) recordStage(`Motion Layer video: encoding step ${step}/${totalSteps}`);
                await enc.addFrame();
                await new Promise((resolve) => setTimeout(resolve, 0)); // let the page breathe between steps
              }
              await enc.hold(finalHoldMs / 1000);
              recordStage('Motion Layer video: finishing the file');
              const blob = await enc.finish();
              recordStage(`Motion Layer video: ready (${Math.round(blob.size / 1e6)} MB, ${size.w}x${size.h})`);
              return { ok: true as const, blob, url: URL.createObjectURL(blob) };
            } catch (e) {
              console.warn('[StroMotion] fixed-fps export failed, using the recorder:', e);
              await enc.cancel();
              return null;
            } finally {
              occ?.dispose();
            }
          })();
          if (fixed) return fixed;
        }

        // Off-screen composite canvas (matches video resolution)
        const offCanvas = document.createElement('canvas');
        offCanvas.width = vw;
        offCanvas.height = vh;
        const offCtx = offCanvas.getContext('2d');
        if (!offCtx) return { ok: false, reason: 'no-context' };

        // We record from the MAIN canvas to preserve existing aspect-ratio letterboxing,
        // but we need to draw each composite frame to it. Use the existing render infra.
        const savedPreview = stroMotionCanvasPreviewRef.current;
        const savedOverlay = stroMotionOverlayModeRef.current;
        const savedVisible = stroMotionVisibleCountRef.current;
        const savedEndPlate = stroMotionEndPlateRef.current;
        stroMotionCanvasPreviewRef.current = true;
        stroMotionOverlayModeRef.current = false; // use live bitmap as background plate
        // The recorder films the MAIN canvas, which also paints the live skeleton overlay. Nothing updates it during this render loop, so the
        // preview video carried a skeleton frozen in the middle of the picture (real iPhone, 2026-11-10). Hide it for the recording only.
        const savedSkeletonSuppressed = skeletonSuppressedRef.current;
        skeletonSuppressedRef.current = true;

        const waitRender = () => new Promise<void>((resolve) => {
          renderWaitersRef.current.push(resolve);
          renderDirtyRef.current = true;
        });

        // Frame-STEPPED capture: captureStream(0) never auto-samples — we emit
        // exactly one encoded frame per fully-composited step via requestFrame().
        // captureStream(fps) previously auto-sampled on wall-clock while each
        // step could stall on a slow video seek, so the recorder captured the
        // SAME frame repeatedly → "records just the picture / jumps".
        const stream = (canvas as unknown as { captureStream(f: number): MediaStream }).captureStream(0);
        const frameTrack = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
        const emitFrame = () => { try { frameTrack.requestFrame?.(); } catch { /* noop */ } };
        const recorder = new MediaRecorder(stream, { mimeType });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

        // "Layers behind the player": the clean background of the section, to tell the live player from the rest of each frame.
        recordStage('Motion Layer video: preparing');
        let occlusion: LiveOcclusionBuilder | null = null;
        if (stroMotionLayersBehindRef.current) {
          try {
            const plate = await buildMedianBackgroundPlate(video, startTime, endTime);
            if (plate) occlusion = createLiveOcclusion(plate);
          } catch { occlusion = null; }
        }

        try {
          // The recorder starts only after step 0 is composited (below). Started here, it filmed whatever the canvas still showed (the
          // preview's last picture: a second player at another zoom) as the video's first frame (real iPhone, 2026-11-22).
          let recorderStarted = false;

          for (let step = 0; step <= totalSteps; step++) {
            const t = startTime + (step / totalSteps) * (endTime - startTime);
            const clampedT = Math.min(t, endTime);

            // Capture video frame at this exact time
            let liveBitmap: ImageBitmap | null = null;
            try {
              liveBitmap = await captureVideoFrameAtTime(video, clampedT);
            } catch {
              // fallback: use start background plate
              liveBitmap = null;
            }

            // Use the live frame as the background plate by temporarily swapping endPlate
            // and background mode to 'end', since endPlate overrides backgroundPlate
            if (liveBitmap) {
              stroMotionEndPlateRef.current = liveBitmap;
              stroMotionBackgroundRef.current = 'end';
            } else {
              stroMotionBackgroundRef.current = 'start';
            }

            // Ghost visibility over time. layerMode (coach-facing):
            //   'appear'  build-up — ghosts turn ON as the playhead passes each
            //   'vanish'  fade-behind — all ghosts ON, turn OFF once passed
            //   'all'     every ghost visible the whole video
            // Falls back to videoOrder for backwards-compatible behavior.
            const layerMode = stroMotionLayerModeRef.current
              ?? (videoOrder === 'reverse' ? 'vanish' : 'appear');
            let visibleStart = 0;
            let visibleCount: number;
            if (layerMode === 'all') {
              visibleCount = sampleTimes.length;
            } else if (layerMode === 'vanish') {
              // Show frames at/after the playhead (ghosts ahead), hide passed ones.
              visibleStart = sampleTimes.filter((st) => st <= clampedT - 0.001).length;
              visibleCount = sampleTimes.length;
            } else {
              // appear: show frames up to the playhead.
              visibleCount = sampleTimes.filter((st) => st <= clampedT + 0.001).length;
            }
            stroMotionVisibleCountRef.current = visibleCount;
            stroMotionVisibleStartRef.current = visibleStart;
            stroMotionBehindMaskRef.current = liveBitmap && occlusion ? occlusion.maskFor(liveBitmap) : null;

            if (step % 20 === 0) recordStage(`Motion Layer video: recording step ${step}/${totalSteps}`);
            await waitRender();
            await waitRender();
            if (!recorderStarted) { recorder.start(); recorderStarted = true; }
            // Composite for this step is on the canvas — capture exactly one frame.
            emitFrame();

            if (liveBitmap) {
              try { liveBitmap.close(); } catch { /* ok */ }
            }

            await new Promise((resolve) => setTimeout(resolve, intervalMs));
          }

          // Hold final frame: emit frames for the hold duration so the freeze
          // has real length (with captureStream(0) nothing is captured unless we
          // request it).
          const holdFrames = Math.max(1, Math.round((finalHoldMs / 1000) * fps));
          for (let i = 0; i < holdFrames; i++) {
            emitFrame();
            await new Promise((resolve) => setTimeout(resolve, intervalMs));
          }

          recordStage('Motion Layer video: finishing the recording');
          recorder.stop();
          await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });

          const blob = new Blob(chunks, { type: mimeType });
          recordStage(`Motion Layer video: ready (${Math.round(blob.size / 1e6)} MB)`);
          const url = URL.createObjectURL(blob);
          return { ok: true, blob, url };
        } catch {
          return { ok: false, reason: 'record-failed' };
        } finally {
          stroMotionBehindMaskRef.current = null;
          occlusion?.dispose();
          stroMotionVisibleCountRef.current = savedVisible;
          stroMotionVisibleStartRef.current = 0;
          stroMotionCanvasPreviewRef.current = savedPreview;
          stroMotionOverlayModeRef.current = savedOverlay;
          stroMotionEndPlateRef.current = savedEndPlate;
          skeletonSuppressedRef.current = savedSkeletonSuppressed;
          stroMotionBackgroundRef.current = stroMotionBackground; // restore from prop
          renderDirtyRef.current = true;
        }
      },
      setSkeletonWaitingForClick: (v: boolean) => {
        skeletonWaitingForClickRef.current = v;
      },
      exportStrokes: () => {
        try { return JSON.stringify(strokesRef.current); }
        catch { return '[]'; }
      },
      exportAngles: () => {
        try { return JSON.stringify(angleMeasRef.current); }
        catch { return '[]'; }
      },
      importAngles: (json: string) => {
        try {
          const parsed = JSON.parse(json);
          if (!Array.isArray(parsed)) return;
          angleMeasRef.current = parsed;
          historyRef.current = [{ strokes: [...strokesRef.current], angles: parsed }];
          historyIdxRef.current = 0;
          renderDirtyRef.current = true;
        } catch { /* invalid JSON — ignore */ }
      },
      importStrokes: (json: string) => {
        try {
          const parsed = JSON.parse(json);
          if (Array.isArray(parsed)) {
            dropKeptStrokeSelection();
            strokesRef.current = parsed;
            // Seed the baseline with the angles currently on screen, so the two
            // collections stay in step: restoring strokes must not leave undo
            // able to resurrect angles that belong to a different snapshot.
            historyRef.current = [{ strokes: parsed, angles: [...angleMeasRef.current] }];
            historyIdxRef.current = 0;
            renderDirtyRef.current = true;
          }
        } catch { /* invalid JSON — ignore */ }
      },
      stampAutoMeasurements: (keypoints, videoNativeW, videoNativeH) => {
        const canvas = canvasRef.current;
        if (!canvas || !keypoints.length) return;

        const W = cssW(canvas);
        const H = cssH(canvas);
        // Scale keypoints (video pixels) → canvas pixels via letterbox transform
        const sc = Math.min(W / videoNativeW, H / videoNativeH);
        const dw = videoNativeW * sc;
        const dh = videoNativeH * sc;
        const dx = (W - dw) / 2;
        const dy = (H - dh) / 2;

        const toCanvas = (kp: { x: number; y: number }): { x: number; y: number } => ({
          x: dx + (kp.x / videoNativeW) * dw,
          y: dy + (kp.y / videoNativeH) * dh,
        });

        const SCORE_MIN = 0.25;
        const kp = (idx: number) => {
          const k = keypoints[idx];
          return k && k.score >= SCORE_MIN ? toCanvas(k) : null;
        };

        // MediaPipe indices
        const LS = kp(5);  // left shoulder
        const RS = kp(6);  // right shoulder
        const LE = kp(7);  // left elbow
        const RE = kp(8);  // right elbow
        const LW = kp(9);  // left wrist
        const RW = kp(10); // right wrist
        const LH = kp(11); // left hip
        const RH = kp(12); // right hip
        const LK = kp(13); // left knee
        const RK = kp(14); // right knee
        const LA = kp(15); // left ankle
        const RA = kp(16); // right ankle

        const color = drawingOptsRef.current.color;
        const lw = Math.max(2, drawingOptsRef.current.lineWidth);

        const angleBetween = (a: {x:number;y:number}, vertex: {x:number;y:number}, b: {x:number;y:number}): number => {
          const ax = a.x - vertex.x, ay = a.y - vertex.y;
          const bx = b.x - vertex.x, by = b.y - vertex.y;
          const dot = ax * bx + ay * by;
          const mag = Math.sqrt(ax*ax+ay*ay) * Math.sqrt(bx*bx+by*by);
          if (mag === 0) return 0;
          return Math.round(Math.acos(Math.max(-1, Math.min(1, dot/mag))) * 180 / Math.PI);
        };

        const newStrokes: Stroke[] = [];
        const newAngles: AngleMeas[] = [];

        // Shoulder line
        if (LS && RS) {
          newStrokes.push({ tool: 'line', p1: LS, p2: RS, color, lw, dashed: false });
          const mx = (LS.x + RS.x) / 2, my = Math.min(LS.y, RS.y) - 14;
          newStrokes.push({ tool: 'text', pos: { x: mx, y: my }, text: 'Shoulders', color, fontSize: 13 });
        }

        // Hip line
        if (LH && RH) {
          newStrokes.push({ tool: 'line', p1: LH, p2: RH, color, lw, dashed: false });
          const mx = (LH.x + RH.x) / 2, my = Math.min(LH.y, RH.y) - 14;
          newStrokes.push({ tool: 'text', pos: { x: mx, y: my }, text: 'Hips', color, fontSize: 13 });
        }

        // Shoulder–Hip separation angle (at left shoulder)
        if (LS && RS && LH && RH) {
          // Vector from L-shoulder to R-shoulder, and from L-shoulder to L-hip
          const deg = angleBetween(RS, LS, LH);
          newAngles.push({ v: LS, p1: RS, p2: LH, deg, color, lw });
        }

        // Left elbow angle
        if (LS && LE && LW) {
          const deg = angleBetween(LS, LE, LW);
          newAngles.push({ v: LE, p1: LS, p2: LW, deg, color, lw });
        }

        // Right elbow angle
        if (RS && RE && RW) {
          const deg = angleBetween(RS, RE, RW);
          newAngles.push({ v: RE, p1: RS, p2: RW, deg, color, lw });
        }

        // Left knee angle
        if (LH && LK && LA) {
          const deg = angleBetween(LH, LK, LA);
          newAngles.push({ v: LK, p1: LH, p2: LA, deg, color, lw });
        }

        // Right knee angle
        if (RH && RK && RA) {
          const deg = angleBetween(RH, RK, RA);
          newAngles.push({ v: RK, p1: RH, p2: RA, deg, color, lw });
        }

        // Foot direction labels (ankle → knee vectors as short lines)
        if (LK && LA) {
          newStrokes.push({ tool: 'line', p1: LA, p2: LK, color, lw: Math.max(1, lw - 1), dashed: true });
        }
        if (RK && RA) {
          newStrokes.push({ tool: 'line', p1: RA, p2: RK, color, lw: Math.max(1, lw - 1), dashed: true });
        }

        strokesRef.current = [...strokesRef.current, ...newStrokes];
        angleMeasRef.current = [...angleMeasRef.current, ...newAngles];
        pushHistory();
        renderDirtyRef.current = true;
      },
    }), [onProcessingStatus, pushHistory, videoRef]);

    // ── Capability gate for the live skeleton display ──────────────────────
    // Replaces the former `poseProvenanceRef.current === 'live'` MODE gate.
    // The live worker may own the displayed pose whenever it CAN render —
    // capability, not mode: worker active, video loaded, feature enabled, and
    // not locked off. This holds in every analysis mode (live / snapshot /
    // frame). Mode-ownership of the DATA column is unchanged and still lives in
    // page.tsx; this only governs the rendered skeleton overlay.
    const liveSkeletonActive = () => {
      const v = videoRef.current;
      // The exact-pose lock outranks everything: while it is held the live worker
      // may still RUN, but it owns nothing on screen.
      if (exactPoseLockRef.current) return false;
      return poseModeRef.current === 'live'   // LIVE mode only — SNAPSHOT shows its frozen pose (spec §1)
        && poseLoopActiveRef.current          // skeleton enabled & loop running (false when locked off)
        && !!poseBridgeRef.current            // worker/bridge present
        && !!v && v.videoWidth > 0;           // video loaded
    };

    // ── Skeleton: PoseWorkerBridge lifecycle ───────────────────────────────
    // Creates/disposes the bridge when skeleton is toggled. The bridge handles
    // worker-vs-main-thread fallback internally; the render loop just calls
    // bridge.sendFrame(video) and receives keypoints via callback.

    // Leaving the page: give back the live skeleton's model. Its worker outlives the page, and every visit loaded another one
    // into it (71, 103, 148, 177 MB after four visits, KNOWN_ISSUES 174). release(), not terminateRuntime(): that one cannot start again.
    useEffect(() => {
      const R = rtmLiveRef.current;
      return () => {
        const loading = R.initP;
        R.eng?.dispose(); R.eng = null; R.initP = null;
        if (loading) void loading.then(() => { R.eng?.dispose(); R.eng = null; });
      };
    }, []);

    const parkLiveEnginesRef = useRef(parkLiveEngines);
    parkLiveEnginesRef.current = parkLiveEngines;
    const [liveParkNonce, setLiveParkNonce] = useState(0);

    // ── PHONE MEMORY: no live skeleton engines while Motion Layer is open ──────
    // Motion Layer's own pose work is the exact-pose path (the live loop is already suppressed under its lock), yet the live engines stayed
    // resident: measured on desktop 1320 MB with them vs ~840 MB without (MoveNet worker ~350 MB, RTMPose's ORT worker ~130 MB). On a real
    // iPhone the Object tool's SAM-2 then failed to load with "[wasm] RangeError: Out of memory". Freed memory only comes back by terminating
    // the workers, so: dispose the MoveNet bridge + shared worker, terminate RTMPose's worker. When Motion Layer closes the bridge effect rebuilds
    // MoveNet (RTMPose cannot be re-initialised in the same page: `failed` keeps it off until the next load).
    useEffect(() => {
      if (!parkLiveEngines) return;
      poseLoopActiveRef.current = false;
      latestKeypointsRef.current = null;
      renderDirtyRef.current = true;
      let freed = '';
      if (poseBridgeRef.current) { poseBridgeRef.current.dispose(); poseBridgeRef.current = null; freed += 'MoveNet bridge '; }
      terminateGlobalPoseWorker();
      const R = rtmLiveRef.current;
      const stopRtm = (eng: import('@/lib/rtmpose/engine').RtmposeEngine | null) => {
        if (eng && !eng.terminated) { const n = eng.terminateRuntime(); poseDbg.event(`park: RTMPose runtime stopped (${n} worker${n === 1 ? '' : 's'})`); } // TEMP-DEBUG-POSE
      };
      if (R.eng) { stopRtm(R.eng); R.eng = null; freed += 'RTMPose '; }
      else if (R.initP) void R.initP.then(() => { stopRtm(R.eng); R.eng = null; }); // still loading: stop it the moment it is up
      R.failed = true; // MoveNet owns the skeleton from here on in this page
      poseDbg.event(`park: live engines released for Motion Layer (${freed.trim() || 'none were running'})`); // TEMP-DEBUG-POSE
      return () => { setLiveParkNonce((n) => n + 1); }; // Motion Layer closed: rebuild the skeleton engine
    }, [parkLiveEngines]);

    useEffect(() => {
      if (!skeletonEnabled) {
        poseLoopActiveRef.current = false;
        latestKeypointsRef.current = null;
        renderDirtyRef.current = true;
        return;
      }
      if (parkLiveEnginesRef.current) { poseLoopActiveRef.current = false; return; } // engines are parked until Motion Layer closes
      skeletonSuppressedRef.current = false;
      renderDirtyRef.current = true;
      if (typeof window === 'undefined') return;
      if (youtubePoseRef.current) {
        poseLoopActiveRef.current = false;
        return;
      }

      if (poseBridgeRef.current) {
        // Reusing an existing bridge across a disable→enable cycle: clear any
        // stuck in-flight/pending frame so detection always resumes.
        poseBridgeRef.current.resume();
        poseLoopActiveRef.current = true;
        return;
      }

      poseDbg.probeModelFiles(); // TEMP-DEBUG-POSE: debug panel only, no behaviour change
      const bridge = new PoseWorkerBridge({
        frameSkip: poseFrameSkipRef.current,
        onStatus: (msg: string) => {
          poseDbg.event(`engine: ${msg}`); // TEMP-DEBUG-POSE: timestamped init trail
          onProcessingStatus?.(msg);
          // lib/poseWorkerBridge.ts's own failure message; a waiting tour step shows it.
          if (msg.startsWith('Skeleton load failed')) reportTourState('skeleton', 'failed');
        },
      });
      poseBridgeRef.current = bridge;
      if (liveTrackRef.current) bridge.pictureTime = pictureT;
      poseLoopActiveRef.current = true;

      bridge.onResult((keypoints, meta?: PoseResultMeta) => {
        skeletonPrepSinceRef.current = 0; // a result arrived ⇒ the skeleton is no longer 'preparing'
        // A result for a frame the coach has scrubbed away from is never drawn
        // nor cached: it was requested before the latest seek, or (paused) it
        // belongs to another video time. It used to land on whatever frame was
        // on screen when it arrived, and be cached under that time too, so
        // scrubbing back restored it — a skeleton from a different moment.
        const resV = videoRef.current;
        // Not during an AI Track pass: it pipelines seeks and collects every
        // result against its own frame bookkeeping.
        if (meta && resV && !bakingRef.current && (
          meta.requestedAt < lastSeekAtRef.current ||
          (resV.paused && Math.abs(meta.videoTime - resV.currentTime) > 0.05)
        )) {
          poseDbg.event(`seek: dropped result for t=${meta.videoTime.toFixed(2)} (video t=${resV.currentTime.toFixed(2)})`); // TEMP-DEBUG-POSE
          return;
        }
        // LOOK-AHEAD result: while the main video plays and the hidden video is up, every live
        // result belongs to the TIME-INDEXED buffer (it describes a frame the playhead has not
        // reached yet, or just reached). It never goes through the live display / pose cache below.
        if (keypoints && meta && resV && !resV.paused && !bakingRef.current && aheadVideoRef.current && aheadVideoRef.current.ready && !aheadDecodeOnlyRef.current) {
          aheadBufRef.current.push(meta.videoTime, keypoints as AheadKp[]);
          aheadStatsRef.current.dets++;
          aheadRttRef.current = aheadRttRef.current * 0.8 + 0.2 * Math.max(20, performance.now() - meta.requestedAt);
          renderDirtyRef.current = true;
          return;
        }
        // Precision AI Track capture (MoveNet-fallback path only) — record every
        // detection with its video time, ahead of any display gating. When the
        // frame-stepped MediaPipe pass is collecting (bakeBridgeCollectRef
        // false), bridge results are excluded so model coordinates never mix.
        if (bakingRef.current && bakeBridgeCollectRef.current && keypoints) {
          const bv = videoRef.current;
          if (bv) bakeSamplesRef.current.push({ t: bv.currentTime, kps: keypoints });
        }
        if (skeletonSuppressedRef.current || !skeletonDrawEnabledRef.current) {
          // Capability gate: clear the live pose when the live skeleton is active.
          if (liveSkeletonActive()) latestKeypointsRef.current = null;
          return;
        }
        // LOCKED PLAYER (live path): a pose that is not the player we have been following is not drawn.
        if (keypoints && !bakingRef.current && skeletonLockedRef.current && liveSkeletonActive()) {
          const g = liveGateRef.current;
          if (!g.wasLocked) { g.s = null; g.wasLocked = true; } // (a seek keeps the memory: the gate judges the first body after it by the player's usual size)
          const gv = videoRef.current;
          const step = liveGateStep(g.s, keypoints, meta?.videoTime ?? gv?.currentTime ?? 0);
          g.s = step.state;
          if (!step.accept) { latestKeypointsRef.current = null; renderDirtyRef.current = true; return; }
        } else if (!skeletonLockedRef.current) {
          liveGateRef.current.wasLocked = false;
        }
        if (keypoints) {
          // Cache stays warm regardless of mode (time-indexed history) — EXCEPT
          // under the exact-pose lock. Entries here are stamped with
          // `video.currentTime` at the moment the worker's result ARRIVES, so they
          // are systematically late; recording them during a Motion Layer pass is
          // what repeatedly re-seeded the stale pose that leaked back into the
          // mask. Locked ⇒ nothing fast is written, so there is nothing stale to
          // leak later.
          const v = exactPoseLockRef.current ? null : videoRef.current;
          if (v) {
            const nowT = v.currentTime;
            const lastFrame = skeletonFramesRef.current.at(-1);
            if (!lastFrame || Math.abs(nowT - lastFrame.timeSeconds) > 1 / 60) {
              skeletonFramesRef.current.push({ timeSeconds: nowT, keypoints });
              if (skeletonFramesRef.current.length > MAX_SKELETON_FRAMES) {
                skeletonFramesRef.current = skeletonFramesRef.current.slice(-MAX_SKELETON_FRAMES);
              }
            }
          }
          // Capability gate: the live worker owns the displayed pose whenever
          // it can render — in every analysis mode, not just live.
          if (liveSkeletonActive()) {
            if (meta?.pictureT !== undefined) liveTrackRef.current?.push(meta.pictureT, meta.raw ?? keypoints, meta.requestedAt < lastSeekAtRef.current ? -1 : undefined);
            posePrevSampleRef.current = poseLatestSampleRef.current;
            poseLatestSampleRef.current = { kps: keypoints, ts: performance.now() };
            latestKeypointsRef.current = keypoints;
            noteLivePoseForLock(keypoints);
            livePoseStampRef.current = { kps: keypoints, t: meta?.videoTime ?? (v?.currentTime ?? 0), reqAt: meta?.requestedAt };
            renderDirtyRef.current = true;
            const sr = seekRequestRef.current;
            if (sr && meta && Math.abs(meta.videoTime - sr.t) < 0.05) {
              poseDbg.event(`seek: result after ${Math.round(performance.now() - sr.at)}ms (t=${sr.t.toFixed(2)})`); // TEMP-DEBUG-POSE
              seekRequestRef.current = null;
            }
          }

          // ── Auto-focus crop ────────────────────────────────────────────
          // Keep the worker's 0.6 focus crop centered on the athlete
          // continuously (it previously only activated on a skeleton-lock
          // click). A tighter crop = more model pixels on the player = better
          // limb fidelity and lower latency. Hysteresis: recentre only when
          // the torso centroid drifts > 5% of the frame; drop the crop when
          // confidence collapses so re-acquisition scans the full frame.
          if (v && v.videoWidth > 0 && !bakingRef.current) {
            const core = [5, 6, 11, 12]
              .map((i) => keypoints[i])
              .filter((k) => k && k.score >= 0.3);
            if (core.length >= 3) {
              // The torso is only the ANCHOR (it is what confirms we are looking
              // at a person); the WINDOW is sized from every confident joint, so
              // ankles and wrists stay inside it. See AUTO_FOCUS_* above for why.
              const seen = keypoints.filter((k) => k && k.score >= AUTO_FOCUS_MIN_SCORE);
              const xs = seen.map((k) => k.x / v.videoWidth);
              const ys = seen.map((k) => k.y / v.videoHeight);
              const minX = Math.min(...xs), maxX = Math.max(...xs);
              const minY = Math.min(...ys), maxY = Math.max(...ys);
              const cx = (minX + maxX) / 2;
              const cy = (minY + maxY) / 2;
              // ONE ratio drives both axes in the worker, so cover the larger span.
              const ratio = Math.min(
                1,
                Math.max(
                  AUTO_FOCUS_MIN_RATIO,
                  Math.max(maxX - minX, maxY - minY) * (1 + AUTO_FOCUS_MARGIN),
                ),
              );
              const prev = autoFocusRef.current;
              // Hysteresis on BOTH the centre and the size: re-sending on every
              // frame would re-crop continuously as limbs move.
              if (
                !prev ||
                Math.hypot(cx - prev.x, cy - prev.y) > 0.05 ||
                Math.abs(ratio - prev.ratio) > 0.05
              ) {
                autoFocusRef.current = { x: cx, y: cy, ratio };
                poseBridgeRef.current?.setFocusPoint({ x: cx, y: cy }, ratio);
              }
            } else if (autoFocusRef.current) {
              autoFocusRef.current = null;
              poseBridgeRef.current?.setFocusPoint(pendingFocusRef.current ?? null);
            }
          }
        }
      });

      bridge.onReady(() => {
        onProcessingStatus?.('Skeleton ready — press play');
        reportTourState('skeleton', 'ready');
        renderDirtyRef.current = true; // drop the on-video "Preparing" hint even while paused
        if (pendingFocusRef.current) {
          bridge.setFocusPoint(pendingFocusRef.current);
        }
        // If skeleton was enabled while already paused, the scheduler's one-shot
        // detect ran before the model was ready (no-op). Snap once now.
        const v = videoRef.current;
        if (v?.paused && liveSkeletonActive()) {
          bridge.resetSmoothing();
          bridge.sendFrame(v);
        }
      });

      return () => {
        poseLoopActiveRef.current = false;
      };
    }, [skeletonEnabled, onProcessingStatus, videoRef, liveParkNonce]);

    useEffect(() => {
      return () => {
        poseBridgeRef.current?.dispose();
        poseBridgeRef.current = null;
      };
    }, []);

    // ── Pose detection scheduling — sends frames to bridge ───────────────
    // Uses requestVideoFrameCallback when playing for frame-accurate sync;
    // falls back to rAF. The bridge handles frame skipping + in-flight guard.

    useEffect(() => {
      if (!skeletonEnabled) return;
      if (youtubePoseRef.current) return;
      const video = videoRef.current;
      if (!video) return;

      poseLoopActiveRef.current = true;
      liveTrackRef.current?.clear(); // skeleton off and on = start over (the way out when it followed somebody else)

      const cancelScheduled = () => {
        const v = videoRef.current;
        const s = poseScheduleRef.current;
        if (!s) return;
        if (s.kind === 'rvfc' && v && typeof v.cancelVideoFrameCallback === 'function') {
          try { v.cancelVideoFrameCallback(s.id); } catch { /* noop */ }
        } else {
          cancelAnimationFrame(s.id);
        }
        poseScheduleRef.current = null;
      };

      // ── LIVE MEDIAPIPE ────────────────────────────────────────────────────
      /** Detection rate when MediaPipe drives the live pose. */
      const MP_LIVE_HZ = 15;
      /**
       * Steady-state median above which MediaPipe is not live-viable here.
       *
       * This is MediaPipe FULL's own budget, NOT poseWorker's SWAP_THRESHOLD_MS
       * (55 ms, for MoveNet THUNDER→LIGHTNING). A comment here used to claim they
       * were the same number; they are two different models with two different
       * budgets and must not be "reconciled".
       */
      const MP_LIVE_BUDGET_MS = 70;
      /** Samples per verdict window. The window RESETS after each verdict. */
      const MP_LIVE_GUARD_SAMPLES = 6;
      /**
       * Over-budget windows required before reverting. One window is not evidence:
       * a single slow stretch (a background tab waking, another tab hogging the
       * GPU, a compositor hiccup) must not cost the coach the feature for the rest
       * of the session.
       */
      const MP_LIVE_OVER_BUDGET_WINDOWS = 2;
      /**
       * Detections to THROW AWAY before judging speed. The first detectForVideo
       * on a fresh graph measured 1568 ms on a perfectly capable GPU (shader
       * compilation + first texture uploads); counting it would revert the very
       * devices this feature is for. Warmup is not the steady state.
       */
      const MP_LIVE_WARMUP_SKIP = 3;
      /**
       * Playing detections to discard after a seek. MediaPipe VIDEO mode is
       * stateful — it reuses the previous frame's region of interest and only
       * re-runs the person detector when that fails. A seek invalidates the ROI, so
       * the first detections after one pay for the full detector and are several
       * times the steady-state cost. They are not what "can this device keep up
       * with playback" means.
       */
      const MP_LIVE_POST_SEEK_SKIP = 3;

      /** MediaPipe owns the live pose while foot lines are on and it is coping. */
      const useMediaPipeLive = () =>
        skeletonShowFootLineRef.current
        && !mpLiveDisabledRef.current
        && !bakingRef.current                     // the bake drives its own detection
        && bakedTracksRef.current.length === 0;   // tracks own the display once they exist

      /** Latch MediaPipe off for the session and tell the page why. */
      const revertMediaPipeLive = (reason: 'cpu-delegate' | 'too-slow' | 'init-failed') => {
        if (mpLiveDisabledRef.current) return;
        mpLiveDisabledRef.current = true;
        console.warn(`[Canvas] live MediaPipe reverted to MoveNet (${reason})`);
        void import('@/lib/mediapipePose').then((m) => m.disposeLiveLandmarker()).catch(() => {});
        if (!mpLiveNotifiedRef.current) {
          mpLiveNotifiedRef.current = true;
          onFootLineLiveUnsupportedRef.current?.(reason);
        }
      };

      /**
       * One throttled MediaPipe detection, published exactly where the worker's
       * results go — so the render loop's interpolation, the time-indexed cache
       * and every consumer behave identically whichever model produced the pose.
       */
      const runMediaPipeLive = async (v: HTMLVideoElement) => {
        if (mpLiveBusyRef.current) return;
        const now = performance.now();
        if (now < mpLiveNextAtRef.current) return;
        mpLiveBusyRef.current = true;
        try {
          const mp = await import('@/lib/mediapipePose');
          const shotT = pictureT(v), shotRun = liveTrackRef.current?.runId;
          const res = await mp.detectPoseLive(v);
          if (!res) { revertMediaPipeLive('init-failed'); return; }
          // The video had no decodable frame this instant (mid-seek, buffering, a
          // source swap, a just-unthrottled tab). Skip the tick — this is not a
          // capability failure and must never revert the model.
          if (res.notReady) return;
          if (res.delegate === 'CPU') { revertMediaPipeLive('cpu-delegate'); return; }

          // ── Latency guard ────────────────────────────────────────────────
          // Discard warmup, then judge the MEDIAN of a window of samples so one
          // slow frame cannot latch the revert. Three rules make the verdict mean
          // what it says:
          //
          //  1. PLAYING SAMPLES ONLY. Paused detections are event-driven
          //     (pause/seeked) and each one re-runs the person detector on a cold
          //     ROI, so a coach stepping through phases fed the guard nothing but
          //     worst-case samples — the reported "this device can't keep up" was
          //     measured on work playback never does.
          //  2. POST-SEEK SAMPLES DISCARDED, for the same ROI reason.
          //  3. THE WINDOW ROLLS. It used to be `s.length === GUARD_SAMPLES`, i.e.
          //     one verdict ever, on the first 6 post-warmup detections, whenever
          //     they happened to arrive; afterwards the array grew forever and was
          //     never read again. Now each full window is judged and cleared (as
          //     poseWorker does with inferSamples), and it takes
          //     MP_LIVE_OVER_BUDGET_WINDOWS consecutive over-budget windows to
          //     revert — so a real sustained overload is still caught, repeatedly,
          //     while a transient one is not fatal.
          const sampleThisDetection = !v.paused && mpLivePostSeekSkipRef.current === 0;
          if (!v.paused && mpLivePostSeekSkipRef.current > 0) mpLivePostSeekSkipRef.current -= 1;
          if (sampleThisDetection) {
            mpLiveWarmupLeftRef.current -= 1;
            if (mpLiveWarmupLeftRef.current < 0) {
              const s = mpLiveSamplesRef.current;
              s.push(res.ms);
              if (s.length >= MP_LIVE_GUARD_SAMPLES) {
                const med = [...s].sort((a, b) => a - b)[s.length >> 1];
                mpLiveSamplesRef.current = [];
                const over = med > MP_LIVE_BUDGET_MS;
                mpLiveOverBudgetWindowsRef.current = over ? mpLiveOverBudgetWindowsRef.current + 1 : 0;
                console.log(
                  `[Canvas] live MediaPipe playing median ${med.toFixed(0)}ms (budget ${MP_LIVE_BUDGET_MS}ms)`
                  + `${over ? ` — over-budget window ${mpLiveOverBudgetWindowsRef.current}/${MP_LIVE_OVER_BUDGET_WINDOWS}` : ''}`,
                );
                if (mpLiveOverBudgetWindowsRef.current >= MP_LIVE_OVER_BUDGET_WINDOWS) {
                  revertMediaPipeLive('too-slow');
                  return;
                }
              }
            }
          }

          // Schedule from COMPLETION, so a slow device naturally detects less
          // often instead of queueing work it cannot keep up with.
          mpLiveNextAtRef.current = performance.now() + 1000 / MP_LIVE_HZ;

          const kps = res.kps;
          if (!kps || exactPoseLockRef.current) return;
          if (skeletonSuppressedRef.current || !skeletonDrawEnabledRef.current) {
            if (liveSkeletonActive()) latestKeypointsRef.current = null;
            return;
          }
          // Time-indexed cache — same write the bridge's onResult performs.
          const nowT = v.currentTime;
          const lastFrame = skeletonFramesRef.current.at(-1);
          if (!lastFrame || Math.abs(nowT - lastFrame.timeSeconds) > 1 / 60) {
            skeletonFramesRef.current.push({ timeSeconds: nowT, keypoints: kps });
            if (skeletonFramesRef.current.length > MAX_SKELETON_FRAMES) {
              skeletonFramesRef.current = skeletonFramesRef.current.slice(-MAX_SKELETON_FRAMES);
            }
          }
          if (liveSkeletonActive()) {
            // prev+latest is what the render loop interpolates between, so a
            // 15 Hz detection still displays at full framerate.
            posePrevSampleRef.current = poseLatestSampleRef.current;
            liveTrackRef.current?.push(shotT, kps, shotRun);
            poseLatestSampleRef.current = { kps, ts: performance.now() };
            latestKeypointsRef.current = kps;
            noteLivePoseForLock(kps);
            livePoseStampRef.current = { kps, t: nowT };
            renderDirtyRef.current = true;
          }
        } catch (e) {
          console.warn('[Canvas] live MediaPipe frame failed:', e);
        } finally {
          mpLiveBusyRef.current = false;
        }
      };

      /** RTMPose-t is the DEFAULT live engine (?live=off → MoveNet, ?live=rtmpose-s → larger model): it owns the live pose. Never while foot lines are on (they need MediaPipe's feet), during a bake, or once tracks exist. */
      const useRtmposeLive = () =>
        !!liveEngineSwitch()
        && !rtmLiveRef.current.failed
        && !skeletonShowFootLineRef.current
        && !bakingRef.current
        && bakedTracksRef.current.length === 0;

      /** One RTMPose detection, published exactly where the worker's / MediaPipe's results go (same refs, same smoothing as the MoveNet path). */
      const runRtmposeLive = async (v: HTMLVideoElement) => {
        const R = rtmLiveRef.current;
        if (R.busy) return;
        R.busy = true;
        try {
          if (!R.eng) {
            if (!R.initP) {
              const which = liveEngineSwitch()!;
              R.initP = (async () => {
                try {
                  onProcessingStatus?.('Loading RTMPose…');
                  const { RtmposeEngine } = await import('@/lib/rtmpose/engine');
                  const eng = new RtmposeEngine(which, { proxy: true, likelyPlayer: !!liveTrackRef.current });
                  const info = await eng.init();
                  R.eng = eng;
                  poseDbg.set('mode', `RTMPose ${which.slice(-1)} · ${info.threads} thread${info.threads > 1 ? 's' : ''} · worker`); // TEMP-DEBUG-POSE
                  poseDbg.event(`rtmpose ready in ${Math.round(info.loadMs)} ms`); // TEMP-DEBUG-POSE
                  onProcessingStatus?.('Skeleton ready');
                  return true;
                } catch (e) {
                  R.failed = true;
                  poseDbg.event(`rtmpose failed: ${(e as Error)?.message} → MoveNet`); // TEMP-DEBUG-POSE
                  onProcessingStatus?.('RTMPose failed — using the normal skeleton');
                  return false;
                }
              })();
            }
            await R.initP;
            if (!R.eng) return;
          }
          if (v.readyState < 2 || v.videoWidth < 16) return;
          const capAt = performance.now(), capT = v.currentTime;
          if (Math.abs(capT - R.lastT) > 0.5) { R.eng.reset(); R.smoother?.reset(); } // a seek / a jump: forget the old box and smoothing
          const lt = liveTrackRef.current;
          const hint = lt && !v.paused && Math.abs(capT - R.lastT) > 0.05 ? lt.near(pictureT(v)) : null;
          if (hint) R.eng.seed(hint); // known pictures were skipped: look where the player was seen
          R.lastT = capT;
          let shotT = capT, shotRun = lt?.runId;
          const raw = await R.eng.detect(v, lt ? () => { shotT = pictureT(v); shotRun = lt.runId; } : undefined);
          R.errs = 0;
          const ms = performance.now() - capAt;
          if (lt) { aheadRttRef.current = aheadRttRef.current * 0.8 + 0.2 * Math.max(20, ms); aheadStatsRef.current.dets++; }
          if (!R.smoother) { const { OneEuroKeypointSmoother } = await import('@/lib/keypointSmooth'); R.smoother = new OneEuroKeypointSmoother(); }
          // sampling stats for the debug panel: detections/s and per-detection ms, every ~2 s
          R.ms.push(ms); R.n++;
          if (!R.since) R.since = capAt;
          if (capAt - R.since > 2000) {
            const s2 = [...R.ms].sort((a, b) => a - b);
            poseDbg.event(`rtmpose: ${(R.n / ((capAt - R.since) / 1000)).toFixed(1)} det/s · ${Math.round(s2[s2.length >> 1])} ms p50 · ${Math.round(s2[Math.floor(s2.length * 0.95)] ?? 0)} ms p95`); // TEMP-DEBUG-POSE
            R.ms = []; R.n = 0; R.since = capAt;
          }
          if (!raw || exactPoseLockRef.current) return;
          if (skeletonSuppressedRef.current || !skeletonDrawEnabledRef.current) {
            if (liveSkeletonActive()) latestKeypointsRef.current = null;
            return;
          }
          const kps = R.smoother.apply(raw, performance.now()) as PoseKeypoint[];
          const lastFrame = skeletonFramesRef.current.at(-1);
          if (!lastFrame || Math.abs(capT - lastFrame.timeSeconds) > 1 / 60) {
            skeletonFramesRef.current.push({ timeSeconds: capT, keypoints: kps });
            if (skeletonFramesRef.current.length > MAX_SKELETON_FRAMES) {
              skeletonFramesRef.current = skeletonFramesRef.current.slice(-MAX_SKELETON_FRAMES);
            }
          }
          if (liveSkeletonActive()) {
            posePrevSampleRef.current = poseLatestSampleRef.current;
            lt?.push(shotT, raw, shotRun);
            poseLatestSampleRef.current = { kps, ts: performance.now() };
            latestKeypointsRef.current = kps;
            noteLivePoseForLock(kps);
            livePoseStampRef.current = { kps, t: capT, reqAt: capAt };
            renderDirtyRef.current = true;
          }
        } catch (e) {
          console.warn('[Canvas] RTMPose live frame failed:', e);
          if (++R.errs >= 5) { R.failed = true; poseDbg.event(`rtmpose: 5 failures in a row → MoveNet`); } // TEMP-DEBUG-POSE
        } finally {
          R.busy = false;
        }
      };

      // While PLAYING: drive detection from presented frames (rVFC) / rAF.
      // While PAUSED: do NOT poll. requestVideoFrameCallback never fires while
      // paused (which stalled updates after pause), and re-inferring a static
      // frame is wasted work. Paused frames are detected event-driven below.
      const scheduleNext = () => {
        if (!poseLoopActiveRef.current) return;
        const v = videoRef.current;
        if (!v || v.paused) return;

        if (typeof v.requestVideoFrameCallback !== 'function') {
          const id = requestAnimationFrame(() => { poseScheduleRef.current = null; sendFrame(); });
          poseScheduleRef.current = { kind: 'raf', id };
          return;
        }

        const id = v.requestVideoFrameCallback((_now, meta) => {
          poseScheduleRef.current = null;
          shownMediaRef.current = meta.mediaTime;
          sendFrame();
        });
        poseScheduleRef.current = { kind: 'rvfc', id };
      };

      // ── Look-ahead video lifecycle ─────────────────────────────────────────────
      const stopAhead = () => {
        if (aheadWatchdogRef.current !== null) { clearInterval(aheadWatchdogRef.current); aheadWatchdogRef.current = null; }
        if (aheadVideoRef.current) poseDbg.event('look-ahead video released'); // TEMP-DEBUG-POSE
        aheadVideoRef.current?.destroy();
        aheadVideoRef.current = null;
        aheadBufRef.current.clear();
        aheadGapUntilRef.current = 0;
      };
      /** The hidden video to read frames from, or null ⇒ use the main video exactly as before. */
      const ensureAhead = (v: HTMLVideoElement): HTMLVideoElement | null => {
        if (!aheadEnabledRef.current || aheadBlockedRef.current || v.paused) return null;
        let a = aheadVideoRef.current;
        if (!a) {
          a = new LookAheadVideo();
          aheadVideoRef.current = a;
          a.start(v);
          aheadShownRef.current = null;
          const hv = a.video;
          if (liveTrackRef.current && typeof hv?.requestVideoFrameCallback === 'function') {
            const seen = (_n: number, m: { mediaTime: number }) => { if (aheadVideoRef.current?.video !== hv) return; aheadShownRef.current = m.mediaTime; hv.requestVideoFrameCallback(seen); };
            hv.requestVideoFrameCallback(seen);
          }
          poseDbg.event('look-ahead video started'); // TEMP-DEBUG-POSE
          // SAFETY: if the MAIN video stops advancing while it should play (a second decoder starving it, as seen on an
          // iPhone), release the hidden video at once and never create it again this session.
          const watch = { t: v.currentTime, at: performance.now() };
          aheadWatchdogRef.current = window.setInterval(() => {
            const m = videoRef.current;
            if (!m || m.paused) { watch.at = performance.now(); return; }
            if (m.currentTime !== watch.t) { watch.t = m.currentTime; watch.at = performance.now(); }
            else if (performance.now() - watch.at > 700) {
              poseDbg.event('look-ahead released: main video stalled'); // TEMP-DEBUG-POSE
              aheadBlockedRef.current = true;
              stopAhead();
            }
          }, 250);
        }
        if (liveTrackRef.current && drawPaceRef.current.heavy) {
          poseDbg.event('look-ahead released: the main video loses pictures'); // TEMP-DEBUG-POSE
          aheadBlockedRef.current = true;
          stopAhead();
          return null;
        }
        if (a.failed) {
          poseDbg.event(`look-ahead failed (${a.failReason}) → previous live path`); // TEMP-DEBUG-POSE
          return null;
        }
        const leadOv = aheadLeadOverrideRef.current;
        // ?try=live joins two results: the later one must be there too, one more round trip.
        const lead = leadOv ?? leadSeconds(aheadRttRef.current * (liveTrackRef.current ? 2 : 1), v.playbackRate || 1, 40, liveTrackRef.current ? 1.2 : undefined);
        if (!aheadGapUntilRef.current) { aheadGapUntilRef.current = v.currentTime + lead; const q0 = v.getVideoPlaybackQuality?.(); aheadStatsRef.current = { at: performance.now(), dets: 0, draws: 0, hits: 0, dropped: q0?.droppedVideoFrames ?? 0, total: q0?.totalVideoFrames ?? 0, startedAt: performance.now(), totDraws: 0, totHits: 0 }; }
        a.sync(v, lead, liveTrackRef.current ? 1 : undefined);
        // TEMP-DEBUG-POSE: one state line every ~2 s so a phone screenshot shows what the hidden video is really doing
        const nowMs = performance.now();
        if (a.video && nowMs - aheadLogAtRef.current > 2000) {
          aheadLogAtRef.current = nowMs;
          // PROBE metrics for the last window: detections/s, buffer depth ahead of the playhead, how many draws found a result
          // (coverage), the MAIN video's dropped frames, so a phone screenshot answers "can it keep up, does it hurt the main video".
          const st = aheadStatsRef.current;
          const secs = Math.max(0.5, (nowMs - st.at) / 1000);
          const q = v.getVideoPlaybackQuality?.();
          const dDrop = q ? q.droppedVideoFrames - st.dropped : 0;
          const dTot = q ? q.totalVideoFrames - st.total : 0;
          const lastT = aheadBufRef.current.lastTime;
          const depthMs = lastT === null ? 0 : Math.round((lastT - v.currentTime) * 1000);
          const cov = st.draws ? Math.round((100 * st.hits) / st.draws) : null;
          poseDbg.event(`look-ahead: Δ${Math.round((a.video.currentTime - v.currentTime) * 1000)}ms (want ${Math.round(lead * 1000)}) · ready ${a.ready ? 'y' : 'n'} · paused ${a.video.paused ? 'y' : 'n'} · rate ${a.video.playbackRate.toFixed(2)} · rs ${a.video.readyState} ns ${a.video.networkState}${a.video.error ? ` err ${a.video.error.code}` : ''} · ${a.video.videoWidth}x${a.video.videoHeight} vs ${v.videoWidth}x${v.videoHeight} · buf ${aheadBufRef.current.size} · rtt ${Math.round(aheadRttRef.current)}ms`);
          poseDbg.event(`la-stats: ${(st.dets / secs).toFixed(1)} det/s · depth ${depthMs >= 0 ? '+' : ''}${depthMs}ms · covered ${cov === null ? '–' : cov + '%'} · main dropped ${dDrop}/${dTot}${aheadDecodeOnlyRef.current ? ' · DECODE-ONLY' : ''}`);
          // Graceful degradation: past the warm-up gap, if the buffer does not cover the playhead most of the time, release the
          // hidden video and use the live path (never freeze, never show an increasingly outdated pose).
          st.totDraws += st.draws; st.totHits += st.hits;
          const tailFrom = Number.isFinite(v.duration) ? v.duration - lead - 0.05 : Infinity;
          if (!aheadDecodeOnlyRef.current && v.currentTime > aheadGapUntilRef.current + 1 && v.currentTime < tailFrom && coverageDegraded(st.hits, st.draws, 30)) {
            poseDbg.event(`look-ahead released: not keeping up (covered ${cov}%) → live path until the next play`); // TEMP-DEBUG-POSE
            aheadBlockedRef.current = true;
            aheadSoftBlockRef.current = true;
            stopAhead();
            return null;
          }
          aheadStatsRef.current = { ...st, at: nowMs, dets: 0, draws: 0, hits: 0, dropped: q?.droppedVideoFrames ?? 0, total: q?.totalVideoFrames ?? 0 };
        }
        if (!a.ready) return null;
        if (aheadDecodeOnlyRef.current) return null; // decode-only probe: hidden video plays, detection stays on the main video
        aheadBufRef.current.prune(v.currentTime);
        // Warm-up gap (deep lead): until the playhead reaches the first hidden frame, alternate main / hidden detections.
        if (!sampleHiddenNow(aheadTickRef.current++, v.currentTime, aheadGapUntilRef.current, Number.isFinite(v.duration) ? v.duration - lead - 0.05 : Infinity)) return null;
        return a.video;
      };

      const sendFrame = () => {
        if (!poseLoopActiveRef.current) return;
        // ── NO LIVE INFERENCE UNDER THE EXACT-POSE LOCK ────────────────────
        // The lock used to suppress only the live pose's DISPLAY and its cache
        // write, letting the loop keep running "harmlessly". It is not harmless:
        // `detectPoseAtTime` and the bridge's main-thread fallback share ONE
        // MoveNet instance (lib/sharedPoseDetector.ts is a module singleton, and
        // poseWorkerBridge acquires that same instance for its fallback), and a
        // TFJS detector is not re-entrant. Two overlapping estimatePoses calls
        // interleave and hand back crossed results — so the "exact" pose for a
        // Motion Layer frame could come back carrying the live frame's answer.
        // That is the wrong-leg frame, and because the same keypoints build the
        // mask-limit zone, it is also the over-removal.
        // Suppressing the SOURCE (not just the display) is what makes the lock's
        // guarantee real: while it is held, the only detection running is the
        // per-frame exact one the pass explicitly awaits.
        if (exactPoseLockRef.current) { scheduleNext(); return; }
        const bridge = poseBridgeRef.current;
        const v = videoRef.current;
        // ?try=live: a picture seen before needs no detection; the time goes to the pictures not known yet.
        const lt = liveTrackRef.current;
        let src = v;
        if (lt && v && !v.paused && !bakingRef.current) {
          const t = pictureT(v);
          // The second video only while the pictures to come are not known yet.
          if (aheadEnabledRef.current && useRtmposeLive()) {
            if (lt.covers(t, t + 1.2)) { if (aheadVideoRef.current) stopAhead(); } else src = ensureAhead(v) ?? v;
          }
          if (lt.knows(src === v ? t : pictureT(src!))) { scheduleNext(); return; }
        }
        // EXPERIMENT: RTMPose owns the live pose (only with ?live=rtmpose-t|s).
        if (v && useRtmposeLive()) {
          void runRtmposeLive(src ?? v);
          scheduleNext();
          return;
        }
        // FOOT LINES ON ⇒ MediaPipe owns the live pose; MoveNet does not run.
        if (v && useMediaPipeLive()) {
          void runMediaPipeLive(v);
          scheduleNext();
          return;
        }
        if (bridge && v) {
          // Once any AI Track exists, the tracks own the skeleton display
          // entirely (it hides outside tracked sections) — live inference is
          // pointless then. The bake pass itself (bakingRef) always sends.
          if (bakingRef.current || bakedTracksRef.current.length === 0) {
            bridge.frameSkip = poseFrameSkipRef.current;
            // Playing: detect on the look-ahead video (a frame one round trip in the future) when it is up.
            bridge.sendFrame((!bakingRef.current ? ensureAhead(v) : null) ?? v);
          }
        }
        scheduleNext();
      };

      // One immediate, exact detection of the current static frame. Resets
      // smoothing so the pose snaps to this frame instead of EMA-converging.
      const detectStaticFrame = () => {
        if (!poseLoopActiveRef.current) return;
        // Same reasoning as sendFrame: the pass seeks frame to frame, and every
        // seek would otherwise fire a live detection into the shared detector
        // while the exact one for that frame is still in flight.
        if (exactPoseLockRef.current) return;
        const v = videoRef.current;
        if (!v || !v.paused) return;
        // Same source rule as sendFrame: whichever model owns the live pose
        // must also own the paused frame, or pausing would swap the skeleton.
        if (useRtmposeLive()) {
          rtmLiveRef.current.smoother?.reset(); // snap to this frame instead of easing from the last one
          void runRtmposeLive(v);
          return;
        }
        if (useMediaPipeLive()) {
          mpLiveNextAtRef.current = 0; // a static frame is worth detecting now
          void runMediaPipeLive(v);
          return;
        }
        const bridge = poseBridgeRef.current;
        if (!bridge) return;
        bridge.frameSkip = poseFrameSkipRef.current;
        bridge.resetSmoothing();
        bridge.sendFrame(v);
      };

      const onPause = () => { stopAhead(); detectStaticFrame(); };

      // ONE pose for the frame the coach stopped on. A touch drag on the timeline
      // seeks on every move; detecting on each `seeked` spent the single
      // in-flight slot on frames already left behind, and nothing guaranteed the
      // last one was ever detected (a request made while the frame is not yet
      // decodable is skipped by the bridge, with no retry). So: wait until the
      // seeks stop, check the frame is decodable, retry once if it is not.
      let seekSettleTimer: ReturnType<typeof setTimeout> | null = null;
      // Whether the frame the last seek landed on has been PAINTED. A capture
      // taken right after 'seeked' can still carry the previous frame's pixels
      // until the new one is presented; the AI Track pass waits for one
      // requestVideoFrameCallback for exactly this reason (runPrecisionPass).
      let seekFramePainted = true;
      let seekGeneration = 0;
      const requestSettledFrame = (attempt: number) => {
        seekSettleTimer = null;
        const v = videoRef.current;
        if (!v || !v.paused || !poseLoopActiveRef.current) return;
        const notReady = v.seeking || v.readyState < 2 || !seekFramePainted;
        if (notReady && attempt === 0) {
          poseDbg.event(`seek: frame not ready (rs=${v.readyState}${seekFramePainted ? '' : ', not painted'}), retrying`); // TEMP-DEBUG-POSE
          seekSettleTimer = setTimeout(() => requestSettledFrame(1), SEEK_RETRY_MS);
          return;
        }
        seekRequestRef.current = { t: v.currentTime, at: performance.now() };
        poseDbg.event(`seek: requested pose for t=${v.currentTime.toFixed(2)}`); // TEMP-DEBUG-POSE
        detectStaticFrame();
      };
      const onSeeking = () => { lastSeekAtRef.current = performance.now(); liveTrackRef.current?.jump(); };
      const onSeeked = () => {
        livePoseClockRef.current = performance.now();
        // A seek invalidates MediaPipe VIDEO mode's region of interest, so the next
        // few PLAYING detections pay for the full person detector. Exclude them
        // from the latency verdict (see MP_LIVE_POST_SEEK_SKIP) — they are not the
        // steady state the budget is about.
        mpLivePostSeekSkipRef.current = MP_LIVE_POST_SEEK_SKIP;
        if (videoRef.current?.paused) {
          // The AI Track pass (MoveNet fallback) frame-steps by seeking and
          // collects the detection each 'seeked' fires, waiting only ~90 ms per
          // frame (app/analysis/page.tsx runPrecisionPass). It keeps the
          // immediate request; only a coach's scrub is debounced.
          if (bakingRef.current) { detectStaticFrame(); return; }
          const sv = videoRef.current;
          if (sv && typeof sv.requestVideoFrameCallback === 'function') {
            seekFramePainted = false;
            const gen = ++seekGeneration;
            // Only the latest seek's frame counts: a callback left over from an
            // earlier seek in the same drag paints a frame the coach has left.
            sv.requestVideoFrameCallback(() => { if (gen === seekGeneration) seekFramePainted = true; });
          }
          if (seekSettleTimer) clearTimeout(seekSettleTimer);
          seekSettleTimer = setTimeout(() => requestSettledFrame(0), SEEK_SETTLE_MS);
        }
      };
      // Resume-from-pause: snap the filter to the live frame instead of letting
      // a stale velocity estimate produce a jitter/lag burst on the first frames.
      const onPlay = () => { if (aheadSoftBlockRef.current) { aheadSoftBlockRef.current = false; aheadBlockedRef.current = false; } livePoseClockRef.current = performance.now(); poseBridgeRef.current?.resetSmoothing(); drawPaceRef.current.restart(); stopAhead(); cancelScheduled(); scheduleNext(); };
      // Returning from another app/tab: rVFC/rAF were throttled or dropped
      // while hidden — restart the loop (playing) or re-snap the static frame
      // (paused) so the skeleton never "disappears" after switching apps.
      const onVisibility = () => {
        if (document.visibilityState !== 'visible') return;
        livePoseClockRef.current = performance.now();
        const v = videoRef.current;
        if (!v) return;
        if (v.paused) detectStaticFrame();
        else { cancelScheduled(); scheduleNext(); }
      };

      video.addEventListener('pause', onPause);
      video.addEventListener('seeking', onSeeking);
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('play', onPlay);
      document.addEventListener('visibilitychange', onVisibility);

      // Bootstrap: start the play loop if playing, else snap once if paused.
      if (video.paused) detectStaticFrame(); else scheduleNext();

      return () => {
        poseLoopActiveRef.current = false;
        stopAhead();
        cancelScheduled();
        if (seekSettleTimer) clearTimeout(seekSettleTimer);
        video.removeEventListener('pause', onPause);
        video.removeEventListener('seeking', onSeeking);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('play', onPlay);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }, [skeletonEnabled, videoRef]);

    /** Restore cached pose when scrubbing / frame-stepping so overlay stays visible while paused. */
    useEffect(() => {
      if (!skeletonEnabled) return;
      const video = videoRef.current;
      if (!video) return;

      const syncFromCache = () => {
        const frames = skeletonFramesRef.current;
        if (frames.length === 0) return;
        const t = video.currentTime;
        let best = frames[0];
        let bestDist = Math.abs(best.timeSeconds - t);
        for (const frame of frames) {
          const dist = Math.abs(frame.timeSeconds - t);
          if (dist < bestDist) {
            best = frame;
            bestDist = dist;
          }
        }
        // Cache (skeletonFramesRef) stays warm for scrub, but only writes the
        // DISPLAY pose while the live skeleton is active (capability gate). When
        // the live worker is off, a restored snapshot/frame pose is left intact.
        if (bestDist <= 0.12 && liveSkeletonActive()) {
          latestKeypointsRef.current = best.keypoints;
          livePoseStampRef.current = { kps: best.keypoints, t: best.timeSeconds };
          renderDirtyRef.current = true;
        }
      };

      const onSeeked = () => {
        syncFromCache();
        renderDirtyRef.current = true;
      };

      video.addEventListener('seeked', onSeeked);
      video.addEventListener('timeupdate', syncFromCache);
      syncFromCache();
      return () => {
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('timeupdate', syncFromCache);
      };
    }, [skeletonEnabled, videoRef]);

    /** Reset temporal smoothing when the HTML video source changes */
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      const onReload = () => {
        poseSmoothPrevRef.current = null;
        poseBridgeRef.current?.resetSmoothing();
        liveTrackRef.current?.clear(); // another video
      };
      v.addEventListener('loadeddata', onReload);
      return () => v.removeEventListener('loadeddata', onReload);
    }, [videoRef]);

    // ── Webcam selfie mask for cutout PiP (MediaPipe CDN) ──
    useEffect(() => {
      if (!webcamCutout || !webcamActive) {
        webcamSegmenterRef.current?.dispose();
        webcamSegmenterRef.current = null;
        webcamMaskRef.current = null;
        return;
      }

      let cancelled = false;
      let retryTimer: number | undefined;
      let loadedDataHandler: (() => void) | null = null;
      const segmenter = new WebcamSegmenter();
      segmenter.setOnMask(() => { webcamFrameDirtyRef.current = true; renderDirtyRef.current = true; });

      const startOnVideo = (wc: HTMLVideoElement) => {
        if (cancelled) return;
        if (wc.readyState >= 2) {
          segmenter.start(wc);
          return;
        }
        loadedDataHandler = () => {
          wc.removeEventListener('loadeddata', loadedDataHandler!);
          loadedDataHandler = null;
          if (!cancelled) segmenter.start(wc);
        };
        wc.addEventListener('loadeddata', loadedDataHandler);
      };

      const waitForWebcamVideo = (onReady: (wc: HTMLVideoElement) => void, attempt = 0) => {
        if (cancelled) return;
        const wc = webcamVideoRef?.current;
        if (wc) {
          onReady(wc);
          return;
        }
        if (attempt >= WEBCAM_VIDEO_REF_RETRY_MAX) return;
        retryTimer = window.setTimeout(
          () => waitForWebcamVideo(onReady, attempt + 1),
          WEBCAM_VIDEO_REF_RETRY_MS,
        );
      };

      (async () => {
        try {
          await segmenter.init();
          if (cancelled) { segmenter.dispose(); return; }
          waitForWebcamVideo(startOnVideo);
          webcamSegmenterRef.current = segmenter;
          webcamMaskRef.current = segmenter.getOutputCanvas();
        } catch {
          onProcessingStatus?.('Webcam cutout unavailable — showing normal PiP');
        }
      })();

      return () => {
        cancelled = true;
        if (retryTimer !== undefined) window.clearTimeout(retryTimer);
        const wc = webcamVideoRef?.current;
        if (wc && loadedDataHandler) wc.removeEventListener('loadeddata', loadedDataHandler);
        segmenter.dispose();
        webcamSegmenterRef.current = null;
        webcamMaskRef.current = null;
      };
    }, [webcamCutout, webcamActive, webcamVideoRef, onProcessingStatus]);

    // ── Publish the PiP presentation to the recording engine (D1) ──────────
    // Only the canvas whose webcam is actually live publishes, so the A/B pair
    // can never fight over the registration. Every field is a getter read once
    // per encoded frame, which is what makes toggling background removal (or
    // the shape, or dragging the PiP) MID-RECORDING take effect immediately.
    useEffect(() => {
      if (!registerWebcamPipPresentation || !webcamActive) return;
      const owner = pipPresentationOwnerRef.current;
      const presentation: WebcamPipPresentation = {
        getCutoutCanvas: () => {
          const mask = webcamMaskRef.current;
          if (!webcamCutoutRef.current || !mask || mask.width === 0 || mask.height === 0) return null;
          return mask;
        },
        getPipMode: () => webcamPipModeRef.current,
        // clampWebcamPip pins every PiP to WEBCAM_PIP_ASPECT, so this is a
        // constant today; published rather than hard-coded in the consumer so
        // the recorder cannot drift if the PiP ever becomes free-form.
        getAspect: () => WEBCAM_PIP_ASPECT,
        getNormalizedRect: () => {
          const canvas = canvasRef.current;
          if (!canvas) return null;
          const dpr = dprRef.current || 1;
          const W = canvas.width / dpr;
          const H = canvas.height / dpr;
          if (W <= 0 || H <= 0) return null;
          const inset = webcamPipBottomInsetRef.current;
          const stored = webcamPipRectRef.current;
          // While the PiP is hidden by a tab/window-share recording the draw
          // branch never runs, so the rect can still be uninitialized — resolve
          // the same default the draw path would have used.
          const pip = stored.w && stored.h
            ? clampWebcamPip(stored, W, H, inset)
            : defaultWebcamPipRect(W, H, inset);
          return { x: pip.x / W, y: pip.y / H, w: pip.w / W, h: pip.h / H };
        },
        getOpacity: () => webcamOpacityRef.current,
      };
      registerWebcamPipPresentation(presentation, owner);
      return () => registerWebcamPipPresentation(null, owner);
    }, [registerWebcamPipPresentation, webcamActive]);

    // ── Webcam frame-change signal ─────────────────────────────────────────
    useEffect(() => {
      if (!webcamActive) return;

      let cancelled = false;
      let retryTimer: number | undefined;
      let rvfcId = 0;
      let intervalId: number | undefined;
      let boundVideo: HTMLVideoElement | null = null;
      let loadedDataHandler: (() => void) | null = null;

      const cleanupTracking = () => {
        if (boundVideo && loadedDataHandler) {
          boundVideo.removeEventListener('loadeddata', loadedDataHandler);
        }
        loadedDataHandler = null;
        if (rvfcId && boundVideo) {
          try { boundVideo.cancelVideoFrameCallback?.(rvfcId); } catch { /* noop */ }
        }
        rvfcId = 0;
        if (intervalId !== undefined) window.clearInterval(intervalId);
        intervalId = undefined;
        boundVideo = null;
      };

      const bindTracking = (wc: HTMLVideoElement) => {
        cleanupTracking();
        boundVideo = wc;
        const markDirty = () => {
          webcamFrameDirtyRef.current = true;
          renderDirtyRef.current = true;
        };
        const startTracking = () => {
          if (cancelled) return;
          markDirty();
          const hasRvfc = typeof wc.requestVideoFrameCallback === 'function';
          if (hasRvfc) {
            const loop = () => {
              if (cancelled) return;
              markDirty();
              rvfcId = wc.requestVideoFrameCallback(loop);
            };
            rvfcId = wc.requestVideoFrameCallback(loop);
          } else {
            intervalId = window.setInterval(markDirty, 33);
          }
        };
        if (wc.readyState >= 2) startTracking();
        else {
          loadedDataHandler = () => {
            wc.removeEventListener('loadeddata', loadedDataHandler!);
            loadedDataHandler = null;
            startTracking();
          };
          wc.addEventListener('loadeddata', loadedDataHandler);
        }
      };

      const waitForWebcamVideo = (attempt = 0) => {
        if (cancelled) return;
        const wc = webcamVideoRef?.current;
        if (wc) {
          bindTracking(wc);
          return;
        }
        if (attempt >= WEBCAM_VIDEO_REF_RETRY_MAX) return;
        retryTimer = window.setTimeout(
          () => waitForWebcamVideo(attempt + 1),
          WEBCAM_VIDEO_REF_RETRY_MS,
        );
      };

      waitForWebcamVideo();

      return () => {
        cancelled = true;
        if (retryTimer !== undefined) window.clearTimeout(retryTimer);
        cleanupTracking();
      };
    }, [webcamActive, webcamVideoRef]);

    // ── Main video frame-change signal (render gating) ─────────────────────
    // Drive composites at the source's true frame rate instead of display rate
    // by marking a dirty frame only when a new video frame is actually
    // presented. The <video> elements are persistent, so RVFC bound here keeps
    // firing across source changes; it also fires on seek-while-paused.
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      if (typeof v.requestVideoFrameCallback !== 'function') {
        videoFrameRvfcActiveRef.current = false;
        return;
      }
      videoFrameRvfcActiveRef.current = true;
      let cancelled = false;
      let id = 0;
      const loop = (_now?: number, meta?: { mediaTime: number }) => {
        if (cancelled) return;
        if (meta) shownMediaRef.current = meta.mediaTime;
        videoFrameDirtyRef.current = true;
        id = v.requestVideoFrameCallback(loop);
      };
      id = v.requestVideoFrameCallback(loop);
      return () => {
        cancelled = true;
        videoFrameRvfcActiveRef.current = false;
        try { v.cancelVideoFrameCallback?.(id); } catch { /* noop */ }
      };
    }, [videoRef]);

    // While the HTML video plays, mark the canvas dirty on presentation signals.
    // RVFC alone is not reliable across src swaps and hidden-decoder setups.
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;

      const markDirty = () => {
        renderDirtyRef.current = true;
      };

      v.addEventListener('play', markDirty);
      v.addEventListener('playing', markDirty);
      v.addEventListener('seeked', markDirty);
      v.addEventListener('timeupdate', markDirty);

      return () => {
        v.removeEventListener('play', markDirty);
        v.removeEventListener('playing', markDirty);
        v.removeEventListener('seeked', markDirty);
        v.removeEventListener('timeupdate', markDirty);
      };
    }, [videoSourceKey, videoRef]);

    useEffect(() => {
      youtubePoseCacheRef.current.clear();
      youtubeSmoothBufRef.current = [];
      youtubePoseDimsRef.current = youtubePose?.videoId ? { w: 1280, h: 720 } : { w: 0, h: 0 };
    }, [youtubePose?.videoId]);

    // YouTube iframe: pose from thumbnail + time sync (no iframe pixel access).
    useEffect(() => {
      if (!skeletonEnabled) return;
      const yp = youtubePoseRef.current;
      if (!yp) return;

      let rafId: number;
      let detectorCancelled = false;
      poseLoopActiveRef.current = true;
      youtubePoseDetectorRef.current = null;

      getPoseDetector().then((det) => {
        if (detectorCancelled) return;
        youtubePoseDetectorRef.current = det;
        if (det) onProcessingStatus?.('Skeleton ready — press play');
        reportTourState('skeleton', det ? 'ready' : 'failed');
      });

      let thumb: HTMLImageElement | null = null;
      let lastGood: PoseKeypoint[] | null = null;
      let baseEstimated = false;
      // Scheduling guards: the loop keeps ticking at rAF rate, but the async
      // smoothing body is (a) never re-entered while a prior pass is awaiting
      // (inFlight) and (b) throttled to ~25 Hz once the one-time base estimate
      // is done. estimatePoses runs once (baseEstimated); the per-frame cost is
      // only smoothing + buffering, which does not need display-rate cadence.
      let inFlight = false;
      let lastSmoothTs = 0;
      const YT_SMOOTH_INTERVAL_MS = 40; // ~25 Hz

      const ensureThumb = async () => {
        if (thumb?.complete) return;
        const img = await loadYoutubeThumbnailImage(yp.videoId);
        if (!img) return;
        thumb = img;
        youtubePoseDimsRef.current = {
          w: img.naturalWidth || 1280,
          h: img.naturalHeight || 720,
        };
      };

      const poseLoop = async () => {
        if (!poseLoopActiveRef.current) return;
        // Reschedule up-front so the loop keeps ticking independent of the
        // async body below; the inFlight guard prevents overlapping work.
        rafId = requestAnimationFrame(poseLoop);

        if (skeletonSuppressedRef.current || !skeletonDrawEnabledRef.current) {
          // Capability gate: clear the live pose when the live skeleton is active.
          if (liveSkeletonActive()) latestKeypointsRef.current = null;
          return;
        }
        if (inFlight) return;
        const tnow = performance.now();
        if (baseEstimated && tnow - lastSmoothTs < YT_SMOOTH_INTERVAL_MS) return;
        lastSmoothTs = tnow;

        inFlight = true;
        try {
          await ensureThumb();
          const ctrl = yp.controllerRef.current;
          const det = youtubePoseDetectorRef.current;
          const now = ctrl?.getCurrentTime() ?? 0;

          if (det && typeof det.estimatePoses === 'function' && thumb && thumb.complete) {
            try {
              if (!baseEstimated) {
                const poses = await det.estimatePoses(thumb, { flipHorizontal: false });
                const raw = poses?.[0]?.keypoints as PoseKeypoint[] | undefined;
                if (raw?.length) {
                  lastGood = raw;
                  youtubePoseCacheRef.current.set(0, raw);
                  baseEstimated = true;
                }
              }
              if (lastGood?.length) {
                const merged = smoothPoseKeypoints(
                  latestKeypointsRef.current as PoseKeypoint[] | null,
                  lastGood,
                  { alpha: 0.35, minScore: 0.22 },
                );
                const buf = bufferSmoothKeypoints(youtubeSmoothBufRef.current, merged, 5);
                // Capability gate: the live worker owns the displayed pose
                // whenever it can render — in every analysis mode.
                if (liveSkeletonActive()) {
                  latestKeypointsRef.current = buf;
                  // YouTube path must mark the canvas dirty itself (the HTML5
                  // bridge does this in onResult); otherwise the overlay would
                  // not refresh once the blanket "playing" render trigger is gone.
                  renderDirtyRef.current = true;
                }

                const playing = ctrl?.isPlaying?.() ?? false;
                const lastFrame = skeletonFramesRef.current.at(-1);
                if (playing && (!lastFrame || Math.abs(now - lastFrame.timeSeconds) > 1 / 120)) {
                  skeletonFramesRef.current.push({ timeSeconds: now, keypoints: buf });
                  if (skeletonFramesRef.current.length > MAX_SKELETON_FRAMES) {
                    skeletonFramesRef.current = skeletonFramesRef.current.slice(-MAX_SKELETON_FRAMES);
                  }
                }
              }
            } catch {
              // Capability gate: the live worker owns the displayed pose.
              if (liveSkeletonActive() && lastGood?.length) latestKeypointsRef.current = lastGood;
            }
          }
        } finally {
          inFlight = false;
        }
      };

      rafId = requestAnimationFrame(poseLoop);
      return () => {
        detectorCancelled = true;
        poseLoopActiveRef.current = false;
        cancelAnimationFrame(rafId);
      };
    }, [skeletonEnabled, onProcessingStatus, youtubePose?.videoId]);

    // ── Ball detection canvas initialization ──────────────────────────────

    useEffect(() => {
      if (!ballTrailEnabled) {
        ballTrackRef.current = [];
        ballDetectRef.current = null;
        return;
      }
      const video = videoRef.current;
      if (!video) return;

      const setup = () => {
        if (video.videoWidth === 0) return;
        const c = document.createElement('canvas');
        const MAX_DETECT_W = 320;
        const scale = Math.min(1, MAX_DETECT_W / video.videoWidth);
        c.width  = Math.round(video.videoWidth  * scale);
        c.height = Math.round(video.videoHeight * scale);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ballDetectRef.current = { canvas: c, ctx };
          onProcessingStatus?.('Ball detection ready — press play');
        }
      };

      if (video.readyState >= 1 && video.videoWidth > 0) {
        setup();
      } else {
        video.addEventListener('loadedmetadata', setup, { once: true });
      }

      return () => {
        ballTrackRef.current = [];
        ballDetectRef.current = null;
      };
    }, [ballTrailEnabled, videoRef, onProcessingStatus]);

    // ── Canvas size ────────────────────────────────────────────────────────

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || !containerWidth || !containerHeight) return;
      // Cap dpr at 2: enough to look crisp on Retina/mobile without tripling the
      // per-frame fill cost on 3× phones. CSS display size stays 100% (set in
      // JSX style), so the element footprint is unchanged — only sharper.
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      dprRef.current = dpr;
      canvas.width = Math.round(containerWidth * dpr);
      canvas.height = Math.round(containerHeight * dpr);
      renderDirtyRef.current = true;

      // ── Keep annotations glued to the video frame across a resize ─────────
      // Strokes and angles hold absolute canvas coordinates, and the line above
      // just changed what those coordinates mean: the video re-fits to the new
      // canvas, so without this every mark slides relative to the frame it was
      // drawn on. Re-project them through old-rect → new-rect.
      //
      // THE OLD SIZE COMES FROM THIS EFFECT'S OWN PREVIOUS RUN, deliberately —
      // NOT from videoBoundsRef. This is a passive useEffect, so the browser
      // can paint between React's commit and this callback, and the rAF render
      // loop then rewrites videoBoundsRef to the POST-resize rect. Reading it
      // here measured a zero-width change and silently did nothing (verified:
      // the marks did not move). The size recorded below is immune to that,
      // because nothing else writes it.
      const vid = videoRef.current;
      const nowW = cssW(canvas);
      const nowH = cssH(canvas);
      const vW = vid?.videoWidth ?? 0;
      const vH = vid?.videoHeight ?? 0;
      // BOTH painting modes count. A plain HTML5 upload is shown as a NATIVE
      // <video> UNDERLAY, not painted onto the canvas, so `renderVideo` is
      // false for it (app/analysis/page.tsx:6716 paintVideoOnCanvasA) — gating
      // on renderVideo alone made this whole block a no-op for the most common
      // case, which is exactly the case reported. The two modes letterbox with
      // the identical formula (components/Canvas.tsx:4981 and :5160), so one
      // rect calculation serves both.
      const hasVideo = !!(
        vid && vW > 0 && vH > 0 &&
        ((renderVideoRef.current && vid.readyState >= 1) || nativeVideoUnderlayRef.current)
      );
      const prevAnchor = strokeAnchorRef.current;
      strokeAnchorRef.current = hasVideo ? { w: nowW, h: nowH, vW, vH } : null;
      // Same video on both sides, or there is no shared frame to anchor to —
      // a clip swap is not a resize, and the no-video fallback rect is not
      // aspect-preserving, so a remap across it would skew angles.
      if (
        hasVideo && prevAnchor &&
        prevAnchor.vW === vW && prevAnchor.vH === vH &&
        prevAnchor.w > 0 && prevAnchor.h > 0 &&
        (Math.abs(nowW - prevAnchor.w) > 0.5 || Math.abs(nowH - prevAnchor.h) > 0.5)
      ) {
        const prevRect = letterboxRect(prevAnchor.w, prevAnchor.h, vW, vH);
        const nextRect = letterboxRect(nowW, nowH, vW, vH);
        const m: LetterboxRemap = {
          odx: prevRect.dx, ody: prevRect.dy,
          ndx: nextRect.dx, ndy: nextRect.dy,
          s: nextRect.dw / prevRect.dw,
        };
        strokesRef.current = strokesRef.current.map((st) => remapStroke(st, m));
        angleMeasRef.current = angleMeasRef.current.map((a) => remapAngle(a, m));
        // Undo/redo snapshots hold the same absolute coordinates, so an undo
        // after a resize would otherwise restore the pre-resize misalignment.
        historyRef.current = historyRef.current.map((h) => ({
          strokes: h.strokes.map((st) => remapStroke(st, m)),
          angles: h.angles.map((a) => remapAngle(a, m)),
        }));
        renderDirtyRef.current = true;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [containerWidth, containerHeight, videoRef]);

    /**
     * Seed the re-projection anchor the moment a clip's dimensions are known.
     *
     * The effect above only writes the anchor when the panel RESIZES, so on a
     * fresh load it stayed null until the first resize — and that first resize
     * is precisely the one that then could not be corrected. Measured: with the
     * toolbar animating 1260→1300→…→1440, the 1260→1300 step was lost and left
     * a 1300/1260 = 3.2% residual drift (predicted u0 0.4293, measured 0.4292).
     * Seeding on metadata closes it.
     */
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      const seed = () => {
        const canvas = canvasRef.current;
        if (!canvas || v.videoWidth <= 0 || v.videoHeight <= 0) return;
        strokeAnchorRef.current = {
          w: cssW(canvas), h: cssH(canvas), vW: v.videoWidth, vH: v.videoHeight,
        };
      };
      seed();
      v.addEventListener('loadedmetadata', seed);
      v.addEventListener('loadeddata', seed);
      return () => {
        v.removeEventListener('loadedmetadata', seed);
        v.removeEventListener('loadeddata', seed);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoRef]);

    /**
     * Keep `dockTopRef` in step with the playback dock.
     *
     * The dock is a sibling overlay owned by the analysis page, not a prop, so
     * it is found by its stable tour hook rather than by class name. It is
     * absolutely positioned at `bottom: 0` over this canvas, so its top edge is
     * what the watermark must stay above.
     *
     * Observed rather than polled, and never read inside the render loop: a
     * getBoundingClientRect per frame would force layout on every composite for
     * a number that only moves when the window, the dock's contents or this
     * canvas change size. Both elements are observed because either resizing
     * moves the boundary between them.
     *
     * Degrades to 0 — "nothing in the way" — when the dock is absent (it is not
     * rendered on every surface) or when ResizeObserver is unavailable, which
     * puts the mark at the video's own bottom-left. That is the correct result
     * for a surface with no controls, not a fallback.
     */
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || typeof window === 'undefined') return;
      const dock = document.querySelector('[data-tour-id="playback-dock"]');
      if (!dock) { dockTopRef.current = 0; return; }

      const measure = () => {
        const c = canvasRef.current;
        if (!c) return;
        const cRect = c.getBoundingClientRect();
        const dRect = dock.getBoundingClientRect();
        // CSS pixels relative to the canvas — the render loop's W/H are
        // `canvas.width / dpr`, i.e. the same space, so no dpr conversion.
        const top = dRect.top - cRect.top;
        // Ignore a dock that is off the canvas entirely or covers all of it.
        dockTopRef.current = top > 0 && top < cRect.height ? top : 0;
        renderDirtyRef.current = true;
      };
      measure();

      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(dock);
      ro.observe(canvas);
      window.addEventListener('resize', measure);
      return () => {
        ro.disconnect();
        window.removeEventListener('resize', measure);
      };
    }, [containerWidth, containerHeight]);

    // ── Video source lifecycle — redraw when a new file loads or presents frames ──
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;

      // Baked pose tracks belong to ONE video — clear them when the source changes.
      bakedTracksRef.current = [];
      bakingRef.current = false;
      bakeSamplesRef.current = [];
      // So do the skeleton-lock click and the AI Track lock target: a point on
      // the previous clip means nothing on this one (KNOWN_ISSUES 030).
      pendingFocusRef.current = null;
      lockTargetRef.current = null;
      liveTrackRef.current?.clear(); shownMediaRef.current = null;
      liveGateRef.current.s = null; // the live lock gate's memory of the player belongs to the previous clip too
      lockCapturePendingRef.current = 0;
      aiTrackFollowRef.current = null;

      const markDirty = () => {
        renderDirtyRef.current = true;
      };

      v.addEventListener('loadedmetadata', markDirty);
      v.addEventListener('loadeddata', markDirty);
      v.addEventListener('canplay', markDirty);
      v.addEventListener('seeked', markDirty);
      markDirty();

      return () => {
        v.removeEventListener('loadedmetadata', markDirty);
        v.removeEventListener('loadeddata', markDirty);
        v.removeEventListener('canplay', markDirty);
        v.removeEventListener('seeked', markDirty);
      };
    }, [videoSourceKey, videoRef]);

    // ── Wheel zoom ─────────────────────────────────────────────────────────

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const fx = (e.clientX - rect.left) * (cssW(canvas) / rect.width);
        const fy = (e.clientY - rect.top) * (cssH(canvas) / rect.height);
        const factor = Math.exp(-e.deltaY * ZOOM_WHEEL_GAIN);
        applyZoomAtRef.current(zoomRef.current * factor, fx, fy);
      };
      canvas.addEventListener('wheel', onWheel, { passive: false });
      return () => canvas.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Space key for pan mode ──────────────────────────────────────────────

    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.code === 'Space') spaceHeldRef.current = true;
        if (e.key === 'Escape' && isSelectingStroRegionRef.current) {
          stroRegionCallbackRef.current?.(null);
          isSelectingStroRegionRef.current = false;
          stroRegionCallbackRef.current = null;
          stroRegionStartRef.current = null;
          stroRegionCurrentRef.current = null;
        }
      };
      const onKeyUp   = (e: KeyboardEvent) => {
        if (e.code === 'Space') {
          spaceHeldRef.current = false;
          isPanningRef.current = false;
          panStartRef.current = null;
        }
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup',   onKeyUp);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup',   onKeyUp);
      };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { measurementColumnRef.current = measurementColumnItems ?? null; renderDirtyRef.current = true; }, [measurementColumnItems]);
    // The video's column has its own place and size, kept while the page is open. First time: on the left (the stats card pushes it
    // below; on a phone the zoom buttons cover the right edge and its resize corner), about a quarter of the picture wide.
    useEffect(() => {
      const was = !!columnInVideoRef.current, is = !!columnInVideo;
      columnInVideoRef.current = columnInVideo;
      renderDirtyRef.current = true;
      if (was === is) return;
      if (!is) {
        videoColumnRef.current = { pos: mcPosRef.current, scale: mcScaleRef.current };
        if (metricsColumnRef.current) { mcPosRef.current = metricsColumnRef.current.pos; mcScaleRef.current = metricsColumnRef.current.scale; }
        return;
      }
      metricsColumnRef.current = { pos: mcPosRef.current, scale: mcScaleRef.current };
      const box = videoBoundsRef.current, c = canvasRef.current, W = c ? cssW(c) : 0, H = c ? cssH(c) : 0;
      if (videoColumnRef.current) { mcPosRef.current = videoColumnRef.current.pos; mcScaleRef.current = videoColumnRef.current.scale; }
      else if (box.dw > 0 && W > 0 && H > 0) {
        mcPosRef.current = { x: (box.dx + 0.015 * box.dw) / W, y: (box.dy + 0.015 * box.dw) / H };
        mcScaleRef.current = Math.max(MC_MIN_SCALE, Math.min(1, (0.24 * box.dw) / MC_BASE_W));
      }
    }, [columnInVideo]);
    useEffect(() => { mcTitleRef.current = measurementColumnTitle; renderDirtyRef.current = true; }, [measurementColumnTitle]);
    useEffect(() => { if (measurementColumnPos) mcPosRef.current = measurementColumnPos; }, [measurementColumnPos]);

    // ── Render loop ────────────────────────────────────────────────────────

    useEffect(() => {
      const render = () => {
        rafRef.current = requestAnimationFrame(render);
        animTickRef.current++;

        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!ctxRef.current) ctxRef.current = canvas.getContext('2d', { alpha: true });
        const ctx = ctxRef.current;
        if (!ctx) return;

        // Logical (CSS) dimensions — backing store is W×dpr, H×dpr.
        const dpr = dprRef.current || 1;
        const W = canvas.width / dpr;
        const H = canvas.height / dpr;

        const video = videoRef.current;
        const curVideoTime = video?.currentTime ?? -1;
        const videoTimeChanged = curVideoTime !== lastRenderVideoTimeRef.current;
        lastRenderVideoTimeRef.current = curVideoTime;

        const zoomChanged =
          zoomRef.current !== lastRenderZoomRef.current ||
          panXRef.current !== lastRenderPanRef.current.x ||
          panYRef.current !== lastRenderPanRef.current.y;
        lastRenderZoomRef.current = zoomRef.current;
        lastRenderPanRef.current = { x: panXRef.current, y: panYRef.current };

        // A selection's box, handles, node ring and the Style-mode box are all
        // STATIC, so a selection at rest is drawn once — when it appears,
        // changes or goes away — and then idles. Only a drag in progress
        // repaints every frame (below). Counting any non-null selection as an
        // interaction kept a selected text label / joint node / Style box
        // repainting at the display rate for as long as it stayed selected
        // (KNOWN_ISSUES 012). Every write to these refs replaces the object,
        // so identity catches all of them — no per-call-site dirty flag needed.
        const selectionChanged =
          selectionRef.current !== lastRenderSelectionRef.current ||
          contextualTargetRef.current !== lastRenderContextualRef.current;
        lastRenderSelectionRef.current = selectionRef.current;
        lastRenderContextualRef.current = contextualTargetRef.current;

        const hasActiveInteraction =
          !!activeStrokeRef.current ||
          (isDraggingRef.current && !!selectionRef.current) ||
          !!liveAngleRef.current ||
          isSelectingStroRegionRef.current ||
          precisionAnchorPointerIdRef.current !== null ||
          precisionFadeStartRef.current !== null ||
          circleSpinningRef.current ||
          outlineErasingIdxRef.current >= 0 ||
          isPanningRef.current ||
          !!webcamPipDragRef.current ||
          racketHudOpen ||
          strokesRef.current.some((st) => strokeHasSpinning(st)) ||
          strokeHasSpinning(activeStrokeRef.current);

        // Composite only when a fresh decoded frame is actually presented (RVFC),
        // not on every display tick. currentTime advances continuously during
        // playback, so the delta is used only as the RVFC-unavailable fallback.
        // Skeleton / PiP / tool / interaction changes still drive renders via
        // renderDirtyRef, the webcam flag, and hasActiveInteraction.
        const videoIsPlaying = renderVideoRef.current && !!video && !video.paused;
        const trackVideoFrames = renderVideoRef.current && !nativeVideoUnderlayRef.current;
        const videoFrameChanged = !trackVideoFrames
          ? false
          : videoIsPlaying
            ? true
            : videoFrameRvfcActiveRef.current
              ? videoFrameDirtyRef.current
              : videoTimeChanged;

        // Baked-track playback: the pose is looked up per display frame from
        // video.currentTime, so the overlay must repaint every rAF while the
        // video plays inside a baked range (with the native <video> underlay
        // nothing else marks the canvas dirty per frame).
        const bakedPlaybackActive =
          bakedTracksRef.current.length > 0 &&
          !!video && !video.paused &&
          skeletonEnabledRef.current &&
          poseModeRef.current === 'live' &&
          bakedCovers(video.currentTime);
        // ?try=live: one drawing per presented picture, and while a joint still fades or eases.
        const liveTrackActive =
          !!liveTrackRef.current && !!video && skeletonEnabledRef.current && bakedTracksRef.current.length === 0 && liveSkeletonActive() &&
          ((!video.paused && videoFrameDirtyRef.current) || liveTrackRef.current.settling) &&
          performance.now() - liveDrawAtRef.current >= (video.paused ? 0 : drawPaceRef.current.gapMs(video.getVideoPlaybackQuality?.(), performance.now()));

        const needsRender =
          videoFrameChanged ||
          zoomChanged ||
          selectionChanged ||
          renderDirtyRef.current ||
          renderWaitersRef.current.length > 0 ||
          hasActiveInteraction ||
          bakedPlaybackActive ||
          liveTrackActive ||
          webcamFrameDirtyRef.current ||
          (webcamActiveRef.current && webcamPipModeRef.current !== 'hidden');

        if (!needsRender) return;
        liveDrawAtRef.current = performance.now();

        const videoPaintable =
          renderVideoRef.current &&
          !!video &&
          !!video.src &&
          video.readyState >= 2 &&
          video.videoWidth > 0;
        const awaitingVideoPaint = renderVideoRef.current && !!video && !!video.src && !videoPaintable;

        if (!awaitingVideoPaint) {
          renderDirtyRef.current = false;
          webcamFrameDirtyRef.current = false;
          videoFrameDirtyRef.current = false;
        } else {
          renderDirtyRef.current = true;
        }

        // Base transform: 1 unit = 1 CSS px (scales the whole logical drawing up
        // to the physical backing store). Everything below draws in CSS units.
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);

        // ── Apply zoom/pan transform ──────────────────────────────────────
        // When the video is a native underlay element (not drawn on canvas),
        // sync its CSS transform so it zooms/pans in lockstep with drawings.
        if (nativeVideoUnderlayRef.current && videoRef.current) {
          const z = zoomRef.current;
          const px = panXRef.current;
          const py = panYRef.current;
          if (z <= ZOOM_MIN + 0.001 && px === 0 && py === 0) {
            videoRef.current.style.transform = 'translateZ(0)';
            videoRef.current.style.transformOrigin = '';
          } else {
            videoRef.current.style.transformOrigin = 'center center';
            videoRef.current.style.transform = `translate(${px}px, ${py}px) scale(${z}) translateZ(0)`;
          }
        }

        ctx.save();
        ctx.translate(W / 2 + panXRef.current, H / 2 + panYRef.current);
        ctx.scale(zoomRef.current, zoomRef.current);
        ctx.translate(-W / 2, -H / 2);

        // Video frame (letterboxed to preserve aspect ratio)
        const yt = youtubePoseRef.current;
        const ytDim = youtubePoseDimsRef.current;
        let dx = 0, dy = 0, dw = W, dh = H, vW = W, vH = H;

        if (renderVideoRef.current && video && video.readyState >= 1 && video.videoWidth > 0) {
          vW = video.videoWidth;
          vH = video.videoHeight;
          const scale = Math.min(W / vW, H / vH);
          dw = vW * scale;
          dh = vH * scale;
          dx = (W - dw) / 2;
          dy = (H - dh) / 2;
          // Store for rubber-band region selection coordinate mapping
          videoBoundsRef.current = { dx, dy, dw, dh };
          const hideStreamMirror =
            suppressTabCaptureMirrorRef.current &&
            !!video.srcObject &&
            typeof MediaStream !== 'undefined' &&
            video.srcObject instanceof MediaStream;
          const stroDraft = stroMotionCanvasPreviewRef.current ? stroMotionDraftRef.current : null;
          const stroComposite = stroMotionCanvasPreviewRef.current ? stroMotionResultRef.current : null;
          if (stroDraft && dw > 0 && dh > 0) {
            const visibleCount = stroMotionVisibleCountRef.current ?? stroDraft.frames.length;
            const stroCompositeOptions = {
              visibleCount,
              visibleStart: stroMotionVisibleStartRef.current,
              previewMode: !stroMotionUseExportMasksRef.current,
              dest: { x: dx, y: dy, w: dw, h: dh },
              background: stroMotionBackgroundRef.current,
              videoOrder: stroMotionVideoOrderRef.current,
              endPlate: stroMotionEndPlateRef.current,
              overlayMode: stroMotionOverlayModeRef.current,
              behindMask: stroMotionBehindMaskRef.current,
              ...(stroMotionGhostOpacityRef.current !== undefined
                ? { fadeMode: 'uniform' as const, opacity: stroMotionGhostOpacityRef.current }
                : {}),
            };
            // PHONE ONLY: the first composite of a new draft is built one layer per
            // frame (phoneFinalize.ts) so it is not one multi-second block. Anywhere
            // else, and whenever it declines, the original one-pass call below runs.
            if (!(isPhoneBudgetActive() && (phoneFirstCompositeRef.current ??= new PhoneFirstComposite({ render: renderStroMotionDraftComposite }))
              .draw(ctx, stroDraft, stroCompositeOptions, () => { renderDirtyRef.current = true; }))) {
              renderStroMotionDraftComposite(ctx, stroDraft, stroCompositeOptions);
            }

            if (stroMotionShowSkeletonRef.current && stroComposite?.ghostPoses?.length) {
              const total = stroDraft.frames.length;
              const count = Math.min(visibleCount, total);
              for (let i = 0; i < count; i++) {
                const pose = stroComposite.ghostPoses[i];
                if (!pose?.length) continue;
                const isLast = i === count - 1;
                const skAlpha = isLast ? 1.0 : temporalGhostOpacity(i, total);
                ctx.save();
                ctx.globalAlpha = skAlpha;
                ctx.translate(dx, dy);
                drawSkeletonOverlay(ctx, pose, vW, vH, dw, dh, {
                  showAngles: false,
                  showHeadLine: false,
                  classicColors: skeletonClassicColorsRef.current,
                  parts: skeletonPartsRef.current,
                });
                ctx.restore();
              }
            }
          } else if (stroComposite && dw > 0 && dh > 0) {
            const visibleCount = stroMotionVisibleCountRef.current ?? stroComposite.ghostLayers.length;
            renderStroMotionComposite(ctx, stroComposite, {
              visibleCount,
              dest: { x: dx, y: dy, w: dw, h: dh },
            });

            if (stroMotionShowSkeletonRef.current && stroComposite.ghostPoses?.length) {
              const total = stroComposite.ghostLayers.length;
              const count = Math.min(visibleCount, total);
              for (let i = 0; i < count; i++) {
                const pose = stroComposite.ghostPoses[i];
                if (!pose?.length) continue;
                const isLast = i === count - 1;
                const skAlpha = isLast ? 1.0 : temporalGhostOpacity(i, total);
                ctx.save();
                ctx.globalAlpha = skAlpha;
                ctx.translate(dx, dy);
                drawSkeletonOverlay(ctx, pose, vW, vH, dw, dh, {
                  showAngles: false,
                  showHeadLine: false,
                  classicColors: skeletonClassicColorsRef.current,
                  parts: skeletonPartsRef.current,
                });
                ctx.restore();
              }
            }
          } else if (!hideStreamMirror) {
            ctx.drawImage(video, dx, dy, dw, dh);
            // Recording readiness signal: a real video frame reached the canvas.
            videoPaintTickRef.current++;
          }

          // ── Real-time ball detection (only when video frame changed) ────────
          if (videoTimeChanged && renderVideoRef.current && ballTrailEnabledRef.current && !isBallDetectingRef.current) {
            const det = ballDetectRef.current;
            if (det && video.readyState >= 2 && video.videoWidth > 0) {
              const currentTime = video.currentTime;
              const hasRecent = ballTrackRef.current.some(p => Math.abs(p.timeSeconds - currentTime) < BALL_DETECT_TIME_TOLERANCE);

              if (!hasRecent) {
                isBallDetectingRef.current = true;
                det.ctx.drawImage(video, 0, 0, det.canvas.width, det.canvas.height);

                let imageData: ImageData | null = null;
                try {
                  imageData = det.ctx.getImageData(0, 0, det.canvas.width, det.canvas.height);
                } catch (e) {
                  // SecurityError: canvas tainted by cross-origin data — skip detection
                  onProcessingStatus?.('Ball detection unavailable: cross-origin video');
                  isBallDetectingRef.current = false;
                }

                if (imageData) {
                  const pos = findBallInImageData(imageData, det.canvas.width, det.canvas.height, ballColorRef.current);
                  if (pos) {
                    const scaleX = vW / det.canvas.width;
                    const scaleY = vH / det.canvas.height;
                    const newX = pos.x * scaleX;
                    const newY = pos.y * scaleY;

                    // Velocity gating: reject jumps that are unrealistically large
                    const last = ballTrackRef.current.at(-1);
                    const MAX_JUMP_FRACTION = 0.25;
                    const maxJump = Math.min(vW, vH) * MAX_JUMP_FRACTION;
                    const jumped = last
                      ? Math.hypot(newX - last.x, newY - last.y) > maxJump
                      : false;

                    if (!jumped) {
                      // EMA smoothing
                      const ALPHA = 0.6;
                      const smoothX = last ? ALPHA * newX + (1 - ALPHA) * last.x : newX;
                      const smoothY = last ? ALPHA * newY + (1 - ALPHA) * last.y : newY;
                      ballTrackRef.current.push({
                        timeSeconds: currentTime,
                        x: smoothX,
                        y: smoothY,
                      });
                      const cutoff = currentTime - BALL_TRAIL_WINDOW_SECONDS;
                      ballTrackRef.current = ballTrackRef.current.filter(p => p.timeSeconds >= cutoff);
                      onProcessingStatus?.(null);
                    }
                  }
                  isBallDetectingRef.current = false;
                }
              }
            }
          }
        } else if (
          stroMotionCanvasPreviewRef.current &&
          stroMotionDraftRef.current &&
          stroMotionDraftRef.current.videoWidth > 0 &&
          stroMotionDraftRef.current.videoHeight > 0
        ) {
          const stroDraft = stroMotionDraftRef.current;
          vW = stroDraft.videoWidth;
          vH = stroDraft.videoHeight;
          const scale = Math.min(W / vW, H / vH);
          dw = vW * scale;
          dh = vH * scale;
          dx = (W - dw) / 2;
          dy = (H - dh) / 2;
          videoBoundsRef.current = { dx, dy, dw, dh };
          const visibleCount = stroMotionVisibleCountRef.current ?? stroDraft.frames.length;
          renderStroMotionDraftComposite(ctx, stroDraft, {
            visibleCount,
            previewMode: !stroMotionUseExportMasksRef.current,
            dest: { x: dx, y: dy, w: dw, h: dh },
            background: stroMotionBackgroundRef.current,
            videoOrder: stroMotionVideoOrderRef.current,
            endPlate: stroMotionEndPlateRef.current,
            overlayMode: stroMotionOverlayModeRef.current,
            behindMask: stroMotionBehindMaskRef.current,
            ...(stroMotionGhostOpacityRef.current !== undefined
              ? { fadeMode: 'uniform' as const, opacity: stroMotionGhostOpacityRef.current }
              : {}),
          });
        } else if (yt && ytDim.w > 0 && ytDim.h > 0) {
          vW = ytDim.w;
          vH = ytDim.h;
          const scale = Math.min(W / vW, H / vH);
          dw = vW * scale;
          dh = vH * scale;
          dx = (W - dw) / 2;
          dy = (H - dh) / 2;
          videoBoundsRef.current = { dx, dy, dw, dh };
        } else if (!renderVideoRef.current) {
          if (nativeVideoUnderlayRef.current && video && video.videoWidth > 0 && video.videoHeight > 0) {
            vW = video.videoWidth;
            vH = video.videoHeight;
            const scale = Math.min(W / vW, H / vH);
            dw = vW * scale;
            dh = vH * scale;
            dx = (W - dw) / 2;
            dy = (H - dh) / 2;
          } else {
            dx = 0; dy = 0; dw = W; dh = H; vW = W; vH = H;
          }
          videoBoundsRef.current = { dx, dy, dw, dh };
        } else {
          const waitingOnVideo = !!video?.src;
          if (
            !waitingOnVideo &&
            !transparentWhenNoVideoRef.current &&
            !nativeVideoUnderlayRef.current
          ) {
            ctx.fillStyle = '#111';
            ctx.fillRect(0, 0, W, H);
          }
          dx = 0; dy = 0; dw = W; dh = H; vW = W; vH = H;
          videoBoundsRef.current = { dx, dy, dw, dh };
        }

        if (zoomRef.current > ZOOM_MIN + 0.001 && !isPanningRef.current) {
          const c = clampPanToLetterbox(
            panXRef.current,
            panYRef.current,
            zoomRef.current,
            W,
            H,
            dx,
            dy,
            dw,
            dh,
          );
          panXRef.current = c.x;
          panYRef.current = c.y;
        }

        // ── StroMotion subject / frame-stop box preview (before generate) ───
        const stroFrameStopsPreview = stroMotionFrameStopsRef.current;
        if (!stroMotionResultRef.current && !stroMotionCanvasPreviewRef.current && stroFrameStopsPreview?.length && dw > 0 && dh > 0) {
          for (const stop of stroFrameStopsPreview) {
            const sx = dx + stop.box.x * dw;
            const sy = dy + stop.box.y * dh;
            const sw = stop.box.width * dw;
            const sh = stop.box.height * dh;
            ctx.save();
            ctx.fillStyle = stop.userConfirmed
              ? 'rgba(52,199,89,0.12)'
              : stop.active
                ? 'rgba(0,122,255,0.14)'
                : 'rgba(0,122,255,0.08)';
            ctx.fillRect(sx, sy, sw, sh);
            ctx.strokeStyle = stop.userConfirmed
              ? 'rgba(52,199,89,0.95)'
              : stop.active
                ? 'rgba(0,122,255,0.95)'
                : 'rgba(0,122,255,0.45)';
            ctx.lineWidth = stop.active ? 2 : 1.5;
            ctx.setLineDash(stop.active ? [] : [6, 4]);
            ctx.strokeRect(sx, sy, sw, sh);
            ctx.setLineDash([]);
            ctx.restore();
          }
        } else if (!stroMotionResultRef.current && stroMotionSubjectBoxRef.current && dw > 0 && dh > 0) {
          const stroSubjectPreview = stroMotionSubjectBoxRef.current;
          const sx = dx + stroSubjectPreview.x * dw;
          const sy = dy + stroSubjectPreview.y * dh;
          const sw = stroSubjectPreview.width * dw;
          const sh = stroSubjectPreview.height * dh;
          ctx.save();
          ctx.fillStyle = 'rgba(0,122,255,0.14)';
          ctx.fillRect(sx, sy, sw, sh);
          ctx.strokeStyle = 'rgba(0,122,255,0.95)';
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 4]);
          ctx.strokeRect(sx, sy, sw, sh);
          ctx.setLineDash([]);
          ctx.restore();
        }

        // ── Object Multiplier overlay ───────────────────────────────────
        if (objMultiplierRef.current && objMultiplierRef.current.getFrameCount() > 0 && dw > 0 && dh > 0) {
          ctx.save();
          ctx.translate(dx, dy);
          objMultiplierRef.current.drawOverlay(ctx, dw, dh);
          ctx.restore();
        }

        if (
          activeToolRef.current === 'objectMultiplier' &&
          dw > 0 &&
          dh > 0 &&
          (!objMultiplierRef.current || objMultiplierRef.current.getFrameCount() === 0)
        ) {
          ctx.save();
          ctx.translate(dx, dy);
          const msg = isSelectingObjMultRegionRef.current
            ? 'Release to confirm selection'
            : 'Auto-detect runs first — or drag a box around the racket';
          ctx.font = '600 15px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
          const tw = ctx.measureText(msg).width;
          const padX = 14;
          const padY = 10;
          const bx = (dw - tw - padX * 2) / 2;
          const by = dh - 52;
          ctx.fillStyle = 'rgba(0,0,0,0.62)';
          ctx.beginPath();
          if (typeof (ctx as CanvasRenderingContext2D & { roundRect?: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect === 'function') {
            (ctx as CanvasRenderingContext2D & { roundRect: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect(bx, by, tw + padX * 2, 40, 10);
          } else {
            ctx.rect(bx, by, tw + padX * 2, 40);
          }
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(msg, bx + padX, by + 26);
          ctx.restore();
        }

        // ── Skeleton overlay (single path: drawSkeletonOverlay only) ─────
        const skeletonDimsOk =
          (video && video.readyState >= 2 && video.videoWidth > 0) ||
          (yt && ytDim.w > 0 && ytDim.h > 0);

        // Under the exact-pose lock the lock IS the draw authority.
        //
        // The pass used to switch the coach's skeleton ON just to make its pushed
        // poses visible, and switch it back afterwards. That is what started the
        // live loop competing for the shared detector (see sendFrame), and it also
        // latched Metrics' data column on via the skeleton-enabled effect in
        // page.tsx. Neither belongs to "show the coach this frame's exact pose".
        // Since a locked overlay can only ever show an explicitly pushed pose,
        // authorising the draw from the lock gives the same picture with none of
        // the side effects — and `skeletonSuppressedRef` still blanks the overlay
        // between frames, so "still settling" stays honest.
        const lockOwnsSkeleton = exactPoseLockRef.current;
        // The OUTER draw authority is unchanged: either the exact-pose lock owns
        // the overlay, or the coach's own two switches are both on. Nothing below
        // can bypass this.
        const skeletonAuthorised =
          lockOwnsSkeleton || (skeletonEnabledRef.current && skeletonDrawEnabledRef.current);

        // Precision AI Track: when a baked track covers the current video
        // time (and the pose isn't a frozen snapshot restore), it takes
        // precedence over live inference — the pose is looked up by MEDIA
        // time, so it stays perfectly glued to the player at 1×, 2×, any
        // speed, playing or paused.
        // Under the exact-pose lock the pushed pose IS the answer: the baked
        // track is interpolated between samples and centre-smoothed, so letting
        // it win here would put a different skeleton on screen from the one the
        // mask was built with — which is exactly the mismatch a coach spots.
        //
        // HOISTED above the suppression test on purpose — see the gate below.
        // Guarded on `skeletonAuthorised && skeletonDimsOk` so a disabled skeleton
        // still costs nothing (the lookup used to be skipped entirely in that
        // case, and must stay skipped).
        const bakedPose =
          skeletonAuthorised && skeletonDimsOk &&
          !exactPoseLockRef.current && poseModeRef.current === 'live' && video && !bakingRef.current
            ? (lookupBakedPose(pictureT(video))
              // look-ahead: a pose detected for THIS video time, one round trip before the playhead got here
              ?? (!liveTrackRef.current && !video.paused && aheadVideoRef.current?.ready && !aheadDecodeOnlyRef.current ? (() => {
                const hit = aheadBufRef.current.lookup(video.currentTime);
                aheadStatsRef.current.draws++; if (hit) aheadStatsRef.current.hits++;
                return hit;
              })() : null))
            : null;

        // A BAKED POSE OUTRANKS SUPPRESSION.
        //
        // `skeletonSuppressedRef` is a transient "blank it for now" flag set by
        // edits (Clear All, an exact-pose push that came back empty) — but NOTHING
        // on the pose paths ever clears it again: all three consumers just early
        // -return while it is set. Normally the next live detection papers over
        // that. After an AI Track it cannot: the pose loop stops sending frames
        // entirely once a baked track exists ("tracks own the display"), so the
        // flag became permanent and the skeleton never came back — the coach saw
        // it vanish on the next edit INSIDE a tracked range and stay gone.
        //
        // A baked pose is exact, time-indexed and offline-smoothed: it is the
        // opposite of the jitter suppression exists to hide, and once it exists it
        // is the ONLY source left. So it may draw through suppression.
        //
        // This deliberately does NOT weaken any other gate:
        //   • the exact-pose lock — `bakedPose` is forced null while the lock is
        //     held, so under the lock this bypass can never engage and the lock's
        //     "blank between frames" honesty is untouched;
        //   • skeletonEnabled / skeletonDrawEnabled — still required via
        //     `skeletonAuthorised`, which is evaluated first and unchanged;
        //   • mode isolation — `bakedPose` requires poseMode === 'live', so
        //     snapshot/frame modes keep showing exactly their own frozen pose;
        //   • an in-flight bake — `!bakingRef.current` still excluded.
        if (
          skeletonAuthorised &&
          (!skeletonSuppressedRef.current || !!bakedPose) &&
          skeletonDimsOk
        ) {
          // ?try=live: in LIVE mode, with no AI Track, the pose comes from the results kept by media time: the one of the picture on screen,
          // or nothing. Same gate as every live display write (liveSkeletonActive); a pose pushed by an edit on a paused picture stays.
          const liveTrack = liveTrackRef.current;
          const liveOwns = !!liveTrack && !!video && !bakedPose && !bakingRef.current && bakedTracksRef.current.length === 0 && liveSkeletonActive()
            && !(video.paused && !!latestKeypointsRef.current && latestKeypointsRef.current === pushedPoseRef.current);
          const livePose = liveOwns ? liveTrack!.poseAt(pictureT(video!), performance.now()) as PoseKeypoint[] | null : null;
          if (liveOwns && aheadVideoRef.current?.ready) { aheadStatsRef.current.draws++; if (liveTrack!.lastRecalled) aheadStatsRef.current.hits++; }
          if (livePose) { latestKeypointsRef.current = livePose; livePoseStampRef.current = { kps: livePose, t: pictureT(video!) }; }
          // Once ANY section is tracked, the skeleton shows ONLY inside tracked
          // sections (per coach request) — outside them it hides instead of
          // falling back to live jitter. Track another section to extend.
          // Same reasoning: the "only show inside tracked sections" rule exists to
          // hide live jitter, and an exact pushed pose is the opposite of jitter.
          const hiddenByTrackScope =
            !exactPoseLockRef.current &&
            bakedTracksRef.current.length > 0 &&
            !bakedPose &&
            !bakingRef.current &&
            poseModeRef.current === 'live';
          // A live pose that is no longer current is hidden rather than drawn
          // off the player. While PLAYING, the render loop used to keep painting
          // the last detection however old it was (the blend below clamps at the
          // latest pose), so a stalled detector left a skeleton frozen in a pose
          // the player had already left. Only the live sample on display counts:
          // a baked track, a paused frame and a restored snapshot are exact for
          // the frame they show and are never hidden here.
          const liveS = poseLatestSampleRef.current;
          const showingLiveSample =
            !bakedPose && !!liveS && liveS.kps === latestKeypointsRef.current && liveSkeletonActive();
          // "Stale" is relative to this device's own detection pace: a slow
          // device that lands a pose every 700 ms is healthy, not stalled, and
          // must not blink between detections. A real hang is caught sooner by
          // the bridge's watchdog (`stalled`).
          const prevLiveS = posePrevSampleRef.current;
          const liveInterval = prevLiveS && liveS ? liveS.ts - prevLiveS.ts : 0;
          const staleAfterMs = Math.max(LIVE_POSE_STALE_MS, 3 * liveInterval);
          const hiddenAsStalePlaying =
            showingLiveSample && !!video && !video.paused && (
              !!poseBridgeRef.current?.stalled ||
              performance.now() - Math.max(liveS!.ts, livePoseClockRef.current) > staleAfterMs
            );
          // Paused or scrubbing: the live (or cache-restored) pose on display
          // was detected at another video time, and the pose for this frame has
          // not landed yet. A snapshot, a baked track, or a cached pose that
          // matches this frame never trips this (their pose is not the stamped
          // one, or its time matches).
          const stamp = livePoseStampRef.current;
          const pausedDrift = stamp && video ? Math.abs(stamp.t - video.currentTime) : 0;
          const hiddenAsStalePaused =
            !bakedPose && !!video && video.paused && liveSkeletonActive() &&
            !!stamp && stamp.kps === latestKeypointsRef.current &&
            pausedDrift > PAUSED_POSE_MAX_DRIFT_S;
          const hiddenAsStale = liveOwns ? !livePose && liveTrack!.size > 0 : hiddenAsStalePlaying || hiddenAsStalePaused;
          if (hiddenAsStale !== staleHiddenRef.current) { // TEMP-DEBUG-POSE
            staleHiddenRef.current = hiddenAsStale;
            poseDbg.event(hiddenAsStale
              ? `stale pose hidden (${hiddenAsStalePaused ? `pose t=${stamp!.t.toFixed(2)}, video t=${video!.currentTime.toFixed(2)}` : 'no fresh result'})`
              : 'stale pose shown again');
          }
          // Look-ahead healthy and playing: the live pose is no longer updated, so with no look-ahead result near the
          // playhead the right thing is to draw NOTHING, never the stale live pose (it would sit off the player).
          const aheadOwnsDisplay = !liveOwns && !bakedPose && !!video && !video.paused && !!aheadVideoRef.current?.ready && !aheadDecodeOnlyRef.current;
          if (!hiddenByTrackScope && !hiddenAsStale && !aheadOwnsDisplay && (!liveOwns || !!livePose) && (bakedPose || (latestKeypointsRef.current && latestKeypointsRef.current.length > 0)) && vW > 0 && vH > 0) {
            // Motion smoothing (live path): while PLAYING, INTERPOLATE the
            // displayed pose between the last two detections (prev → latest,
            // blended by sample age). Bounded — no overshoot, no stale-freeze
            // stutter at 1×. Cost: one detection interval of trailing
            // (~30-80 ms) — imperceptible against the video.
            // Paused/snapshot poses draw exactly as detected/restored.
            let displayKps = bakedPose ?? latestKeypointsRef.current!;
            const latestS = poseLatestSampleRef.current;
            const prevS = posePrevSampleRef.current;
            if (
              !bakedPose && !livePose &&
              video && !video.paused && latestS && prevS &&
              latestS.kps === latestKeypointsRef.current &&
              latestS.kps.length === prevS.kps.length
            ) {
              const interval = Math.min(300, Math.max(20, latestS.ts - prevS.ts));
              const age = performance.now() - latestS.ts;
              // a: 0 → show prev pose, 1 → show latest pose. Clamped, no overshoot.
              const a = Math.min(1, Math.max(0, age / interval));
              if (!legacyLiveDisplayRef.current) {
                // Continue the motion from the NEWEST detection instead of replaying the
                // previous one (lib/liveDisplay.ts: ≈ one detection interval less lag,
                // measured in lib/skeletonBench/liveSim.ts). Legacy switch keeps the blend below.
                displayKps = continuePose(latestS, prevS, performance.now()) as typeof displayKps;
              } else if (a < 0.98) {
                displayKps = latestS.kps.map((k, i) => {
                  const p = prevS.kps[i];
                  if (!p || k.score < 0.2 || p.score < 0.2) return k;
                  return { ...k, x: p.x + (k.x - p.x) * a, y: p.y + (k.y - p.y) * a };
                });
              }
            }
            // TEMP-DEBUG-POSE: how stale is what the viewer is looking at? (video time now − video time of the frame the
            // newest live pose was detected on), plus where the delay goes (round trip, wait for the next draw, interval).
            if (!bakedPose && video && !video.paused) {
              const ls = poseLatestSampleRef.current, st = livePoseStampRef.current;
              if (ls && st && st.kps === ls.kps) {
                poseDbg.drawn({
                  videoNow: video.currentTime, rate: video.playbackRate || 1, videoCapture: st.t, arrivalPerf: ls.ts,
                  reqAt: st.reqAt, prevArrival: posePrevSampleRef.current?.ts, newSample: traceLastKpsRef.current !== ls.kps,
                  legacy: legacyLiveDisplayRef.current,
                });
                traceLastKpsRef.current = ls.kps;
              }
            }
            ctx.save();
            ctx.translate(dx, dy);
            // Never let an overlay-draw exception (bad keypoint, NaN geometry)
            // abort the frame — the video is already painted underneath, so a
            // throw here previously left a half-rendered/black canvas.
            try {
              drawSkeletonOverlay(ctx, displayKps, vW, vH, dw, dh, {
                showAngles: false,
                showHeadLine: skeletonShowHeadLineRef.current,
                showHeadDirection: skeletonShowHeadDirectionRef.current,
                showFootLine: footLinesDrawOn(),
                classicColors: skeletonClassicColorsRef.current,
                parts: skeletonPartsRef.current,
              });
            } catch (skErr) {
              if (process.env.NODE_ENV !== 'production') console.warn('[Canvas] skeleton overlay draw skipped:', skErr);
            }
            // Angle emission follows the DISPLAYED pose (baked or live). Baked
            // playback emits on a ~10 Hz tick (page-side flush throttles further).
            const emitBaked = !!bakedPose && animTickRef.current % 6 === 0;
            const emitLive = !!livePose && (video!.paused || performance.now() - liveEmitAtRef.current >= 100);
            if (emitLive) liveEmitAtRef.current = performance.now();
            if (onSkeletonAnglesUpdateRef.current && (emitBaked || emitLive || (!bakedPose && !livePose && latestKeypointsRef.current !== lastEmittedKpsRef.current))) {
              lastEmittedKpsRef.current = latestKeypointsRef.current;
              onSkeletonAnglesUpdateRef.current(computeSkeletonAngles(displayKps));
            }
            ctx.restore();
          } else if (
            !bakedPose && liveSkeletonActive() && !poseBridgeRef.current!.isReady && vW > 0 && vH > 0
          ) {
            // The skeleton is on but still loading (model download, shader
            // compile, device speed check — up to a minute on a phone the first
            // time). Say so ON the video until it can really draw: the top
            // status message can be replaced by any other message, and a coach
            // who presses play early would otherwise just see no skeleton.
            drawCanvasHint(ctx, dx, dy, dw, 'Preparing the skeleton…');
            reportTourState('skeleton', 'loading'); // a waiting tour step shows it too
            // Elapsed time (and why it can be long on a first visit) as a SECOND line, so the wait is understood, not mistaken for a hang.
            if (skeletonPrepSinceRef.current === 0) skeletonPrepSinceRef.current = performance.now();
            const prepS = Math.round((performance.now() - skeletonPrepSinceRef.current) / 1000);
            if (prepS >= 4) drawCanvasHint(ctx, dx, dy + 30, dw, `${prepS} s${prepS >= 8 ? ' · first visit downloads the AI model' : ''}`);
          } else if (hiddenAsStale && vW > 0 && vH > 0) {
            drawCanvasHint(ctx, dx, dy, dw, 'Skeleton catching up…');
          } else if (hiddenByTrackScope && vW > 0 && vH > 0) {
            // WHY THIS LABEL EXISTS.
            // `hiddenByTrackScope` is CORRECT behaviour — once a section is
            // tracked the skeleton shows only inside tracked ranges rather than
            // falling back to live jitter. But it is silent, and a silently
            // missing skeleton is indistinguishable from the suppression bug
            // fixed above. Say which one it is, so the intended case never gets
            // reported (or "fixed") as a defect again.
            ctx.save();
            ctx.translate(dx, dy);
            const hintText = 'Skeleton hidden — outside tracked range';
            ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            const padX = 10;
            const boxH = 24;
            const textW = ctx.measureText(hintText).width;
            const boxW = textW + padX * 2;
            const boxX = Math.max(6, Math.round((dw - boxW) / 2));
            const boxY = 10;
            ctx.globalAlpha = 0.82;
            ctx.fillStyle = 'rgba(0,0,0,0.62)';
            if (typeof ctx.roundRect === 'function') {
              ctx.beginPath();
              ctx.roundRect(boxX, boxY, boxW, boxH, 12);
              ctx.fill();
            } else {
              ctx.fillRect(boxX, boxY, boxW, boxH);
            }
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.fillText(hintText, boxX + padX, boxY + boxH / 2);
            ctx.restore();
          }
        }

        // ── Live measurement overlays from skeleton joints ────────────────
        if (
          showMeasurementOverlaysRef.current &&
          latestKeypointsRef.current?.length &&
          vW > 0 && vH > 0
        ) {
          const kps = latestKeypointsRef.current;
          const msx = dw / vW;
          const msy = dh / vH;
          const scoreMin = 0.2;
          ctx.save();
          ctx.translate(dx, dy);

          // AI angle overlays are a distinct layer from the skeleton (which uses
          // bright #FFD700 / cyan): dark yellow + dashed, matching the arrowAngle
          // styling system ([8,6] dash) so the two never visually merge.
          const OVERLAY_COLOR = AI_OVERLAY_COLOR;

          const drawArrow = (
            id: string,
            x1: number, y1: number, x2: number, y2: number,
          ) => {
            if (hiddenOverlayIdsRef.current?.has(id)) return; // a deleted AI angle
            const adj = overlayAdjustmentsRef.current[id];
            const ax = (x1 + (adj?.dx1 ?? 0)) * msx;
            const ay = (y1 + (adj?.dy1 ?? 0)) * msy;
            const bx = (x2 + (adj?.dx2 ?? 0)) * msx;
            const by = (y2 + (adj?.dy2 ?? 0)) * msy;
            const isActive = activeOverlayIdRef.current === id;
            ctx.strokeStyle = isActive ? '#FFFFFF' : OVERLAY_COLOR;
            ctx.lineWidth = isActive ? 2.5 : 2;
            ctx.setLineDash([8, 6]);
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
            ctx.setLineDash([]);
            // Endpoint grab handles — small (skeleton-joint size, ~2.5px) so
            // they don't obscure the player. The active line gets a white ring
            // for clear feedback on which line is being edited.
            const hr = isActive ? 4 : 2.5;
            for (const [hx, hy] of [[ax, ay], [bx, by]] as const) {
              ctx.beginPath();
              ctx.arc(hx, hy, hr, 0, Math.PI * 2);
              ctx.fillStyle = isActive ? '#FFFFFF' : OVERLAY_COLOR;
              ctx.fill();
              if (isActive) {
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = OVERLAY_COLOR;
                ctx.stroke();
              }
            }
          };

          // Shoulder line (L→R)
          const lS = kps[5], rS = kps[6];
          if (lS?.score >= scoreMin && rS?.score >= scoreMin) {
            drawArrow('shoulder', lS.x, lS.y, rS.x, rS.y);
          }

          // Hip line (L→R)
          const lH = kps[11], rH = kps[12];
          if (lH?.score >= scoreMin && rH?.score >= scoreMin) {
            drawArrow('hip', lH.x, lH.y, rH.x, rH.y);
          }

          // Head direction (ear midpoint → nose) — drawn only when its skeleton
          // toggle is ON, matching the AI-Detect column gating.
          const nose = kps[0], lEar = kps[3], rEar = kps[4];
          if (skeletonShowHeadDirectionRef.current && nose?.score >= scoreMin && ((lEar?.score >= scoreMin) || (rEar?.score >= scoreMin))) {
            const earX = lEar?.score >= scoreMin && rEar?.score >= scoreMin ? (lEar.x + rEar.x) / 2 : (lEar?.score >= scoreMin ? lEar.x : rEar!.x);
            const earY = lEar?.score >= scoreMin && rEar?.score >= scoreMin ? (lEar.y + rEar.y) / 2 : (lEar?.score >= scoreMin ? lEar.y : rEar!.y);
            drawArrow('head', earX, earY, nose.x, nose.y);
          }

          // Foot direction arrows — REAL toe keypoints only (appended at index
          // 17+ by AI Track / AI Detect). No estimate arrows: absent data means
          // absent arrow. Drawn only when the Foot line skeleton toggle is ON.
          if (footLinesDrawOn()) {
            const namedToe = (nm: string) => {
              for (let fi = 17; fi < kps.length; fi++) {
                const c = kps[fi];
                if (c?.name === nm && c.score >= 0.3) return c;
              }
              return null;
            };

            const lA = kps[15];
            const lToe = namedToe('left_foot_index');
            if (lA?.score >= scoreMin && lToe) {
              drawArrow('lfoot', lA.x, lA.y, lToe.x + (lToe.x - lA.x) * 0.15, lToe.y + (lToe.y - lA.y) * 0.15);
            }

            const rA = kps[16];
            const rToe = namedToe('right_foot_index');
            if (rA?.score >= scoreMin && rToe) {
              drawArrow('rfoot', rA.x, rA.y, rToe.x + (rToe.x - rA.x) * 0.15, rToe.y + (rToe.y - rA.y) * 0.15);
            }
          }

          // Racket angle (dominant wrist → extended past wrist). Gated on the
          // wrist alone, matching the AI-Detect column's own gate (page.tsx
          // ~5295) — NOT the elbow too. The elbow is often low-confidence at
          // contact (the hitting arm extended/occluded), which used to leave
          // the column showing a value with no line drawn/draggable for it.
          // When the elbow IS available it still drives the extension
          // direction (unchanged); otherwise a default extension is drawn so
          // there is always something for the coach to drag-correct.
          const lW = kps[9], rW = kps[10], lE = kps[7], rE = kps[8];
          {
            const bodyCenter = (lS?.score >= scoreMin && rS?.score >= scoreMin) ? (lS.x + rS.x) / 2 : 0;
            const domW = (rW?.score >= scoreMin && lW?.score >= scoreMin) ? (Math.abs(rW.x - bodyCenter) > Math.abs(lW.x - bodyCenter) ? rW : lW) : (rW?.score >= scoreMin ? rW : lW);
            const domE = (rW?.score >= scoreMin && lW?.score >= scoreMin) ? (Math.abs(rW.x - bodyCenter) > Math.abs(lW.x - bodyCenter) ? rE : lE) : (rW?.score >= scoreMin ? rE : lE);
            if (domW?.score >= scoreMin) {
              const tipX = domE?.score >= scoreMin ? domW.x + (domW.x - domE.x) * 0.8 : domW.x;
              const tipY = domE?.score >= scoreMin ? domW.y + (domW.y - domE.y) * 0.8 : domW.y + vH * 0.08;
              drawArrow('racket', domW.x, domW.y, tipX, tipY);
            }
          }

          ctx.restore();
        }

        // ── Racket auto-detect preview (green dashed = suggested region) ─
        const rsNorm = racketSuggestNormRef.current;
        if (
          rsNorm &&
          activeToolRef.current === 'objectMultiplier' &&
          !objMultRegionRef.current &&
          dw > 0 &&
          dh > 0
        ) {
          ctx.save();
          ctx.translate(dx, dy);
          ctx.strokeStyle = 'rgba(34,197,94,0.95)';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([10, 5]);
          ctx.strokeRect(rsNorm.x * dw, rsNorm.y * dh, rsNorm.w * dw, rsNorm.h * dh);
          ctx.setLineDash([]);
          ctx.restore();
        }

        // ── Ball trail overlay ───────────────────────────────────────────
        if (ballTrailEnabledRef.current && video) {
          if (ballTrackRef.current.length > 0) {
            drawRealtimeBallTrail(
              ctx,
              ballTrackRef.current,
              video.currentTime,
              ballTrailModeRef.current,
              dx, dy, dw, dh,
              vW, vH,
            );
          } else if (cachedBallRef.current.length > 0) {
            const curFrame = Math.round(video.currentTime * 30);
            drawBallTrailOnCanvas(ctx, cachedBallRef.current, curFrame, ballTrailModeRef.current, dx, dy, dw, dh);
          }
        }

        // ── Racket multiplier overlay ─────────────────────────────────────
        if (racketTrailRef.current && video && vW > 0) {
          ctx.save();
          ctx.translate(dx, dy);
          drawRacketMultiplier(ctx, racketTrailRef.current, vW, vH, dw, dh);
          ctx.restore();
        }

        // Webcam PiP — default lower-right; move/resize with Select tool or pinch (touch)
        const webcam = webcamVideoRef?.current;
        const showWebcamPip =
          webcamActiveRef.current &&
          // Hidden during a tab/window-share recording only (the engine stamps
          // the webcam itself there). In a monitor share this PiP is what the
          // screen grab records, so it stays visible — see
          // suppressWebcamPipWhileRecording.
          !(isRecordingRef.current && suppressPipWhileRecordingRef.current) &&
          webcam &&
          webcam.videoWidth > 0 &&
          webcam.readyState >= 1 &&
          webcamPipModeRef.current !== 'hidden';
        if (showWebcamPip) {
          let pip = webcamPipRectRef.current;
          if (!pip.w || !pip.h) {
            pip = defaultWebcamPipRect(W, H, webcamPipBottomInsetRef.current);
            webcamPipRectRef.current = pip;
          }
          pip = clampWebcamPip(pip, W, H, webcamPipBottomInsetRef.current);
          webcamPipRectRef.current = pip;
          if (webcamPipMobileChromeRef.current) queuePipUiSync();
          const cx2 = pip.x;
          const cy2 = pip.y;
          const camW = pip.w;
          const camH = pip.h;
          ctx.save();
          // SCREEN SPACE. The PiP rect, its hit test and its drag all live in canvas CSS px
          // (see the priority router in onPointerDown). Without this reset the PiP was drawn
          // inside the zoom/pan transform set up above, so after a zoom it was scaled and
          // moved with the video while its handles stayed where they were: unreachable.
          // At zoom 1, no pan, this is the identical transform, so nothing changes there.
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.globalAlpha = webcamOpacityRef.current;

          const maskCanvas = webcamMaskRef.current;
          const useCutout =
            webcamCutoutRef.current && maskCanvas && maskCanvas.width > 0 && maskCanvas.height > 0;

          const drawPipPixels = () => {
            if (useCutout) {
              ctx.save();
              ctx.translate(cx2 + camW, cy2);
              ctx.scale(-1, 1);
              ctx.drawImage(maskCanvas, 0, 0, camW, camH);
              ctx.restore();
            } else {
              ctx.drawImage(webcam, cx2, cy2, camW, camH);
            }
          };

          if (useCutout) {
            drawPipPixels();
          } else if (webcamPipModeRef.current === 'circle') {
            const r = Math.min(camW, camH) / 2;
            const centerX = cx2 + camW / 2;
            const centerY = cy2 + camH / 2;
            ctx.beginPath();
            ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
            ctx.clip();
            drawPipPixels();
          } else {
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(cx2, cy2, camW, camH, 10);
            else ctx.rect(cx2, cy2, camW, camH);
            ctx.clip();
            drawPipPixels();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = 'rgba(255,255,255,0.35)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(cx2, cy2, camW, camH, 10);
            else ctx.rect(cx2, cy2, camW, camH);
            ctx.stroke();
          }

          // PiP hover / selection chrome
          const pipSelected = webcamPipSelectedRef.current;
          const pipHovered = webcamPipHoveredRef.current;
          if (pipSelected || pipHovered) {
            ctx.save();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = pipSelected ? '#007AFF' : 'rgba(0,122,255,0.55)';
            ctx.lineWidth = pipSelected ? 2.5 : 1.5;
            if (webcamPipModeRef.current === 'circle') {
              const r = Math.min(camW, camH) / 2;
              ctx.beginPath();
              ctx.arc(cx2 + camW / 2, cy2 + camH / 2, r, 0, Math.PI * 2);
              ctx.stroke();
            } else {
              ctx.beginPath();
              if (ctx.roundRect) ctx.roundRect(cx2, cy2, camW, camH, 10);
              else ctx.rect(cx2, cy2, camW, camH);
              ctx.stroke();
            }
            ctx.restore();
          }
          if (pipSelected) {
            const hsz = WEBCAM_PIP_HANDLE / 2;
            ctx.save();
            ctx.fillStyle = 'rgba(255,255,255,0.9)';
            ctx.strokeStyle = '#007AFF';
            ctx.lineWidth = 1.5;
            const corners: Array<[number, number]> = [
              [cx2, cy2],
              [cx2 + camW, cy2],
              [cx2, cy2 + camH],
              [cx2 + camW, cy2 + camH],
            ];
            for (const [hx, hy] of corners) {
              ctx.fillRect(hx - hsz, hy - hsz, WEBCAM_PIP_HANDLE, WEBCAM_PIP_HANDLE);
              ctx.strokeRect(hx - hsz, hy - hsz, WEBCAM_PIP_HANDLE, WEBCAM_PIP_HANDLE);
            }
            ctx.restore();
          }
          ctx.restore();
        }

        // Completed strokes + marks in progress: constant size on screen at every zoom (lib/markScale.ts).
        const markK = counterZoomScale(zoomRef.current);
        const mctx = constantSizeContext(ctx, markK);
        setMarkScale(markK);
        const jointBallR = jointNodeRadius(videoBoundsRef.current.dw, videoBoundsRef.current.dh);
        try {
        // The swing path's time range follows the video's clock (undefined without one: drawn as before).
        const drawingsTime = drawingVideoTime();
        for (const s of strokesRef.current) drawStroke(mctx, s, animTickRef.current, jointBallR, drawingsTime);

        // Active (in-progress) stroke
        if (activeStrokeRef.current) drawStroke(mctx, activeStrokeRef.current, animTickRef.current, jointBallR);

        // Swing path being drawn
        if (swingDrawingRef.current && swingPtsRef.current.length > 0) {
          const pts = swingPtsRef.current;
          const opts = drawingOptsRef.current;
          drawSmoothPath(mctx, pts, opts.color, opts.lineWidth, 0.8, opts.dashed ?? false, opts.arrowAtEnd === true, circleSpinningRef.current);
        }

        // Manual swing path being drawn
        if (manualSwingActiveRef.current && manualSwingPtsRef.current.length > 0) {
          const pts = manualSwingPtsRef.current;
          const opts = drawingOptsRef.current;
          drawSmoothPath(mctx, pts, opts.color, opts.lineWidth, 0.8, opts.dashed ?? false, opts.arrowAtEnd === true, circleSpinningRef.current);
        }

        // Joint chain in progress
        if (jointChainActiveRef.current && jointChainPtsRef.current.length > 0) {
          const pts = jointChainPtsRef.current;
          const cursor = jointChainCursorRef.current;
          const opts = drawingOptsRef.current;
          const previewNodes = cursor ? [...pts, cursor] : pts;
          drawJointChainStroke(
            mctx,
            {
              tool: 'jointChain',
              nodes: previewNodes,
              color: opts.color,
              lw: opts.lineWidth,
              opacity: 0.85,
              dashed: opts.dashed,
              spinning: circleSpinningRef.current || undefined,
            },
            animTickRef.current,
            jointBallR,
          );
        }
        } finally { setMarkScale(1); }

        // Locked angle measurements
        for (const m of angleMeasRef.current) drawAngleMeas(ctx, m);

        // Live angle preview
        const live = liveAngleRef.current;
        if (live) {
          if (live.phase === 2) {
            drawLiveAnglePrev(ctx, live);
          } else {
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(255,215,0,0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(live.v.x, live.v.y);
            ctx.lineTo(live.p1.x, live.p1.y);
            ctx.stroke();
            ctx.restore();
          }
        }

        // ── Select tool highlight ────────────────────────────────────────
        const sel = selectionRef.current;
        if (sel) {
          let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
          if (sel.kind === 'stroke') {
            const s = strokesRef.current[sel.idx];
            if (s) {
              if (s.tool === 'pen' || s.tool === 'swingPath' || s.tool === 'manualSwing') {
                const pts = (s as StrokePen | StrokeSwing).pts;
                if (pts.length > 0) {
                  x0 = Math.min(...pts.map(p => p.x)); y0 = Math.min(...pts.map(p => p.y));
                  x1 = Math.max(...pts.map(p => p.x)); y1 = Math.max(...pts.map(p => p.y));
                }
              } else if (s.tool === 'jointChain') {
                const jc = s as StrokeJointChain;
                if (jc.nodes.length > 0) {
                  x0 = Math.min(...jc.nodes.map((p) => p.x));
                  y0 = Math.min(...jc.nodes.map((p) => p.y));
                  x1 = Math.max(...jc.nodes.map((p) => p.x));
                  y1 = Math.max(...jc.nodes.map((p) => p.y));
                }
              } else if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle') {
                const l = s as StrokeLine | StrokeArrow;
                x0 = Math.min(l.p1.x, l.p2.x); y0 = Math.min(l.p1.y, l.p2.y);
                x1 = Math.max(l.p1.x, l.p2.x); y1 = Math.max(l.p1.y, l.p2.y);
              } else if (s.tool === 'circle' || s.tool === 'bodyCircle') {
                const el = s as StrokeEllipse;
                x0 = el.cx - el.rx; y0 = el.cy - el.ry;
                x1 = el.cx + el.rx; y1 = el.cy + el.ry;
              } else if (s.tool === 'rect' || s.tool === 'triangle') {
                const sh = s as StrokeRect | StrokeTriangle;
                x0 = sh.cx - sh.rx; y0 = sh.cy - sh.ry;
                x1 = sh.cx + sh.rx; y1 = sh.cy + sh.ry;
              } else if (s.tool === 'text') {
                // MEASURED, not guessed. This branch used to hardcode a fixed
                // 160x34 box (pos.x-20, pos.y-24 .. pos.x+140, pos.y+10) that
                // had nothing to do with the actual text, while the resize hit
                // test read the measured getTextBBox — so the handles were drawn
                // tens of pixels from where a click on them was accepted, and a
                // text box could not be resized at all. This is now identical to
                // the 'textResize' branch below, which also stops the box
                // jumping the moment a drag starts.
                const bb = getTextBBox(s as StrokeText);
                x0 = bb.x0; y0 = bb.y0;
                x1 = bb.x1; y1 = bb.y1;
              }
            }
          } else if (sel.kind === 'angle') {
            const m = angleMeasRef.current[sel.idx];
            if (m) {
              x0 = Math.min(m.v.x, m.p1.x, m.p2.x);
              y0 = Math.min(m.v.y, m.p1.y, m.p2.y);
              x1 = Math.max(m.v.x, m.p1.x, m.p2.x);
              y1 = Math.max(m.v.y, m.p1.y, m.p2.y);
            }
          } else if (sel.kind === 'textResize') {
            const s = strokesRef.current[sel.idx];
            if (s && s.tool === 'text') {
              const bb = getTextBBox(s as StrokeText);
              x0 = bb.x0; y0 = bb.y0;
              x1 = bb.x1; y1 = bb.y1;
            }
          } else if (sel.kind === 'jointNode') {
            const jc = strokesRef.current[sel.idx] as StrokeJointChain | undefined;
            if (jc && jc.nodes.length > 0) {
              x0 = Math.min(...jc.nodes.map((p) => p.x));
              y0 = Math.min(...jc.nodes.map((p) => p.y));
              x1 = Math.max(...jc.nodes.map((p) => p.x));
              y1 = Math.max(...jc.nodes.map((p) => p.y));
              const n = jc.nodes[sel.nodeIdx];
              if (n) {
                ctx.save();
                ctx.strokeStyle = '#FFD700';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(n.x, n.y, jointNodeRadius(videoBoundsRef.current.dw, videoBoundsRef.current.dh) + JOINT_NODE_RING_GAP, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
              }
            }
          }
          if (x1 > x0 || y1 > y0) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255,215,0,0.95)';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.strokeRect(
              x0 - SEL_BOX_PAD, y0 - SEL_BOX_PAD,
              (x1 - x0) + SEL_BOX_PAD * 2, (y1 - y0) + SEL_BOX_PAD * 2,
            );
            ctx.setLineDash([]);
            // Draw corner resize handles for text strokes
            const isTextSel = (sel.kind === 'stroke' || sel.kind === 'textResize') &&
              strokesRef.current[sel.idx]?.tool === 'text';
            if (isTextSel) {
              const HANDLE_SZ = 7;
              ctx.fillStyle = '#FFD700';
              ctx.strokeStyle = '#000';
              ctx.lineWidth = 1;
              // Must match textResizeHandleHit's corners exactly — same box, same
              // padding. See SEL_BOX_PAD.
              const corners = [
                [x0 - SEL_BOX_PAD, y0 - SEL_BOX_PAD], [x1 + SEL_BOX_PAD, y0 - SEL_BOX_PAD],
                [x0 - SEL_BOX_PAD, y1 + SEL_BOX_PAD], [x1 + SEL_BOX_PAD, y1 + SEL_BOX_PAD],
              ];
              for (const [hx, hy] of corners) {
                ctx.fillRect(hx - HANDLE_SZ / 2, hy - HANDLE_SZ / 2, HANDLE_SZ, HANDLE_SZ);
                ctx.strokeRect(hx - HANDLE_SZ / 2, hy - HANDLE_SZ / 2, HANDLE_SZ, HANDLE_SZ);
              }
            }
            ctx.restore();
          }
        }

        // ── Style-mode selection indicator: STATIC, deliberately ───────────
        // Purely "which mark is this" — not the mark's own style. It does NOT
        // touch strokesRef/angleMeasRef and does NOT redraw the mark itself:
        // if the coach also has Pulse on for this mark, that marching-dash
        // animation is entirely the unmodified "Completed strokes" /
        // "Locked angle measurements" loops above rendering the mark's own
        // `spinning` field — this box is a second, independent layer on top
        // that never varies over time, so the two read as clearly separate:
        // "this is selected" (static) vs. "this mark pulses" (its own style).
        //
        // Earlier iterations tried to make THIS box itself pulse/glow to
        // solve visibility, which conflated the two concepts. Static, with
        // enough contrast to read at a glance, is what was actually asked
        // for both times: once before pulse was ever discussed, and again
        // now, after pulse turned out to mean something else entirely.
        const ctxTarget = contextualTargetRef.current;
        if (ctxTarget) {
          const bb = contextualTargetBBox(ctxTarget);
          if (bb) {
            const px = bb.x0 - 8, py = bb.y0 - 8;
            const pw = (bb.x1 - bb.x0) + 16, ph = (bb.y1 - bb.y0) + 16;
            ctx.save();
            ctx.globalAlpha = 1;
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
            ctx.lineCap = 'butt';
            ctx.lineJoin = 'miter';

            // Light fill so the selected region reads immediately, even
            // before the eye picks out the border.
            ctx.fillStyle = 'rgba(0,122,255,0.12)';
            ctx.fillRect(px, py, pw, ph);
            // Solid blue border...
            ctx.strokeStyle = '#0A84FF';
            ctx.lineWidth = 2;
            ctx.strokeRect(px, py, pw, ph);
            // ...plus a thin white inset line, so the box still reads on a
            // similarly-blue patch of video (grass, sky, a blue jersey).
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 2, py + 2, pw - 4, ph - 4);

            const HZ = 7;
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#0A84FF';
            ctx.lineWidth = 1.5;
            for (const [hx, hy] of [
              [px, py], [px + pw, py], [px, py + ph], [px + pw, py + ph],
            ]) {
              ctx.fillRect(hx - HZ / 2, hy - HZ / 2, HZ, HZ);
              ctx.strokeRect(hx - HZ / 2, hy - HZ / 2, HZ, HZ);
            }
            ctx.restore();
          }
        }

        // ── StroMotion rubber-band region selection ───────────────────────
        if (isSelectingStroRegionRef.current && stroRegionStartRef.current && stroRegionCurrentRef.current) {
          const p1 = stroRegionStartRef.current;
          const p2 = stroRegionCurrentRef.current;
          const rx = Math.min(p1.x, p2.x), ry = Math.min(p1.y, p2.y);
          const rw = Math.abs(p2.x - p1.x), rh = Math.abs(p2.y - p1.y);
          ctx.save();
          ctx.strokeStyle = '#007AFF';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 5]);
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.fillStyle = 'rgba(53,103,154,0.12)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.setLineDash([]);
          ctx.restore();
        }

        // ── Active crop region (for export/recording) ─────────────────────
        if (cropRegionRef.current) {
          const cr = cropRegionRef.current;
          const rx = cr.x * W;
          const ry = cr.y * H;
          const rw = cr.w * W;
          const rh = cr.h * H;
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 140, 0, 0.95)';
          ctx.lineWidth = 2;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.fillStyle = 'rgba(255, 140, 0, 0.06)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.restore();
        }

        // ── Precision touch cursor + ripple (inside zoom/pan transform) ───
        if (precisionTouchDrawRef.current) {
          const tgt = precisionCrosshairTargetRef.current;
          let disp = precisionCrosshairDisplayRef.current;
          if (
            tgt &&
            (precisionAnchorPointerIdRef.current !== null || precisionHoverActiveRef.current)
          ) {
            if (!disp) {
              disp = { ...tgt };
              precisionCrosshairDisplayRef.current = disp;
            } else {
              const k = 0.42;
              disp.x += (tgt.x - disp.x) * k;
              disp.y += (tgt.y - disp.y) * k;
            }
          }

          let cursorAlpha = 0;
          if (precisionAnchorPointerIdRef.current !== null || precisionHoverActiveRef.current) {
            cursorAlpha = 1;
          } else if (precisionFadeStartRef.current !== null) {
            cursorAlpha = Math.max(
              0,
              1 - (performance.now() - precisionFadeStartRef.current) / PRECISION_CURSOR_FADE_MS,
            );
            if (cursorAlpha <= 0.02) {
              precisionFadeStartRef.current = null;
              precisionCrosshairDisplayRef.current = null;
              precisionCrosshairTargetRef.current = null;
            }
          }

          const drawPt = disp ?? tgt;
          // Counter the zoom about the crosshair's own centre: constant size on screen.
          const curInv = counterZoomScale(zoomRef.current);
          if (drawPt && cursorAlpha > 0.04) {
            const px = drawPt.x;
            const py = drawPt.y;
            ctx.save();
            ctx.translate(px, py);
            ctx.scale(curInv, curInv);
            ctx.translate(-px, -py);
            ctx.globalAlpha = cursorAlpha;
            ctx.strokeStyle = 'rgba(0,0,0,0.55)';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(px, py, 10, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,0.98)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(px, py, 10, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(px - 12, py);
            ctx.lineTo(px + 12, py);
            ctx.moveTo(px, py - 12);
            ctx.lineTo(px, py + 12);
            ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.96)';
            ctx.beginPath();
            ctx.arc(px, py, 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          const rip = precisionRippleRef.current;
          if (rip) {
            const elapsed = performance.now() - rip.t0;
            if (elapsed > PRECISION_RIPPLE_MS) {
              precisionRippleRef.current = null;
            } else {
              const t = elapsed / PRECISION_RIPPLE_MS;
              const r = 12 + t * 36;
              const a = (1 - t) * 0.55 * cursorAlpha;
              ctx.save();
              ctx.translate(rip.x, rip.y);
              ctx.scale(curInv, curInv);
              ctx.translate(-rip.x, -rip.y);
              ctx.globalAlpha = a;
              ctx.strokeStyle = 'rgba(255,255,255,0.9)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(rip.x, rip.y, r, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        // ── AI Track: which player is followed (READ-ONLY overlay) ─────────
        // A box + "Following locked player" while a locked pass runs, and the
        // same tag above the skeleton inside tracks that pass produced. Drawn
        // from aiTrackFollowRef / the baked track; never writes a pose.
        if (video && vW > 0 && vH > 0) {
          const sx = dw / vW, sy = dh / vH;
          const drawTag = (b: { x0: number; y0: number; x1: number; y1: number }, label: string, withBox: boolean) => {
            const x0 = dx + b.x0 * sx, y0 = dy + b.y0 * sy, x1 = dx + b.x1 * sx, y1 = dy + b.y1 * sy;
            ctx.save();
            if (withBox) {
              ctx.strokeStyle = 'rgba(52, 199, 89, 0.95)';
              ctx.lineWidth = 2;
              ctx.setLineDash([6, 4]);
              ctx.strokeRect(x0 - 6, y0 - 6, x1 - x0 + 12, y1 - y0 + 12);
              ctx.setLineDash([]);
            }
            ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            const tw = ctx.measureText(label).width;
            const tx = Math.max(dx, Math.min(dx + dw - tw - 12, (x0 + x1) / 2 - tw / 2 - 6));
            const ty = Math.max(dy, y0 - 30);
            ctx.fillStyle = 'rgba(52, 199, 89, 0.92)';
            ctx.fillRect(tx, ty, tw + 12, 20);
            ctx.fillStyle = '#fff';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, tx + 6, ty + 10);
            ctx.restore();
          };
          // AI Analytics effects (READ-ONLY, lib/analytics/overlay.ts): drawn in video px through the same
          // rect as the tag below; a throw must never break the render loop.
          const aiDraw = aiAnalyticsOverlayRef.current;
          // The picture rect for the AI Analytics picker, kept even with nothing drawn yet (2026-12-16: "Player to follow" is
          // tapped BEFORE the first analysis, when there is no overlay, and the tap was dropped).
          aiMapRef.current = { dx, dy, sx, sy };
          if (aiDraw) {
            ctx.save();
            try {
              aiDraw(ctx, video.currentTime, {
                dx, dy, sx, sy,
                // The app's own AI Track skeleton look (same function, same skeleton settings), read-only.
                skeleton: (c, kps) => {
                  c.save();
                  c.translate(dx, dy);
                  drawSkeletonOverlay(c, kps, vW, vH, dw, dh, {
                    showAngles: false,
                    showHeadLine: skeletonShowHeadLineRef.current,
                    showHeadDirection: skeletonShowHeadDirectionRef.current,
                    showFootLine: footLinesDrawOn(),
                    classicColors: skeletonClassicColorsRef.current,
                    parts: skeletonPartsRef.current,
                  });
                  c.restore();
                },
              });
            } catch { /* skip this frame's effects */ }
            ctx.restore();
          }
          if (racketOverlayRef.current) {
            ctx.save();
            try { racketOverlayRef.current(ctx, video.currentTime, { dx, dy, sx, sy }); } catch { /* skip this frame */ }
            ctx.restore();
          }
          const follow = aiTrackFollowRef.current;
          if (follow && bakingRef.current) {
            drawTag(follow.box, follow.label, true);
          } else if (
            skeletonAuthorised && skeletonDimsOk && !bakingRef.current &&
            !exactPoseLockRef.current && poseModeRef.current === 'live'
          ) {
            const track = findBakedTrack(video.currentTime);
            if (track?.locked) {
              // Shown for 3 s when a locked track comes into view, then hidden (bug list 4a: it covered the video for minutes).
              const seen = lockedTagSeenRef.current;
              const now = performance.now();
              if (!seen || seen.track !== track) lockedTagSeenRef.current = { track, since: now };
              const tb = poseBox(lookupBakedPose(video.currentTime));
              if (tb && now - (lockedTagSeenRef.current?.since ?? now) < 3000) drawTag(tb, 'Following locked player', false);
            } else {
              lockedTagSeenRef.current = null;
            }
          }
        }

        // ── Outline eraser cursor preview ──────────────────────────────────
        // ARMED IS NOT ENOUGH. The guard used to be size>0 + the tool being in
        // OUTLINE_ERASER_TOOLS, and that set is nearly every tool — so after
        // erasing once the red circle followed the coach into Select, Line and
        // Pen and never left. Clearing the position on a tool change did not
        // help: the hover tracker further down re-set it on the very next mouse
        // move (measured: 824 red pixels back on screen one move after the
        // switch, with sizeRef still 15).
        //
        // The state that actually means "the eraser owns this gesture" is
        // STYLE MODE (where the Erase toggle lives and is visible) or an erase
        // drag already in flight. Outside those the eraser is armed but out of
        // sight, and a cursor for an invisible mode is just a stuck artefact.
        const eraserR = outlineEraserSizeRef.current;
        const eraserPos = outlineEraserPosRef.current;
        const eraserTool = activeToolRef.current;
        const eraserOwnsGesture = styleModeRef.current || outlineErasingIdxRef.current >= 0;
        if (
          eraserR > 0 && eraserPos &&
          (eraserTool === 'erase' || (eraserOwnsGesture && OUTLINE_ERASER_TOOLS.has(eraserTool)))
        ) {
          ctx.save();
          ctx.globalAlpha = 0.35;
          ctx.fillStyle = 'rgba(255, 59, 48, 0.25)';
          ctx.beginPath();
          ctx.arc(eraserPos.x, eraserPos.y, eraserR, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 0.8;
          ctx.strokeStyle = 'rgba(255, 59, 48, 0.7)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(eraserPos.x, eraserPos.y, eraserR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // ── Undo zoom/pan transform ───────────────────────────────────────
        ctx.restore();

        // The DOM reset pill (below) appears only while zoomed: flip its state on change only.
        const zoomedNow = zoomRef.current !== 1.0 || panXRef.current !== 0 || panYRef.current !== 0;
        if (zoomedNow !== zoomedUiRef.current) {
          zoomedUiRef.current = zoomedNow;
          setZoomedUi(zoomedNow);
        }
        // Draw zoom level indicator (outside transform, fixed in corner)
        if (zoomRef.current !== 1.0 || panXRef.current !== 0 || panYRef.current !== 0) {
          const label = `${Math.round(zoomRef.current * 100)}%`;
          ctx.save();
          ctx.font = 'bold 12px -apple-system, sans-serif';
          const m = ctx.measureText(label);
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(8, 8, m.width + 12, 22);
          ctx.fillStyle = '#fff';
          ctx.fillText(label, 14, 24);
          ctx.restore();
        }

        // ── Data column (draggable + resizable, persistent when active) ──
        const ownItems = measurementColumnRef.current;
        if (ownItems !== null) {
          const s = mcScaleRef.current, inVideo = columnInVideoRef.current;
          const mcItems = inVideo ? liveColumnRows(ownItems, lookupBakedPose(videoRef.current?.currentTime ?? 0)) : ownItems;
          const place = columnOnScreen(mcPosRef.current, s, ownItems.length, W, H, inVideo, videoBoundsRef.current);
          const mcW = place.w, mcH = place.h, mcX = Math.round(place.x), mcY = Math.round(place.y);
          // Shared with the generated video (drawExportOverlay `dataColumn`): same look.
          drawDataColumnBox(ctx, mcItems, mcTitleRef.current || 'DATA COLUMN', mcX, mcY, s, mcSelectedRef.current);

          // Report the column's live CSS-pixel rect so the HTML +/- buttons
          // anchor to it exactly (tracks drag + resize in real time). Convert
          // canvas-internal px → CSS px via the element's on-screen scale.
          if (onMeasurementColumnRect) {
            const el = canvasRef.current;
            const rectEl = el?.getBoundingClientRect();
            if (el && rectEl) {
              // mcX/mcY/mcW/mcH are LOGICAL (CSS-unit) coords — divide by the
              // logical size, not el.width (physical, ×dpr since the HiDPI
              // change; using it shifted the +/- buttons far off-position).
              const csx = rectEl.width / (cssW(el) || 1);
              const csy = rectEl.height / (cssH(el) || 1);
              const next = { x: mcX * csx, y: mcY * csy, w: mcW * csx, h: mcH * csy };
              const prev = lastMcRectRef.current;
              if (!prev || Math.abs(prev.x - next.x) > 0.5 || Math.abs(prev.y - next.y) > 0.5 || Math.abs(prev.w - next.w) > 0.5 || Math.abs(prev.h - next.h) > 0.5) {
                lastMcRectRef.current = next;
                onMeasurementColumnRect(next);
              }
            }
          }
        } else if (onMeasurementColumnRect && lastMcRectRef.current) {
          lastMcRectRef.current = null;
          onMeasurementColumnRect(null);
        }

        // ── Watermark (bottom-left of the VIDEO, clear of the dock) ───────
        // Stays here, LAST and after the zoom/pan transform is undone, so it is
        // pinned and sits above the skeleton, drawings, PiP and data column.
        // Everything that captures THIS canvas — Generate's recordReplayToMp4,
        // the Motion Layer export, snapshot screenshots — inherits this call.
        //
        // Anchored to dx/dy/dw/dh, the LETTERBOXED VIDEO RECT, not to the canvas.
        // The canvas is the whole video pane; a 16:9 clip in it leaves black bars,
        // and anchoring to the pane put the mark down in the bottom bar — outside
        // the picture, and underneath the playback dock that covers that strip.
        // `maxBottomY` then nudges it clear of the controls; on a surface with no
        // dock the clamp never binds.
        if (watermarkModeRef.current !== 'off') {
          drawVideoWatermark(ctx, W, H, {
            x: dx, y: dy, w: dw, h: dh,
            maxBottomY: dockTopRef.current,
            scale: watermarkModeRef.current === 'small' ? 0.55 : 1,
          });
        }

        if (renderWaitersRef.current.length > 0) {
          const waiters = renderWaitersRef.current.splice(0);
          waiters.forEach((resolve) => resolve());
        }
      };

      rafRef.current = requestAnimationFrame(render);
      return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Pointer helpers ────────────────────────────────────────────────────

    // ── Unified coordinate mapping (single source of truth) ─────────────────
    // clientToCanvasPx: client px → canvas device-pixel space (NO zoom/pan).
    //   Used by screen-space overlays such as the webcam PiP rect.
    // clientToLogical: client px → logical canvas space (inverse zoom/pan).
    //   Used by all drawing / selection / measurement coordinates.
    // The precision crosshair Y-offset is intentionally NOT part of either
    // function — it is owned by the precision override layer alone.
    const clientToCanvasPx = (clientX: number, clientY: number): Pt => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left) * (cssW(canvas) / rect.width),
        y: (clientY - rect.top) * (cssH(canvas) / rect.height),
      };
    };

    const clientToLogical = (clientX: number, clientY: number): Pt => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const W = cssW(canvas);
      const H = cssH(canvas);
      const s = clientToCanvasPx(clientX, clientY);
      return {
        x: (s.x - (W / 2 + panXRef.current)) / zoomRef.current + W / 2,
        y: (s.y - (H / 2 + panYRef.current)) / zoomRef.current + H / 2,
      };
    };

    const getPos = (e: React.PointerEvent<HTMLCanvasElement>): Pt =>
      clientToLogical(e.clientX, e.clientY);

    const pressureWidth = (e: React.PointerEvent<HTMLCanvasElement>): number => {
      const base = drawingOptsRef.current.lineWidth;
      return e.pointerType === 'pen' && e.pressure > 0
        ? Math.max(1, base * e.pressure * 2.5)
        : base;
    };

    const getPosFromClientXY = (clientX: number, clientY: number): Pt =>
      clientToLogical(clientX, clientY);

    const commitObjectMultiplierFromPts = useCallback((p1: Pt, p2: Pt) => {
      if (racketSuggestTimerRef.current) {
        clearTimeout(racketSuggestTimerRef.current);
        racketSuggestTimerRef.current = null;
      }
      racketSuggestNormRef.current = null;
      setRacketHudOpen(false);
      const { dx, dy, dw, dh } = videoBoundsRef.current;
      if (dw > 0 && dh > 0) {
        const x = Math.max(0, Math.min(1, (Math.min(p1.x, p2.x) - dx) / dw));
        const y = Math.max(0, Math.min(1, (Math.min(p1.y, p2.y) - dy) / dh));
        const w = Math.max(0, Math.min(1 - x, Math.abs(p2.x - p1.x) / dw));
        const h = Math.max(0, Math.min(1 - y, Math.abs(p2.y - p1.y) / dh));
        if (w > 0.01 && h > 0.01) {
          objMultRegionRef.current = { x, y, w, h };
          onObjMultRegionSelectedRef.current?.();
        }
      }
      isSelectingObjMultRegionRef.current = false;
      objMultRegionStartRef.current = null;
      objMultRegionCurrentRef.current = null;
      isDraggingRef.current = false;
      setObjMultOverlayPx(null);
      objMultOverlayDownRef.current = null;
      renderDirtyRef.current = true;
    }, []);

    const logicalPtToClient = (pt: Pt): { clientX: number; clientY: number } => {
      const canvas = canvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      const W = cssW(canvas);
      const H = cssH(canvas);
      const sx = (pt.x - W / 2) * zoomRef.current + W / 2 + panXRef.current;
      const sy = (pt.y - H / 2) * zoomRef.current + H / 2 + panYRef.current;
      return {
        clientX: rect.left + (sx * rect.width) / W,
        clientY: rect.top + (sy * rect.height) / H,
      };
    };

    const boundsCenterForContextual = (target: ContextualTarget): Pt | null => {
      if (target.kind === 'stroke') {
        const s = strokesRef.current[target.idx];
        if (!s) return null;
        if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle') {
          const sl = s as StrokeLine;
          return { x: (sl.p1.x + sl.p2.x) / 2, y: (sl.p1.y + sl.p2.y) / 2 };
        }
        if (
          s.tool === 'circle' || s.tool === 'bodyCircle' ||
          s.tool === 'rect' || s.tool === 'triangle'
        ) {
          const el = s as StrokeEllipse;
          return { x: el.cx, y: el.cy };
        }
        if (s.tool === 'jointChain') {
          const jc = s as StrokeJointChain;
          if (jc.nodes.length === 0) return null;
          const xs = jc.nodes.map((n) => n.x);
          const ys = jc.nodes.map((n) => n.y);
          return {
            x: (Math.min(...xs) + Math.max(...xs)) / 2,
            y: (Math.min(...ys) + Math.max(...ys)) / 2,
          };
        }
        return null;
      }
      const m = angleMeasRef.current[target.idx];
      return m ? { x: m.v.x, y: m.v.y } : null;
    };

    const buildContextualSnapshot = (target: ContextualTarget): ContextualStyleSnapshot => {
      const opts = drawingOptsRef.current;
      if (target.kind === 'stroke') {
        const s = strokesRef.current[target.idx];
        if (!s || s.tool === 'text') {
          return DEFAULT_CONTEXTUAL_SNAPSHOT;
        }
        const styled = s as StrokeLine;
        return {
          color: styled.color,
          lineWidth: styled.lw,
          opacity: strokeOpacity(styled),
          dashed: styled.dashed ?? false,
          spinning: styled.spinning ?? false,
          outlineEraserEnabled:
            outlineEraserSizeRef.current > 0 && outlineErasingIdxRef.current === target.idx,
          outlineEraserSize: outlineEraserSizeRef.current,
        };
      }
      const m = angleMeasRef.current[target.idx];
      if (!m) return DEFAULT_CONTEXTUAL_SNAPSHOT;
      return {
        color: m.color ?? opts.color,
        lineWidth: m.lw ?? opts.lineWidth,
        opacity: strokeOpacity(m),
        dashed: m.dashed ?? false,
        spinning: m.spinning ?? false,
        outlineEraserEnabled: false,
        outlineEraserSize: outlineEraserSizeRef.current,
      };
    };

    const closeContextualStyle = useCallback(() => {
      // No pushHistory() here. Every style change already wrote its own entry
      // (applyContextualChange: push the first, rewrite the rest), so pushing
      // again on close appended a byte-identical duplicate — and a duplicate
      // entry is exactly what makes Ctrl+Z look dead, since the first press
      // steps onto a state indistinguishable from the current one.
      contextualTargetRef.current = null;
      contextualDirtyRef.current = false;
      onStyleSelectionChangeRef.current?.(null);
      if (
        selectionRef.current?.kind === 'stroke' ||
        selectionRef.current?.kind === 'angle' ||
        selectionRef.current?.kind === 'jointNode'
      ) {
        selectionRef.current = null;
      }
      renderDirtyRef.current = true;
    }, []);

    /**
     * Select a committed mark for restyling: this is the piece that was missing.
     *
     * contextualTargetRef was declared but never assigned, so the whole
     * contextual-style path was dead code — applyContextualChange returned at
     * `if (!target) return`. Everything downstream (snapshot builder, patch
     * applier) already existed and is reused verbatim; this just gives it a
     * target and hands the mark's current style to the toolbar so its colour /
     * thickness controls show — and edit — THAT mark.
     */
    const openContextualStyle = useCallback((target: ContextualTarget) => {
      if (target.kind === 'stroke') {
        const s = strokesRef.current[target.idx];
        if (!s || !isStyleableStrokeTool(s.tool)) return;
      } else if (!angleMeasRef.current[target.idx]) {
        return;
      }
      contextualTargetRef.current = target;
      contextualDirtyRef.current = false;
      onStyleSelectionChangeRef.current?.(buildContextualSnapshot(target));
      renderDirtyRef.current = true;
      emitTourSignal('style-mark-selected');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const notifyDrawCommitted = useCallback(() => {
      onDrawCommittedRef.current?.();
    }, []);

    const applyContextualChange = useCallback((patch: Partial<ContextualStyleSnapshot>) => {
      const target = contextualTargetRef.current;
      if (!target) return;

      if (patch.outlineEraserSize !== undefined) {
        outlineEraserSizeRef.current = patch.outlineEraserSize;
        onOutlineEraserSizeChange?.(patch.outlineEraserSize);
      }

      if (patch.outlineEraserEnabled === false) {
        outlineErasingIdxRef.current = -1;
        outlineEraserSizeRef.current = 0;
        onOutlineEraserSizeChange?.(0);
      } else if (patch.outlineEraserEnabled === true && target.kind === 'stroke') {
        const size = patch.outlineEraserSize ?? (outlineEraserSizeRef.current < 5 ? 15 : outlineEraserSizeRef.current);
        outlineEraserSizeRef.current = size;
        outlineErasingIdxRef.current = target.idx;
        onOutlineEraserSizeChange?.(size);
      }

      if (target.kind === 'stroke') {
        const strokes = [...strokesRef.current];
        const raw = strokes[target.idx];
        if (!raw || raw.tool === 'text') return;
        const s = { ...raw } as StrokeLine;
        if (patch.color !== undefined) s.color = patch.color;
        if (patch.lineWidth !== undefined) s.lw = patch.lineWidth;
        if (patch.opacity !== undefined) s.opacity = patch.opacity;
        if (patch.dashed !== undefined) s.dashed = patch.dashed;
        if (patch.spinning !== undefined) s.spinning = patch.spinning || undefined;
        strokes[target.idx] = s as Stroke;
        strokesRef.current = strokes;
      } else {
        const angles = [...angleMeasRef.current];
        const m = { ...angles[target.idx] };
        if (patch.color !== undefined) m.color = patch.color;
        if (patch.lineWidth !== undefined) m.lw = patch.lineWidth;
        if (patch.opacity !== undefined) m.opacity = patch.opacity;
        if (patch.dashed !== undefined) m.dashed = patch.dashed;
        if (patch.spinning !== undefined) m.spinning = patch.spinning || undefined;
        angles[target.idx] = m;
        angleMeasRef.current = angles;
      }

      // Undo integration. history[historyIdx] is always "what is on screen", so
      // the first change of a selection PUSHES the post-change state (leaving
      // the pre-change state one step back, where Ctrl+Z finds it) and every
      // later change of the same selection rewrites that entry. One selection =
      // one undo step, no matter how many slider ticks it took.
      //
      // Only the patches that actually mutate a stroke/angle count. The eraser
      // toggle and its size live in refs outside both collections, so recording
      // them would append an entry identical to the previous one — the dead
      // Ctrl+Z press this file already had to fix once.
      const mutatedGeometry =
        patch.color !== undefined || patch.lineWidth !== undefined ||
        patch.opacity !== undefined || patch.dashed !== undefined ||
        patch.spinning !== undefined;
      if (!mutatedGeometry) {
        onStyleSelectionChangeRef.current?.(buildContextualSnapshot(target));
        renderDirtyRef.current = true;
        return;
      }
      if (contextualDirtyRef.current) {
        replaceHistoryTop();
      } else {
        contextualDirtyRef.current = true;
        pushHistory();
      }

      onStyleSelectionChangeRef.current?.(buildContextualSnapshot(target));
      renderDirtyRef.current = true;
      emitTourSignal('style-changed');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onOutlineEraserSizeChange, pushHistory, replaceHistoryTop]);

    // Reached from the imperative handle (declared far above this point), so it
    // goes through a ref rather than a direct lexical reference.
    useEffect(() => { applyContextualChangeRef.current = applyContextualChange; }, [applyContextualChange]);

    const precisionToolUsesToggleDownUp = (t: ToolType): boolean =>
      t === 'erase' ||
      t === 'pen' ||
      t === 'line' ||
      t === 'arrow' ||
      t === 'arrowAngle' ||
      t === 'circle' ||
      t === 'bodyCircle' ||
      t === 'rect' ||
      t === 'triangle';

    // ── Finish swing path ──────────────────────────────────────────────────

    const finishSwingPath = useCallback(() => {
      if (longPressRef.current) clearTimeout(longPressRef.current);
      const pts = swingPtsRef.current;
      if (pts.length > 0) {
        const opts = drawingOptsRef.current;
        strokesRef.current = [
          ...strokesRef.current,
          {
            tool: 'swingPath',
            pts: [...pts],
            color: opts.color,
            lw: opts.lineWidth,
            dashed: opts.dashed ?? false,
            arrowAtEnd: opts.arrowAtEnd === true,
            spinning: circleSpinningRef.current || undefined,
            times: clickTimes(swingTimesRef.current, pts.length),
          },
        ];
        pushHistory();
      }
      swingPtsRef.current = [];
      swingTimesRef.current = [];
      swingDrawingRef.current = false;
    }, [pushHistory]);

    const finishManualSwingPath = useCallback(() => {
      const pts = manualSwingPtsRef.current;
      if (pts.length > 0) {
        const opts = drawingOptsRef.current;
        strokesRef.current = [
          ...strokesRef.current,
          {
            tool: 'manualSwing',
            pts: [...pts],
            color: opts.color,
            lw: opts.lineWidth,
            dashed: opts.dashed ?? false,
            arrowAtEnd: opts.arrowAtEnd === true,
            spinning: circleSpinningRef.current || undefined,
            times: clickTimes(manualSwingTimesRef.current, pts.length),
          },
        ];
        pushHistory();
      }
      manualSwingPtsRef.current = [];
      manualSwingTimesRef.current = [];
      manualSwingActiveRef.current = false;
      lastClickTimeRef.current = 0;
      lastClickPosRef.current = null;
    }, [pushHistory]);

    const finishJointChain = useCallback(() => {
      const pts = jointChainPtsRef.current;
      if (pts.length >= 2) {
        const opts = drawingOptsRef.current;
        strokesRef.current = [
          ...strokesRef.current,
          {
            tool: 'jointChain',
            nodes: [...pts],
            color: opts.color,
            lw: opts.lineWidth,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          },
        ];
        pushHistory();
        notifyDrawCommitted();
      }
      jointChainPtsRef.current = [];
      jointChainActiveRef.current = false;
      jointChainCursorRef.current = null;
      setJointChainUiActive(false);
      lastClickTimeRef.current = 0;
      lastClickPosRef.current = null;
    }, [pushHistory, notifyDrawCommitted]);

    // ── Select tool: hit-test + drag any object ────────────────────────────

    const distToSegment = (p: Pt, a: Pt, b: Pt): number => {
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const apx = p.x - a.x;
      const apy = p.y - a.y;
      const denom = abx * abx + aby * aby;
      const t = denom > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / denom)) : 0;
      const cx = a.x + t * abx;
      const cy = a.y + t * aby;
      return Math.hypot(p.x - cx, p.y - cy);
    };

    const getTextBBox = (tx: StrokeText): { x0: number; y0: number; x1: number; y1: number } => {
      const canvas = canvasRef.current;
      if (!canvas) return { x0: tx.pos.x, y0: tx.pos.y - tx.fontSize, x1: tx.pos.x + 100, y1: tx.pos.y };
      const ctx = canvas.getContext('2d')!;
      ctx.font = `bold ${tx.fontSize}px Inter, sans-serif`;
      const metrics = ctx.measureText(tx.text || ' ');
      const w = metrics.width;
      const h = tx.fontSize;
      return { x0: tx.pos.x, y0: tx.pos.y - h, x1: tx.pos.x + w, y1: tx.pos.y };
    };

    const textResizeHandleHit = (tx: StrokeText, pos: Pt): 'tl' | 'tr' | 'bl' | 'br' | null => {
      const bb = getTextBBox(tx);
      // INFLATED BY SEL_BOX_PAD, because that is where the handles are actually
      // drawn. Testing the bare bbox corners put every target SEL_BOX_PAD*sqrt(2)
      // = 8.49px from the handle the coach can see, just outside the old 8px
      // radius, so all four corners were unhittable even once the box itself was
      // right.
      const corners: Array<{ id: 'tl' | 'tr' | 'bl' | 'br'; x: number; y: number }> = [
        { id: 'tl', x: bb.x0 - SEL_BOX_PAD, y: bb.y0 - SEL_BOX_PAD },
        { id: 'tr', x: bb.x1 + SEL_BOX_PAD, y: bb.y0 - SEL_BOX_PAD },
        { id: 'bl', x: bb.x0 - SEL_BOX_PAD, y: bb.y1 + SEL_BOX_PAD },
        { id: 'br', x: bb.x1 + SEL_BOX_PAD, y: bb.y1 + SEL_BOX_PAD },
      ];
      for (const c of corners) {
        if (Math.hypot(pos.x - c.x, pos.y - c.y) <= TEXT_HANDLE_HIT_R) return c.id;
      }
      return null;
    };

    const hitTestStroke = (s: Stroke, pos: Pt): number => {
      if (s.tool === 'jointChain') {
        const jc = s as StrokeJointChain;
        if (jc.nodes.length === 0) return Infinity;
        let best = Infinity;
        for (let i = 0; i < jc.nodes.length - 1; i++) {
          best = Math.min(best, distToSegment(pos, jc.nodes[i], jc.nodes[i + 1]));
        }
        for (const n of jc.nodes) {
          best = Math.min(best, Math.hypot(pos.x - n.x, pos.y - n.y) - jointNodeRadius(videoBoundsRef.current.dw, videoBoundsRef.current.dh));
        }
        return best;
      }
      if (s.tool === 'pen' || s.tool === 'swingPath' || s.tool === 'manualSwing') {
        const pts = (s as StrokePen | StrokeSwing).pts;
        if (pts.length === 0) return Infinity;
        // A swing path outside its time range is not on screen: it cannot be picked.
        if (s.tool !== 'pen' && !swingPathVisibleAt((s as StrokeSwing).times, drawingVideoTime())) return Infinity;
        let best = Infinity;
        for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(pos, pts[i], pts[i + 1]));
        best = Math.min(best, Math.hypot(pos.x - pts[0].x, pos.y - pts[0].y));
        return best;
      }
      if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle') {
        const l = s as StrokeLine | StrokeArrow;
        return distToSegment(pos, l.p1, l.p2);
      }
      if (s.tool === 'circle' || s.tool === 'bodyCircle') {
        const el = s as StrokeEllipse;
        const rx = Math.max(1, el.rx);
        const ry = Math.max(1, el.ry);
        const nx = (pos.x - el.cx) / rx;
        const ny = (pos.y - el.cy) / ry;
        const d = Math.abs(Math.hypot(nx, ny) - 1);
        return d * Math.max(rx, ry);
      }
      if (s.tool === 'rect') {
        const r = s as StrokeRect;
        const x0 = r.cx - r.rx, x1 = r.cx + r.rx;
        const y0 = r.cy - r.ry, y1 = r.cy + r.ry;
        const cx = Math.max(x0, Math.min(x1, pos.x));
        const cy = Math.max(y0, Math.min(y1, pos.y));
        const outside = (pos.x < x0 || pos.x > x1 || pos.y < y0 || pos.y > y1);
        return outside ? Math.hypot(pos.x - cx, pos.y - cy) : Math.min(
          Math.abs(pos.x - x0),
          Math.abs(pos.x - x1),
          Math.abs(pos.y - y0),
          Math.abs(pos.y - y1),
        );
      }
      if (s.tool === 'triangle') {
        const t = s as StrokeTriangle;
        const v1: Pt = { x: t.cx, y: t.cy - t.ry };
        const v2: Pt = { x: t.cx + t.rx, y: t.cy + t.ry };
        const v3: Pt = { x: t.cx - t.rx, y: t.cy + t.ry };
        return Math.min(
          distToSegment(pos, v1, v2),
          distToSegment(pos, v2, v3),
          distToSegment(pos, v3, v1),
        );
      }
      if (s.tool === 'text') {
        const tx = s as StrokeText;
        const bb = getTextBBox(tx);
        const cx = Math.max(bb.x0, Math.min(bb.x1, pos.x));
        const cy = Math.max(bb.y0, Math.min(bb.y1, pos.y));
        const inside = pos.x >= bb.x0 && pos.x <= bb.x1 && pos.y >= bb.y0 && pos.y <= bb.y1;
        return inside ? 0 : Math.hypot(pos.x - cx, pos.y - cy);
      }
      return Infinity;
    };

    /**
     * The mark under the pointer, or null — Style mode's hit-test.
     *
     * Same distance functions as the Select tool (hitTestStroke covers line /
     * arrow / pen segment proximity, shape outlines, and the text bounding
     * box; angles use vertex + both legs), so "what did I click" means the
     * same thing in both. Iterates BACK-TO-FRONT so the topmost (last-drawn)
     * mark wins an overlap: distances tie at 0 wherever two filled shapes
     * overlap, and a strict `<` otherwise keeps the one painted underneath.
     */
    const pickStyleTarget = (pos: Pt): ContextualTarget | null => {
      let best: ContextualTarget | null = null;
      let bestDist = SELECT_HIT_T;
      for (let i = strokesRef.current.length - 1; i >= 0; i--) {
        const s = strokesRef.current[i];
        if (!isStyleableStrokeTool(s.tool)) continue;
        const d = hitTestStroke(s, pos);
        if (d < bestDist) {
          bestDist = d;
          best = { kind: 'stroke', idx: i };
        }
      }
      for (let i = angleMeasRef.current.length - 1; i >= 0; i--) {
        const m = angleMeasRef.current[i];
        const d = Math.min(
          Math.hypot(pos.x - m.v.x, pos.y - m.v.y),
          distToSegment(pos, m.v, m.p1),
          distToSegment(pos, m.v, m.p2),
        );
        if (d < bestDist) {
          bestDist = d;
          best = { kind: 'angle', idx: i };
        }
      }
      return best;
    };

    /**
     * Nearest stroke the OUTLINE ERASER may cut, or -1.
     *
     * Same distance-to-outline test the tool-specific eraser branches use, but
     * over every eligible stroke rather than the ones matching the active tool,
     * because in Style mode the active tool is whatever the coach last drew with
     * (usually Select) and says nothing about what they are pointing at.
     */
    const pickOutlineEraserTarget = (pos: Pt): number => {
      let bestIdx = -1;
      let bestD = Infinity;
      strokesRef.current.forEach((s2, i) => {
        if (!OUTLINE_ERASER_STROKES.has(s2.tool)) return;
        const d = hitTestStroke(s2, pos);
        const strokeLw = (s2 as { lw?: number }).lw ?? 2;
        if (d < bestD && d < 36 + strokeLw * 0.75) {
          bestD = d;
          bestIdx = i;
        }
      });
      return bestIdx;
    };

    /**
     * Add one eraser dot to stroke `idx` and latch it as the stroke being erased.
     * Returns false when the stroke cannot carry eraser dots.
     */
    const applyOutlineEraserDot = (idx: number, pos: Pt): boolean => {
      const s2 = strokesRef.current[idx];
      if (!s2 || !OUTLINE_ERASER_STROKES.has(s2.tool)) return false;
      const dot: EraserDot = { x: pos.x, y: pos.y, radius: outlineEraserSizeRef.current };
      const prev = (s2 as { eraserStrokes?: EraserDot[] }).eraserStrokes ?? [];
      strokesRef.current = [
        ...strokesRef.current.slice(0, idx),
        { ...s2, eraserStrokes: [...prev, dot] } as Stroke,
        ...strokesRef.current.slice(idx + 1),
      ];
      outlineErasingIdxRef.current = idx;
      outlineEraserPosRef.current = pos;
      renderDirtyRef.current = true;
      return true;
    };

    /**
     * Bounding box of a style-selected mark, in logical px.
     *
     * Drives the static selection indicator only — WHICH mark the toolbar's
     * controls are about to change, nothing about the mark's own style. Kept
     * separate from the Select tool's transient drag highlight (which reads
     * selectionRef and clears on pointer-up) because a style selection has to
     * outlive the click that made it, and because reusing selectionRef for
     * that would leave it non-null across a later pointer-up, where
     * onPointerUp's selection branch returns early and would swallow the
     * commit of a brand-new drawing.
     */
    const contextualTargetBBox = (
      target: ContextualTarget,
    ): { x0: number; y0: number; x1: number; y1: number } | null => {
      if (target.kind === 'angle') {
        const m = angleMeasRef.current[target.idx];
        if (!m) return null;
        return {
          x0: Math.min(m.v.x, m.p1.x, m.p2.x),
          y0: Math.min(m.v.y, m.p1.y, m.p2.y),
          x1: Math.max(m.v.x, m.p1.x, m.p2.x),
          y1: Math.max(m.v.y, m.p1.y, m.p2.y),
        };
      }
      const s = strokesRef.current[target.idx];
      if (!s) return null;
      if (s.tool === 'pen' || s.tool === 'swingPath' || s.tool === 'manualSwing') {
        const pts = (s as StrokePen | StrokeSwing).pts;
        if (pts.length === 0) return null;
        return {
          x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)),
          x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)),
        };
      }
      if (s.tool === 'jointChain') {
        const jc = s as StrokeJointChain;
        if (jc.nodes.length === 0) return null;
        return {
          x0: Math.min(...jc.nodes.map((p) => p.x)), y0: Math.min(...jc.nodes.map((p) => p.y)),
          x1: Math.max(...jc.nodes.map((p) => p.x)), y1: Math.max(...jc.nodes.map((p) => p.y)),
        };
      }
      if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle') {
        const l = s as StrokeLine | StrokeArrow;
        return {
          x0: Math.min(l.p1.x, l.p2.x), y0: Math.min(l.p1.y, l.p2.y),
          x1: Math.max(l.p1.x, l.p2.x), y1: Math.max(l.p1.y, l.p2.y),
        };
      }
      if (s.tool === 'circle' || s.tool === 'bodyCircle' || s.tool === 'rect' || s.tool === 'triangle') {
        const el = s as StrokeEllipse;
        return { x0: el.cx - el.rx, y0: el.cy - el.ry, x1: el.cx + el.rx, y1: el.cy + el.ry };
      }
      if (s.tool === 'text') {
        return getTextBBox(s as StrokeText);
      }
      return null;
    };

    const translateStroke = (s: Stroke, dx: number, dy: number): Stroke => {
      if (s.tool === 'jointChain') {
        const jc = s as StrokeJointChain;
        return {
          ...jc,
          nodes: jc.nodes.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        };
      }
      if (s.tool === 'pen' || s.tool === 'swingPath' || s.tool === 'manualSwing') {
        return { ...s, pts: (s as StrokePen | StrokeSwing).pts.map((p) => ({ x: p.x + dx, y: p.y + dy })) } as Stroke;
      }
      if (s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle') {
        const l = s as StrokeLine | StrokeArrow;
        return { ...s, p1: { x: l.p1.x + dx, y: l.p1.y + dy }, p2: { x: l.p2.x + dx, y: l.p2.y + dy } } as Stroke;
      }
      if (s.tool === 'circle' || s.tool === 'bodyCircle' || s.tool === 'rect' || s.tool === 'triangle') {
        const anyS = s as any;
        return { ...s, cx: anyS.cx + dx, cy: anyS.cy + dy } as Stroke;
      }
      if (s.tool === 'text') {
        const tx = s as StrokeText;
        return { ...s, pos: { x: tx.pos.x + dx, y: tx.pos.y + dy } } as Stroke;
      }
      return s;
    };

    // ── Erase near a point ─────────────────────────────────────────────────

    const webcamPipHitTest = useCallback((pos: Pt): 'tl' | 'tr' | 'bl' | 'br' | 'inside' | 'miss' => {
      if (!webcamActiveRef.current || !webcamVideoRef?.current || webcamVideoRef.current.readyState < 1 || webcamVideoRef.current.videoWidth <= 0) {
        return 'miss';
      }
      const canvas = canvasRef.current;
      if (!canvas) return 'miss';
      const cw = cssW(canvas);
      const ch = cssH(canvas);
      let pip = webcamPipRectRef.current;
      if (!pip.w || !pip.h) pip = defaultWebcamPipRect(cw, ch, webcamPipBottomInsetRef.current);
      pip = clampWebcamPip(pip, cw, ch, webcamPipBottomInsetRef.current);
      // 16 CSS px is fine for a mouse and far too small for a fingertip, whose
      // contact centroid lands several px off where the coach thinks they tapped.
      // Widen to a 44pt-class target on coarse pointers only (desktop unchanged).
      const coarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const hTol = coarsePointer ? 22 : WEBCAM_PIP_HANDLE_HIT / 2 + 4;
      const corners: Array<{ id: 'tl' | 'tr' | 'bl' | 'br'; x: number; y: number }> = [
        { id: 'tl', x: pip.x, y: pip.y },
        { id: 'tr', x: pip.x + pip.w, y: pip.y },
        { id: 'bl', x: pip.x, y: pip.y + pip.h },
        { id: 'br', x: pip.x + pip.w, y: pip.y + pip.h },
      ];
      for (const c of corners) {
        if (Math.abs(pos.x - c.x) <= hTol && Math.abs(pos.y - c.y) <= hTol) return c.id;
      }
      if (pos.x >= pip.x && pos.x <= pip.x + pip.w && pos.y >= pip.y && pos.y <= pip.y + pip.h) return 'inside';
      return 'miss';
    }, [webcamVideoRef]);

    /**
     * The Eraser tool: cut every outline under the eraser ring.
     *
     * It used to delete whole marks, but nothing in the UI offered it; it is now
     * the Draw list's Eraser, which does what Style's old "Erase part of line"
     * did. Unlike that mode it is not latched to the mark the press started on —
     * a drag across several marks cuts each one it passes over, and a press on
     * empty space just moves the ring. Only marks the ring actually touches get a
     * dot, so a near miss leaves nothing in the saved drawing.
     */
    const eraseAt = useCallback((pos: Pt) => {
      outlineEraserPosRef.current = pos;
      renderDirtyRef.current = true;
      const r = outlineEraserSizeRef.current;
      if (r <= 0) return;
      // lib/eraser.ts: the same ring test and dots as before (radius = the
      // chosen size), pure so it is unit-tested. Cut marks are new objects, so
      // the history entry from before the drag stays intact (one Undo step).
      const { strokes, cut } = eraseUnderRing(strokesRef.current, pos, r, {
        eligible: (s2) => OUTLINE_ERASER_STROKES.has(s2.tool),
        distance: hitTestStroke,
      });
      if (cut.length === 0) return;
      strokesRef.current = strokes;
      outlineErasingIdxRef.current = cut[cut.length - 1];
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Tool primitives (single drawing source of truth) ────────────────────
    // Both real pointer gestures and the precision override layer call these
    // exact functions, so drawing has ONE entry contract regardless of input.

    /** Begin the active tool's stroke/action at a logical point. */
    const beginDrawToolAt = useCallback((pos: Pt, lw: number) => {
      const tool = activeToolRef.current;
      const opts = drawingOptsRef.current;
      switch (tool) {
        case 'pen':
          activeStrokeRef.current = {
            tool: 'pen',
            pts: [pos],
            color: opts.color,
            lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'line':
          dragStartRef.current = pos;
          activeStrokeRef.current = {
            tool: 'line',
            p1: pos,
            p2: pos,
            color: opts.color,
            lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'arrow':
        case 'arrowAngle':
          dragStartRef.current = pos;
          activeStrokeRef.current = {
            tool,
            p1: pos,
            p2: pos,
            color: opts.color,
            lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'circle':
        case 'bodyCircle':
          dragStartRef.current = pos;
          activeStrokeRef.current = {
            tool: tool as 'circle' | 'bodyCircle',
            cx: pos.x, cy: pos.y, rx: 0, ry: 0,
            color: opts.color, lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'rect':
          dragStartRef.current = pos;
          activeStrokeRef.current = {
            tool: 'rect',
            cx: pos.x, cy: pos.y, rx: 0, ry: 0,
            color: opts.color, lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'triangle':
          dragStartRef.current = pos;
          activeStrokeRef.current = {
            tool: 'triangle',
            cx: pos.x, cy: pos.y, rx: 0, ry: 0,
            color: opts.color, lw,
            dashed: opts.dashed ?? false,
            spinning: circleSpinningRef.current || undefined,
          };
          isDraggingRef.current = true;
          break;

        case 'angle':
          if (anglePhaseRef.current === 0) {
            angleVRef.current = pos;
            anglePhaseRef.current = 1;
            setAngleUiPhase(1);
            liveAngleRef.current = { phase: 1, v: pos, p1: pos, cursor: pos };
          } else if (anglePhaseRef.current === 1) {
            angleP1Ref.current = pos;
            anglePhaseRef.current = 2;
            setAngleUiPhase(2);
            liveAngleRef.current = { phase: 2, v: angleVRef.current!, p1: pos, cursor: pos };
          } else {
            const v  = angleVRef.current!;
            const p1 = angleP1Ref.current!;
            angleMeasRef.current = [
              ...angleMeasRef.current,
              {
                v, p1, p2: pos, deg: calcAngleDeg(p1, v, pos),
                color: opts.color,
                lw,
                dashed: opts.dashed ?? false,
                spinning: circleSpinningRef.current || undefined,
              },
            ];
            const commitDeg = calcAngleDeg(p1, v, pos);
            anglePhaseRef.current = 0;
            setAngleUiPhase(0);
            angleVRef.current   = null;
            angleP1Ref.current  = null;
            liveAngleRef.current = null;
            pushHistory();
            notifyDrawCommitted();
            onMeasurementCommitRef.current?.({ type: 'angle', value: Math.round(commitDeg), unit: '°' });
          }
          break;

        case 'swingPath':
          if (!swingDrawingRef.current) {
            swingDrawingRef.current = true;
            swingPtsRef.current = [pos];
            swingTimesRef.current = [drawingVideoTime()];
          } else {
            swingPtsRef.current = [...swingPtsRef.current, pos];
            swingTimesRef.current = [...swingTimesRef.current, drawingVideoTime()];
          }
          if (longPressRef.current) clearTimeout(longPressRef.current);
          longPressRef.current = setTimeout(finishSwingPath, 500);
          break;

        case 'manualSwing': {
          const now = Date.now();
          const last = lastClickPosRef.current;
          const timeSinceLast = now - lastClickTimeRef.current;
          const distSinceLast = last ? Math.hypot(pos.x - last.x, pos.y - last.y) : Infinity;
          // A double click is quick AND in the same place (as the joint chain below), measured in screen pixels:
          // with OR, two fast clicks anywhere or a turning point near the last click ended the path (zoom made 8 px huge).
          const isDoubleClick = timeSinceLast < 400 && distSinceLast * zoomRef.current < 8;

          if (isDoubleClick && manualSwingActiveRef.current) {
            finishManualSwingPath();
          } else {
            if (!manualSwingActiveRef.current) {
              manualSwingActiveRef.current = true;
              manualSwingPtsRef.current = [pos];
              manualSwingTimesRef.current = [drawingVideoTime()];
            } else {
              manualSwingPtsRef.current = [...manualSwingPtsRef.current, pos];
              manualSwingTimesRef.current = [...manualSwingTimesRef.current, drawingVideoTime()];
            }
          }
          lastClickTimeRef.current = now;
          lastClickPosRef.current = pos;
          break;
        }

        case 'jointChain': {
          const now = Date.now();
          const last = lastClickPosRef.current;
          const timeSinceLast = now - lastClickTimeRef.current;
          const distSinceLast = last ? Math.hypot(pos.x - last.x, pos.y - last.y) : Infinity;
          const isDoubleClick = timeSinceLast < 400 && distSinceLast * zoomRef.current < 12; // on the screen, not on the zoomed picture

          if (isDoubleClick && jointChainActiveRef.current) {
            finishJointChain();
          } else {
            if (!jointChainActiveRef.current) {
              jointChainActiveRef.current = true;
              setJointChainUiActive(true);
              jointChainPtsRef.current = [pos];
            } else {
              jointChainPtsRef.current = [...jointChainPtsRef.current, pos];
            }
            jointChainCursorRef.current = pos;
          }
          lastClickTimeRef.current = now;
          lastClickPosRef.current = pos;
          renderDirtyRef.current = true;
          break;
        }

        case 'text': {
          const canvas = canvasRef.current;
          if (!canvas) break;
          // A draft is already open and the coach clicked ELSEWHERE on the canvas
          // (a click on the textarea itself never reaches here — it sits above
          // this canvas as a sibling). Commit what they typed before starting a
          // new one: React reuses the same textarea element when only its
          // position props change, so without this the box would slide to the
          // new spot still carrying the previous text.
          if (newTextDraftRef.current) commitNewTextDraftRef.current?.();
          const { clientX, clientY } = logicalPtToClient(pos);
          const rect = canvas.getBoundingClientRect();
          const scaledFontSize = opts.fontSize * zoomRef.current * (rect.height / cssH(canvas));
          setNewTextDraft({
            pos,
            left: clientX - rect.left,
            top: clientY - rect.top,
            fontSize: scaledFontSize,
            color: opts.color,
          });
          break;
        }

        case 'erase':
          eraseAt(pos);
          isDraggingRef.current = true;
          break;

        case 'ballShadow': {
          const video  = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas) {
            const vW2 = video.videoWidth  || cssW(canvas);
            const vH2 = video.videoHeight || cssH(canvas);
            const sc  = Math.min(cssW(canvas) / vW2, cssH(canvas) / vH2);
            const dw2 = vW2 * sc, dh2 = vH2 * sc;
            const dx2 = (cssW(canvas)  - dw2) / 2;
            const dy2 = (cssH(canvas) - dh2) / 2;
            const nx  = (pos.x - dx2) / dw2;
            const ny  = (pos.y - dy2) / dh2;

            if (ballSampleModeRef.current && nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
              const det = ballDetectRef.current;
              if (det) {
                det.ctx.drawImage(video, 0, 0, det.canvas.width, det.canvas.height);
                try {
                  const px = Math.round(nx * det.canvas.width);
                  const py = Math.round(ny * det.canvas.height);
                  const px2 = Math.max(0, Math.min(det.canvas.width - 2, px));
                  const py2 = Math.max(0, Math.min(det.canvas.height - 2, py));
                  const d = det.ctx.getImageData(px2, py2, 3, 3).data;
                  let rSum = 0, gSum = 0, bSum = 0;
                  for (let k = 0; k < d.length; k += 4) { rSum += d[k]; gSum += d[k+1]; bSum += d[k+2]; }
                  const n9 = d.length / 4;
                  const r = rSum/n9, g = gSum/n9, b = bSum/n9;
                  const rn = r/255, gn = g/255, bn = b/255;
                  const max = Math.max(rn,gn,bn), min = Math.min(rn,gn,bn);
                  let h = 0;
                  if (max !== min) {
                    const d2 = max - min;
                    if (max === rn) h = ((gn-bn)/d2 + (gn < bn ? 6 : 0)) * 60;
                    else if (max === gn) h = ((bn-rn)/d2 + 2) * 60;
                    else h = ((rn-gn)/d2 + 4) * 60;
                  }
                  ballColorRef.current = { hMin: Math.max(0, h - 20), hMax: Math.min(360, h + 20) };
                  onProcessingStatus?.(`Ball color sampled: hue ${Math.round(h)}°`);
                } catch {
                  // cross-origin — ignore
                }
              }
            } else if (nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
              const fi = Math.round(video.currentTime * 30);
              cachedBallRef.current = [
                ...cachedBallRef.current.filter(p => p.frameIndex !== fi),
                { frameIndex: fi, timeSeconds: video.currentTime, nx, ny, radius: 10, confidence: 1 },
              ].sort((a, b) => a.frameIndex - b.frameIndex);
            }
          }
          break;
        }

        default:
          break;
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pushHistory, notifyDrawCommitted, finishSwingPath, finishManualSwingPath, finishJointChain, eraseAt, videoRef, onProcessingStatus]);

    /** Update the in-progress active stroke to a new logical point. */
    const updateActiveStrokeAt = useCallback((pos: Pt) => {
      const active = activeStrokeRef.current;
      if (!active) return;
      if (active.tool === 'pen') {
        (active as StrokePen).pts = [...(active as StrokePen).pts, pos];
      } else if (active.tool === 'line' || active.tool === 'arrow' || active.tool === 'arrowAngle') {
        (active as StrokeLine).p2 = pos;
      } else if (active.tool === 'circle' || active.tool === 'bodyCircle' || active.tool === 'rect' || active.tool === 'triangle') {
        const start = dragStartRef.current;
        if (!start) return;
        const el = active as StrokeEllipse;
        el.cx = (start.x + pos.x) / 2;
        el.cy = (start.y + pos.y) / 2;
        el.rx = Math.abs(pos.x - start.x) / 2;
        el.ry = Math.abs(pos.y - start.y) / 2;
      }
      renderDirtyRef.current = true;
    }, []);

    /** Commit the active stroke (if non-degenerate) into the stroke list. */
    const commitActiveStroke = useCallback(() => {
      isDraggingRef.current = false;
      const active = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (!active) return;
      if (active.tool === 'pen' && (active as StrokePen).pts.length < 1) return;
      if (active.tool === 'circle' || active.tool === 'bodyCircle') {
        if ((active as StrokeEllipse).rx < 2) return;
      } else if (active.tool === 'rect') {
        if ((active as StrokeRect).rx < 2) return;
      } else if (active.tool === 'triangle') {
        if ((active as StrokeTriangle).rx < 2) return;
      } else if (active.tool === 'line' || active.tool === 'arrow' || active.tool === 'arrowAngle') {
        // A tap without a drag is not a line: it left an invisible mark and an Undo step that did nothing.
        const s = active as { p1?: Pt; p2?: Pt };
        if (s.p1 && s.p2 && Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y) * zoomRef.current < 3) { renderDirtyRef.current = true; return; }
      }
      strokesRef.current = [...strokesRef.current, active];
      pushHistory();
      if (isContextualStrokeTool(active.tool)) {
        notifyDrawCommitted();
      }
      emitTourSignal('mark-drawn', { tool: active.tool });
      // Report measurement to the column
      const toolName = active.tool as string;
      if (toolName === 'arrowAngle' || toolName === 'arrow' || toolName === 'ruler' || toolName === 'line') {
        const s = active as any;
        if ((toolName === 'arrowAngle' || toolName === 'arrow') && s.p1 && s.p2) {
          onMeasurementCommitRef.current?.({
            type: 'arrowAngle', value: arrowBearingDeg(s.p1, s.p2), unit: '°',
          });
        } else if (toolName === 'ruler' && s.p1 && s.p2) {
          const dist = Math.round(Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y));
          onMeasurementCommitRef.current?.({ type: 'ruler', value: dist, unit: 'px' });
        } else if (toolName === 'line' && s.p1 && s.p2) {
          onMeasurementCommitRef.current?.({
            type: 'angle', value: arrowBearingDeg(s.p1, s.p2), unit: '°',
          });
        }
      }
    }, [pushHistory, notifyDrawCommitted]);

    /**
     * Discard any tentative single-finger interaction so that claiming a
     * 2-finger pinch never leaves a half-started stroke / pan / selection drag
     * that would commit on release.
     */
    const rollbackTentativeGesture = useCallback(() => {
      activeStrokeRef.current = null;
      isDraggingRef.current = false;
      isPanningRef.current = false;
      panStartRef.current = null;
      outlineErasingIdxRef.current = -1;
      outlineEraserPosRef.current = null;
      selectionRef.current = null;
      webcamPipDragRef.current = null;
    }, []);

    // PiP lives in canvas device-pixel space (overlay, unaffected by zoom/pan),
    // so it maps through canvas-px — NOT the logical-space mapper. Declared here
    // (ahead of the pointer pipeline) so onPointerDown can reference it.
    const getPosFromPointerEvent = useCallback((e: { clientX: number; clientY: number }) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (cssW(canvas) / rect.width),
        y: (e.clientY - rect.top) * (cssH(canvas) / rect.height),
      };
    }, []);

    // ── Pointer down ───────────────────────────────────────────────────────

    // The press on a row of the data column (highlight its line, delete it in delete mode, or edit its value).
    // Run when a tap on the column ends without a move, so a drag from the same spot moves the column instead.
    const columnRowPress = (pos: { x: number; y: number }): boolean => {
      const mcItemsNow = measurementColumnRef.current;
      const canvas = canvasRef.current;
      if (mcItemsNow === null || !canvas) return false;
      const cW = cssW(canvas), cH = cssH(canvas);
      const s = mcScaleRef.current;
      const rowH = Math.round(22 * s);
      const { x: mX, y: mY, w: mW } = columnOnScreen(mcPosRef.current, s, mcItemsNow.length, cW, cH, columnInVideoRef.current, videoBoundsRef.current);
      if (mcItemsNow.length > 0) {
        // Rows render with the text BASELINE at mY + 28*s + i*rowH (fillText
        // draws UPWARD from the baseline, render at 5088). The old floor-from-
        // top band was off by one — a click on a row's text resolved to the
        // row ABOVE it. Round to the nearest rendered baseline so a click
        // anywhere on row i's text/value selects row i.
        const rowIdx = Math.round((pos.y - (mY + Math.round(28 * s))) / rowH);
        if (pos.x >= mX && pos.x <= mX + mW && rowIdx >= 0 && rowIdx < mcItemsNow.length) {
          const item = mcItemsNow[rowIdx];
          // Delete-mode: a row-click removes that measurement.
          if (columnDeleteModeRef.current && onMeasurementItemDeleteRef.current) {
            onMeasurementItemDeleteRef.current(item.id);
            return true;
          }
          // Map the measurement to its overlay line by its STABLE id prefix
          // (ai-sa/ha/hd/lf/rf/ra), NOT a label substring. Substring matching
          // mis-routed 'Shoulder-Hip Diff' (contains "shoulder") and
          // 'Foot Distance' (contains "foot") onto real lines, and rows with no
          // overlay (elbow/knee interior angles, diff, ruler) matched loosely.
          // The id prefix is unambiguous and collision-free.
          const OVERLAY_BY_ID: Record<string, string> = {
            sa: 'shoulder', ha: 'hip', hd: 'head', lf: 'lfoot', rf: 'rfoot', ra: 'racket',
          };
          const oid = item.id.startsWith('ai-')
            ? (OVERLAY_BY_ID[item.id.split('-')[1]] ?? null)
            : null;
          if (oid && showMeasurementOverlaysRef.current) {
            // Toggle: clicking the already-active line clears the selection.
            setActiveOverlay(activeOverlayIdRef.current === oid ? null : oid);
            renderDirtyRef.current = true;
            return true;
          }
          // No matching line (e.g. a note or diff row): fall back to numeric edit.
          if (onMeasurementItemEdit && (item.unit || item.value !== 0)) {
            const newVal = prompt(`Edit ${item.label}:`, String(item.value));
            if (newVal !== null && newVal.trim() !== '') {
              const parsed = readNumber(newVal);
              if (parsed !== null) {
                onMeasurementItemEdit(item.id, parsed);
                return true;
              }
            }
          }
        }
      }
      return false;
    };
    const columnRowPressRef = useRef(columnRowPress);
    columnRowPressRef.current = columnRowPress;


    /** Hands a point (logical canvas coordinates) to the AI Analytics picker as video pixels + the video's time. */
    const deliverAiPick = (lp: Pt) => {
      const pick = aiPickerRef.current, map = aiMapRef.current, video = videoRef.current;
      if (!pick || !map || !video) return;
      pick({ x: (lp.x - map.dx) / map.sx, y: (lp.y - map.dy) / map.sy, time: video.currentTime });
    };

    const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvasEl = e.target as HTMLCanvasElement;
      const toolEarly = activeToolRef.current;

      // ── Normalize: register this pointer in the single active-pointer map ──
      activePointersRef.current.set(e.pointerId, {
        clientX: e.clientX,
        clientY: e.clientY,
        pointerType: e.pointerType,
      });
      const touchPointers = () =>
        [...activePointersRef.current.values()].filter((p) => p.pointerType === 'touch');

      // ── Gesture lock gate ─────────────────────────────────────────────────
      // While the precision anchor owns the gesture, any other finger is a
      // discrete commit tap routed to the precision consumer — never a new
      // consumer, never a pinch.
      if (
        precisionAnchorPointerIdRef.current !== null &&
        e.pointerId !== precisionAnchorPointerIdRef.current
      ) {
        e.preventDefault();
        const ch =
          precisionCrosshairDisplayRef.current ?? precisionCrosshairTargetRef.current;
        precisionTapRef.current.cancel();
        if (ch) precisionCommitRef.current?.(ch);
        return;
      }

      // ── Priority router (rule 1): webcam PiP (Select tool only) ─────────
      // PiP is screen-space → map through canvas-px (NOT logical/zoom space).
      if (webcamActiveRef.current && toolEarly === 'select') {
        const posPip = getPosFromPointerEvent(e);
        const pipHitEarly = webcamPipHitTest(posPip);
        if (pipHitEarly !== 'miss') {
          if (!webcamPipSelectedRef.current) {
            webcamPipSelectedRef.current = true;
            renderDirtyRef.current = true;
            canvasEl.setPointerCapture(e.pointerId);
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          beginWebcamPipDragAt(posPip, pipHitEarly);
          canvasEl.setPointerCapture(e.pointerId);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (webcamPipSelectedRef.current) {
          webcamPipSelectedRef.current = false;
          renderDirtyRef.current = true;
        }
      }

      // ── Priority router (rule 2): two-finger canvas/PiP pinch ─────────────
      // Claimed the instant the 2nd touch arrives (no precision active). Any
      // tentative single-finger consumer the 1st finger started is rolled back.
      //
      // The "(no precision active)" half of that contract was documented but
      // never written: the condition below used to be touch + 2 pointers only.
      // The gate at the top of this handler already routes a 2nd finger to the
      // precision commit while an anchor is HELD, so this was latent rather than
      // live — but the moment no anchor is held (which is exactly the state the
      // off-canvas-crosshair bug left the tool in), a 2nd finger fell through to
      // pinch instead of the precision consumer. Guard it for real.
      if (
        e.pointerType === 'touch' &&
        touchPointers().length === 2 &&
        !precisionTouchDrawRef.current
      ) {
        const tps = touchPointers();
        const cClient = {
          clientX: (tps[0].clientX + tps[1].clientX) / 2,
          clientY: (tps[0].clientY + tps[1].clientY) / 2,
        };
        rollbackTentativeGesture();
        const canvas = canvasRef.current;
        const t1 = { clientX: tps[0].clientX, clientY: tps[0].clientY } as Touch;
        const t2 = { clientX: tps[1].clientX, clientY: tps[1].clientY } as Touch;
        if (
          webcamActiveRef.current &&
          activeToolRef.current === 'select' &&
          canvas &&
          webcamPipHitTest(getPosFromPointerEvent(cClient)) !== 'miss' &&
          tryStartWebcamPinch(t1, t2, canvas)
        ) {
          // PiP pinch (webcamPinchRef now set); handled in onPointerMove.
        } else if (canvas) {
          webcamPinchRef.current = null;
          const rect = canvas.getBoundingClientRect();
          const focalX = (cClient.clientX - rect.left) * (cssW(canvas) / rect.width);
          const focalY = (cClient.clientY - rect.top) * (cssH(canvas) / rect.height);
          canvasPinchRef.current = {
            lastDist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY),
            focalX,
            focalY,
          };
        }
        e.preventDefault();
        return;
      }

      // ── Data column header drag / corner resize ──────────────────────────
      // Checked BEFORE the precision anchor (rule 3), which used to claim every
      // single-finger touch: with precision on the column could not be moved.
      // Touch gets 44 px targets (lib/drawingTools.ts dataColumnHit).
      {
        const mcItemsEarly = measurementColumnRef.current;
        const canvasEarly = canvasRef.current;
        if (mcItemsEarly !== null && canvasEarly && (e.pointerType !== 'mouse' || e.button === 0)) {
          // The column is drawn in SCREEN space (it does not follow zoom or pan), so it is hit-tested, dragged
          // and resized in screen space too. getPos() undoes the zoom/pan: the two only agree at 100% with no pan,
          // which is why the column could not be grabbed or moved once the video was zoomed.
          const posEarly = getPosFromPointerEvent(e);
          const cW = cssW(canvasEarly), cH = cssH(canvasEarly);
          const sc = mcScaleRef.current;
          const { x: mX, y: mY, w: mW, h: mH } = columnOnScreen(mcPosRef.current, sc, mcItemsEarly.length, cW, cH, columnInVideoRef.current, videoBoundsRef.current);
          const hit = dataColumnHit(posEarly, { x: mX, y: mY, w: mW, h: mH }, {
            headerH: Math.round(26 * sc), touch: e.pointerType === 'touch', selected: mcSelectedRef.current, body: true,
          });
          mcTapRef.current = null;
          if (hit) {
            canvasEl.setPointerCapture(e.pointerId);
            mcSelectedRef.current = true;
            if (hit === 'resize') mcResizingRef.current = { startX: posEarly.x, startY: posEarly.y, origScale: sc };
            else {
              // In the video's column the drag starts from where it is shown (it may have been moved clear of the map).
              mcDraggingRef.current = { startX: posEarly.x, startY: posEarly.y, ...(columnInVideoRef.current ? { origX: mX / cW, origY: mY / cH } : { origX: mcPosRef.current.x, origY: mcPosRef.current.y }) };
              // Anywhere on the body: a tap that does not move still presses the row (see onPointerUp).
              if (hit === 'body') mcTapRef.current = { x: posEarly.x, y: posEarly.y, moved: false };
            }
            isDraggingRef.current = true;
            renderDirtyRef.current = true;
            e.preventDefault();
            return;
          }
        }
        // A press anywhere else deselects the column (its handles hide).
        if (mcSelectedRef.current) { mcSelectedRef.current = false; renderDirtyRef.current = true; }
      }

      // ── AI Analytics "Fix the ball" picker: a single tap on the picture is reported to it, not to the tools ──
      // After the data column check (KNOWN_ISSUES 108): the picker took every tap first, so the column could not be moved or
      // resized while Fix the ball was open.
      // Taken on lift (onPointerUp) so a second finger (pinch) or a drag never counts as a pick.
      // With the toolbar's Precision on (a phone), the touch goes to the precision crosshair below instead (anchor finger moves it,
      // a second finger's tap places the point).
      if (aiPickerRef.current && !(precisionTouchDrawRef.current && e.pointerType === 'touch') && (e.pointerType !== 'mouse' || e.button === 0)) {
        aiPickDownRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        e.preventDefault();
        return;
      }

      // ── Priority router (rule 3): precision anchor acquisition ────────────
      // Not for the Select tool: it does not draw, and the anchor used to swallow
      // its tap, so with precision on nothing could be selected or moved.
      // A Motion Layer "Select Area" rubber-band is a modal gesture of its own: while it is armed the drag draws the
      // box, so a latched precision-draw mode must not take the finger as an anchor (it ended the drag with "Selection
      // cancelled" and no box; reproduced in the phone-emulated browser).
      // (The AI Analytics picker, `aiPickerRef`, takes precision whatever tool is active: it owns the picture while it is set.)
      const precisionTouchEligible =
        precisionTouchDrawRef.current &&
        !isSelectingStroRegionRef.current &&
        e.pointerType === 'touch' &&
        (!!aiPickerRef.current || (toolEarly !== 'zoom' && toolEarly !== 'objectMultiplier' && toolEarly !== 'select'));

      if (precisionTouchEligible && precisionAnchorPointerIdRef.current === null) {
        precisionAnchorPointerIdRef.current = e.pointerId;
        precisionTapRef.current.press(performance.now(), e.clientX, e.clientY);
        const ch = clientToLogical(e.clientX, e.clientY - precisionCursorOffsetY());
        precisionCrosshairTargetRef.current = ch;
        precisionCrosshairDisplayRef.current = { ...ch };
        precisionFadeStartRef.current = null;
        canvasEl.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }

      canvasEl.setPointerCapture(e.pointerId);
      const pos  = getPos(e);
      const lw   = pressureWidth(e);
      const tool = activeToolRef.current;
      const opts = drawingOptsRef.current;

      if (
        !styleModeRef.current &&
        contextualTargetRef.current &&
        outlineEraserSizeRef.current <= 0
      ) {
        closeContextualStyle();
      }

      // Sets the skeleton focus from the current pointer position. Returns false
      // if the click was outside the rendered video frame. Pure focus plumbing —
      // no session/lifecycle state is touched here.
      const trySetSkeletonFocus = (): boolean => {
        const video = videoRef.current;
        const bounds = videoBoundsRef.current;
        if (!video || video.videoWidth === 0 || !bounds || bounds.dw <= 0 || bounds.dh <= 0) return false;
        const normX = (pos.x - bounds.dx) / bounds.dw;
        const normY = (pos.y - bounds.dy) / bounds.dh;
        if (normX < 0 || normX > 1 || normY < 0 || normY > 1) return false;
        pendingFocusRef.current = { x: normX, y: normY };
        lockTargetRef.current = { t: video.currentTime, point: { x: normX, y: normY }, box: null, kps: null };
        lockCapturePendingRef.current = 10;
        poseBridgeRef.current?.setFocusPoint({ x: normX, y: normY });
        poseBridgeRef.current?.resetSmoothing();
        liveTrackRef.current?.clear(); // another player
        // Paused: re-run detection on this frame so the pose snaps immediately
        // (the play-loop is idle while paused, so the new focus would otherwise
        // not reach the worker until the next play/seek).
        const fv = videoRef.current;
        // Not while the exact-pose lock is held — see sendFrame: one shared,
        // non-reentrant detector, so a click-to-focus detection landing mid-pass
        // would corrupt the exact pose for whichever frame is in flight.
        if (fv?.paused && !exactPoseLockRef.current) poseBridgeRef.current?.sendFrame(fv);
        skeletonSuppressedRef.current = false;
        renderDirtyRef.current = true;
        return true;
      };

      // ── Active "click-to-focus" SESSION (entered via "NO — click player") ──
      // Highest-priority pointer consumer while open: every click re-aims the
      // skeleton focus and the session STAYS OPEN until the user explicitly
      // confirms (Lock). Runs before pan / overlay / column so none of them can
      // steal the click. Two-finger pinch-zoom is handled earlier, so the coach
      // can still zoom in to aim precisely.
      if (skeletonEnabledRef.current && skeletonWaitingForClickRef.current && !skeletonLockedRef.current) {
        if (trySetSkeletonFocus()) {
          onProcessingStatus?.('Skeleton focused — click again to adjust, or press Lock');
        }
        // Swallow the click either way so pan/zoom/overlay/draw can't hijack it
        // while the session is open. Exited only by the explicit Lock action.
        e.preventDefault();
        return;
      }

      // ── StroMotion rubber-band region selection ──────────────────────────
      if (isSelectingStroRegionRef.current) {
        stroRegionStartRef.current = pos;
        stroRegionCurrentRef.current = pos;
        isDraggingRef.current = true;
        return;
      }

      // Object multiplier selection is handled by a dedicated overlay (see JSX).

      // ── STYLE MODE: the pointer selects a mark. It never draws. ───────────
      // An explicit mode, entered from the toolbar's Style button. It sits here
      // — below the genuinely modal flows above (precision anchor, pinch, the
      // click-to-focus session, StroMotion region select) and ABOVE overlay
      // endpoints, the data column, pan and every draw path — so that while
      // Style mode is on, a click can do exactly one thing: pick the mark to
      // restyle, or clear the selection.
      //
      // The previous attempt made the ACTIVE DRAW TOOL double as the selector,
      // which is why clicking with the Line tool just drew another line: the
      // line tool has no "clicked an existing mark" branch at all, so the press
      // fell straight through to beginDrawToolAt. Owning the pointer up front,
      // in a mode of its own, is what removes that whole class of conflict.
      if (styleModeRef.current) {
        // EXCEPTION: an ARMED outline eraser owns the press.
        //
        // Style mode owning every pointer event is what made "select a mark,
        // style it, then erase part of it" impossible: this early return sat
        // above every outline-eraser branch below, the pointer-move twin sat
        // above the eraser's cursor tracking, and cursorFor already hides the
        // CSS cursor whenever the eraser is armed — so the coach got no cursor
        // at all and no erasing, on the very mark they had just styled.
        //
        // Only the POINTER GATING is released here. styleModeRef, the panel and
        // contextualTargetRef are deliberately left untouched, so the style
        // panel stays open on the same mark throughout.
        if (outlineEraserSizeRef.current > 0 && OUTLINE_ERASER_TOOLS.has(tool)) {
          const eraserIdx = pickOutlineEraserTarget(pos);
          if (eraserIdx >= 0 && applyOutlineEraserDot(eraserIdx, pos)) {
            isDraggingRef.current = true;
            e.preventDefault();
            return;
          }
        }
        const hit = pickStyleTarget(pos);
        if (hit) {
          openContextualStyle(hit);
        } else if (contextualTargetRef.current) {
          closeContextualStyle();
        }
        isDraggingRef.current = false;
        e.preventDefault();
        return;
      }

      // ── Pan: activates immediately on pointer-down with no delay ────────
      // Triggers: middle-click, Space+drag, zoom tool while zoomed,
      // Middle-click, held space, the zoom tool's own drag, or the Pan/Zoom
      // tool with its drag toggle on. Being zoomed is no longer enough on its
      // own — see the shouldPan comment below.
      const zoomed = zoomRef.current > 1;

      // ── Measurement overlay endpoint drag (BEFORE pan/zoom/column) ──────
      // Must run before shouldPan: coaches zoom in precisely when they want to
      // adjust the AI lines, and the pan branch used to swallow the pointer —
      // making the overlays feel un-editable (product rule: AI is always
      // coach-adjustable).
      if (showMeasurementOverlaysRef.current && latestKeypointsRef.current?.length && videoBoundsRef.current) {
        const kps = latestKeypointsRef.current;
        const vb = videoBoundsRef.current;
        const osx = vb.dw / (videoRef.current?.videoWidth || 1);
        const osy = vb.dh / (videoRef.current?.videoHeight || 1);
        const hitR = 26;
        // Perpendicular tolerance for clicking an angle's LINE BODY (not just its
        // endpoint dots). Kept tight so a nearby line can't steal a click; the
        // nearest line (smallest perpendicular distance) wins.
        const LINE_HIT_T = 12;
        const overlayEndpoints: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];
        const sm = 0.2;
        const lS = kps[5], rS = kps[6], lH = kps[11], rH = kps[12];
        const nose = kps[0], lEar = kps[3], rEar = kps[4];
        const lK2 = kps[13], lA2 = kps[15], rK2 = kps[14], rA2 = kps[16];
        const lW2 = kps[9], rW2 = kps[10], lE2 = kps[7], rE2 = kps[8];
        if (lS?.score >= sm && rS?.score >= sm) overlayEndpoints.push({ id: 'shoulder', x1: lS.x, y1: lS.y, x2: rS.x, y2: rS.y });
        if (lH?.score >= sm && rH?.score >= sm) overlayEndpoints.push({ id: 'hip', x1: lH.x, y1: lH.y, x2: rH.x, y2: rH.y });
        // Only when it is drawn: an invisible head line took every drawing that began at the player's face.
        if (skeletonShowHeadDirectionRef.current && nose?.score >= sm && ((lEar?.score >= sm) || (rEar?.score >= sm))) {
          const earX = lEar?.score >= sm && rEar?.score >= sm ? (lEar.x + rEar.x) / 2 : (lEar?.score >= sm ? lEar.x : rEar!.x);
          const earY = lEar?.score >= sm && rEar?.score >= sm ? (lEar.y + rEar.y) / 2 : (lEar?.score >= sm ? lEar.y : rEar!.y);
          overlayEndpoints.push({ id: 'head', x1: earX, y1: earY, x2: nose.x, y2: nose.y });
        }
        // Foot endpoints mirror the DRAWN geometry exactly: real toe keypoints
        // only (no estimate arrows exist anymore, so no estimate hit targets).
        {
          const hitToe = (nm: string) => {
            for (let fi = 17; fi < kps.length; fi++) {
              const c = kps[fi];
              if (c?.name === nm && c.score >= 0.3) return c;
            }
            return null;
          };
          const lToeH = hitToe('left_foot_index');
          if (lA2?.score >= sm && lToeH) {
            overlayEndpoints.push({ id: 'lfoot', x1: lA2.x, y1: lA2.y, x2: lToeH.x + (lToeH.x - lA2.x) * 0.15, y2: lToeH.y + (lToeH.y - lA2.y) * 0.15 });
          }
          const rToeH = hitToe('right_foot_index');
          if (rA2?.score >= sm && rToeH) {
            overlayEndpoints.push({ id: 'rfoot', x1: rA2.x, y1: rA2.y, x2: rToeH.x + (rToeH.x - rA2.x) * 0.15, y2: rToeH.y + (rToeH.y - rA2.y) * 0.15 });
          }
        }
        {
          // Mirrors the render block's gate + fallback exactly (wrist-only,
          // elbow optional) so the hit target always matches the drawn line.
          const bc = (lS?.score >= sm && rS?.score >= sm) ? (lS.x + rS.x) / 2 : 0;
          const dW = (rW2?.score >= sm && lW2?.score >= sm) ? (Math.abs(rW2.x - bc) > Math.abs(lW2.x - bc) ? rW2 : lW2) : (rW2?.score >= sm ? rW2 : lW2);
          const dE = (rW2?.score >= sm && lW2?.score >= sm) ? (Math.abs(rW2.x - bc) > Math.abs(lW2.x - bc) ? rE2 : lE2) : (rW2?.score >= sm ? rE2 : lE2);
          if (dW?.score >= sm) {
            const tipX = dE?.score >= sm ? dW.x + (dW.x - dE.x) * 0.8 : dW.x;
            const tipY = dE?.score >= sm ? dW.y + (dW.y - dE.y) * 0.8 : dW.y + (videoRef.current?.videoHeight || 0) * 0.08;
            overlayEndpoints.push({ id: 'racket', x1: dW.x, y1: dW.y, x2: tipX, y2: tipY });
          }
        }

        // Deleted AI angles can no longer be grabbed or selected.
        if (hiddenOverlayIdsRef.current?.size) {
          for (let i = overlayEndpoints.length - 1; i >= 0; i--) {
            if (hiddenOverlayIdsRef.current.has(overlayEndpoints[i].id)) overlayEndpoints.splice(i, 1);
          }
        }
        // Pick the GLOBALLY nearest endpoint across all overlays (not the first
        // match) so clicking never grabs a different, farther line. If a line is
        // active (column-selected), only that line's endpoints are targetable.
        let bestHit: { ep: typeof overlayEndpoints[number]; endpoint: 'start' | 'end'; dist: number } | null = null;
        const activeId = activeOverlayIdRef.current;
        for (const ep of overlayEndpoints) {
          if (activeId && ep.id !== activeId) continue;
          const adj = overlayAdjustmentsRef.current[ep.id];
          const ax = (ep.x1 + (adj?.dx1 ?? 0)) * osx + vb.dx;
          const ay = (ep.y1 + (adj?.dy1 ?? 0)) * osy + vb.dy;
          const bx = (ep.x2 + (adj?.dx2 ?? 0)) * osx + vb.dx;
          const by = (ep.y2 + (adj?.dy2 ?? 0)) * osy + vb.dy;
          const dA = Math.sqrt((pos.x - ax) ** 2 + (pos.y - ay) ** 2);
          const dB = Math.sqrt((pos.x - bx) ** 2 + (pos.y - by) ** 2);
          if (dA < hitR && (!bestHit || dA < bestHit.dist)) bestHit = { ep, endpoint: 'start', dist: dA };
          if (dB < hitR && (!bestHit || dB < bestHit.dist)) bestHit = { ep, endpoint: 'end', dist: dB };
        }
        // If nothing near an endpoint but an active line exists, allow grabbing
        // its nearest endpoint anywhere on screen (coach selected it deliberately).
        {
          const ep = bestHit?.ep;
          if (ep) {
            const endpoint = bestHit!.endpoint;
            const eid = ep.id;
            setActiveOverlay(eid);
            const baseX = endpoint === 'start' ? ep.x1 : ep.x2;
            const baseY = endpoint === 'start' ? ep.y1 : ep.y2;
            isDraggingRef.current = true;
            draggingOverlayRef.current = { id: eid, endpoint };
            const onMove = (me: PointerEvent) => {
              // Use the SAME zoom/pan-corrected mapper as the grab (getPos ->
              // clientToLogical). getPosFromPointerEvent is canvas-px WITHOUT the
              // zoom/pan inverse, so at zoom>1 / pan!=0 the dragged endpoint
              // teleported by (cursor-W/2)*(zoom-1)+pan on the first move — read
              // by coaches as "the grab landed far from the click".
              const mp = getPosFromClientXY(me.clientX, me.clientY);
              const nx = (mp.x - vb.dx) / osx;
              const ny = (mp.y - vb.dy) / osy;
              const prev = overlayAdjustmentsRef.current[eid] ?? { dx1: 0, dy1: 0, dx2: 0, dy2: 0 };
              if (endpoint === 'start') {
                overlayAdjustmentsRef.current[eid] = { ...prev, dx1: nx - baseX, dy1: ny - baseY };
              } else {
                overlayAdjustmentsRef.current[eid] = { ...prev, dx2: nx - baseX, dy2: ny - baseY };
              }
              renderDirtyRef.current = true;
            };
            const onUp = () => {
              isDraggingRef.current = false;
              draggingOverlayRef.current = null;
              // Release the exclusive selection latch once the edit completes.
              // It is set on every grab (above) and by a column-row click, and
              // gates the hit-test to that one line (if activeId && ep.id!==activeId
              // continue). Never resetting it meant that after editing any line,
              // every OTHER line (e.g. hip) was locked out until the coach
              // re-clicked its column row. Clearing here keeps the deliberate
              // row-select→edit flow (row sets it, this drag clears it) while
              // restoring free grabbing afterwards.
              setActiveOverlay(null);
              // Recompute the angle from the dragged line so the dependent
              // column value follows what the coach drew (video-pixel coords).
              const a = overlayAdjustmentsRef.current[eid] ?? { dx1: 0, dy1: 0, dx2: 0, dy2: 0 };
              const sX = ep.x1 + a.dx1, sY = ep.y1 + a.dy1;
              const eX = ep.x2 + a.dx2, eY = ep.y2 + a.dy2;
              let deg = Math.atan2(eY - sY, eX - sX) * 180 / Math.PI;
              // Shoulder/hip report signed L→R tilt; the rest use a 0–360 heading.
              if (eid !== 'shoulder' && eid !== 'hip') deg = (deg + 360) % 360;
              onOverlayAngleEditRef.current?.(eid, Math.round(deg));
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            e.preventDefault();
            return;
          }
          // FIX 2 — no endpoint was grabbed. If the click lands near a line BODY
          // (within LINE_HIT_T perpendicular px), SELECT that line so lines are
          // easy to hit, not just the small endpoint dots. NEAREST line wins
          // (smallest perpendicular distance), so close/overlapping lines resolve
          // to the intended one and a racket line can't steal a hip/shoulder
          // click. This SELECTS (like a column-row click) rather than dragging —
          // so a mid-line click never teleports an endpoint. Endpoint dragging
          // above is unchanged.
          if (!bestHit) {
            let bestLineId: string | null = null;
            let bestLineDist = LINE_HIT_T;
            for (const ep of overlayEndpoints) {
              const adj = overlayAdjustmentsRef.current[ep.id];
              const ax = (ep.x1 + (adj?.dx1 ?? 0)) * osx + vb.dx;
              const ay = (ep.y1 + (adj?.dy1 ?? 0)) * osy + vb.dy;
              const bx = (ep.x2 + (adj?.dx2 ?? 0)) * osx + vb.dx;
              const by = (ep.y2 + (adj?.dy2 ?? 0)) * osy + vb.dy;
              const dSeg = distToSegment(pos, { x: ax, y: ay }, { x: bx, y: by });
              if (dSeg < bestLineDist) { bestLineDist = dSeg; bestLineId = ep.id; }
            }
            if (bestLineId) {
              setActiveOverlay(bestLineId);
              renderDirtyRef.current = true;
              e.preventDefault();
              return;
            }
          }
        }
      }

      // (Data column header drag + corner resize: handled at the top of this
      // handler, before the precision anchor and before pan.)

      // If the pointer lands on the webcam PiP, preserve PiP drag/resize even
      // when pan mode is active.  We pre-check here so the PiP hit can veto
      // the pan-mode condition inside shouldPan.
      const pipVeto =
        webcamActiveRef.current &&
        tool === 'select' &&
        webcamPipHitTest(getPosFromPointerEvent(e)) !== 'miss';

      /*
       * PANNING IS AN EXPLICIT MODE, NOT A CONSEQUENCE OF BEING ZOOMED.
       *
       * This used to also read:
       *
       *     (zoomed && !isDrawingTool) ||
       *     (zoomed && e.pointerType === 'touch' && !precisionTouchDrawRef.current)
       *
       * which meant that the moment the coach zoomed in, every non-drawing
       * gesture became a pan. The data column was the visible casualty: its
       * header/resize hit-test runs just below this block and mis-compares a
       * LOGICAL-space pointer (getPos inverts zoom/pan) against a SCREEN-space
       * rect (the column is drawn after the transform is undone), so at any
       * zoom != 1 the test missed and the drag fell through to here and panned
       * instead. Removing the implicit clauses means a missed hit-test now does
       * nothing rather than silently doing the wrong thing.
       *
       * What stays: middle-click and held-space are momentary, explicitly-held
       * gestures rather than ambient state, and the zoom tool's own drag.
       */
      const shouldPan =
        !pipVeto && (
          e.button === 1 ||
          spaceHeldRef.current ||
          (tool === 'zoom' && e.button === 0 && zoomed) ||
          // The pan tool, with its drag toggle on. Works at ANY zoom level —
          // no prior zoom-in required.
          (tool === 'pan' && panModeEnabledRef.current) ||
          // The hand toggle in the zoom controls: drag the video at any time, whatever tool is armed.
          (handPanActiveRef.current && e.button === 0)
        );
      if (shouldPan) {
        isPanningRef.current = true;
        panStartRef.current = { x: e.clientX, y: e.clientY, px: panXRef.current, py: panYRef.current };
        e.preventDefault();
        return;
      }

      // The column's header, body and resize corner are hit-tested EARLIER (see "Data column header drag / corner resize");
      // a tap on a row runs in onPointerUp (columnRowPress), so pressing a row no longer swallows a drag.

      // ── Skeleton TOOL: one-shot click to set + lock focus ──────────────
      // Active-session clicks (the "NO — click player" flow) are consumed
      // earlier and stay open; this remaining path is the Skeleton tool's
      // single click-to-lock. Drawing tools / pan take priority over it.
      if (!skeletonLockedRef.current && tool === 'skeleton') {
        if (trySetSkeletonFocus()) {
          onProcessingStatus?.('Skeleton focused on player');
          skeletonWaitingForClickRef.current = false;
          onSkeletonFocusSet?.();
          e.preventDefault();
          return;
        }
      }

      // ── Select tool: stroke / joint selection ───────────────────────────
      if (tool === 'select') {
        // Check if clicking on a text resize handle of a currently-selected text stroke
        const prevSel = selectionRef.current;
        if (prevSel && prevSel.kind === 'stroke') {
          const prevS = strokesRef.current[prevSel.idx];
          if (prevS && prevS.tool === 'text') {
            const corner = textResizeHandleHit(prevS as StrokeText, pos);
            if (corner) {
              selectionRef.current = { kind: 'textResize', idx: prevSel.idx, start: pos, orig: prevS as StrokeText, corner };
              isDraggingRef.current = true;
              return;
            }
          }
        }

        const HIT_T = SELECT_HIT_T;
        const nodeHitR = e.pointerType === 'touch' ? JOINT_NODE_HIT_TOUCH : JOINT_NODE_HIT_POINTER;
        let best: Selection = null;
        let bestDist = Infinity;

        for (let i = strokesRef.current.length - 1; i >= 0; i--) {
          const s = strokesRef.current[i];
          if (s.tool !== 'jointChain') continue;
          const jc = s as StrokeJointChain;
          for (let ni = jc.nodes.length - 1; ni >= 0; ni--) {
            const d = Math.hypot(pos.x - jc.nodes[ni].x, pos.y - jc.nodes[ni].y);
            if (d < nodeHitR && d < bestDist) {
              bestDist = d;
              best = { kind: 'jointNode', idx: i, nodeIdx: ni, start: pos, orig: jc };
            }
          }
        }

        // A press on a node is a HANDLE press: it grabs that one node, the way a
        // text resize handle grabs its corner above. It must not compete with the
        // mark bodies on distance: hitTestStroke scores a chain's nodes as
        // `d - jointNodeRadius(...)`, always below the node pass's `d`, so the whole
        // chain used to win every node press and single-node editing was
        // unreachable (KNOWN_ISSUES 011). A press on a segment away from any node
        // misses the node pass and still selects (and moves) the whole chain.
        if (!best) {
          // Back-to-front so the TOPMOST (last-drawn) mark wins an overlap: the
          // distances tie at 0 anywhere two filled shapes overlap, and a strict
          // `<` keeps whichever was seen first — which, iterating forwards, was
          // the one painted UNDERNEATH the mark the coach was pointing at.
          for (let i = strokesRef.current.length - 1; i >= 0; i--) {
            const d = hitTestStroke(strokesRef.current[i], pos);
            if (d < bestDist) {
              bestDist = d;
              best = { kind: 'stroke', idx: i, start: pos, orig: strokesRef.current[i] };
            }
          }

          for (let i = angleMeasRef.current.length - 1; i >= 0; i--) {
            const m = angleMeasRef.current[i];
            const d = Math.min(
              Math.hypot(pos.x - m.v.x, pos.y - m.v.y),
              distToSegment(pos, m.v, m.p1),
              distToSegment(pos, m.v, m.p2),
            );
            if (d < bestDist) {
              bestDist = d;
              best = { kind: 'angle', idx: i, start: pos, orig: m };
            }
          }
        }

        if (best && bestDist <= HIT_T) {
          if (best.kind === 'stroke' && strokesRef.current[best.idx]?.tool === 'text' && e.pointerType === 'touch') {
            const now = performance.now();
            const lt = lastTextTapRef.current;
            if (
              lt &&
              lt.idx === best.idx &&
              now - lt.t < 420 &&
              Math.hypot(pos.x - lt.x, pos.y - lt.y) < 48
            ) {
              lastTextTapRef.current = null;
              const tx = strokesRef.current[best.idx] as StrokeText;
              const bb = getTextBBox(tx);
              const canvas = canvasRef.current!;
              const rect = canvas.getBoundingClientRect();
              const W = cssW(canvas);
              const H = cssH(canvas);
              const logX = bb.x0;
              const logY = bb.y0;
              const screenX = ((logX - W / 2) * zoomRef.current + W / 2 + panXRef.current) * (rect.width / cssW(canvas));
              const screenY = ((logY - H / 2) * zoomRef.current + H / 2 + panYRef.current) * (rect.height / cssH(canvas));
              const scaledFontSize = tx.fontSize * zoomRef.current * (rect.height / cssH(canvas));
              const bbW = (bb.x1 - bb.x0) * zoomRef.current * (rect.width / cssW(canvas));
              textEditingIdxRef.current = best.idx;
              setTextEditing({
                idx: best.idx,
                left: screenX,
                top: screenY,
                width: Math.max(100, bbW + 20),
                fontSize: scaledFontSize,
                value: tx.text,
                color: tx.color,
              });
              e.preventDefault();
              return;
            }
            lastTextTapRef.current = { idx: best.idx, t: now, x: pos.x, y: pos.y };
          }
          if (best.kind === 'stroke' && outlineEraserSizeRef.current > 0) {
            const hitStroke = strokesRef.current[best.idx];
            const eraserEligible =
              hitStroke &&
              (hitStroke.tool === 'line' ||
                hitStroke.tool === 'arrow' ||
                hitStroke.tool === 'arrowAngle' ||
                hitStroke.tool === 'pen' ||
                hitStroke.tool === 'circle' ||
                hitStroke.tool === 'bodyCircle' ||
                hitStroke.tool === 'rect' ||
                hitStroke.tool === 'triangle');
            if (eraserEligible) {
              const eraserR = outlineEraserSizeRef.current;
              const dot: EraserDot = { x: pos.x, y: pos.y, radius: eraserR };
              const prev = (hitStroke as StrokeLine | StrokePen | StrokeEllipse).eraserStrokes ?? [];
              const updated = { ...hitStroke, eraserStrokes: [...prev, dot] };
              strokesRef.current = [
                ...strokesRef.current.slice(0, best.idx),
                updated,
                ...strokesRef.current.slice(best.idx + 1),
              ];
              outlineErasingIdxRef.current = best.idx;
              outlineEraserPosRef.current = pos;
              selectionRef.current = { kind: 'stroke', idx: best.idx, start: pos, orig: updated as Stroke };
              isDraggingRef.current = true;
              return;
            }
          }
          selectionRef.current = best;
          isDraggingRef.current = true;
          return;
        }

        selectionRef.current = null;
        isDraggingRef.current = false;
        return;
      }

      // Outline eraser: line / arrow / pen
      {
        const eraserR = outlineEraserSizeRef.current;
        if (eraserR > 0 && (tool === 'line' || tool === 'arrow' || tool === 'arrowAngle' || tool === 'pen')) {
          let bestIdx = -1;
          let bestD = Infinity;
          strokesRef.current.forEach((s, i) => {
            if (s.tool !== 'line' && s.tool !== 'arrow' && s.tool !== 'arrowAngle' && s.tool !== 'pen') return;
            const d = hitTestStroke(s, pos);
            const strokeLw = (s as { lw?: number }).lw ?? 2;
            if (d < bestD && d < 36 + strokeLw * 0.75) {
              bestD = d;
              bestIdx = i;
            }
          });
          if (bestIdx >= 0) {
            const hitStroke = strokesRef.current[bestIdx];
            const dot: EraserDot = { x: pos.x, y: pos.y, radius: eraserR };
            const prev = (hitStroke as StrokeLine | StrokeArrow | StrokePen).eraserStrokes ?? [];
            const updated = { ...hitStroke, eraserStrokes: [...prev, dot] };
            strokesRef.current = [
              ...strokesRef.current.slice(0, bestIdx),
              updated,
              ...strokesRef.current.slice(bestIdx + 1),
            ];
            outlineErasingIdxRef.current = bestIdx;
            outlineEraserPosRef.current = pos;
            isDraggingRef.current = true;
            return;
          }
        }
      }

      // Check if clicking near an existing draggable shape
      if (tool === 'circle' || tool === 'bodyCircle' || tool === 'rect' || tool === 'triangle') {
        const eraserR = outlineEraserSizeRef.current;
        const touchShapePad =
          e.pointerType === 'touch' && eraserR > 0 ? Math.max(36, eraserR * 1.35) : 0;
        const hitShape = (pad: number) =>
          strokesRef.current.findIndex((s) => {
            if (s.tool !== 'circle' && s.tool !== 'bodyCircle' && s.tool !== 'rect' && s.tool !== 'triangle') return false;
            const el = s as StrokeEllipse;
            const rx = Math.max(el.rx, 1) + CIRCLE_DRAG_THRESHOLD + pad;
            const ry = Math.max(el.ry, 1) + CIRCLE_DRAG_THRESHOLD + pad;
            const dx2 = pos.x - el.cx;
            const dy2 = pos.y - el.cy;
            return (dx2 * dx2) / (rx * rx) + (dy2 * dy2) / (ry * ry) <= 1;
          });
        let idx = hitShape(0);
        if (idx < 0 && touchShapePad > 0) idx = hitShape(touchShapePad);

        // Outline eraser: start dragging to erase outline segments
        if (idx >= 0 && eraserR > 0) {
          const hitStroke = strokesRef.current[idx];
          const isEligible =
            hitStroke.tool === 'circle' ||
            hitStroke.tool === 'bodyCircle' ||
            hitStroke.tool === 'rect' ||
            hitStroke.tool === 'triangle';
          if (isEligible) {
            const dot: EraserDot = { x: pos.x, y: pos.y, radius: eraserR };
            const prev = (hitStroke as StrokeEllipse | StrokeRect | StrokeTriangle).eraserStrokes ?? [];
            const updated = { ...hitStroke, eraserStrokes: [...prev, dot] };
            strokesRef.current = [
              ...strokesRef.current.slice(0, idx),
              updated,
              ...strokesRef.current.slice(idx + 1),
            ];
            outlineErasingIdxRef.current = idx;
            outlineEraserPosRef.current = pos;
            isDraggingRef.current = true;
            return;
          }
        }

        if (idx >= 0) {
          selectionRef.current = { kind: 'stroke', idx, start: pos, orig: strokesRef.current[idx] };
          isDraggingRef.current = true;
          return;
        }
      }

      // ── Hold-to-activate precision (alternative to the toolbar toggle) ──
      // Purely ADDITIVE: the normal draw starts immediately below, exactly as it
      // always did, so a coach who begins drawing at once is never delayed. Only
      // a genuinely STILL hold promotes the gesture — any travel past
      // PRECISION_HOLD_SLOP_PX cancels it in onPointerMove, and lift/cancel
      // cancels it too. Touch only: precision mode itself is mobile-only, and a
      // held mouse button means something else.
      if (e.pointerType === 'touch' && !precisionTouchDrawRef.current && !precisionHoldRef.current) {
        // TEMP-DEBUG-POSE: say why a hold is NOT armed (the phone test could not tell the reasons apart)
        if (!onPrecisionHoldActivateRef.current) poseDbg.event('precision hold (canvas) not armed: precision is not offered on this device (needs the mobile layout and a coarse pointer)');
        else if (!PRECISION_HOLD_TOOLS.has(tool)) poseDbg.event(`precision hold (canvas) not armed: the ${tool} tool has no hold (only the placement tools do; freehand tools use the toolbar toggle)`);
      }
      if (
        e.pointerType === 'touch' &&
        !precisionTouchDrawRef.current &&
        onPrecisionHoldActivateRef.current &&
        PRECISION_HOLD_TOOLS.has(tool)
      ) {
        cancelPrecisionHold();
        poseDbg.event(`precision hold (canvas) armed on ${tool}`); // TEMP-DEBUG-POSE
        const holdClientX = e.clientX;
        const holdClientY = e.clientY;
        const holdPointerId = e.pointerId;
        precisionHoldRef.current = {
          pointerId: holdPointerId,
          clientX: holdClientX,
          clientY: holdClientY,
          lastX: holdClientX,
          lastY: holdClientY,
          timer: setTimeout(() => {
            precisionHoldRef.current = null;
            poseDbg.event('precision hold (canvas) fired'); // TEMP-DEBUG-POSE
            // The still hold was about to commit a dot — discard it.
            activeStrokeRef.current = null;
            isDraggingRef.current = false;
            // Adopt the held finger as the precision anchor now, so the crosshair
            // is positioned the moment the prop lands on the next render rather
            // than waiting for the coach to lift and touch again.
            precisionAnchorPointerIdRef.current = holdPointerId;
            const ch = clientToLogical(holdClientX, holdClientY - precisionCursorOffsetY());
            precisionCrosshairTargetRef.current = ch;
            precisionCrosshairDisplayRef.current = { ...ch };
            precisionFadeStartRef.current = null;
            renderDirtyRef.current = true;
            try { navigator?.vibrate?.(12); } catch { /* not supported */ }
            onPrecisionHoldActivateRef.current?.();
          }, PRECISION_HOLD_MS),
        };
      }

      // Text on a finger: the browser's compatibility mousedown arrives after the
      // finger LIFTS (100–200 ms on a phone), after the draft's focus guard, and its
      // default moves focus to the canvas: the box blurred, committed empty and
      // vanished. Cancelling the pointerdown suppresses those mouse events.
      if (tool === 'text' && e.pointerType !== 'mouse') e.preventDefault();
      beginDrawToolAt(pos, lw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [beginDrawToolAt, eraseAt, videoRef, webcamPipHitTest, beginWebcamPipDragAt, getPosFromPointerEvent, tryStartWebcamPinch, rollbackTentativeGesture, cancelPrecisionHold]);

    // ── Pointer move ───────────────────────────────────────────────────────

    const onPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
      const pos = getPos(e);

      // Hold-to-activate precision: any real travel means the coach is drawing,
      // not holding, so drop the pending activation. Checked before anything
      // else so a fast stroke can never leave a stale timer armed.
      const hold = precisionHoldRef.current;
      if (hold && hold.pointerId === e.pointerId) {
        const step = Math.hypot(e.clientX - hold.lastX, e.clientY - hold.lastY);
        const travel = Math.hypot(e.clientX - hold.clientX, e.clientY - hold.clientY);
        if (step > PRECISION_HOLD_SLOP_PX || travel > PRECISION_HOLD_MAX_TRAVEL_PX) {
          cancelPrecisionHold(step > PRECISION_HOLD_SLOP_PX
            ? `moved ${Math.round(step)} px in one step (limit ${PRECISION_HOLD_SLOP_PX})`
            : `drifted ${Math.round(travel)} px from the press (limit ${PRECISION_HOLD_MAX_TRAVEL_PX})`);
        } else {
          // Still holding — advance the reference so a slow settle does not
          // accumulate into a false cancel.
          hold.lastX = e.clientX;
          hold.lastY = e.clientY;
        }
      }

      // Keep the active-pointer map current (used for multi-touch reconstruction).
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, {
          clientX: e.clientX,
          clientY: e.clientY,
          pointerType: e.pointerType,
        });
      }

      // ── Measurement column resize (corner drag) ──────────────────────
      if (mcResizingRef.current && isDraggingRef.current) {
        const r = mcResizingRef.current;
        const scr = getPosFromPointerEvent(e); // screen space, like the column itself
        // Diagonal drag: right/down enlarges. Scale range 0.4×–2.5×.
        const delta = ((scr.x - r.startX) + (scr.y - r.startY)) / 2;
        mcScaleRef.current = Math.max(MC_MIN_SCALE, Math.min(2.5, r.origScale + delta / MC_BASE_W));
        renderDirtyRef.current = true;
        return;
      }

      // ── Measurement column drag ──────────────────────────────────────
      if (mcDraggingRef.current && isDraggingRef.current) {
        const canvas = canvasRef.current;
        if (canvas) {
          const scr = getPosFromPointerEvent(e); // screen space, like the column itself
          const dx = scr.x - mcDraggingRef.current.startX;
          const dy = scr.y - mcDraggingRef.current.startY;
          if (mcTapRef.current && Math.hypot(dx, dy) > 6) mcTapRef.current.moved = true;
          // Kept inside the canvas, black bars included (lib/drawingTools.ts clampColumnPos); the generated video keeps it inside the frame.
          const cW = cssW(canvas), cH = cssH(canvas);
          const { w: mW, h: mH } = dataColumnSize((measurementColumnRef.current?.length ?? 0) + (columnInVideoRef.current ? LIVE_ANGLE_ROWS.length : 0), mcScaleRef.current);
          mcPosRef.current = clampColumnPos(
            { x: mcDraggingRef.current.origX + dx / cW, y: mcDraggingRef.current.origY + dy / cH },
            { w: mW, h: mH }, { w: cW, h: cH }, videoBoundsRef.current,
          );
          renderDirtyRef.current = true;
        }
        return;
      }

      // ── Pinch consumers (own the gesture; nothing else runs) ──────────────
      const touchPts = [...activePointersRef.current.values()].filter((p) => p.pointerType === 'touch');
      if ((canvasPinchRef.current || webcamPinchRef.current) && touchPts.length >= 2) {
        const t1 = touchPts[0];
        const t2 = touchPts[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const canvas = canvasRef.current;
        if (webcamPinchRef.current && canvas) {
          const base = webcamPinchRef.current;
          if (base.dist > 0) {
            applyWebcamPinchScale(dist / base.dist);
            queuePipUiSync();
          }
        } else if (canvasPinchRef.current && canvas) {
          const pinch = canvasPinchRef.current;
          const last = pinch.lastDist;
          const midClientX = (t1.clientX + t2.clientX) / 2;
          const midClientY = (t1.clientY + t2.clientY) / 2;
          const rect = canvas.getBoundingClientRect();
          const focalX = (midClientX - rect.left) * (cssW(canvas) / rect.width);
          const focalY = (midClientY - rect.top) * (cssH(canvas) / rect.height);
          if (last > 0) {
            const step = Math.max(dist, PINCH_MIN_DIST) / Math.max(last, PINCH_MIN_DIST);
            applyZoomAtRef.current(zoomRef.current * step, focalX, focalY);
          }
          canvasPinchRef.current = { lastDist: dist, focalX, focalY };
        }
        e.preventDefault();
        return;
      }

      // ── Precision: the second finger (commit tap) never moves anything ─────
      if (
        precisionAnchorPointerIdRef.current !== null &&
        e.pointerId !== precisionAnchorPointerIdRef.current &&
        e.pointerType === 'touch'
      ) {
        e.preventDefault();
        return;
      }

      // ── Precision anchor move: reposition crosshair (offset owned here) ────
      if (
        precisionAnchorPointerIdRef.current === e.pointerId &&
        e.pointerType === 'touch' &&
        activeToolRef.current !== 'zoom'
      ) {
        const ch = clientToLogical(e.clientX, e.clientY - precisionCursorOffsetY());
        precisionCrosshairTargetRef.current = ch;
        precisionCrosshairDisplayRef.current = { ...ch };
        renderDirtyRef.current = true;
        e.preventDefault();
        // Between a two-step shape's begin and commit taps, the endpoint tracks
        // the crosshair; the pen draws freehand the same way (updateActiveStrokeAt appends a point).
        if (isDraggingRef.current && activeStrokeRef.current) {
          updateActiveStrokeAt(ch);
        }
        // The angle tool: after the first (vertex) click the first arm follows the crosshair, after the second click the angle
        // is shown live between the two arms as the crosshair moves, before the final click (the mouse path does this in the
        // 'Angle live preview' below, which this early return used to skip).
        if (activeToolRef.current === 'angle' && liveAngleRef.current) {
          if (anglePhaseRef.current === 1) liveAngleRef.current = { ...liveAngleRef.current, p1: ch };
          else if (anglePhaseRef.current === 2) liveAngleRef.current = { ...liveAngleRef.current, cursor: ch };
        }
        return;
      }
      const tool = activeToolRef.current;

      if (webcamActiveRef.current && tool === 'select' && !webcamPipDragRef.current && e.pointerType !== 'touch') {
        const pipHoverHit = webcamPipHitTest(getPosFromPointerEvent(e));
        const hovered = pipHoverHit !== 'miss';
        if (hovered !== webcamPipHoveredRef.current) {
          webcamPipHoveredRef.current = hovered;
          renderDirtyRef.current = true;
        }
      }

      // ── Style mode: the only drag consumer is the outline eraser ────────
      // Placed after the pinch and precision consumers above so two-finger
      // zoom still works while styling.
      if (styleModeRef.current) {
        if (outlineEraserSizeRef.current > 0) {
          if (outlineErasingIdxRef.current >= 0 && isDraggingRef.current) {
            applyOutlineEraserDot(outlineErasingIdxRef.current, pos);
          } else if (OUTLINE_ERASER_TOOLS.has(tool)) {
            // Without this the eraser ring drawn on the canvas never moved,
            // while cursorFor had already hidden the real cursor.
            outlineEraserPosRef.current = pos;
            renderDirtyRef.current = true;
          }
        }
        return;
      }

      // ── AI Analytics picker: a drag of 12 px or more is a pan, not a pick (the pick is taken on lift, see onPointerUp) ──
      {
        const pd = aiPickDownRef.current;
        if (pd && pd.id === e.pointerId && !isPanningRef.current && Math.hypot(e.clientX - pd.x, e.clientY - pd.y) >= 12) {
          isPanningRef.current = true;
          panStartRef.current = { x: pd.x, y: pd.y, px: panXRef.current, py: panYRef.current };
        }
      }

      // ── Pan drag ────────────────────────────────────────────────────────
      if (isPanningRef.current && panStartRef.current) {
        const canvas = canvasRef.current;
        if (canvas) {
          const rect = canvas.getBoundingClientRect();
          const scaleX = cssW(canvas)  / rect.width;
          const scaleY = cssH(canvas) / rect.height;
          panXRef.current = panStartRef.current.px + (e.clientX - panStartRef.current.x) * scaleX;
          panYRef.current = panStartRef.current.py + (e.clientY - panStartRef.current.y) * scaleY;
          const { dx, dy, dw, dh } = videoBoundsRef.current;
          const c = clampPanToLetterbox(
            panXRef.current,
            panYRef.current,
            zoomRef.current,
            cssW(canvas),
            cssH(canvas),
            dx,
            dy,
            dw,
            dh,
            handPanActiveRef.current,
          );
          panXRef.current = c.x;
          panYRef.current = c.y;
          renderDirtyRef.current = true;
        }
        return;
      }

      // ── Webcam PiP drag / resize ─────────────────────────────────────────
      const pipDrag = webcamPipDragRef.current;
      if (pipDrag) {
        // PiP lives in canvas device-pixel space (overlay, unaffected by
        // zoom/pan), and pointer-down anchored it via getPosFromPointerEvent.
        // Using the logical `pos` here made drag/resize jump whenever zoom !== 1.
        applyWebcamPipDragMove(getPosFromPointerEvent(e));
        return;
      }

      // ── StroMotion rubber-band drag ──────────────────────────────────────
      if (isSelectingStroRegionRef.current && isDraggingRef.current && stroRegionStartRef.current) {
        stroRegionCurrentRef.current = pos;
        return;
      }

      // Select dragging
      if (tool === 'select' && isDraggingRef.current && selectionRef.current) {
        const sel = selectionRef.current;
        const dx = pos.x - sel.start.x;
        const dy = pos.y - sel.start.y;
        if (sel.kind === 'textResize') {
          const origBB = getTextBBox(sel.orig);
          const origW = origBB.x1 - origBB.x0;
          const origH = origBB.y1 - origBB.y0;
          let scaleX = 1;
          if (sel.corner === 'tr' || sel.corner === 'br') {
            scaleX = Math.max(0.25, (origW + dx) / Math.max(1, origW));
          } else {
            scaleX = Math.max(0.25, (origW - dx) / Math.max(1, origW));
          }
          let scaleY = 1;
          if (sel.corner === 'bl' || sel.corner === 'br') {
            scaleY = Math.max(0.25, (origH + dy) / Math.max(1, origH));
          } else {
            scaleY = Math.max(0.25, (origH - dy) / Math.max(1, origH));
          }
          const scale = Math.max(scaleX, scaleY);
          const newFontSize = Math.max(8, Math.round(sel.orig.fontSize * scale));
          const updated: StrokeText = { ...sel.orig, fontSize: newFontSize };
          strokesRef.current = [
            ...strokesRef.current.slice(0, sel.idx),
            updated,
            ...strokesRef.current.slice(sel.idx + 1),
          ];
          return;
        }
        if (sel.kind === 'jointNode') {
          const jc = sel.orig;
          const nodes = [...jc.nodes];
          const origNode = sel.orig.nodes[sel.nodeIdx];
          if (origNode) {
            nodes[sel.nodeIdx] = {
              x: origNode.x + dx,
              y: origNode.y + dy,
            };
            const updated: StrokeJointChain = { ...jc, nodes };
            strokesRef.current = [
              ...strokesRef.current.slice(0, sel.idx),
              updated,
              ...strokesRef.current.slice(sel.idx + 1),
            ];
          }
        } else if (sel.kind === 'stroke') {
          const updated = translateStroke(sel.orig, dx, dy);
          strokesRef.current = [
            ...strokesRef.current.slice(0, sel.idx),
            updated,
            ...strokesRef.current.slice(sel.idx + 1),
          ];
        } else if (sel.kind === 'angle') {
          const m = sel.orig;
          const updated: AngleMeas = {
            ...m,
            v: { x: m.v.x + dx, y: m.v.y + dy },
            p1: { x: m.p1.x + dx, y: m.p1.y + dy },
            p2: { x: m.p2.x + dx, y: m.p2.y + dy },
          };
          angleMeasRef.current = [
            ...angleMeasRef.current.slice(0, sel.idx),
            updated,
            ...angleMeasRef.current.slice(sel.idx + 1),
          ];
        }
        return;
      }

      // Outline eraser dragging (latched to one mark; the Eraser tool is not)
      if (outlineErasingIdxRef.current >= 0 && isDraggingRef.current && tool !== 'erase') {
        const idx = outlineErasingIdxRef.current;
        const s = strokesRef.current[idx];
        if (s && (
          s.tool === 'circle' || s.tool === 'bodyCircle' || s.tool === 'rect' || s.tool === 'triangle' ||
          s.tool === 'line' || s.tool === 'arrow' || s.tool === 'arrowAngle' || s.tool === 'pen'
        )) {
          const eraserR = outlineEraserSizeRef.current;
          const dot: EraserDot = { x: pos.x, y: pos.y, radius: eraserR };
          const prev = (s as StrokeEllipse | StrokeRect | StrokeTriangle | StrokeLine | StrokeArrow | StrokePen).eraserStrokes ?? [];
          const updated = { ...s, eraserStrokes: [...prev, dot] };
          strokesRef.current = [
            ...strokesRef.current.slice(0, idx),
            updated,
            ...strokesRef.current.slice(idx + 1),
          ];
          outlineEraserPosRef.current = pos;
        }
        return;
      }

      // Joint chain live preview cursor
      if (tool === 'jointChain' && jointChainActiveRef.current) {
        jointChainCursorRef.current = pos;
        return;
      }

      // Angle live preview
      if (tool === 'angle' && liveAngleRef.current) {
        if (anglePhaseRef.current === 1) {
          liveAngleRef.current = { ...liveAngleRef.current, p1: pos };
        } else if (anglePhaseRef.current === 2) {
          liveAngleRef.current = { ...liveAngleRef.current, cursor: pos };
        }
        return;
      }

      // Track cursor position for outline eraser preview (even when not
      // dragging) — but ONLY while the eraser owns the gesture. This is the
      // line that undid the tool-change clear and put the stuck circle back on
      // the next mouse move; it is gated on the same condition the draw uses.
      if (
        outlineEraserSizeRef.current > 0 &&
        (tool === 'erase' ||
          ((styleModeRef.current || outlineErasingIdxRef.current >= 0) && OUTLINE_ERASER_TOOLS.has(tool)))
      ) {
        outlineEraserPosRef.current = pos;
        renderDirtyRef.current = true;
      }

      if (!isDraggingRef.current) return;
      if (tool === 'erase') { eraseAt(pos); return; }

      updateActiveStrokeAt(pos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [eraseAt, applyWebcamPipDragMove, updateActiveStrokeAt, applyWebcamPinchScale, queuePipUiSync, getPosFromPointerEvent]);

    // ── Pointer up ─────────────────────────────────────────────────────────

    const onPointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
      // Lifting before the 2s elapses is an ordinary tap/stroke, never precision.
      if (precisionHoldRef.current?.pointerId === e.pointerId) cancelPrecisionHold('finger lifted before 2 s');
      // ── Normalize: this pointer is gone ───────────────────────────────────
      activePointersRef.current.delete(e.pointerId);
      const remainingTouch = [...activePointersRef.current.values()].filter(
        (p) => p.pointerType === 'touch',
      ).length;

      // ── AI Analytics "Fix the ball" picker: the tap ends here (see onPointerDown) ──
      if (aiPickDownRef.current && aiPickDownRef.current.id === e.pointerId) {
        const down = aiPickDownRef.current;
        aiPickDownRef.current = null;
        if (e.type === 'pointerup' && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12 && remainingTouch === 0) {
          deliverAiPick(clientToLogical(e.clientX, e.clientY));
        }
        // The drag that moved the video (onPointerMove) ends with the finger.
        if (isPanningRef.current) { isPanningRef.current = false; panStartRef.current = null; }
        return;
      }

      // ── End measurement column resize ──────────────────────────────────
      if (mcResizingRef.current) {
        mcResizingRef.current = null;
        isDraggingRef.current = false;
        try { (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
        return;
      }

      // ── End measurement column drag ────────────────────────────────────
      if (mcDraggingRef.current) {
        mcDraggingRef.current = null;
        isDraggingRef.current = false;
        const tap = mcTapRef.current;
        mcTapRef.current = null;
        if (tap && !tap.moved) { columnRowPressRef.current({ x: tap.x, y: tap.y }); }
        else if (!columnInVideoRef.current) onMeasurementColumnDrag?.(mcPosRef.current);
        try { (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
        return;
      }

      // ── End an active pinch once a finger lifts ───────────────────────────
      if (canvasPinchRef.current || webcamPinchRef.current) {
        if (remainingTouch < 2) {
          canvasPinchRef.current = null;
          webcamPinchRef.current = null;
        }
        try {
          (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        return;
      }

      // ── Precision anchor lift: finalize any in-progress two-step shape ────
      if (
        precisionAnchorPointerIdRef.current === e.pointerId &&
        e.pointerType === 'touch'
      ) {
        if (isDraggingRef.current && activeStrokeRef.current !== null) {
          commitActiveStroke();
        }
        precisionAnchorPointerIdRef.current = null;
        precisionFadeStartRef.current = performance.now();
        if (precisionTapRef.current.lift(performance.now(), e.clientX, e.clientY)) {
          precisionTapRef.current.cancel();
          poseDbg.event('precision turned off: double-tap'); // TEMP-DEBUG-POSE
          onPrecisionDeactivateRef.current?.();
        }
        try {
          (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        return;
      }

      // ── Precision: the second finger lifting is only the end of a commit tap ──
      // While the anchor finger is down, the second finger's press already acted (precisionCommitAt). Its
      // lift must not fall through to the ordinary pointer-up, which finalises the active stroke: that ended
      // every precision stroke the instant it was started (a zero-length mark per tap, so the pen and the
      // two-step shapes never drew between the taps).
      if (
        precisionAnchorPointerIdRef.current !== null &&
        e.pointerId !== precisionAnchorPointerIdRef.current &&
        e.pointerType === 'touch'
      ) {
        try {
          (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        return;
      }

      // ── Style mode: the press only ever selected a mark ───────────────────
      // Nothing was started on pointer-down (no stroke, no pan, no drag), so
      // there is nothing to finalise. Returning here also keeps a stale
      // selectionRef left over from an earlier Select-tool gesture from
      // pushing a no-op undo entry on every click.
      if (styleModeRef.current) {
        // An eraser drag started under Style mode still has to be finalised;
        // otherwise outlineErasingIdxRef stays latched and the next press
        // resumes cutting a stroke the coach is no longer pointing at.
        if (outlineErasingIdxRef.current >= 0) {
          outlineErasingIdxRef.current = -1;
          outlineEraserPosRef.current = null;
          pushHistory();
        }
        isDraggingRef.current = false;
        try {
          (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
        return;
      }

      if (webcamPipDragRef.current) {
        webcamPipDragRef.current = null;
        isDraggingRef.current = false;
        return;
      }

      // ── End pan ────────────────────────────────────────────────────────
      if (isPanningRef.current) {
        isPanningRef.current = false;
        panStartRef.current = null;
        return;
      }

      // ── Finalize Select drag ───────────────────────────────────────────
      if (selectionRef.current) {
        // Only a drag in progress is an edit. A text label or joint node stays
        // selected after release, and the canvas wires onPointerLeave to this
        // handler, so moving off the canvas (to reach Undo) used to land here
        // with nothing dragged and push a duplicate history entry — the first
        // Undo then stepped onto it and looked dead (KNOWN_ISSUES 016).
        if (!isDraggingRef.current) return;
        const finSel = selectionRef.current;
        if (finSel.kind === 'textResize') {
          // Keep the text stroke selected so resize handles remain visible
          const s = strokesRef.current[finSel.idx];
          selectionRef.current = s ? { kind: 'stroke', idx: finSel.idx, start: finSel.start, orig: s } : null;
        } else if (finSel.kind === 'jointNode') {
          const s = strokesRef.current[finSel.idx] as StrokeJointChain | undefined;
          selectionRef.current =
            s && s.tool === 'jointChain'
              ? { kind: 'jointNode', idx: finSel.idx, nodeIdx: finSel.nodeIdx, start: finSel.start, orig: s }
              : null;
        } else if (finSel.kind === 'stroke' && strokesRef.current[finSel.idx]?.tool === 'text') {
          // A clicked TEXT LABEL stays selected after release, showing its box
          // and four resize handles. It used to fall through to the null below
          // like every other stroke — and resize can only start from a press on
          // a handle of an ALREADY-selected label (pointer-down, 'textResize'
          // entry), so clearing it here made text resize unreachable: the
          // handles existed only while the button that would grab them was
          // still held on the label. `orig` is refreshed to the stroke as it now
          // stands, so a following drag or resize starts from where the label
          // actually is. Other stroke kinds keep today's clear-on-release; they
          // have no handles to reach. Cleared again by a press on empty canvas,
          // leaving the Select tool, undo/redo, Clear all and snapshot import.
          const s = strokesRef.current[finSel.idx];
          selectionRef.current = { kind: 'stroke', idx: finSel.idx, start: finSel.start, orig: s };
        } else {
          selectionRef.current = null;
        }
        // Every drag replaces the mark's object, so identity says whether this
        // press actually moved something (a plain click leaves it untouched).
        const finMark = finSel.kind === 'angle' ? angleMeasRef.current[finSel.idx] : strokesRef.current[finSel.idx];
        if (finMark && finMark !== finSel.orig) emitTourSignal('mark-moved');
        isDraggingRef.current = false;
        // A click that moved nothing is not an edit (KNOWN_ISSUES 018). Every
        // move or resize replaces the mark's object, so if the live marks are
        // still the very objects of the current history entry, nothing
        // changed and a push would only add a no-op Undo step.
        if (!liveStateDiffersFromHistoryTop()) return;
        pushHistory();
        return;
      }

      // ── Finalize StroMotion region selection ───────────────────────────
      if (isSelectingStroRegionRef.current) {
        const p1 = stroRegionStartRef.current;
        const p2 = stroRegionCurrentRef.current;
        if (p1 && p2) {
          const { dx, dy, dw, dh } = videoBoundsRef.current;
          if (dw > 0 && dh > 0) {
            const x = Math.max(0, Math.min(1, (Math.min(p1.x, p2.x) - dx) / dw));
            const y = Math.max(0, Math.min(1, (Math.min(p1.y, p2.y) - dy) / dh));
            const w = Math.max(0, Math.min(1 - x, Math.abs(p2.x - p1.x) / dw));
            const h = Math.max(0, Math.min(1 - y, Math.abs(p2.y - p1.y) / dh));
            if (w > 0.01 && h > 0.01) {
              stroRegionCallbackRef.current?.({ x, y, w, h });
            } else {
              stroRegionCallbackRef.current?.(null);
            }
          } else {
            stroRegionCallbackRef.current?.(null);
          }
        } else {
          stroRegionCallbackRef.current?.(null);
        }
        isSelectingStroRegionRef.current = false;
        stroRegionCallbackRef.current = null;
        stroRegionStartRef.current = null;
        stroRegionCurrentRef.current = null;
        isDraggingRef.current = false;
        return;
      }

      // Finalize outline eraser drag
      if (outlineErasingIdxRef.current >= 0) {
        outlineErasingIdxRef.current = -1;
        outlineEraserPosRef.current = null;
        isDraggingRef.current = false;
        pushHistory();
        return;
      }
      // An Eraser drag that cut nothing still drops its ring on lift: a finger
      // has no hover to move it on, so it would sit where the touch ended.
      if (activeToolRef.current === 'erase' && outlineEraserPosRef.current) {
        outlineEraserPosRef.current = null;
        renderDirtyRef.current = true;
      }

      commitActiveStroke();
    }, [pushHistory, commitActiveStroke, openContextualStyle]);

    // ── Pointer cancel ───────────────────────────────────────────────────────
    // OS / browser interruptions (incoming call, gesture nav, pointer steal)
    // route here so the gesture lock is always released — the single teardown
    // that prevents stuck isDragging / activeStroke / pinch / pip state.
    const onPointerCancel = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
      if (precisionHoldRef.current?.pointerId === e.pointerId) cancelPrecisionHold('pointercancel: the browser took the touch');
      activePointersRef.current.delete(e.pointerId);
      const remainingTouch = [...activePointersRef.current.values()].filter(
        (p) => p.pointerType === 'touch',
      ).length;
      if (remainingTouch < 2) {
        canvasPinchRef.current = null;
        webcamPinchRef.current = null;
      }
      if (precisionAnchorPointerIdRef.current === e.pointerId) {
        precisionTapRef.current.cancel();
        precisionAnchorPointerIdRef.current = null;
        precisionFadeStartRef.current = performance.now();
      }
      if (activePointersRef.current.size === 0) {
        // Last pointer gone: discard any in-progress transient interaction. A mark already moved stays where it is, with its Undo step.
        if (selectionRef.current && isDraggingRef.current && liveStateDiffersFromHistoryTop()) pushHistory();
        activeStrokeRef.current = null;
        isDraggingRef.current = false;
        isPanningRef.current = false;
        panStartRef.current = null;
        outlineErasingIdxRef.current = -1;
        outlineEraserPosRef.current = null;
        webcamPipDragRef.current = null;
        if (isSelectingStroRegionRef.current) {
          stroRegionCallbackRef.current?.(null);
          isSelectingStroRegionRef.current = false;
          stroRegionCallbackRef.current = null;
          stroRegionStartRef.current = null;
          stroRegionCurrentRef.current = null;
        }
      }
      try {
        (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
    }, []);

    // ── Precision override layer (synchronous; no synthetic events) ──────────
    // The anchor finger positions the crosshair; a second-finger tap is a
    // discrete "commit" signal delivered directly to the shared tool
    // primitives. There is no synthetic pointer dispatch, no microtask, and no
    // re-entry into onPointerDown/onPointerUp — one coordinate source, one
    // dispatch path.
    const precisionCommitAt = (ch: Pt) => {
      // AI Analytics "Fix the ball": the crosshair's point goes to the picker, not to a drawing tool.
      if (aiPickerRef.current) {
        precisionCrosshairTargetRef.current = ch;
        precisionCrosshairDisplayRef.current = { ...ch };
        precisionRippleRef.current = { x: ch.x, y: ch.y, t0: performance.now() };
        renderDirtyRef.current = true;
        deliverAiPick(ch);
        return;
      }
      const tool = activeToolRef.current;
      if (
        tool === 'zoom' ||
        tool === 'skeleton' ||
        tool === 'select' ||
        tool === 'ballShadow' ||
        tool === 'objectMultiplier'
      ) {
        return;
      }
      precisionCrosshairTargetRef.current = ch;
      precisionCrosshairDisplayRef.current = { ...ch };
      precisionRippleRef.current = { x: ch.x, y: ch.y, t0: performance.now() };
      renderDirtyRef.current = true;
      const baseLw = drawingOptsRef.current.lineWidth;

      // Erase: discrete tap, never holds a drag. A tap that cut something is
      // finalised here (one undo step), as lifting a finger would.
      if (tool === 'erase') {
        beginDrawToolAt(ch, baseLw);
        isDraggingRef.current = false;
        if (outlineErasingIdxRef.current >= 0) {
          outlineErasingIdxRef.current = -1;
          pushHistory();
        }
        return;
      }

      // Pen: like the two-step shapes below. The first tap starts the freehand line at the crosshair, the
      // anchor finger then draws it (onPointerMove appends a point per move), the next tap or lifting the
      // anchor ends it. A single start/stop tap with no movement still leaves one dot, as the old dab did.

      // Two-step drag tools (line/arrow/arrowAngle/circle/bodyCircle/rect/triangle):
      // first tap begins at the crosshair, second tap finalizes at the crosshair.
      // Between taps the anchor move repositions the endpoint (see onPointerMove).
      if (precisionToolUsesToggleDownUp(tool)) {
        if (isDraggingRef.current && activeStrokeRef.current !== null) {
          updateActiveStrokeAt(ch);
          commitActiveStroke();
        } else {
          beginDrawToolAt(ch, baseLw);
        }
        return;
      }

      // Multi-step / discrete tools (angle, jointChain, manualSwing, swingPath, text):
      // each tap advances the tool's own state machine.
      beginDrawToolAt(ch, baseLw);
    };

    precisionCommitRef.current = precisionCommitAt;

    // Commit text editing changes
    const commitTextEdit = useCallback(() => {
      const idx = textEditingIdxRef.current;
      if (idx < 0) return;
      const val = textEditInputRef.current?.value ?? '';
      if (val && strokesRef.current[idx]?.tool === 'text') {
        const tx = strokesRef.current[idx] as StrokeText;
        if (val !== tx.text) {
          strokesRef.current = [
            ...strokesRef.current.slice(0, idx),
            { ...tx, text: val },
            ...strokesRef.current.slice(idx + 1),
          ];
          pushHistory();
        }
      }
      textEditingIdxRef.current = -1;
      setTextEditing(null);
    }, [pushHistory]);

    const commitNewTextDraft = useCallback(() => {
      const draft = newTextDraft;
      if (!draft) return;
      const val = (newTextInputRef.current?.value ?? '').trim();
      // EMPTY THE TEXTAREA, because the next draft may well be this very same
      // DOM node. The draft textarea is uncontrolled — it has no `value`,
      // `defaultValue` or `key`, so its text lives only in the node and React
      // never resets it. When the coach clicks elsewhere on the canvas with the
      // Text tool, beginDrawToolAt commits this draft and opens the next one in
      // the SAME React event (see the 'text' case in the pointer-down path), so
      // both setNewTextDraft calls batch: the state goes draft A -> draft B with
      // no null render in between, `{newTextDraft && ...}` never goes false, and
      // the element is reused rather than remounted. The new box then opened
      // carrying a copy of the text just committed. Clearing here is deliberately
      // preferred over keying the element: unmounting a FOCUSED textarea risks a
      // stray onBlur committing against the draft that replaced it.
      if (newTextInputRef.current) newTextInputRef.current.value = '';
      if (val) {
        strokesRef.current = [
          ...strokesRef.current,
          {
            tool: 'text',
            pos: draft.pos,
            text: val,
            color: draft.color,
            fontSize: drawingOptsRef.current.fontSize,
          },
        ];
        pushHistory();
      }
      setNewTextDraft(null);
    }, [newTextDraft, pushHistory]);
    useEffect(() => { commitNewTextDraftRef.current = commitNewTextDraft; }, [commitNewTextDraft]);

    const coachToolHint = (() => {
      const t = activeTool;
      if (t === 'jointChain' && jointChainUiActive) {
        return 'Tap each joint along the chain · double-tap to finish';
      }
      if (t === 'angle') {
        if (angleUiPhase === 0) return 'Angle: tap the corner (vertex)';
        if (angleUiPhase === 1) return 'Angle: tap the first side';
        return 'Angle: tap the second side';
      }
      if (t === 'manualSwing') {
        return 'Tap along the path · double-tap to finish';
      }
      return null;
    })();

    // Double-click to finish swing path on desktop OR edit text
    const onDoubleClick = useCallback((e: React.MouseEvent) => {
      if (activeToolRef.current === 'swingPath' && swingDrawingRef.current) {
        finishSwingPath();
      }
      if (activeToolRef.current === 'manualSwing' && manualSwingActiveRef.current) {
        finishManualSwingPath();
      }
      if (activeToolRef.current === 'jointChain' && jointChainActiveRef.current) {
        finishJointChain();
      }
      if (activeToolRef.current === 'zoom') {
        zoomRef.current = 1.0;
        panXRef.current = 0;
        panYRef.current = 0;
      }

      // Double-click/tap to edit text stroke
      const tool = activeToolRef.current;
      if (tool === 'select' || tool === 'text') {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const sx = (e.clientX - rect.left) * (cssW(canvas) / rect.width);
        const sy = (e.clientY - rect.top) * (cssH(canvas) / rect.height);
        const W = cssW(canvas);
        const H = cssH(canvas);
        const pos: Pt = {
          x: (sx - (W / 2 + panXRef.current)) / zoomRef.current + W / 2,
          y: (sy - (H / 2 + panYRef.current)) / zoomRef.current + H / 2,
        };
        for (let i = strokesRef.current.length - 1; i >= 0; i--) {
          const s = strokesRef.current[i];
          if (s.tool === 'text') {
            const tx = s as StrokeText;
            const bb = getTextBBox(tx);
            if (pos.x >= bb.x0 - 10 && pos.x <= bb.x1 + 10 && pos.y >= bb.y0 - 10 && pos.y <= bb.y1 + 10) {
              // Convert canvas coords back to screen coords for overlay positioning
              const logX = bb.x0;
              const logY = bb.y0;
              const screenX = ((logX - W / 2) * zoomRef.current + W / 2 + panXRef.current) * (rect.width / cssW(canvas));
              const screenY = ((logY - H / 2) * zoomRef.current + H / 2 + panYRef.current) * (rect.height / cssH(canvas));
              const scaledFontSize = tx.fontSize * zoomRef.current * (rect.height / cssH(canvas));
              const bbW = (bb.x1 - bb.x0) * zoomRef.current * (rect.width / cssW(canvas));
              textEditingIdxRef.current = i;
              setTextEditing({
                idx: i,
                left: screenX,
                top: screenY,
                width: Math.max(100, bbW + 20),
                fontSize: scaledFontSize,
                value: tx.text,
                color: tx.color,
              });
              e.preventDefault();
              return;
            }
          }
        }
      }
    }, [finishSwingPath, finishManualSwingPath, finishJointChain]);

    const cursorFor: Partial<Record<ToolType, string>> = {
      pen: 'crosshair', erase: 'cell', text: 'text', line: 'crosshair',
      // Every tool that places a point or drags a shape shows the crosshair on a computer (the shapes and arrows had the
      // default arrow, so the coach could not see exactly where the mark would start).
      circle: 'crosshair', rect: 'crosshair', triangle: 'crosshair', arrow: 'crosshair', arrowAngle: 'crosshair', bodyCircle: 'crosshair',
      angle: 'crosshair', swingPath: 'crosshair', manualSwing: 'crosshair',
      jointChain: 'crosshair', ballShadow: 'crosshair',
      objectMultiplier: 'crosshair',
      zoom: isPanningRef.current
        ? 'grabbing'
        : spaceHeldRef.current
          ? 'grab'
          : zoomRef.current > 1.0 ? 'zoom-out' : 'zoom-in',
      select: zoomRef.current > 1 ? (isPanningRef.current ? 'grabbing' : 'grab') : 'default',
    };
    // Grab cursor only in the pan tool — panModeEnabled is the pan tool's own
    // drag toggle now, not a global override that repaints every tool's cursor.
    if (activeTool === 'pan' && panModeEnabled) {
      Object.keys(cursorFor).forEach((k) => {
        if (k === 'objectMultiplier') return;
        (cursorFor as Record<string, string>)[k] = isPanningRef.current ? 'grabbing' : 'grab';
      });
    }
    // The PROP, not outlineEraserSizeRef: the ref is synced in an effect after
    // this render, so reading it here lagged one render behind — picking Eraser
    // showed the 'cell' cursor under the ring, and picking Circle right after
    // hid the cursor entirely.
    if (outlineEraserSize > 0) {
      cursorFor.circle = 'none';
      cursorFor.bodyCircle = 'none';
      cursorFor.rect = 'none';
      cursorFor.triangle = 'none';
      cursorFor.line = 'none';
      cursorFor.arrow = 'none';
      cursorFor.arrowAngle = 'none';
      cursorFor.pen = 'none';
      cursorFor.erase = 'none';
    }

    const onWheelCanvas = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
      if (!webcamActiveRef.current) return;
      if (!e.ctrlKey && !e.metaKey) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * (cssW(canvas) / rect.width);
      const y = (e.clientY - rect.top) * (cssH(canvas) / rect.height);
      let pip = webcamPipRectRef.current;
      if (!pip.w || !pip.h) pip = defaultWebcamPipRect(cssW(canvas), cssH(canvas), webcamPipBottomInsetRef.current);
      if (x < pip.x || x > pip.x + pip.w || y < pip.y || y > pip.y + pip.h) return;
      const cx = pip.x + pip.w / 2;
      const cy = pip.y + pip.h / 2;
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      const nw = Math.max(72, Math.round(pip.w * factor));
      const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
      const nx = cx - nw / 2;
      const ny = cy - nh / 2;
      webcamPipRectRef.current = clampWebcamPip(
        { x: nx, y: ny, w: nw, h: nh },
        cssW(canvas),
        cssH(canvas),
        webcamPipBottomInsetRef.current,
      );
      renderDirtyRef.current = true;
      queuePipUiSync();
      e.preventDefault();
      e.stopPropagation();
    }, [queuePipUiSync]);

    const pipOverlayRef = useRef<HTMLDivElement>(null);

    const onPipOverlayPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (activeToolRef.current !== 'select') return;
      e.stopPropagation();
      const pos = getPosFromPointerEvent(e);
      const pipHit = webcamPipHitTest(pos);
      if (!webcamPipSelectedRef.current) {
        webcamPipSelectedRef.current = true;
        renderDirtyRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      beginWebcamPipDragAt(pos, pipHit === 'miss' ? 'inside' : pipHit);
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
    }, [beginWebcamPipDragAt, getPosFromPointerEvent, webcamPipHitTest]);

    const onPipOverlayPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (!webcamPipDragRef.current) return;
      applyWebcamPipDragMove(getPosFromPointerEvent(e));
      e.preventDefault();
    }, [applyWebcamPipDragMove, getPosFromPointerEvent]);

    const onPipOverlayPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      if (webcamPipDragRef.current) {
        webcamPipDragRef.current = null;
        isDraggingRef.current = false;
      }
      webcamPinchRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* noop */
      }
    }, []);

    useEffect(() => {
      if (!webcamPipMobileChrome || !pipUiRect) return;
      const el = pipOverlayRef.current;
      const canvas = canvasRef.current;
      if (!el || !canvas) return;
      let pinchActive = false;
      let baseDist = 0;
      let baseW = 0;
      let cx0 = 0;
      let cy0 = 0;

      const onTouchStart = (ev: TouchEvent) => {
        if (ev.touches.length !== 2) return;
        if (tryStartWebcamPinch(ev.touches[0], ev.touches[1], canvas)) {
          const pinch = webcamPinchRef.current!;
          pinchActive = true;
          baseDist = pinch.dist;
          baseW = pinch.w;
          cx0 = pinch.cx;
          cy0 = pinch.cy;
          ev.preventDefault();
          ev.stopPropagation();
        }
      };
      const onTouchMove = (ev: TouchEvent) => {
        if (!pinchActive || ev.touches.length !== 2 || baseDist <= 0) return;
        const t1 = ev.touches[0], t2 = ev.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const factor = dist / baseDist;
        const nw = Math.max(72, Math.round(baseW * factor));
        const nh = Math.round(nw / WEBCAM_PIP_ASPECT);
        webcamPipRectRef.current = clampWebcamPip(
          { x: cx0 - nw / 2, y: cy0 - nh / 2, w: nw, h: nh },
          cssW(canvas),
          cssH(canvas),
          webcamPipBottomInsetRef.current,
        );
        renderDirtyRef.current = true;
        queuePipUiSync();
        ev.preventDefault();
        ev.stopPropagation();
      };
      const onTouchEnd = () => {
        pinchActive = false;
        webcamPinchRef.current = null;
      };

      el.addEventListener('touchstart', onTouchStart, { passive: false });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', onTouchEnd, { passive: false });
      el.addEventListener('touchcancel', onTouchEnd, { passive: false });
      return () => {
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
      };
    }, [webcamPipMobileChrome, pipUiRect, tryStartWebcamPinch, queuePipUiSync]);

    useEffect(() => {
      if (webcamActive && webcamPipMobileChrome) queuePipUiSync();
    }, [webcamActive, webcamPipMobileChrome, queuePipUiSync]);

    // A phone held sideways in a browser leaves ~250 px of height: the bottom-anchored zoom column then
    // runs off the top of the screen (help, +, − at negative y). On short screens it becomes a row under
    // the +B / trash row instead, with slightly smaller buttons.
    const shortScreen = containerHeight > 0 && containerHeight < 420;
    const zoomBtnSize = compareMode ? 30 : shortScreen || precisionTouchDraw ? 32 : 36;

    const zoomControlBtnStyle: React.CSSProperties = {
      width: zoomBtnSize,
      height: zoomBtnSize,
      borderRadius: 8,
      border: 'none',
      // PERF: no backdrop-filter — these sit directly over the video, and a live
      // blur forces the compositor to re-blur on every presented frame.
      background: 'rgba(0,0,0,0.72)',
      color: '#fff',
      fontSize: 18,
      fontWeight: 700,
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      WebkitTapHighlightColor: 'transparent',
      touchAction: 'manipulation',
    };

    return (
      <div style={{
        position: 'absolute',
        inset: 0,
        zIndex: 2,
        background: 'transparent',
        pointerEvents: 'auto',
        ...(nativeVideoUnderlay ? { WebkitBackfaceVisibility: 'hidden' as const } : {}),
      }}>
        {coachToolHint ? (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 45,
              maxWidth: 'calc(100% - 24px)',
              padding: '6px 12px',
              borderRadius: 10,
              background: 'rgba(0,0,0,0.82)',
              color: '#fff',
              fontSize: 12,
              fontWeight: 600,
              lineHeight: 1.35,
              textAlign: 'center',
              pointerEvents: 'none',
            }}
          >
            {coachToolHint}
          </div>
        ) : null}
        <canvas
          ref={canvasRef}
          data-tour-id="tour-canvas"
          width={containerWidth}
          height={containerHeight}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            display: 'block',
            touchAction: 'none',
            // iOS Safari: without these, holding a finger down for ~0.5s over the
            // canvas raises the system callout / selection magnifier, which fires
            // pointercancel and kills the hold. That is why the precision cursor
            // (hold one finger) and slow corner drags never triggered on iPhone.
            // Desktop is unaffected — these only suppress WebKit touch chrome.
            WebkitTouchCallout: 'none',
            WebkitUserSelect: 'none',
            userSelect: 'none',
            WebkitTapHighlightColor: 'transparent',
            cursor:
              aiPickCursorRef.current
                ? aiPickCursorRef.current
                : activeTool === 'objectMultiplier'
                ? 'default'
                : ((activeTool === 'pan' && panModeEnabled) || handPanActive)
                  ? (isPanningRef.current ? 'grabbing' : 'grab')
                  : (cursorFor[activeTool] ?? 'default'),
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          onPointerCancel={onPointerCancel}
          onDoubleClick={onDoubleClick}
          onWheel={onWheelCanvas}
        />

        {webcamPipMobileChrome &&
        webcamActive &&
        activeTool === 'select' &&
        pipUiRect &&
        webcamPipMode !== 'hidden' ? (
          <div
            ref={pipOverlayRef}
            style={{
              position: 'absolute',
              left: `${(pipUiRect.x / Math.max(1, containerWidth)) * 100}%`,
              top: `${(pipUiRect.y / Math.max(1, containerHeight)) * 100}%`,
              width: `${(pipUiRect.w / Math.max(1, containerWidth)) * 100}%`,
              height: `${(pipUiRect.h / Math.max(1, containerHeight)) * 100}%`,
              zIndex: 120,
              touchAction: 'none',
              pointerEvents: 'auto',
              overflow: 'hidden',
              borderRadius: webcamPipMode === 'circle' ? '50%' : 8,
              // With cutout on, the canvas PiP paints the masked person; the raw
              // <video> here would cover it, so we drop the video and box and keep
              // only a transparent drag handle. Without cutout this is the PiP.
              boxShadow: webcamCutout ? 'none' : '0 4px 16px rgba(0,0,0,0.35)',
              background: 'transparent',
            }}
            onPointerDown={onPipOverlayPointerDown}
            onPointerMove={onPipOverlayPointerMove}
            onPointerUp={onPipOverlayPointerUp}
            onPointerCancel={onPipOverlayPointerUp}
          >
            {!webcamCutout ? (
              <video
                ref={pipMirrorVideoRef}
                autoPlay
                muted
                playsInline
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  pointerEvents: 'none',
                }}
              />
            ) : null}
          </div>
        ) : null}

        {activeTool === 'objectMultiplier' ? (
          <>
            {racketHudOpen ? (
              <div
                style={{
                  position: 'absolute',
                  top: 10,
                  left: 0,
                  right: 0,
                  zIndex: 35,
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 8,
                  pointerEvents: 'auto',
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: '#fff',
                    background: 'rgba(0,0,0,0.55)',
                    padding: '6px 10px',
                    borderRadius: 8,
                  }}
                >
                  Racket detected — use it or draw a box
                </span>
                <button
                  type="button"
                  aria-label="Use AI-detected object region for Motion Layer"
                  title="Use the detected racket/object region"
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: 'none',
                    background: '#22C55E',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                  onClick={() => {
                    const r = racketSuggestNormRef.current;
                    if (!r) return;
                    if (racketSuggestTimerRef.current) {
                      clearTimeout(racketSuggestTimerRef.current);
                      racketSuggestTimerRef.current = null;
                    }
                    objMultRegionRef.current = { ...r };
                    racketSuggestNormRef.current = null;
                    setRacketHudOpen(false);
                    onObjMultRegionSelectedRef.current?.();
                    renderDirtyRef.current = true;
                  }}
                >
                  Use detection
                </button>
                <button
                  type="button"
                  aria-label="Draw object region manually instead of using AI detection"
                  title="Ignore the detected region and draw your own box around the object"
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.5)',
                    background: 'rgba(0,0,0,0.45)',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                  onClick={() => {
                    if (racketSuggestTimerRef.current) {
                      clearTimeout(racketSuggestTimerRef.current);
                      racketSuggestTimerRef.current = null;
                    }
                    racketSuggestNormRef.current = null;
                    setRacketHudOpen(false);
                    renderDirtyRef.current = true;
                  }}
                >
                  Draw manually
                </button>
              </div>
            ) : null}
            <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 25,
              touchAction: 'none',
              cursor: 'crosshair',
              pointerEvents: 'auto',
            }}
            onPointerDown={(e) => {
              if (activeToolRef.current !== 'objectMultiplier' && !isSelectingObjMultRegionRef.current) return;
              if (racketSuggestTimerRef.current) {
                clearTimeout(racketSuggestTimerRef.current);
                racketSuggestTimerRef.current = null;
              }
              racketSuggestNormRef.current = null;
              setRacketHudOpen(false);
              renderDirtyRef.current = true;
              isSelectingObjMultRegionRef.current = true;
              objMultOverlayDownRef.current = { cx: e.clientX, cy: e.clientY };
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
              const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
              setObjMultOverlayPx({
                l: e.clientX - r.left,
                t: e.clientY - r.top,
                w: 0,
                h: 0,
              });
              isDraggingRef.current = true;
            }}
            onPointerMove={(e) => {
              if (!isDraggingRef.current || !objMultOverlayDownRef.current) return;
              const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
              const xd = objMultOverlayDownRef.current.cx - r.left;
              const yd = objMultOverlayDownRef.current.cy - r.top;
              const xn = e.clientX - r.left;
              const yn = e.clientY - r.top;
              setObjMultOverlayPx({
                l: Math.min(xd, xn),
                t: Math.min(yd, yn),
                w: Math.abs(xn - xd),
                h: Math.abs(yn - yd),
              });
            }}
            onPointerUp={(e) => {
              if (!objMultOverlayDownRef.current) {
                setObjMultOverlayPx(null);
                return;
              }
              try {
                (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
              } catch {
                /* noop */
              }
              const s = objMultOverlayDownRef.current;
              objMultOverlayDownRef.current = null;
              setObjMultOverlayPx(null);
              const p1 = getPosFromClientXY(s.cx, s.cy);
              const p2 = getPosFromClientXY(e.clientX, e.clientY);
              commitObjectMultiplierFromPts(p1, p2);
            }}
            onPointerCancel={(e) => {
              objMultOverlayDownRef.current = null;
              setObjMultOverlayPx(null);
              isDraggingRef.current = false;
              try {
                (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
              } catch {
                /* noop */
              }
            }}
          >
            {objMultOverlayPx && objMultOverlayPx.w > 1 && objMultOverlayPx.h > 1 ? (
              <div
                style={{
                  position: 'absolute',
                  left: objMultOverlayPx.l,
                  top: objMultOverlayPx.t,
                  width: objMultOverlayPx.w,
                  height: objMultOverlayPx.h,
                  border: '2px dashed rgba(147,51,234,0.95)',
                  background: 'rgba(147,51,234,0.1)',
                  boxSizing: 'border-box',
                  pointerEvents: 'none',
                }}
              />
            ) : null}
          </div>
          </>
        ) : null}

        {/* Zoom / pan / help utility cluster — above playback, clear of floating FABs */}
        <div
          data-tour-id="tour-zoom"
          style={{
            position: 'absolute',
            ...(shortScreen || compareMode
              ? { top: 'calc(env(safe-area-inset-top, 0px) + 50px)' }
              : { bottom: 'calc(var(--anglemotion-banner-bottom, 80px) + 12px + env(safe-area-inset-bottom, 0px))' }),
            right: 'calc(12px + env(safe-area-inset-right, 0px))',
            display: 'flex',
            flexDirection: shortScreen && !compareMode ? 'row' : 'column',
            gap: shortScreen || compareMode ? 4 : 6,
            zIndex: 90,
            pointerEvents: 'auto',
          }}
        >
          {showTourHelpInZoomCluster && !compareMode ? (
            <button
              type="button"
              data-tour-id="tour-help"
              aria-label="Open guided tours"
              title="Guided tours"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                try {
                  navigator?.vibrate?.(10);
                } catch {
                  /* noop */
                }
                window.dispatchEvent(new CustomEvent('anglemotion-open-guided-tour'));
              }}
              style={{
                ...zoomControlBtnStyle,
                fontSize: 17,
                fontWeight: 800,
                background: 'rgba(26,26,26,0.88)',
                border: '1px solid rgba(255,255,255,0.2)',
              }}
            >
              <HelpCircle size={18} strokeWidth={2.25} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const canvas = canvasRef.current;
              if (!canvas) return;
              applyZoomAtRef.current(zoomRef.current + ZOOM_BUTTON_STEP, cssW(canvas) / 2, cssH(canvas) / 2);
            }}
            style={zoomControlBtnStyle}
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const canvas = canvasRef.current;
              if (!canvas) return;
              applyZoomAtRef.current(zoomRef.current - ZOOM_BUTTON_STEP, cssW(canvas) / 2, cssH(canvas) / 2);
            }}
            style={zoomControlBtnStyle}
            title="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              zoomRef.current = ZOOM_MIN;
              panXRef.current = 0;
              panYRef.current = 0;
              renderDirtyRef.current = true;
            }}
            style={{
              ...zoomControlBtnStyle,
              fontSize: 14,
            }}
            title="Reset zoom & pan"
          >
            ⌂
          </button>
          {onHandPanToggle ? (
            <button
              type="button"
              aria-label="Drag the video (hand)"
              aria-pressed={handPanActive}
              title={handPanActive ? 'Hand on: drag moves the video. Tap to go back to your tool.' : 'Hand: drag moves the video, with any tool'}
              onPointerDown={(e) => e.preventDefault()}
              onClick={onHandPanToggle}
              style={{
                ...zoomControlBtnStyle,
                background: handPanActive ? 'var(--cl-accent, #007AFF)' : zoomControlBtnStyle.background,
              }}
            >
              <Hand size={18} strokeWidth={2.25} aria-hidden />
            </button>
          ) : null}
          {onPrecisionToggle ? (
            <button
              type="button"
              data-testid="precision-button"
              aria-label="Precision"
              aria-pressed={precisionTouchDraw}
              title={precisionTouchDraw ? 'Precision on: slide one finger to move the crosshair above it, tap with a second finger to place the point. Tap to turn off.' : 'Precision: a crosshair above your finger for exact points'}
              onPointerDown={(e) => e.preventDefault()}
              onClick={onPrecisionToggle}
              style={{
                ...zoomControlBtnStyle,
                background: precisionTouchDraw ? 'var(--cl-accent, #007AFF)' : zoomControlBtnStyle.background,
              }}
            >
              <Crosshair size={18} strokeWidth={2.25} aria-hidden />
            </button>
          ) : null}
        </div>
        {/* One-tap way back from any canvas zoom, top-left under the top bar:
            the bottom-right ⌂ can be under a fixed banner (iOS "Add to Home
            Screen") at 375 px. */}
        {zoomedUi && !compareMode ? (
          <button
            type="button"
            data-testid="zoom-reset-pill"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={() => {
              zoomRef.current = ZOOM_MIN;
              panXRef.current = 0;
              panYRef.current = 0;
              renderDirtyRef.current = true;
            }}
            style={{
              // Below the top bar's buttons (trash / +B, z 110), above everything on the canvas.
              position: 'absolute', top: 52, left: 6, zIndex: 115, minHeight: 36, padding: '6px 12px',
              borderRadius: 18, border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.78)',
              color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', touchAction: 'manipulation',
            }}
            aria-label="Reset zoom"
          >
            ⌂ Reset zoom
          </button>
        ) : null}
        {newTextDraft && (() => { const tf = iosSafeTextStyle(newTextDraft.fontSize); return (
          <textarea
            ref={newTextInputRef}
            autoFocus
            placeholder="Type label…"
            style={{
              position: 'absolute',
              left: newTextDraft.left,
              top: newTextDraft.top,
              minWidth: 120 * tf.k,
              minHeight: newTextDraft.fontSize * 1.4 * tf.k,
              ...tf.style,
              fontWeight: 'bold',
              fontFamily: 'Inter, sans-serif',
              color: newTextDraft.color,
              background: 'rgba(0,0,0,0.65)',
              border: '2px solid #FFD700',
              borderRadius: 4,
              padding: '2px 6px',
              outline: 'none',
              resize: 'none',
              zIndex: 9999,
              lineHeight: 1.25,
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setNewTextDraft(null);
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                commitNewTextDraft();
              }
            }}
            onBlur={() => {
              // Reject the focus steal described in the effect above: take focus
              // back instead of committing an empty draft and unmounting. Once
              // focus has settled, a blur is the coach genuinely clicking away
              // and commits exactly as before.
              if (!newTextFocusReadyRef.current) {
                newTextInputRef.current?.focus();
                return;
              }
              commitNewTextDraft();
            }}
          />
        ); })()}

        {textEditing && (() => { const tf = iosSafeTextStyle(textEditing.fontSize); return (
          <textarea
            ref={textEditInputRef}
            autoFocus
            defaultValue={textEditing.value}
            style={{
              position: 'absolute',
              left: textEditing.left,
              top: textEditing.top,
              width: textEditing.width * tf.k,
              minHeight: textEditing.fontSize * 1.4 * tf.k,
              ...tf.style,
              fontWeight: 'bold',
              fontFamily: 'Inter, sans-serif',
              color: textEditing.color,
              background: 'rgba(0,0,0,0.65)',
              border: '2px solid #FFD700',
              borderRadius: 4,
              padding: '2px 4px',
              outline: 'none',
              resize: 'none',
              zIndex: 9999,
              lineHeight: 1.25,
              whiteSpace: 'pre-wrap',
              overflow: 'auto',
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                textEditingIdxRef.current = -1;
                setTextEditing(null);
              }
            }}
            onBlur={commitTextEdit}
          />
        ); })()}

      </div>
    );
  },
);

export default CanvasOverlay;
