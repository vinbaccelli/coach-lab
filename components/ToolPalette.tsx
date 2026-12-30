'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  MousePointer2,
  Pen,
  Triangle,
  Circle,
  ArrowRight,
  Activity,
  Type,
  Undo2,
  Redo2,
  Trash2,
  PersonStanding,
  TrendingUp,
  Eraser,
  RefreshCw,
  Minus,
  Square,
  Layers,
  ChevronLeft,
  ChevronRight,
  Palette,
  LayoutGrid,
  Video,
  Crosshair,
  Sparkles,
  Hand,
  Home,
  GripHorizontal,
  BarChart3,
  FolderOpen,
  Ruler,
  Camera,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Target,
} from 'lucide-react';
import type { ToolType, DrawingOptions } from '@/lib/drawingTools';
import { requiredPlan, type Feature } from '@/lib/entitlements';
import { ERASER_PRESETS, ERASER_SIZE_MAX, ERASER_SIZE_MIN, clampEraserSize, eraserPresetFor } from '@/lib/eraser';

export type BallTrailMode = 'comet' | 'arc' | 'strobe';
export type WebcamPipMode = 'rectangle' | 'circle' | 'hidden';

interface ToolPaletteProps {
  /** Plan gate for Pro rows (lib/entitlements.ts canUse). Absent = nothing locked. */
  canUseFeature?: (feature: Feature) => boolean;
  /** A locked row was pressed: the page opens its upgrade sheet. */
  onLockedFeature?: (feature: Feature) => void;
  activeTool: ToolType;
  onToolChange: (tool: ToolType) => void;
  compact?: boolean;
  drawingOptions: DrawingOptions;
  onOptionsChange: (opts: Partial<DrawingOptions>) => void;
  /**
   * Angle differential: arms the two-arrow measuring flow (instruction banner,
   * then an automatic differential row in the data column). Falls back to
   * plainly selecting the arrowAngle tool when the host does not provide it.
   */
  onAngleDifferentialStart?: () => void;
  /**
   * Style mode: canvas clicks select an existing mark instead of drawing, and
   * this panel's colour / thickness / dash controls edit that mark.
   */
  styleMode?: boolean;
  onStyleModeToggle?: () => void;
  /**
   * The selected mark's current style, or null when nothing is selected. When
   * set, the controls below DISPLAY these values (not the next-draw defaults)
   * so the swatches show what the coach is actually editing.
   */
  styleSelection?: { color: string; lineWidth: number; dashed: boolean; spinning: boolean } | null;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onResetSkeleton: () => void;
  onResetBallTrail: () => void;
  ballTrailMode: BallTrailMode;
  onBallTrailModeChange: (mode: BallTrailMode) => void;
  onAutoSwing?: () => void;
  /** "Auto swing path" (hooks/useAutoSwingPath): absent = the row is not shown. */
  onAutoSwingPath?: () => void;
  autoSwingPathActive?: boolean;
  onRacketMultiplier?: () => void;
  circleSpinning?: boolean;
  objMultiplierFrameCount?: number;
  onObjMultiplierFrameCountChange?: (v: number) => void;
  onObjMultiplierCapture?: () => void;
  onObjMultiplierClear?: () => void;
  objMultiplierActive?: boolean;
  objMultiplierProgress?: string | null;
  onCircleSpinningChange?: (spinning: boolean) => void;
  /** Eraser tool's size (px), shown on the Draw list while the Eraser is the active tool. */
  outlineEraserSize?: number;
  onOutlineEraserSizeChange?: (size: number) => void;
  skeletonShowAngles?: boolean;
  onSkeletonShowAnglesChange?: (v: boolean) => void;
  skeletonShowHeadLine?: boolean;
  onSkeletonShowHeadLineChange?: (v: boolean) => void;
  skeletonShowHeadDirection?: boolean;
  onSkeletonShowHeadDirectionChange?: (v: boolean) => void;
  skeletonShowFootLine?: boolean;
  onSkeletonShowFootLineChange?: (v: boolean) => void;
  /** REAL skeleton switch (spec: the only way to deactivate — opening the
   *  toolbar never toggles it). */
  skeletonActive?: boolean;
  onSkeletonActiveChange?: () => void;
  /** Precision AI Track — frame-stepped pass that locks the pose to video time. */
  precisionTrackState?: 'idle' | 'running' | 'ready';
  /** Open the AI Track popup (explains + asks tracking speed; scope auto-detected). */
  onOpenPrecisionTrack?: () => void;
  onPrecisionTrackCancel?: () => void;
  onPrecisionTrackClear?: () => void;
  skeletonClassicColors?: boolean;
  onSkeletonClassicColorsChange?: (v: boolean) => void;
  skeletonShowRightArm?: boolean;
  onSkeletonShowRightArmChange?: (v: boolean) => void;
  skeletonShowLeftArm?: boolean;
  onSkeletonShowLeftArmChange?: (v: boolean) => void;
  skeletonShowRightLeg?: boolean;
  onSkeletonShowRightLegChange?: (v: boolean) => void;
  skeletonShowLeftLeg?: boolean;
  onSkeletonShowLeftLegChange?: (v: boolean) => void;
  /** When true, skeleton pose still runs but overlay is hidden */
  skeletonOverlayPaused?: boolean;
  onSkeletonOverlayPausedChange?: () => void;
  ballSampleMode?: boolean;
  onBallSampleModeChange?: (v: boolean) => void;
  onResetCropZoom?: () => void;
  /** Mobile: Coach Now–style precision draw (optional) */
  precisionDrawEnabled?: boolean;
  onPrecisionDrawToggle?: () => void;
  onShowPrecisionInstructions?: () => void;
  /** Below 768px: icon-only rail (narrow); desktop keeps labels */
  iconOnlyLayout?: boolean;
  /** Mobile floating toolbar: transparent shell over video */
  mobileChrome?: boolean;
  /** Recording Hub body (embedded in toolbar navigation). */
  recordingHubContent?: React.ReactNode;
  /** Desktop: toolbar rail is icon-only when collapsed. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  showCollapseControl?: boolean;
  /** Full workspace reset (videos + drawings). */
  onCleanSession?: () => void;
  /** Save analysis report to player history. */
  onSaveReport?: () => void;
  saveReportEnabled?: boolean;
  /** Mobile: denser icon targets to maximize canvas. */
  denseMobile?: boolean;
  /** Compare mode: which video panel receives markup / undo / clear. */
  markupTarget?: 'A' | 'B' | 'both';
  onMarkupTargetChange?: (t: 'A' | 'B' | 'both') => void;
  hasCompareVideo?: boolean;
  /** After a shape is committed, toolbar shows contextual style controls (no popup). */
  drawContextActive?: boolean;
  onExitDrawContext?: () => void;
  onOpenDrawContext?: () => void;
  /** Desktop 9:16 — same compact icon-only rail as phone. */
  phoneLayout?: boolean;
  /** Mobile + desktop 9:16 compact toolbar with expand/collapse labels. */
  compactToolbarChrome?: boolean;
  toolbarLabelsExpanded?: boolean;
  onToggleToolbarLabels?: () => void;
  /** Stromotion panel content (full workflow UI). */
  stroMotionPanel?: React.ReactNode;
  /** AI Analytics screen content (components/aiAnalytics/AiAnalyticsPanel). Absent = the tool is hidden. */
  aiAnalyticsPanel?: React.ReactNode;
  /** Raised by the page to open the AI Analytics screen itself ("Carry on" after the phone closed the page). */
  openAiAnalytics?: number;
  /** Called when the user navigates to a toolbar screen. */
  onNavigate?: (screen: 'home' | 'pan' | 'recording' | 'style' | 'draw' | 'drawContext' | 'angle' | 'skeleton' | 'tools' | 'stromotion' | 'aimetrics' | 'aianalytics' | 'webcam') => void;
  /** The toolbar went BACK (Back button, or reset to home): the screen now shown. `onNavigate` only reports screens opened. */
  onNavigateBack?: (screen: 'home' | 'pan' | 'recording' | 'style' | 'draw' | 'drawContext' | 'angle' | 'skeleton' | 'tools' | 'stromotion' | 'aimetrics' | 'aianalytics' | 'webcam') => void;
  /**
   * Pan/Hand tool controls. The pan screen owns ALL viewport navigation —
   * zoom in, zoom out, the drag toggle and reset — so entering it is the one
   * way to move the frame and leaving it hands every gesture back.
   */
  /** Drag-to-pan on/off WITHIN the pan tool. */
  panDragEnabled?: boolean;
  onPanDragToggle?: () => void;
  /** @deprecated Use stroMotionPanel — legacy toggle only */
  stroMotionEnabled?: boolean;
  onStroMotionToggle?: () => void;
  /** Auth button slot (rendered at bottom of every screen's footer) */
  authContent?: React.ReactNode;
  /** Skeleton locked on player */
  skeletonLocked?: boolean;
  onSkeletonLockToggle?: () => void;
  /** Data column active state */
  dataColumnActive?: boolean;
  onDataColumnToggle?: () => void;
  /** AI auto-detect measurements from skeleton */
  onAutoDetectMeasurements?: () => void;
  /** Open phases picker to add timeline phase divisions */
  onOpenPhases?: () => void;
  /** Generate phase screenshots + slow-mo replay */
  onMetricsGenerate?: () => void;
  /** Undo last measurement from data column */
  onUndoMeasurement?: () => void;
  /** Clear all measurements from data column */
  onClearMeasurements?: () => void;
  /** Add a manual note to the data column */
  onAddNote?: () => void;
  /** Current measurement column items for display in toolbar */
  measurementColumnItems?: Array<{ id: string; label: string; value: number | null; unit: string }>;
  /** Delete a specific measurement by id */
  onDeleteMeasurement?: (id: string) => void;
  /** Quick screenshot → docs. When provided, shows a camera button in the footer. */
  onScreenshotSave?: () => void;
  /** True while screenshot save is in progress */
  screenshotSaving?: boolean;
  /** Canvas zoom controls */
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
}

const PRESET_COLORS = ['#FFFFFF', '#1D1D1F', '#FF3B30', '#007AFF'] as const;

// Tools surfaced on the Draw sub-screen. Used so opening Draw highlights a tool
// (and so leaving Draw can return the canvas to a neutral select state).
const DRAW_SCREEN_TOOLS: ToolType[] = [
  'pen', 'line', 'arrow', 'angle', 'arrowAngle', 'rect', 'circle', 'manualSwing', 'jointChain', 'text', 'erase', 'ruler',
];

type NavScreen =
  | 'home'
  | 'pan'
  | 'recording'
  | 'style'
  | 'draw'
  | 'drawContext'
  | 'angle'
  | 'skeleton'
  | 'tools'
  | 'stromotion'
  | 'aimetrics'
  | 'aianalytics'
  | 'webcam';

const TOOLBAR_ICON_PROPS = {
  strokeWidth: 2,
  color: 'currentColor',
} as const;

function ToolbarIcon({ children, size = 18 }: { children: React.ReactElement; size?: number }) {
  return React.cloneElement(children, {
    size,
    ...TOOLBAR_ICON_PROPS,
  });
}

function ToolbarChevron({ expanded }: { expanded: boolean }) {
  const size = 18;
  return expanded ? (
    <ChevronLeft size={size} strokeWidth={2} />
  ) : (
    <ChevronRight size={size} strokeWidth={2} />
  );
}

function svgIconProps(size: number) {
  return { width: size, height: size, viewBox: '0 0 24 24', fill: 'none' as const, 'aria-hidden': true };
}

function AngleToolIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <path d="M4 20 A16 16 0 0 1 20 20" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M4 20 L4 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M4 20 L15 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function ArrowAngleToolIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <path d="M4 20 A16 16 0 0 1 20 20" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M4 20 L4 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M4 20 L15 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M14 14 L20 14 L20 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 14 L14 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function SwingPathIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <path d="M4 17 C7 7, 13 7, 16 13 S20 17, 20 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      <circle cx="4" cy="17" r="1.75" fill="currentColor" />
      <path d="M18 15 L20 17 L18 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The swing path with a sparkle: the app draws it. */
function AutoSwingPathIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <path d="M4 20 C7 11, 13 11, 16 16 S20 20, 20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d="M17 2 L18.4 5.6 L22 7 L18.4 8.4 L17 12 L15.6 8.4 L12 7 L15.6 5.6 Z" fill="currentColor" />
    </svg>
  );
}

function JointChainIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <circle cx="6" cy="17" r="2.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="7" r="2.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="18" cy="17" r="2.5" stroke="currentColor" strokeWidth="2" />
      <path d="M8 15.5 L10.5 9.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M13.5 9.5 L16 15.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// ── Body-part icons ─────────────────────────────────────────────────────────

function RightArmIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      {/* shoulder → elbow → wrist going right */}
      <circle cx="4" cy="10" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="7" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="20" cy="13" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <line x1="6" y1="10" x2="10" y2="7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="14" y1="7.5" x2="18" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function LeftArmIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <circle cx="20" cy="10" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="7" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="4" cy="13" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <line x1="18" y1="10" x2="14" y2="7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="10" y1="7.5" x2="6" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function RightLegIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      {/* hip → knee → ankle going right-down */}
      <circle cx="8" cy="4" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="13" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="18" cy="20" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <line x1="9.5" y1="5.5" x2="12" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="14" y1="13.5" x2="17" y2="18.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function LeftLegIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <circle cx="16" cy="4" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="11" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="6" cy="20" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <line x1="14.5" y1="5.5" x2="12" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="10" y1="13.5" x2="7" y2="18.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function RecordHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...svgIconProps(size)}>
      <rect x="3" y="6" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M17 10 L21 8 V16 L17 14 Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="none" />
      <circle cx="10" cy="12" r="2.75" fill="#FF3B30" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function ThicknessPxBar({
  value,
  onChange,
  vertical,
}: {
  value: number;
  onChange: (v: number) => void;
  vertical?: boolean;
}) {
  if (!vertical) {
    return (
      <input
        type="range"
        min={1}
        max={12}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', marginTop: 4 }}
      />
    );
  }
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
        padding: '4px 0 8px',
      }}
    >
      <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.1em', color: 'var(--cl-text-muted)' }}>PX</span>
      <input
        type="range"
        min={1}
        max={12}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Line thickness"
        style={{
          width: 28,
          height: 96,
          margin: 0,
          accentColor: 'var(--cl-accent)',
          WebkitAppearance: 'slider-vertical' as React.CSSProperties['WebkitAppearance'],
          writingMode: 'vertical-lr',
          direction: 'rtl',
        }}
      />
      <span style={{ fontSize: 9, fontWeight: 500, color: 'var(--cl-text-muted)', lineHeight: 1 }}>{value}</span>
    </div>
  );
}

function haptic() {
  try {
    navigator?.vibrate?.(10);
  } catch {
    /* noop */
  }
}

/**
 * Finger travel (px) between press and release that still counts as a tap.
 * Beyond this the gesture was a SCROLL of the toolbar and the button must not
 * activate.
 */
const TAP_SLOP_PX = 10;

/**
 * Toolbar press handling.
 *
 * WHY THE ACTION RUNS ON RELEASE, NOT ON PRESS.
 * Every toolbar button used to call `action()` synchronously from
 * `onPointerDown`, and also `preventDefault()`ed that event. Two consequences,
 * both wrong inside the tool rail, which is an `overflow-y: auto` scroller:
 *   1. the button activated the instant the finger landed — before any drag
 *      could possibly be known — so dragging to scroll fired whatever tool the
 *      finger happened to start on;
 *   2. `preventDefault()` on a cancelable pointerdown suppresses the browser's
 *      native scroll start, so the rail barely scrolled at all.
 *
 * Now: the pressed styling still appears immediately (the rail stays as
 * responsive as it was), but the action is armed and only committed on
 * pointerup, and only if the pointer travelled less than TAP_SLOP_PX. A scroll
 * cancels it — either because the finger moved, or because the browser claims
 * the gesture and sends pointercancel. preventDefault is now applied to
 * non-touch pointers only, so mouse drags still don't select text while touch
 * scrolling is left to the browser.
 */
function useTapScale() {
  const [id, setId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fire = useCallback((key: string, action: () => void, e?: React.PointerEvent) => {
    if (timer.current) clearTimeout(timer.current);
    const commit = () => {
      haptic();
      action();
      timer.current = setTimeout(() => setId(null), 150);
    };
    // No pointer event (programmatic caller) → behave exactly as before.
    if (!e || typeof window === 'undefined') {
      setId(key);
      commit();
      return;
    }
    setId(key);
    const startX = e.clientX;
    const startY = e.clientY;
    const pid = e.pointerId;
    const travelled = (ev: PointerEvent) =>
      Math.hypot(ev.clientX - startX, ev.clientY - startY) > TAP_SLOP_PX;
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
    const abort = () => { cleanup(); setId(null); };
    function onMove(ev: PointerEvent) {
      if (ev.pointerId === pid && travelled(ev)) abort();
    }
    function onCancel(ev: PointerEvent) {
      if (ev.pointerId === pid) abort();
    }
    function onUp(ev: PointerEvent) {
      if (ev.pointerId !== pid) return;
      cleanup();
      if (travelled(ev)) { setId(null); return; }
      commit();
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }, []);

  return { pressedKey: id, fire };
}

const shell: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  width: '100%',
  minHeight: 0,
  userSelect: 'none',
  background: 'transparent',
  borderRadius: 12,
  overflow: 'hidden',
  animation: 'anglemotionToolbarScreenIn 200ms ease-out',
};

const scrollArea: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  overflowX: 'hidden',
  WebkitOverflowScrolling: 'touch',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '8px 10px 12px',
};

/**
 * ONE `padding` string, never shorthand + longhand together.
 *
 * This used to spread a base carrying shorthand `padding` and then add
 * `paddingBottom` on top when `mobileChrome` was set. React warns about exactly
 * that — "Removing a style property during rerender (paddingBottom) when a
 * conflicting property is set (padding)" — because when the flag flips back off
 * it removes the longhand while the shorthand is still present, and the result
 * depends on property order rather than on intent. Composing the bottom value
 * into a single shorthand keeps one source of truth for the box.
 */
function scrollAreaFor(io: boolean, mobileChrome?: boolean): React.CSSProperties {
  const top = io ? '6px' : '8px';
  const side = io ? '4px' : '10px';
  const bottom = mobileChrome
    ? 'calc(8px + var(--anglemotion-install-banner-height, 0px))'
    : io ? '10px' : '12px';
  return {
    ...scrollArea,
    ...(io ? { gap: 4, alignItems: 'center' as const } : null),
    padding: `${top} ${side} ${bottom}`,
  };
}

function ToolbarScrollArea({
  io,
  mobileChrome,
  children,
}: {
  io: boolean;
  mobileChrome?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={io ? 'anglemotion-toolbar-scroll anglemotion-toolbar-scroll--icon-only' : 'anglemotion-toolbar-scroll'}
      style={scrollAreaFor(io, mobileChrome)}
    >
      {children}
    </div>
  );
}

function rowBase(active: boolean, pressed: boolean, io?: boolean, dense?: boolean): React.CSSProperties {
  const compact = io || dense;
  let background = 'var(--cl-bg-panel)';
  let color = 'var(--cl-text-primary)';
  // Longhand border properties: callers override borderColor, and mixing that
  // with a `border` shorthand triggers React rerender style warnings.
  let borderColor = 'var(--cl-border)';

  if (active) {
    background = 'var(--cl-accent)';
    color = 'var(--cl-text-on-fill)';
    borderColor = 'var(--cl-accent)';
  } else if (pressed) {
    background = 'var(--cl-accent-pressed)';
    color = 'var(--cl-accent)';
    borderColor = 'var(--cl-border)';
  }

  const base: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: io ? 8 : 10,
    width: '100%',
    minHeight: 44,
    padding: compact ? (io ? '8px 10px' : '8px 12px') : '10px 12px',
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor,
    background,
    color,
    cursor: 'pointer',
    textAlign: io ? 'left' : 'left',
    fontSize: 13,
    fontWeight: 500,
    touchAction: 'manipulation',
    transition: 'transform 0.12s ease, background 0.12s ease, border-color 0.12s ease, color 0.12s ease',
    // Labels WRAP instead of being clipped. `nowrap` + `overflow: hidden` cut
    // longer labels ("Angle differential", "Precision AI Track") off mid-word on
    // the narrow phone rail. `minHeight: 44` still guarantees the touch target;
    // `height: auto` lets a two-line row grow instead of truncating.
    whiteSpace: 'normal',
    overflowWrap: 'break-word',
    height: 'auto',
  };
  if (io) {
    return {
      ...base,
      boxSizing: 'border-box',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 0,
      width: 44,
      height: 44,
      minHeight: 44,
      maxHeight: 44,
      margin: '0 auto',
      gap: 0,
      overflow: 'hidden',
      whiteSpace: 'normal',
    };
  }
  return base;
}


/**
 * Shared chrome the toolbar's presentational pieces need.
 *
 * WHY THESE FIVE COMPONENTS LIVE AT MODULE SCOPE.
 * They used to be declared inside ToolPalette's render body. A component
 * declared in a render body gets a NEW function identity on every render, and
 * React compares element types by identity — so every ToolPalette render
 * unmounted and remounted the entire row list, the lead, the collapse control
 * and the footer, rebuilding that DOM from scratch each time. That full teardown
 * is what the coach saw as the toolbar shaking vertically, and it got much worse
 * during a Motion Layer pass, which re-renders the page once per frame
 * (setProcessingStatus) — ToolPalette is not memoized and its props object is
 * rebuilt every page render, so it re-renders unconditionally.
 *
 * Hoisting them fixes the identity; this bag carries what they used to close
 * over. It is one object rather than ~20 loose props so the 78 call sites stay
 * readable, and it is memoized in the body so it is not itself a churn source.
 */
interface ToolbarChrome {
  io: boolean;
  denseMobile: boolean;
  mobileChrome: boolean;
  phoneLayout: boolean;
  compactToolbarChrome: boolean;
  collapsed: boolean;
  showCollapseControl: boolean;
  toolbarLabelsExpanded: boolean;
  screenshotSaving: boolean;
  iconBox: number;
  textMuted: string;
  pressedKey: string | null;
  /**
   * Select is reachable from EVERY screen, not just home — see BackHeader.
   * Carried on chrome rather than passed per screen because BackHeader is the
   * one component every sub-screen already renders, so this is the single
   * place that keeps the button consistent everywhere it appears.
   */
  activeTool: string;
  onSelectTool: () => void;
  rb: (active: boolean, pressed: boolean, iconOnly?: boolean, dense?: boolean) => React.CSSProperties;
  fire: (key: string, action: () => void, e?: React.PointerEvent) => void;
  pop: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onCleanSession?: () => void;
  onScreenshotSave?: () => void;
  onToggleCollapsed?: () => void;
  onToggleToolbarLabels?: () => void;
  authContent?: React.ReactNode;
  /** Plan gate for rows that carry a `feature` (lib/entitlements.ts). Absent = nothing locked. */
  canUseFeature?: (feature: Feature) => boolean;
  /** A locked row was pressed: open the upgrade sheet for that feature. */
  onLockedFeature?: (feature: Feature) => void;
}

/**
 * A phone held sideways is ~390 px tall. The footer (screenshot, undo, redo, clear, session, home,
 * account) is pinned under the tool list, and as a single column of 44 px buttons it took the whole
 * rail, leaving the tools above it unreachable. Short screens: the footer wraps into two columns
 * and, if it is still tall, scrolls inside at most 45 % of the rail.
 */
function useShortViewport(): boolean {
  const [short, setShort] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-height: 520px)');
    const sync = () => setShort(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return short;
}

function GlobalActionsFooter({ chrome }: { chrome: ToolbarChrome }) {
  const {
    mobileChrome, onScreenshotSave, screenshotSaving, denseMobile, io, rb,
    pressedKey, fire, iconBox, onUndo, onRedo, onClear, onCleanSession, authContent,
  } = chrome;
  const short = useShortViewport();
  return (
    <div
      style={{
        flexShrink: 0,
        ...(short
          ? { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignContent: 'flex-start', gap: 4, maxHeight: '45%', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }
          : null),
        paddingBottom: mobileChrome
          ? 'calc(4px + env(safe-area-inset-bottom, 0px) + var(--anglemotion-install-banner-height, 0px))'
          : undefined,
      }}
    >
      <div style={{ height: 1, background: 'var(--cl-border)', margin: '8px 0', ...(short ? { flexBasis: '100%' } : null) }} />
      {onScreenshotSave ? (
        <Row chrome={chrome}
          k="screenshot"
          icon={screenshotSaving
            ? <span style={{ width: denseMobile || io ? 16 : 20, height: denseMobile || io ? 16 : 20, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width={denseMobile || io ? 16 : 20} height={denseMobile || io ? 16 : 20} style={{ animation: 'spin 1s linear infinite' }}>
                  <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" strokeLinecap="round" />
                </svg>
              </span>
            : <Camera size={denseMobile || io ? 16 : 20} />
          }
          label={screenshotSaving ? 'Saving…' : 'Screenshot'}
          tooltip="Capture the current frame with drawings and save to player"
          onPress={screenshotSaving ? () => {} : onScreenshotSave}
        />
      ) : null}
      <Row chrome={chrome} k="u" icon={<Undo2 size={denseMobile || io ? 16 : 20} />} tooltip="Undo the last drawing action" label="Undo" onPress={onUndo} />
      <Row chrome={chrome} k="r" icon={<Redo2 size={denseMobile || io ? 16 : 20} />} tooltip="Redo the last undone action" label="Redo" onPress={onRedo} />
      <Row chrome={chrome} k="cl" destructive icon={<Trash2 size={denseMobile || io ? 16 : 20} />} tooltip="Clear all drawings, skeleton, markers, and data" label="Clear all" onPress={onClear} />
      {onCleanSession ? (
        <button
          type="button"
          aria-label="Clear session"
          data-destructive="true"
          style={{
            ...rb(false, pressedKey === 'clean', io, denseMobile || io),
            color: 'var(--cl-destructive)',
            borderColor: 'var(--cl-border)',
            background: pressedKey === 'clean' ? '#FFECEC' : 'var(--cl-bg-panel)',
            transform: pressedKey === 'clean' ? 'scale(0.95)' : undefined,
            ...(io ? { width: 44, height: 44, minHeight: 44, maxHeight: 44, margin: '0 auto', padding: 0, justifyContent: 'center' } : null),
          }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') e.preventDefault();
            fire('clean', onCleanSession, e);
          }}
        >
          <span
            style={{
              display: 'flex',
              width: iconBox,
              height: iconBox,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <RefreshCw size={denseMobile || io ? 16 : 18} />
          </span>
          {io ? null : <span style={{ fontSize: 13, fontWeight: 500 }}>Clear session</span>}
        </button>
      ) : null}
      <Link
        href="/"
        aria-label="Control Panel"
        style={{
          ...rb(false, false, io, denseMobile),
          textDecoration: 'none',
          color: 'inherit',
          ...(io ? { width: 44, height: 44, minHeight: 44, maxHeight: 44, margin: '0 auto', padding: 0, justifyContent: 'center' } : null),
        }}
        onPointerDown={() => haptic()}
      >
        <span style={{ display: 'flex', width: iconBox, height: iconBox, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <ToolbarIcon size={denseMobile ? 16 : 18}><Home /></ToolbarIcon>
        </span>
        {io ? null : <span style={{ fontSize: 13, fontWeight: 500 }}>Control Panel</span>}
      </Link>
      {authContent ? <div style={{ marginTop: 4, ...(short ? { flexBasis: '100%' } : null) }}>{authContent}</div> : null}
    </div>
  );
}

function ToolbarLead({ chrome }: { chrome: ToolbarChrome }) {
  const {
    io, denseMobile, rb, pressedKey, fire, iconBox, showCollapseControl,
    compactToolbarChrome, mobileChrome, phoneLayout, onToggleToolbarLabels,
    toolbarLabelsExpanded,
  } = chrome;
  return (
    <>
      {/* Logo */}
      <div style={{ display: 'flex', justifyContent: io ? 'center' : 'center', padding: io ? '2px 0' : '6px 8px 10px' }}>
        {io
          ? <img src="/logo-square-new.jpg" alt="AngleMotion" style={{ width: 36, height: 36, borderRadius: 7 }} />
          : <img src="/logo-rect-new.jpg" alt="Anglemotion" style={{ width: '100%', maxWidth: 180, height: 'auto', borderRadius: 6 }} />
        }
      </div>
      {!showCollapseControl && (compactToolbarChrome || mobileChrome || phoneLayout) && onToggleToolbarLabels ? (
        // Expanded on a phone the close button stays pinned at the top while the toolbar scrolls.
        <div style={compactToolbarChrome && toolbarLabelsExpanded
          ? { position: 'sticky', top: 0, zIndex: 2, background: '#FFFFFF', paddingBottom: 4 }
          : { display: 'contents' }}>
        <button
          type="button"
          aria-label={toolbarLabelsExpanded ? 'Collapse toolbar labels' : 'Expand toolbar labels'}
          style={{
            ...rb(false, pressedKey === 'expand', io, denseMobile),
            justifyContent: 'center',
            transform: pressedKey === 'expand' ? 'scale(0.95)' : undefined,
            ...(io ? { width: 44, height: 44, minHeight: 44, maxHeight: 44, margin: '0 auto', padding: 0 } : null),
          }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') e.preventDefault();
            fire('expand', onToggleToolbarLabels, e);
          }}
        >
          <span
            style={{
              display: 'flex',
              width: iconBox,
              height: iconBox,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ToolbarChevron expanded={toolbarLabelsExpanded} />
          </span>
        </button>
        </div>
      ) : null}
    </>
  );
}

function CollapseControl({ chrome }: { chrome: ToolbarChrome }) {
  const { showCollapseControl, onToggleCollapsed, denseMobile, io, rb, pressedKey, fire, collapsed } = chrome;
  return showCollapseControl && onToggleCollapsed ? (
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          padding: denseMobile ? '2px 2px 4px' : '4px 4px 6px',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          aria-label={collapsed ? 'Expand toolbar' : 'Collapse toolbar'}
          style={{
            ...rb(false, pressedKey === 'collapse', io, denseMobile),
            boxSizing: 'border-box',
            width: io ? 44 : denseMobile ? 36 : 40,
            height: io ? 44 : undefined,
            minHeight: 44,
            maxHeight: io ? 44 : undefined,
            padding: 0,
            justifyContent: 'center',
            margin: io ? '0 auto' : undefined,
          }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') e.preventDefault();
            fire('collapse', onToggleCollapsed, e);
          }}
        >
          <ChevronRight size={18} strokeWidth={2} style={{ display: collapsed ? 'block' : 'none' }} />
          <ChevronLeft size={18} strokeWidth={2} style={{ display: collapsed ? 'none' : 'block' }} />
        </button>
      </div>
    ) : null;
}

function Row({
    k,
    chrome,
    active,
    icon,
    label,
    onPress,
    sub,
    destructive,
    tooltip,
    feature,
  }: {
    k: string;
    active?: boolean;
    icon: React.ReactNode;
    label: string;
    onPress: () => void;
    sub?: string;
    destructive?: boolean;
    tooltip?: string;
    chrome: ToolbarChrome;
    /**
     * Plan-gated capability. When the coach's plan doesn't include it the row
     * stays VISIBLE with a plan chip, and pressing it opens the upgrade sheet
     * instead of the tool (client-side courtesy; the server enforces what it can).
     */
    feature?: Feature;
  }) {
    const { pressedKey, io, denseMobile, rb, fire, iconBox, textMuted, canUseFeature, onLockedFeature } = chrome;
    const locked = !!feature && !!canUseFeature && !canUseFeature(feature);
    const planChip = feature ? (requiredPlan(feature) === 'academy' ? 'Academy' : 'Pro') : '';
    const press = locked ? () => onLockedFeature?.(feature!) : onPress;
    const pressed = pressedKey === k;
    const rowStyle = {
      ...rb(!!active, pressed, io, denseMobile),
      ...(destructive && !active
        ? {
            color: 'var(--cl-destructive)',
            background: pressed ? '#FFECEC' : 'var(--cl-bg-panel)',
            borderColor: 'var(--cl-border)',
          }
        : null),
      transform: pressed ? 'scale(0.95)' : undefined,
      justifyContent: io ? ('center' as const) : ('flex-start' as const),
      ...(io ? { width: 44, height: 44, minHeight: 44, maxHeight: 44, margin: '0 auto', padding: 0 } : null),
    };
    if (io) {
      return (
        <button
          type="button"
          aria-label={`${sub ? `${label} — ${sub}` : label}${locked ? ` (${planChip})` : ''}`}
          title={locked ? `${label} — part of ${planChip}` : tooltip ?? label}
          data-active={active ? 'true' : undefined}
          data-destructive={destructive ? 'true' : undefined}
          data-tour-id={`row-${k}`}
          data-locked={locked ? 'true' : undefined}
          style={{ ...rowStyle, position: 'relative' }}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') e.preventDefault();
            fire(k, press, e);
          }}
        >
          {locked ? <PlanChip label={planChip} corner /> : null}
          <span
            style={{
              display: 'flex',
              width: iconBox,
              height: iconBox,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {icon}
          </span>
        </button>
      );
    }
    return (
      <button
        type="button"
        title={locked ? `${label} — part of ${planChip}` : tooltip ?? label}
        aria-label={locked ? `${label} (${planChip})` : undefined}
        data-active={active ? 'true' : undefined}
        data-destructive={destructive ? 'true' : undefined}
        data-tour-id={`row-${k}`}
        data-locked={locked ? 'true' : undefined}
        style={rowStyle}
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') e.preventDefault();
          fire(k, press, e);
        }}
      >
        <span style={{ display: 'flex', width: 26, justifyContent: 'center', flexShrink: 0 }}>
          {icon}
        </span>
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0, flex: 1 }}>
          <span
            style={{
              lineHeight: 1.2,
              fontSize: 13,
              fontWeight: 500,
              // Two lines rather than a clipped one — see rowBase.
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              textAlign: 'left',
            }}
          >
            {label}
          </span>
          {sub ? (
            <span style={{ fontSize: 11, fontWeight: 400, color: textMuted, whiteSpace: 'normal', overflowWrap: 'break-word' }}>
              {sub}
            </span>
          ) : null}
        </span>
        {locked ? <PlanChip label={planChip} /> : null}
      </button>
    );
}

/** "Pro" chip on a locked toolbar row. Ink on a soft fill: readable at 10px. */
function PlanChip({ label, corner = false }: { label: string; corner?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{
        // Corner badge sits INSIDE the rail button: the rail scroll container
        // clips anything outside it on phones.
        ...(corner ? { position: 'absolute', top: 2, right: 2 } : { marginLeft: 6, flexShrink: 0 }),
        fontSize: corner ? 7 : 9,
        fontWeight: 800,
        letterSpacing: '0.04em',
        lineHeight: 1,
        padding: corner ? '2px 3px' : '3px 5px',
        borderRadius: 999,
        background: 'var(--cl-action-primary)',
        color: 'var(--cl-text-on-fill)',
        textTransform: 'uppercase',
        pointerEvents: 'none',
      }}
    >
      {label}
    </span>
  );
}

function BackHeader({
    title,
    icon,
    onBack,
    chrome,
  }: {
    title: string;
    icon: React.ReactNode;
    onBack?: () => void;
    chrome: ToolbarChrome;
  }) {
  const { rb, pressedKey, io, denseMobile, fire, pop, activeTool, onSelectTool } = chrome;
  const selectActive = activeTool === 'select';
  return (
    <>
      {/*
        Select sits DIRECTLY UNDER Back, so it is reachable from EVERY sub-screen
        without first navigating home. Every sub-screen renders this header, so
        putting the button here is what makes it universal — and it lives in the
        header rather than the screen body so its position never shifts between
        screens with different content.

        STACKED, not side by side. Both buttons are direct children of the
        toolbar's column (ToolbarScrollArea), exactly like every Row, so the
        compact rail shows one icon per row. They used to share a flex ROW, which
        put two 44px icons side by side in the rail. Neither button takes
        `flex: 1` — in a column parent that grows them vertically.
      */}
      <button
        type="button"
        aria-label="Back"
        data-tour-id="toolbar-back"
        style={{
          ...rb(false, pressedKey === `back-${title}`, io, denseMobile),
          ...(io ? { width: 44, height: 44, minHeight: 44, padding: 0, justifyContent: 'center' } : null),
          fontWeight: 600,
          fontSize: io ? undefined : 16,
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') e.preventDefault();
          fire(`back-${title}`, () => {
            onBack?.();
            pop();
          }, e);
        }}
      >
        {io ? <ChevronLeft size={18} strokeWidth={2} /> : (
          <>
            <ChevronLeft size={18} strokeWidth={2} />
            Back
          </>
        )}
      </button>
      <button
        type="button"
        aria-label="Select"
        title="Select and move drawn shapes"
        data-tour-id="toolbar-select"
        aria-pressed={selectActive}
        style={{
          ...rb(selectActive, pressedKey === `sel-${title}`, io, denseMobile),
          ...(io ? { width: 44, height: 44, minHeight: 44, padding: 0, justifyContent: 'center' } : null),
          fontWeight: 600,
          fontSize: io ? undefined : 16,
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') e.preventDefault();
          fire(`sel-${title}`, () => { onSelectTool(); }, e);
        }}
      >
        {io ? <MousePointer2 size={18} strokeWidth={2} /> : (
          <>
            <MousePointer2 size={18} strokeWidth={2} />
            Select
          </>
        )}
      </button>
      {!io ? (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: 10,
          padding: '10px 4px 4px',
          color: 'var(--cl-text-primary)',
          fontWeight: 600,
          fontSize: 16,
          position: 'relative',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', color: 'currentColor' }}>{icon}</span>
        {title}
      </div>
      ) : null}
    </>
  );
}

export default function ToolPalette(props: ToolPaletteProps) {
  const {
    canUseFeature,
    onLockedFeature,
    activeTool,
    onToolChange,
    drawingOptions,
    onOptionsChange,
    onAngleDifferentialStart,
    styleMode = false,
    onStyleModeToggle,
    styleSelection = null,
    onUndo,
    onRedo,
    onClear,
    onResetSkeleton,
    onResetBallTrail,
    ballTrailMode,
    onBallTrailModeChange,
    onAutoSwing,
    onAutoSwingPath,
    autoSwingPathActive = false,
    onRacketMultiplier,
    circleSpinning,
    objMultiplierFrameCount = 6,
    onObjMultiplierFrameCountChange,
    onObjMultiplierCapture,
    onObjMultiplierClear,
    objMultiplierActive = false,
    objMultiplierProgress,
    onCircleSpinningChange,
    outlineEraserSize = 0,
    onOutlineEraserSizeChange,
    onResetCropZoom,
    skeletonShowAngles,
    onSkeletonShowAnglesChange,
    skeletonShowHeadLine,
    onSkeletonShowHeadLineChange,
    skeletonShowHeadDirection,
    onSkeletonShowHeadDirectionChange,
    skeletonShowFootLine,
    onSkeletonShowFootLineChange,
    skeletonActive,
    onSkeletonActiveChange,
    precisionTrackState = 'idle',
    onOpenPrecisionTrack,
    onPrecisionTrackCancel,
    onPrecisionTrackClear,
    skeletonClassicColors,
    onSkeletonClassicColorsChange,
    skeletonShowRightArm,
    onSkeletonShowRightArmChange,
    skeletonShowLeftArm,
    onSkeletonShowLeftArmChange,
    skeletonShowRightLeg,
    onSkeletonShowRightLegChange,
    skeletonShowLeftLeg,
    onSkeletonShowLeftLegChange,
    skeletonOverlayPaused = false,
    onSkeletonOverlayPausedChange,
    ballSampleMode,
    onBallSampleModeChange,
    precisionDrawEnabled = false,
    onPrecisionDrawToggle,
    onShowPrecisionInstructions,
    iconOnlyLayout = false,
    mobileChrome = false,
    recordingHubContent,
    collapsed = false,
    onToggleCollapsed,
    showCollapseControl = false,
    onCleanSession,
    onSaveReport,
    saveReportEnabled = false,
    denseMobile = false,
    markupTarget = 'A',
    onMarkupTargetChange,
    hasCompareVideo = false,
    drawContextActive = false,
    onExitDrawContext,
    onOpenDrawContext,
    phoneLayout = false,
    compactToolbarChrome = false,
    toolbarLabelsExpanded = false,
    onToggleToolbarLabels,
    stroMotionPanel,
    aiAnalyticsPanel,
    openAiAnalytics = 0,
    onNavigate,
    onNavigateBack,
    stroMotionEnabled = false,
    onStroMotionToggle,
    authContent,
    skeletonLocked: skeletonLockedProp = false,
    onSkeletonLockToggle,
    dataColumnActive = false,
    onDataColumnToggle,
    onAutoDetectMeasurements,
    onOpenPhases,
    onMetricsGenerate,
    onUndoMeasurement,
    onClearMeasurements,
    onAddNote,
    onScreenshotSave,
    screenshotSaving = false,
    onZoomIn,
    onZoomOut,
    onZoomReset,
    panDragEnabled = true,
    onPanDragToggle,
  } = props;

  const iconOnlyMode = compactToolbarChrome
    ? !toolbarLabelsExpanded
    : Boolean(iconOnlyLayout || mobileChrome || collapsed || phoneLayout);
  const io = iconOnlyMode;
  const useVerticalThickness = Boolean((compactToolbarChrome || phoneLayout) && !io);
  // Stable across renders so the `chrome` bag below can actually memoize: rb only
  // closes over io/denseMobile (as default args), and both are memo deps too, so
  // the identity and the values can never drift apart.
  const rb = useCallback(
    (active: boolean, pressed: boolean, iconOnly = io, dense = denseMobile || iconOnly): React.CSSProperties =>
      rowBase(active, pressed, iconOnly, dense),
    [io, denseMobile],
  );
  const textMuted = 'var(--cl-text-secondary)';
  const textSubtle = 'var(--cl-text-muted)';
  // Phone, labels expanded: the whole toolbar (tools AND the actions footer) is ONE
  // scrolling column. With the footer pinned, a landscape phone's ~390 px gave the
  // tool list zero height: the tools and the close button were squeezed out.
  const phoneExpanded = Boolean(compactToolbarChrome && toolbarLabelsExpanded);
  const shellStyle: React.CSSProperties = {
    ...shell,
    ...(mobileChrome ? { flex: 1, minHeight: 0 } : null),
    ...(phoneExpanded ? { overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' } : null),
    background: 'transparent',
    boxShadow: 'none',
    border: 'none',
  };

  const [navStack, setNavStack] = useState<NavScreen[]>(['home']);
  const top = navStack[navStack.length - 1];
  const { pressedKey, fire } = useTapScale();

  const navStackRef = useRef(navStack);
  navStackRef.current = navStack;
  const pop = useCallback(() => {
    const s = navStackRef.current;
    const next: NavScreen[] = s.length > 1 ? s.slice(0, -1) : ['home'];
    setNavStack(next);
    onNavigateBack?.(next[next.length - 1]);
  }, [onNavigateBack]);
  const push = useCallback((x: NavScreen) => {
    setNavStack((s) => [...s, x]);
    onNavigate?.(x);
  }, [onNavigate]);
  useEffect(() => { if (openAiAnalytics) push('aianalytics'); }, [openAiAnalytics]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = 'anglemotion-toolbar-keyframes';
    if (typeof document === 'undefined' || document.getElementById(id)) return;
    const el = document.createElement('style');
    el.id = id;
    el.textContent =
      '@keyframes anglemotionToolbarScreenIn{from{opacity:.92;transform:translateX(8px)}to{opacity:1;transform:none}}'
      // Phone, labels expanded: the tool list keeps its full height inside the one scrolling shell.
      // Phone, labels expanded: the tool list is flattened into the one scrolling shell
      // (display:contents), so the pinned close button's sticky parent is the whole shell
      // and it stays on screen while the actions footer scrolls by.
      + '[data-phone-expanded]{gap:6px;padding:0 10px}'
      + '[data-phone-expanded]>.anglemotion-toolbar-scroll{display:contents!important}';
    document.head.appendChild(el);
  }, []);
  const resetNav = useCallback(() => { setNavStack(['home']); onNavigateBack?.('home'); }, [onNavigateBack]);

  useEffect(() => {
    if (!drawContextActive) {
      setNavStack((s) => (s.includes('drawContext') ? s.filter((x) => x !== 'drawContext') : s));
    }
  }, [drawContextActive]);

  const outlineEraserEligible =
    activeTool !== 'select' &&
    activeTool !== 'zoom' &&
    activeTool !== 'skeleton' &&
    activeTool !== 'ballShadow' &&
    activeTool !== 'objectMultiplier';
  const animatedOutlineEligible = outlineEraserEligible;

  const setTool = (t: ToolType) => onToolChange(t);

  const iconBox = denseMobile || io ? 20 : 26;

  /**
   * The chrome bag handed to the module-scope toolbar pieces (see ToolbarChrome).
   * Memoized so it is not a re-render source of its own; the pieces are plain
   * components, so a changed value re-renders them but never remounts them.
   */
  const chrome: ToolbarChrome = useMemo(() => ({
    io, denseMobile, mobileChrome, phoneLayout, compactToolbarChrome, collapsed,
    showCollapseControl, toolbarLabelsExpanded, screenshotSaving, iconBox,
    textMuted, pressedKey, rb, fire, pop,
    activeTool,
    // Same action the home screen's Select row fires: leaving draw context
    // first matters, or Select would activate underneath a still-open context.
    onSelectTool: () => { onExitDrawContext?.(); setTool('select'); },
    onUndo, onRedo, onClear, onCleanSession, onScreenshotSave,
    onToggleCollapsed, onToggleToolbarLabels, authContent,
    canUseFeature, onLockedFeature,
  }), [
    io, denseMobile, mobileChrome, phoneLayout, compactToolbarChrome, collapsed,
    showCollapseControl, toolbarLabelsExpanded, screenshotSaving, iconBox,
    pressedKey, rb, fire, pop,
    activeTool, onExitDrawContext, setTool,
    onUndo, onRedo, onClear, onCleanSession, onScreenshotSave,
    onToggleCollapsed, onToggleToolbarLabels, authContent,
    canUseFeature, onLockedFeature,
  ]);


  const chk = (
    key: string,
    label: string,
    checked: boolean,
    onChange: (v: boolean) => void,
    icon?: React.ReactNode,
  ) => (
    <label
      key={key}
      aria-label={label}
      title={label}
      aria-checked={checked}
      role="checkbox"
      style={{
        ...rb(checked, pressedKey === key, io),
        cursor: 'pointer',
        transform: pressedKey === key ? 'scale(0.95)' : undefined,
        position: 'relative',
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') e.preventDefault();
        fire(key, () => onChange(!checked), e);
      }}
    >
      {io && icon ? (
        <span
          style={{
            display: 'flex',
            width: 28,
            height: 28,
            alignItems: 'center',
            justifyContent: 'center',
            color: checked ? 'var(--cl-text-on-fill)' : 'var(--cl-text-primary)',
          }}
        >
          {icon}
        </span>
      ) : (
        <>
          {!io ? (
            <input
              type="checkbox"
              readOnly
              checked={checked}
              tabIndex={-1}
              aria-hidden
              style={{ width: 18, height: 18, accentColor: 'var(--cl-accent)' }}
            />
          ) : null}
          {icon ? (
            <span
              style={{
                display: 'flex',
                width: io ? 28 : 26,
                height: io ? 28 : undefined,
                justifyContent: 'center',
                alignItems: 'center',
                color: checked ? 'var(--cl-text-on-fill)' : 'var(--cl-text-primary)',
              }}
            >
              {icon}
            </span>
          ) : null}
          {io ? null : (
            <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'normal', overflowWrap: 'break-word', minWidth: 0 }}>{label}</span>
          )}
        </>
      )}
    </label>
  );

  /* ── Screens ───────────────────────────────────────────────────────── */

  if (top === 'recording' && recordingHubContent) {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Recording Hub" icon={<RecordHubIcon size={18} />} />
          {recordingHubContent}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'style') {
    // In style mode with a mark selected, every control below shows and edits
    // THAT mark. Otherwise they show and edit the next-draw defaults.
    const styleVals = styleMode && styleSelection ? styleSelection : drawingOptions;
    // `spinning` (Highlight pulse) isn't part of DrawingOptions — it has
    // always been a sibling prop (`circleSpinning`), not a `styleVals` field —
    // so it needs its own resolution rather than reading off `styleVals`.
    const pulseVal = styleMode && styleSelection ? styleSelection.spinning : !!circleSpinning;
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          {/*
            Back deliberately KEEPS style mode on: the tool list is one screen
            back, and picking a tool there is how the coach hands it the style
            they just set (landing back in drawing). The Style row on that
            screen stays lit, so the mode is never invisible.
          */}
          <BackHeader
            chrome={chrome}
            title={styleMode ? 'Style a mark' : 'Default style'}
            icon={<Palette size={18} />}
          />
          {/* Style mode toggle — pressing it again turns style mode back off. */}
          {onStyleModeToggle && (
            <Row chrome={chrome}
              k="style-mode"
              active={styleMode}
              icon={<MousePointer2 size={18} />}
              tooltip="Click a finished mark on the video, then change its color or thickness here"
              label={styleMode ? 'Style mode: ON' : 'Style mode'}
              onPress={onStyleModeToggle}
            />
          )}
          {/* Text tool: its size comes first, not below every other style option. */}
          {activeTool === 'text' && !io && (
            <div style={{ padding: '4px 8px 0' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: textSubtle, textTransform: 'uppercase', marginBottom: 4 }}>Text size</div>
              <input
                type="range"
                min={10}
                max={72}
                step={2}
                value={drawingOptions.fontSize}
                onChange={(e) => onOptionsChange({ fontSize: Number(e.target.value) })}
                style={{ width: '100%' }}
              />
              <div style={{ fontSize: 12, color: textMuted, marginTop: 4 }}>{drawingOptions.fontSize}px</div>
            </div>
          )}
          {!io ? (
          <>
          <p style={{ margin: '0 4px 10px', fontSize: 11, lineHeight: 1.45, color: textMuted }}>
            {styleMode
              ? (styleSelection
                  ? 'Editing the selected mark. Pick a drawing tool to give it this style and start drawing.'
                  : 'Click a mark on the video to select it. Clicks will not draw while style mode is on.')
              : 'Sets the look for your next mark. Turn on style mode to edit a mark you already drew.'}
          </p>
          <div style={{ fontSize: 11, fontWeight: 700, color: textSubtle, textTransform: 'uppercase', letterSpacing: '0.06em', padding: '4px 4px 0' }}>
            Preset colors
          </div>
          </>
          ) : null}
          {PRESET_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              data-tour-id={`style-color-${c.slice(1)}`}
              style={{
                ...rb(styleVals.color === c, pressedKey === `c-${c}`, io),
                justifyContent: io ? 'center' : 'flex-start',
                transform: pressedKey === `c-${c}` ? 'scale(0.95)' : undefined,
              }}
              onPointerDown={(e) => {
                if (e.pointerType !== 'touch') e.preventDefault();
                fire(`c-${c}`, () => onOptionsChange({ color: c }), e);
              }}
            >
              <span
                style={{
                  width: io ? 26 : 22,
                  height: io ? 26 : 22,
                  borderRadius: 6,
                  background: c,
                  border: styleVals.color === c ? '2px solid var(--cl-accent)' : '1px solid var(--cl-border)',
                }}
              />
              {io ? null : c}
            </button>
          ))}
          <label style={{ ...rb(false, false, io), cursor: 'pointer', ...(io ? { justifyContent: 'center' } : null) }}>
            {io ? null : <span style={{ fontSize: 13, fontWeight: 600 }}>Custom</span>}
            <input
              type="color"
              value={styleVals.color}
              onChange={(e) => onOptionsChange({ color: e.target.value })}
              style={{ marginLeft: io ? 0 : 'auto', width: io ? 32 : 44, height: io ? 32 : 32, border: 'none', background: 'transparent' }}
            />
          </label>
          <ThicknessPxBar
            value={styleVals.lineWidth}
            onChange={(v) => onOptionsChange({ lineWidth: v })}
            vertical={useVerticalThickness}
          />
          {/*
            Stacked, not side-by-side: two flex:1 buttons sharing one row had
            no room to show their label text in the compact toolbar column and
            got cut off. Full-width, one under the other, always fits.
          */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: io ? 4 : 8, marginTop: 6, ...(io ? { alignItems: 'center' } : null) }}>
            <button
              type="button"
              aria-label="Solid line"
              style={{ ...rb(!styleVals.dashed, pressedKey === 'solid', io), justifyContent: 'center', ...(io ? { width: 44, height: 44, minHeight: 44, padding: 0 } : { width: '100%' }) }}
              onPointerDown={(e) => {
                if (e.pointerType !== 'touch') e.preventDefault();
                fire('solid', () => onOptionsChange({ dashed: false }), e);
              }}
            >
              {io ? <Minus size={18} strokeWidth={2} /> : 'Solid line'}
            </button>
            <button
              type="button"
              aria-label="Dashed line"
              style={{ ...rb(!!styleVals.dashed, pressedKey === 'dash', io), justifyContent: 'center', ...(io ? { width: 44, height: 44, minHeight: 44, padding: 0 } : { width: '100%' }) }}
              onPointerDown={(e) => {
                if (e.pointerType !== 'touch') e.preventDefault();
                fire('dash', () => onOptionsChange({ dashed: true }), e);
              }}
            >
              {io ? <GripHorizontal size={18} strokeWidth={2} /> : 'Dashed'}
            </button>
          </div>
          {onCircleSpinningChange && animatedOutlineEligible &&
            chk(
              'spin',
              'Highlight pulse',
              pulseVal,
              onCircleSpinningChange,
              <Sparkles size={18} strokeWidth={2} />,
            )}
          {(activeTool === 'manualSwing' || activeTool === 'swingPath') &&
            chk('arrowEnd', 'Arrow at end of swing path', !!drawingOptions.arrowAtEnd, (v) => onOptionsChange({ arrowAtEnd: v }))}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'draw') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          {/*
            Back LEAVES THE TOOL ALONE. It used to setTool('select'), which
            silently disarmed the tool the coach had just picked: step out of
            Draw for any reason and the next drag on the canvas did nothing at
            all. The draw CONTEXT still exits (that is the style-panel state);
            only the tool survives.
          */}
          <BackHeader chrome={chrome} title="Draw" icon={<Pen size={18} />} onBack={() => { onExitDrawContext?.(); }} />
          {/* V1 spec: Style sits at the TOP of the Draw list (set the look first). */}
          {/*
            Opening Style also ENTERS style mode, so the coach can click a mark
            they already drew and restyle it. Pressing the toggle inside the
            panel turns it back off; picking any drawing tool from this list
            gives that tool the current style and returns to drawing.
          */}
          <Row chrome={chrome}
            k="st-d"
            active={styleMode}
            icon={<Palette size={18} />}
            label="Style"
            tooltip="Set the look for the next mark, or click a finished mark to restyle it"
            onPress={() => {
              // Pressing Style while it is already on turns it off in place —
              // "click Style again to exit", without a pointless re-navigation.
              if (styleMode) { onStyleModeToggle?.(); return; }
              onStyleModeToggle?.();
              push('style');
            }}
          />
          <Row chrome={chrome} k="text" active={activeTool === 'text'} icon={<Type size={18} />} tooltip="Add text annotation on the video" label="Text" onPress={() => setTool('text')} />
          <Row chrome={chrome} k="pen" active={activeTool === 'pen'} icon={<Pen size={18} />} tooltip="Freehand drawing tool" label="Pen" onPress={() => setTool('pen')} />
          <Row chrome={chrome} k="line" active={activeTool === 'line'} icon={<Minus size={18} />} tooltip="Draw a straight line" label="Line" onPress={() => setTool('line')} />
          <Row chrome={chrome} k="arrow" active={activeTool === 'arrow'} icon={<ArrowRight size={18} />} tooltip="Draw an arrow with direction" label="Arrow" onPress={() => setTool('arrow')} />
          <div data-tour-id="tour-angle">
            <Row chrome={chrome} k="angle-d" active={activeTool === 'angle'} icon={<AngleToolIcon size={18} />} tooltip="Measure angle between three points (click vertex, then two arms)" label="Angle" onPress={() => setTool('angle')} />
          </div>
          <Row chrome={chrome} k="aa-d" active={activeTool === 'arrowAngle'} icon={<ArrowAngleToolIcon size={18} />} tooltip="Draw an arrow that measures direction angle" label="Angle arrow" onPress={() => setTool('arrowAngle')} />
          <Row chrome={chrome} k="rect" active={activeTool === 'rect'} icon={<Square size={18} />} tooltip="Draw a rectangle" label="Rectangle" onPress={() => setTool('rect')} />
          <Row chrome={chrome} k="circle" active={activeTool === 'circle'} icon={<Circle size={18} />} tooltip="Draw a circle or ellipse" label="Circle" onPress={() => setTool('circle')} />
          <Row chrome={chrome} k="sw" active={activeTool === 'manualSwing'} icon={<SwingPathIcon size={18} />} tooltip="Trace the racket swing path" label="Swing path" onPress={() => setTool('manualSwing')} />
          {onAutoSwingPath && (
            <Row chrome={chrome} k="sw-auto" active={autoSwingPathActive} icon={<AutoSwingPathIcon size={18} />} tooltip="Pick the stroke, and the app draws the swing path" label="Auto swing path" onPress={onAutoSwingPath} />
          )}
          <Row chrome={chrome} k="jc" active={activeTool === 'jointChain'} icon={<JointChainIcon size={18} />} tooltip="Connect joint points to measure body alignment" label="Joint chain" onPress={() => setTool('jointChain')} />
          {/*
            The outline eraser is a TOOL, not a Style checkbox. As a checkbox it
            lived in Style mode and had to switch off when Style ended (an armed
            eraser nobody could see punched holes in Select drags), so picking
            Circle after arming it silently turned it off again. As a tool it is
            on exactly while this row is lit, like every other tool here.
          */}
          <Row chrome={chrome} k="erase" active={activeTool === 'erase'} icon={<Eraser size={18} />} tooltip="Drag over a line or shape to erase part of it" label="Eraser" onPress={() => setTool('erase')} />
          {/*
            Eraser size: three presets + a slider, shown while the Eraser is
            the active tool, in every layout. It used to be hidden in the
            icon-only toolbar (phones, collapsed), so a coach there could not
            change it at all. Preset buttons are dots, not words: three
            labelled buttons in one row get cut off in the compact column.
          */}
          {activeTool === 'erase' && onOutlineEraserSizeChange && (
            <div
              role="group"
              aria-label="Eraser size"
              data-testid="eraser-size"
              style={{ padding: io ? '0 0 4px' : '0 8px 4px', display: 'flex', flexDirection: 'column', alignItems: io ? 'center' : 'stretch', gap: 4 }}
            >
              <div style={{ fontSize: io ? 9 : 12, fontWeight: io ? 500 : undefined, color: textMuted, textAlign: io ? 'center' : undefined }}>
                {io ? `${outlineEraserSize}px` : `Eraser size (${outlineEraserSize}px)`}
              </div>
              <div style={{ display: 'flex', flexDirection: io ? 'column' : 'row', gap: 4, alignItems: 'center' }}>
                {ERASER_PRESETS.map((preset) => {
                  const on = eraserPresetFor(outlineEraserSize) === preset.id;
                  const dot = Math.round(6 + preset.size * 0.4);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-label={`${preset.label} eraser (${preset.size}px)`}
                      aria-pressed={on}
                      title={`${preset.label} (${preset.size}px)`}
                      style={{
                        ...rb(on, pressedKey === `er-${preset.id}`, io),
                        justifyContent: 'center',
                        transform: pressedKey === `er-${preset.id}` ? 'scale(0.95)' : undefined,
                        ...(io ? { width: 44, height: 44, minHeight: 44, padding: 0 } : { flex: 1, minWidth: 0, padding: 0, minHeight: 36 }),
                      }}
                      onPointerDown={(e) => {
                        if (e.pointerType !== 'touch') e.preventDefault();
                        fire(`er-${preset.id}`, () => onOutlineEraserSizeChange(preset.size), e);
                      }}
                    >
                      <span style={{ width: dot, height: dot, borderRadius: '50%', background: 'currentColor', display: 'block' }} />
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                min={ERASER_SIZE_MIN}
                max={ERASER_SIZE_MAX}
                step={1}
                value={outlineEraserSize}
                onChange={(e) => onOutlineEraserSizeChange(clampEraserSize(Number(e.target.value)))}
                aria-label="Eraser size"
                style={
                  io
                    ? {
                        width: 28,
                        height: 96,
                        margin: 0,
                        accentColor: 'var(--cl-accent)',
                        WebkitAppearance: 'slider-vertical' as React.CSSProperties['WebkitAppearance'],
                        writingMode: 'vertical-lr',
                        direction: 'rtl',
                      }
                    : { width: '100%' }
                }
              />
            </div>
          )}
          <Row chrome={chrome} k="ruler" active={activeTool === 'ruler'} icon={<Ruler size={18} />} tooltip="Measure real-world distances (calibrate first)" label="Ruler" onPress={() => setTool('ruler')} />
          <Row chrome={chrome} k="anglediff" icon={<Activity size={18} />} tooltip="Draw two angle arrows (e.g. hips then shoulders) — the angle difference is auto-calculated" label="Angle differential" onPress={() => (onAngleDifferentialStart ? onAngleDifferentialStart() : setTool('arrowAngle'))} />
          {onPrecisionDrawToggle && (
            <Row chrome={chrome}
              k="precision"
              active={precisionDrawEnabled}
              icon={<Crosshair size={18} />}
              tooltip="Precision draw: magnified cursor offset above your finger for exact placement"
              label="Precision"
              onPress={() => { onPrecisionDrawToggle(); if (!precisionDrawEnabled) onShowPrecisionInstructions?.(); }}
            />
          )}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'angle') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Angle" icon={<AngleToolIcon size={18} />} />
          <Row chrome={chrome} k="angle" active={activeTool === 'angle'} icon={<AngleToolIcon size={18} />} tooltip="Measure angle between three points" label="Angle" onPress={() => setTool('angle')} />
          <Row chrome={chrome} k="aa" active={activeTool === 'arrowAngle'} icon={<ArrowAngleToolIcon size={18} />} tooltip="Draw an arrow that measures direction angle" label="Angle arrow" onPress={() => setTool('arrowAngle')} />
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'skeleton') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Skeleton" icon={<PersonStanding size={18} />} />
          {/* THE skeleton switch (spec): activate/deactivate lives HERE only —
              opening this toolbar never toggles the skeleton. */}
          {onSkeletonActiveChange !== undefined && (
            <Row chrome={chrome}
              k="sov"
              active={skeletonActive ?? false}
              icon={<PersonStanding size={io ? 18 : 20} />}
              label="Skeleton on / off"
              tooltip="Activate or deactivate the AI skeleton — the only switch that turns it off"
              onPress={() => onSkeletonActiveChange()}
            />
          )}
          {/* Refresh */}
          <Row chrome={chrome}
            k="reskel"
            icon={<RefreshCw size={io ? 16 : 18} />}
            label="Refresh pose overlay"
            tooltip="Reset skeleton detection — re-detects the player from the current frame"
            onPress={() => onResetSkeleton()}
            destructive
          />
          {/* Precision AI Track — one button opens a popup (scope auto-detected:
              whole video, or the green timeline section if the coach dragged it;
              popup asks the tracking speed). */}
          {onOpenPrecisionTrack !== undefined && precisionTrackState === 'idle' && (
            <Row chrome={chrome}
              k="ptrack"
              feature="aiTrack"
              icon={<Sparkles size={18} strokeWidth={2} />}
              label="AI Track"
              tooltip="Records one perfect skeleton track, then plays aligned at ANY speed. Select a timeline section first to track just that part."
              onPress={onOpenPrecisionTrack}
            />
          )}
          {precisionTrackState === 'running' && onPrecisionTrackCancel !== undefined && (
            <Row chrome={chrome}
              k="ptrack-run"
              active
              icon={<Sparkles size={18} strokeWidth={2} />}
              label="AI-tracking… tap to cancel"
              onPress={onPrecisionTrackCancel}
            />
          )}
          {precisionTrackState === 'ready' && (
            <>
              {onOpenPrecisionTrack !== undefined && (
                <Row chrome={chrome}
                  k="ptrack-more"
                  feature="aiTrack"
                  icon={<Sparkles size={18} strokeWidth={2} />}
                  label="AI Track — another section"
                  tooltip="Move the green timeline handles to a new section and track it too — the skeleton shows only inside tracked sections"
                  onPress={onOpenPrecisionTrack}
                />
              )}
              {onPrecisionTrackClear !== undefined && (
                <Row chrome={chrome}
                  k="ptrack-clear"
                  active
                  icon={<Sparkles size={18} strokeWidth={2} />}
                  label="AI Track ON — tap to clear"
                  tooltip="Skeleton is locked to the tracked sections (any speed). Tap to go back to live tracking."
                  onPress={onPrecisionTrackClear}
                />
              )}
            </>
          )}
          {/* Style options */}
          {onSkeletonShowAnglesChange !== undefined &&
            chk('sa', 'Show angle labels', skeletonShowAngles ?? true, onSkeletonShowAnglesChange, <Activity size={18} strokeWidth={2} />)}
          {onSkeletonClassicColorsChange !== undefined &&
            chk(
              'sc',
              skeletonClassicColors ?? true ? 'Colourful' : 'Simple blue',
              skeletonClassicColors ?? true,
              onSkeletonClassicColorsChange,
              <Palette size={18} strokeWidth={2} />,
            )}
          {onSkeletonShowHeadLineChange !== undefined &&
            chk('sh', 'Head line', skeletonShowHeadLine ?? false, onSkeletonShowHeadLineChange, <Minus size={18} strokeWidth={2} />)}
          {onSkeletonShowHeadDirectionChange !== undefined &&
            chk('shd', 'Head direction', skeletonShowHeadDirection ?? false, onSkeletonShowHeadDirectionChange, <TrendingUp size={18} strokeWidth={2} />)}
          {onSkeletonShowFootLineChange !== undefined &&
            chk('sf', 'Foot line', skeletonShowFootLine ?? false, onSkeletonShowFootLineChange, <Minus size={18} strokeWidth={2} />)}
          {/* Body parts — each on its own row */}
          {onSkeletonShowRightArmChange !== undefined &&
            chk('ra', 'Right arm — show/hide shoulder, elbow, wrist', skeletonShowRightArm ?? true, onSkeletonShowRightArmChange, <RightArmIcon size={18} />)}
          {onSkeletonShowLeftArmChange !== undefined &&
            chk('la', 'Left arm — show/hide shoulder, elbow, wrist', skeletonShowLeftArm ?? true, onSkeletonShowLeftArmChange, <LeftArmIcon size={18} />)}
          {onSkeletonShowRightLegChange !== undefined &&
            chk('rl', 'Right leg — show/hide hip, knee, ankle', skeletonShowRightLeg ?? true, onSkeletonShowRightLegChange, <RightLegIcon size={18} />)}
          {onSkeletonShowLeftLegChange !== undefined &&
            chk('ll', 'Left leg — show/hide hip, knee, ankle', skeletonShowLeftLeg ?? true, onSkeletonShowLeftLegChange, <LeftLegIcon size={18} />)}
          {!io ? (
            <p style={{ margin: '4px 4px 0', fontSize: 11, lineHeight: 1.45, color: textMuted }}>
              Pose follows the player live. Works best with an uploaded video file.
            </p>
          ) : null}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'tools') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Tools" icon={<LayoutGrid size={18} />} />
          <Row chrome={chrome} k="met-t" icon={<BarChart3 size={18} />} tooltip="Skeleton, drawing tools, and measurements" label="Metrics" onPress={() => push('aimetrics')} />
          <Row chrome={chrome} k="sm-t" feature="motionLayer" icon={<Layers size={18} />} tooltip="Create multi-frame ghost overlay composites" label="Motion Layer" onPress={() => { onExitDrawContext?.(); push('stromotion'); }} />
          {aiAnalyticsPanel ? (
            <Row chrome={chrome} k="aa-t" feature="aiTrack" icon={<Sparkles size={18} />} tooltip="Ball, skeleton and shots, then generate a video" label="AI Analytics" onPress={() => { onExitDrawContext?.(); push('aianalytics'); }} />
          ) : null}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'pan') {
    /**
     * The pan tool is armed only when it is the ACTIVE TOOL and its drag
     * preference is on. Nothing else on this screen sets the tool, so this is
     * the whole of "pan is claiming the canvas".
     */
    const panDragArmed = activeTool === 'pan' && panDragEnabled;
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          {/*
            Back restores SELECT only when pan actually owns the canvas.
            Leaving the armed pan tool has to hand gestures back to something
            usable — but an unconditional reset was the bug: a coach who came
            here purely to zoom left with their drawing tool silently replaced.
          */}
          <BackHeader chrome={chrome} title="Pan / Zoom" icon={<Hand size={18} />} onBack={() => { if (activeTool === 'pan') setTool('select'); }} />
          {/*
            This screen owns ALL viewport navigation: drag, zoom in, zoom out
            and reset. A pan tool that only panned would leave the coach hunting
            for zoom somewhere else, which is how the implicit behaviour grew in
            the first place. Zooming is a VIEWPORT action though — the three
            zoom rows deliberately do not touch the active tool.
          */}
          {/*
            ARMED = the pan tool is active AND its drag preference is on. That
            pair is the single thing this row toggles, and it is the ONLY place
            in this screen that touches the tool — see the Zoom rows below.
            Label and highlight both read the armed state rather than the bare
            preference, so "Drag: On" can never be shown while a drag would in
            fact draw.
          */}
          <Row chrome={chrome}
            k="pan-drag"
            active={panDragArmed}
            icon={<Hand size={18} />}
            tooltip="Drag the frame to move it. Turn off to use the zoom buttons without moving the frame."
            label={panDragArmed ? 'Drag: On' : 'Drag: Off'}
            onPress={() => {
              if (panDragArmed) {
                if (panDragEnabled) onPanDragToggle?.();
                setTool('select');
              } else {
                if (!panDragEnabled) onPanDragToggle?.();
                setTool('pan');
              }
            }}
          />
          <Row chrome={chrome}
            k="pan-zin"
            icon={<ZoomIn size={18} />}
            tooltip="Zoom in"
            label="Zoom In"
            onPress={() => onZoomIn?.()}
          />
          <Row chrome={chrome}
            k="pan-zout"
            icon={<ZoomOut size={18} />}
            tooltip="Zoom out"
            label="Zoom Out"
            onPress={() => onZoomOut?.()}
          />
          <Row chrome={chrome}
            k="pan-home"
            icon={<Home size={18} />}
            tooltip="Reset to 100% and re-centre the frame"
            label="Reset View"
            onPress={() => onZoomReset?.()}
          />
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'stromotion') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Motion Layer" icon={<Layers size={18} />} />
          {stroMotionPanel ?? (
            <>
              {onStroMotionToggle ? (
                <Row chrome={chrome}
                  k="sm-on"
                  feature="motionLayer"
                  active={stroMotionEnabled}
                  icon={<Layers size={18} />}
                  label="Motion Layer"
                  onPress={() => onStroMotionToggle()}
                />
              ) : null}
              {!io ? (
                <p style={{ margin: '0 4px 8px', fontSize: 12, lineHeight: 1.45, color: textMuted }}>
                  Overlay ghost frames across a clip segment. Works with uploaded video files.
                </p>
              ) : null}
            </>
          )}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'aianalytics') {
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="AI Analytics" icon={<Sparkles size={18} />} />
          {aiAnalyticsPanel}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  if (top === 'aimetrics') {
    const metricIcon = denseMobile || io ? 16 : 18;
    return (
      <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
        <CollapseControl chrome={chrome} />
        <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
          <ToolbarLead chrome={chrome} />
          <BackHeader chrome={chrome} title="Metrics" icon={<BarChart3 size={18} />} />

          {/* Skeleton sub-screen */}
          <Row chrome={chrome}
            k="sk-met"
            active={activeTool === 'skeleton'}
            icon={<PersonStanding size={metricIcon} />}
            tooltip="AI pose detection — tracks player joints and angles"
            label="Skeleton"
            onPress={() => { setTool('skeleton'); push('skeleton'); }}
          />
          {skeletonLockedProp && onSkeletonLockToggle && (
            <Row chrome={chrome}
              k="sk-unlock"
              icon={<Crosshair size={metricIcon} />}
              tooltip="Unlock skeleton to click on a different player"
              label="Unlock skeleton"
              onPress={onSkeletonLockToggle}
            />
          )}

          {/* Draw tools (all available inside Metrics) */}
          <Row chrome={chrome} k="m-draw" icon={<Pen size={metricIcon} />} tooltip="All drawing and measurement tools (pen, angle, ruler, etc.)" label="Draw" onPress={() => { if (!DRAW_SCREEN_TOOLS.includes(activeTool)) setTool('line'); push('draw'); }} />

          {/* Activate Data Column */}
          {onDataColumnToggle && (
            <Row chrome={chrome}
              k="m-datacol"
              active={dataColumnActive}
              icon={<BarChart3 size={metricIcon} />}
              label={dataColumnActive ? 'Data Column ON' : 'Activate Data Column'}
              onPress={onDataColumnToggle}
            />
          )}

          {/* Column entries are rendered only in the floating on-canvas column —
              the duplicate in-toolbar list was removed to avoid two sources. */}
          {dataColumnActive && onAddNote && (
            <Row chrome={chrome} k="m-addnote" icon={<Type size={metricIcon} />} tooltip="Add a text note to the data column" label="Add note" onPress={onAddNote} />
          )}
          {dataColumnActive && onUndoMeasurement && (
            <Row chrome={chrome} k="m-undolast" icon={<Undo2 size={metricIcon} />} tooltip="Remove the last entry" label="Undo last" onPress={onUndoMeasurement} />
          )}
          {dataColumnActive && onClearMeasurements && (
            <Row chrome={chrome} k="m-clearcol" icon={<Trash2 size={metricIcon} />} tooltip="Clear all entries" label="Clear column" onPress={onClearMeasurements} destructive />
          )}

          {/* AI auto-detect from skeleton */}
          {onAutoDetectMeasurements && (
            <Row chrome={chrome} k="m-aidetect" icon={<Sparkles size={metricIcon} />} tooltip="Auto-detect joint angles, hip-shoulder differential, and foot direction from skeleton" label="AI Detect Angles" onPress={onAutoDetectMeasurements} />
          )}

          {/* Create Snapshot — freeze the current frame into a snapshot */}
          {onOpenPhases && (
            <Row chrome={chrome} k="m-snapshot" feature="multiSnapshot" icon={<Target size={metricIcon} />} tooltip="Create a snapshot — freeze the current frame (skeleton + drawings + data column)" label="Snapshot" onPress={onOpenPhases} />
          )}

          {/* Generate — capture phase screenshots + slow-mo replay */}
          {onMetricsGenerate && (
            <Row chrome={chrome} k="m-generate" feature="generate" icon={<Layers size={metricIcon} />} tooltip="Capture every phase and replay the stroke in slow motion" label="Generate" onPress={onMetricsGenerate} />
          )}
        </ToolbarScrollArea>
        <GlobalActionsFooter chrome={chrome} />
      </div>
    );
  }

  /* ── Home ─────────────────────────────────────────────────────────── */
  return (
    <div style={shellStyle} data-phone-expanded={phoneExpanded || undefined}>
      <CollapseControl chrome={chrome} />
      <ToolbarScrollArea io={io} mobileChrome={mobileChrome}>
        <ToolbarLead chrome={chrome} />
        <Row chrome={chrome} k="sel-h" active={activeTool === 'select'} icon={<MousePointer2 size={denseMobile ? 16 : 18} />} tooltip="Select and move drawn shapes" label="Select" onPress={() => { onExitDrawContext?.(); setTool('select'); }} />
        {/*
          Opening the screen is NAVIGATION, not a tool change. It used to
          setTool('pan') here, so merely visiting Pan/Zoom to press Zoom In
          threw away whatever drawing tool the coach had armed — and the next
          drag on the canvas then did nothing at all. Only the drag toggle
          inside the screen claims the tool now.
        */}
        <Row chrome={chrome}
          k="met-h"
          active={activeTool === 'skeleton'}
          icon={<BarChart3 size={denseMobile ? 16 : 20} />}
          label="Metrics"
          onPress={() => { onExitDrawContext?.(); push('aimetrics'); }}
        />
        <Row chrome={chrome}
          k="sm-h"
          feature="motionLayer"
          icon={<Layers size={denseMobile ? 16 : 20} />}
          label="Motion Layer"
          onPress={() => { onExitDrawContext?.(); push('stromotion'); }}
        />
        {aiAnalyticsPanel ? (
          <Row chrome={chrome}
            k="aa-h"
            feature="aiTrack"
            icon={<Sparkles size={denseMobile ? 16 : 20} />}
            label="AI Analytics"
            onPress={() => { onExitDrawContext?.(); push('aianalytics'); }}
          />
        ) : null}
        {recordingHubContent ? (
          <div data-tour-id="recording-hub" style={phoneLayout || mobileChrome ? { display: 'flex', flexDirection: 'column', gap: 4 } : undefined}>
            <Row chrome={chrome}
              k="cp"
              feature="recordingHub"
              icon={<RecordHubIcon size={denseMobile ? 16 : 20} />}
              label="Recording Hub"
              onPress={() => push('recording')}
            />
          </div>
        ) : null}
      </ToolbarScrollArea>
      <GlobalActionsFooter chrome={chrome} />
    </div>
  );
}
