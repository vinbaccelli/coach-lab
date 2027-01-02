'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { usePrecisionTouch } from '@/hooks/usePrecisionTouch';
import { ENABLE_RULER_PRECISION } from '@/lib/featureFlags';
import {
  Ruler,
  RefreshCw,
  Trash2,
  CheckCircle,
  X,
  MousePointer,
  Crosshair,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { RULER_PRESETS, type RulerPreset } from '@/lib/ruler/presets';
import {
  computeHomography,
  computeScale,
  measureWithHomography,
  measureWithScale,
  dist2D,
} from '@/lib/ruler/homography';
import {
  parseLengthToMeters,
  formatLength,
  formatScale,
  defaultUnitFor,
  racketPrefill,
  LENGTH_UNIT_LABEL,
  MIN_CALIBRATION_PX,
  MIN_SCALE_PX_PER_M,
  MAX_SCALE_PX_PER_M,
  type LengthUnit,
  type UnitSystem,
} from '@/lib/ruler/units';
import { fromPicture, pxPerUnit, toPicture, type PictureBox } from '@/lib/ruler/picture';
import type { Point2D, RulerCalibration, RulerMeasurement, RulerMode } from '@/lib/ruler/types';
import { emitTourSignal } from '@/lib/tourSignals';

interface Props {
  /** Displayed width/height of the video container in pixels */
  containerWidth: number;
  containerHeight: number;
  onClose: () => void;
  /** Report a completed measurement to the data column */
  onMeasurement?: (value: number, unit: string) => void;
  /**
   * Calibration is owned by the PAGE, not by this overlay.
   *
   * This component is conditionally rendered (`activeTool === 'ruler'`), so it
   * unmounts the moment the coach picks any other tool. Holding the
   * calibration in local state meant every tool switch silently threw it away
   * and forced a re-calibration — the scale survived only as long as the
   * ruler was the active tool. Lifting it to the page makes the lifetime what
   * it should be: the loaded clip.
   */
  calibration: RulerCalibration | null;
  onCalibrationChange: (cal: RulerCalibration | null) => void;
  unitSystem: UnitSystem;
  onUnitSystemChange: (system: UnitSystem) => void;
  /**
   * Phone layout. The panel is a fixed 280px wide, which is 75% of a 375px
   * screen — it covered most of the video it is meant to measure. Compact
   * narrows it, tightens the padding, and caps its height so it can never run
   * off a short screen. Desktop is untouched.
   */
  compact?: boolean;
  /**
   * Real touch hardware, resolved by the analysis page (isMobile && coarse
   * pointer). The Precision button is INERT without it: usePrecisionTouch arms
   * only on `pointerType === 'touch'`, so a mouse user could switch the mode on
   * and nothing would ever happen. Defaults false so a caller that has not
   * opted in never shows a dead control.
   */
  precisionAvailable?: boolean;
  /**
   * False = the coach closed the ruler but its measurement lines stay on the picture (display only: no panel, no clicks).
   * Default true. The measurements used to vanish with the panel because they lived only in this component, which unmounted.
   */
  active?: boolean;
  /** The canvas's zoom and pan, so saved lines stay on the picture they were measured on when the coach zooms or pans. */
  getView?: () => { zoom: number; panX: number; panY: number; w: number; h: number; picture: PictureBox | null } | null;
  /** How many measurement lines exist (the page keeps this component mounted while there are any). */
  onLinesChange?: (count: number) => void;
  /** The toolbar's Precision button is on: the ruler's two-finger precision is on too, with no second switch to find. */
  precisionRequested?: boolean;
}

type CalibStep = 'pick-preset' | 'place-points' | 'done';

let measureIdCounter = 0;

export default function RulerOverlay({
  containerWidth,
  containerHeight,
  onClose,
  onMeasurement,
  calibration,
  onCalibrationChange,
  unitSystem,
  onUnitSystemChange,
  compact = false,
  precisionAvailable = false,
  active = true,
  getView,
  onLinesChange,
  precisionRequested = false,
}: Props) {
  const [mode, setMode] = useState<RulerMode>(calibration ? 'measure' : 'calibrate');
  const [calibStep, setCalibStep] = useState<CalibStep>(calibration ? 'done' : 'pick-preset');
  const [selectedPreset, setSelectedPreset] = useState<RulerPreset | null>(null);
  /** Free-form reference length ("68.6", "27 in", `5'11"`) + the unit for bare numbers. */
  const [customDistance, setCustomDistance] = useState<string>('');
  const [customUnit, setCustomUnit] = useState<LengthUnit>(defaultUnitFor(unitSystem));
  const [calibError, setCalibError] = useState<string | null>(null);
  const [calibPoints, setCalibPoints] = useState<Point2D[]>([]);
  const [measurements, setMeasurements] = useState<RulerMeasurement[]>([]);

  // For drawing a measurement line
  const [drawStart, setDrawStart] = useState<Point2D | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<Point2D | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const getSvgPoint = useCallback((e: React.PointerEvent): Point2D => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  // ── Lines that stay on the picture ────────────────────────────────────────
  // Calibration and measurements are kept as parts of the picture (lib/ruler/picture.ts) and drawn through the
  // canvas's CURRENT view, so they follow the picture when the coach zooms or pans, and survives closing the ruler.
  const box = useCallback(() => getView?.()?.picture ?? null, [getView]);
  const toLogical = useCallback((p: Point2D): Point2D => toPicture(p, box()), [box]);
  const toScreen = useCallback((p: Point2D): Point2D => fromPicture(p, box()), [box]);
  const [, setViewTick] = useState(0);
  useEffect(() => {
    if (!getView || (measurements.length === 0 && calibPoints.length === 0)) return;
    let raf = 0, last = '';
    const loop = () => {
      const v = getView();
      const sig = v ? `${v.zoom}|${v.panX}|${v.panY}|${v.w}|${v.h}` : '';
      if (sig !== last) { last = sig; setViewTick((n) => n + 1); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [getView, measurements.length, calibPoints.length]);
  useEffect(() => { onLinesChange?.(measurements.length); }, [measurements.length, onLinesChange]);
  /** The panel can be folded to its title bar so it hardly covers the picture while measuring. */
  const [collapsed, setCollapsed] = useState(false);
  // Closing the ruler (active false) drops a half-made line, never the finished ones.
  useEffect(() => { if (!active) { setDrawStart(null); setDrawCurrent(null); } }, [active]);

  /**
   * The reference length in METERS for the current preset, or null if the
   * coach's typed value is unusable. Presets carry their own known length;
   * only 'custom' reads the input.
   */
  const resolveReferenceMeters = useCallback((preset: RulerPreset): number | null => {
    if (preset.id !== 'custom') return preset.referenceDistance ?? null;
    return parseLengthToMeters(customDistance, customUnit);
  }, [customDistance, customUnit]);

  // ---- Calibration clicks ----
  // Everything is computed OUTSIDE the state updater on purpose: a setState
  // updater must be a pure function of prev state (React may invoke it more
  // than once), so firing onCalibrationChange / setCalibError from inside one
  // risks duplicate parent updates and dropped error messages.
  const handleCalibClick = useCallback((e: React.PointerEvent | null, override?: Point2D) => {
    if (!selectedPreset) return;
    // `override` is the precision crosshair's point. Same body either way, so
    // calibration can never drift between the two input paths.
    const pt = toLogical(override ?? getSvgPoint(e!));
    const next = [...calibPoints, pt];

    if (next.length < selectedPreset.pointCount) {
      setCalibPoints(next);
      return;
    }

    // ---- Finalize calibration (with guards) ----
    const fail = (msg: string) => {
      setCalibError(msg);
      setCalibPoints([]);
    };

    if (selectedPreset.method === 'homography' && next.length === 4) {
      const h = computeHomography(next, selectedPreset.dstPoints);
      if (!h || h.some(v => !Number.isFinite(v))) {
        // Degenerate quad (collinear / duplicate corners) — gaussElim returns
        // null or non-finite values rather than a usable matrix.
        fail('Those 4 points don’t form a usable shape. Click the corners again.');
        return;
      }
      setCalibPoints(next);
      setCalibError(null);
      onCalibrationChange({
        method: 'homography',
        presetId: selectedPreset.id,
        srcPoints: next,
        dstPoints: selectedPreset.dstPoints,
        homography: h,
      });
      setCalibStep('done');
      setMode('measure');
      emitTourSignal('ruler-calibrated');
      return;
    }

    const refMeters = resolveReferenceMeters(selectedPreset);
    if (refMeters === null || refMeters <= 0) {
      fail('Enter a valid length first (e.g. 68.6 cm, 27 in, 1.8 m).');
      return;
    }

    // Divide-by-zero guard: a reference line of ~0 px yields an infinite scale
    // and would make every later measurement nonsense.
    const onScreen = pxPerUnit(box());
    if (dist2D(next[0], next[1]) * onScreen < MIN_CALIBRATION_PX) {
      fail('That reference line is too short. Draw along the full length of the object.');
      return;
    }

    const scale = computeScale(next[0], next[1], refMeters);
    if (!Number.isFinite(scale) || scale * onScreen < MIN_SCALE_PX_PER_M || scale * onScreen > MAX_SCALE_PX_PER_M) {
      fail('That length and line don’t look right together. Check the value and try again.');
      return;
    }

    setCalibPoints(next);
    setCalibError(null);
    onCalibrationChange({
      method: 'simple',
      presetId: selectedPreset.id,
      srcPoints: next,
      dstPoints: [{ x: 0, y: 0 }, { x: refMeters, y: 0 }],
      scale,
      referenceMeters: refMeters,
    });
    setCalibStep('done');
    setMode('measure');
    emitTourSignal('ruler-calibrated');
  }, [selectedPreset, calibPoints, resolveReferenceMeters, getSvgPoint, onCalibrationChange, toLogical, box]);

  // ---- Measure clicks ----
  const handleMeasureDown = useCallback((e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawStart(getSvgPoint(e));
    setDrawCurrent(getSvgPoint(e));
  }, [getSvgPoint]);

  const handleMeasureMove = useCallback((e: React.PointerEvent) => {
    if (!drawStart) return;
    setDrawCurrent(getSvgPoint(e));
  }, [drawStart, getSvgPoint]);

  const handleMeasureUp = useCallback((e: React.PointerEvent | null, override?: Point2D) => {
    if (!drawStart || !calibration) return;
    const end = override ?? getSvgPoint(e!);
    if (dist2D(drawStart, end) < 5) { setDrawStart(null); setDrawCurrent(null); return; }

    let distM: number;
    if (calibration.method === 'homography' && calibration.homography) {
      distM = measureWithHomography(calibration.homography, toLogical(drawStart), toLogical(end));
    } else {
      distM = measureWithScale(calibration.scale ?? 1, toLogical(drawStart), toLogical(end));
    }

    if (!Number.isFinite(distM)) { setDrawStart(null); setDrawCurrent(null); return; }

    setMeasurements(prev => [
      ...prev,
      { id: `m${++measureIdCounter}`, p1: drawStart, p2: end, distanceM: distM, l1: toLogical(drawStart), l2: toLogical(end) },
    ]);
    // The data column stores the canonical meters value; its own display
    // formatting is unchanged. Unit switching here never rewrites what was
    // already sent, so the column stays internally consistent.
    onMeasurement?.(Math.round(distM * 100) / 100, 'm');
    emitTourSignal('ruler-measured');
    setDrawStart(null);
    setDrawCurrent(null);
  }, [drawStart, calibration, getSvgPoint, onMeasurement, toLogical]);

  const resetCalibration = useCallback(() => {
    onCalibrationChange(null);
    setCalibPoints([]);
    setCalibStep('pick-preset');
    setSelectedPreset(null);
    setMeasurements([]);
    setCalibError(null);
    setMode('calibrate');
  }, [onCalibrationChange]);

  const clearMeasurements = useCallback(() => setMeasurements([]), []);

  /**
   * A custom reference needs a usable length BEFORE the points mean anything.
   * Blank is "not filled in yet" (no error styling); non-blank-but-unparseable
   * is a real mistake worth flagging as the coach types.
   */
  const customLenMeters = selectedPreset?.id === 'custom'
    ? parseLengthToMeters(customDistance, customUnit)
    : null;
  const customLenInvalid = selectedPreset?.id === 'custom'
    && customDistance.trim() !== ''
    && customLenMeters === null;
  /** Gate point placement until a custom length is actually usable. */
  const awaitingCustomLength = selectedPreset?.id === 'custom' && customLenMeters === null;

  const isCalibrating = mode === 'calibrate' && calibStep === 'place-points' && !awaitingCustomLength;
  const isMeasuring = mode === 'measure';
  // Once the type of calibration is chosen the panel shrinks to what is needed while pointing (no units row, no tips,
  // no list of placed points, narrower), so it covers little of the video and need not be dragged out of the way.
  const slim = calibStep !== 'pick-preset';

  // ── PRECISION TOUCH (ruler) ──────────────────────────────────────────────
  // Additive layer over the ruler's own SVG pointer pipeline. Entirely inert
  // when ENABLE_RULER_PRECISION is false — see lib/featureFlags.
  const [precisionOn, setPrecisionOn] = useState(false);
  // On when the coach switched it on here OR on the toolbar, and only while a point is being placed on a touch device.
  const precisionActive = (precisionOn || (precisionRequested && precisionAvailable)) && (isCalibrating || isMeasuring);
  const precision = usePrecisionTouch<Point2D>({
    label: 'ruler',
    enabled: ENABLE_RULER_PRECISION,
    active: precisionActive,
    // The hook measures its offset from this element's height, and the ruler's
    // SVG is exactly the measuring surface — so the 12% offset is relative to
    // the same box the coach is aiming inside.
    canvasRef: svgRef as unknown as React.RefObject<HTMLCanvasElement | null>,
    // getSvgPoint's own maths, minus the event: client → SVG-local.
    clientToLocal: (clientX, clientY) => {
      const rect = svgRef.current?.getBoundingClientRect();
      return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: clientX, y: clientY };
    },
    // Only while there is a point to place — placing calibration points, or
    // measuring. Idle ruler UI never arms a hold.
    isHoldEligible: () => isCalibrating || isMeasuring,
    onActivate: () => setPrecisionOn(true),
    onDeactivate: () => setPrecisionOn(false),
    // Second finger commits at the crosshair, routed to whichever step is live.
    // Measuring is two taps: the first sets the start, the second finishes the
    // measurement through the very same handler a drag would have used.
    onCommit: (pt) => {
      if (isCalibrating) { handleCalibClick(null, pt); return; }
      if (!isMeasuring) return;
      if (!drawStart) { setDrawStart(pt); setDrawCurrent(pt); return; }
      handleMeasureUp(null, pt);
    },
    onChange: () => setCrosshairTick((n) => n + 1),
  });
  // Precision only means something while a point is being placed. Leaving both
  // modes exits it rather than stranding the coach in an anchored state.
  React.useEffect(() => {
    if (precisionOn && !isCalibrating && !isMeasuring) setPrecisionOn(false);
  }, [precisionOn, isCalibrating, isMeasuring]);
  // ...and never on a device that can no longer drive it (trackpad attached,
  // window widened). Mirrors the main canvas's desktop reset.
  React.useEffect(() => {
    if (precisionOn && !precisionAvailable) setPrecisionOn(false);
  }, [precisionOn, precisionAvailable]);

  /** Bumped on every crosshair move so the SVG re-renders it. */
  const [, setCrosshairTick] = useState(0);

  /**
   * Control-panel position, in container px from the top-left.
   *
   * null means "not moved yet" — the panel stays anchored to the top-right the
   * way it always was, so nothing about the default layout changes. The first
   * drag resolves that anchor into concrete left/top coordinates (see
   * onPanelDragStart) and from then on the panel is positioned absolutely,
   * which is what lets it move off the right edge at all.
   *
   * Dragged by the HEADER only: the body is full of buttons and inputs, and a
   * whole-panel drag would swallow their taps.
   */
  const [panelPos, setPanelPos] = useState<Point2D | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelDragRef = useRef<{ dx: number; dy: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  /**
   * Where the panel may start so it does not open UNDER the video's top-right
   * action row ("Remove A / + Add B", app/analysis/page.tsx renderVideoSlotPills).
   * Both are anchored to the same corner of the same panel and the row stacks
   * above this overlay, so at the default anchor it covered most of the header,
   * close button included (KNOWN_ISSUES 017). The row's real bottom edge is
   * measured rather than assumed: it wraps on a narrow panel and grows when
   * more controls join it. Only the default anchor uses this — once the coach
   * drags the panel, their position stands.
   */
  const [slotRowClearance, setSlotRowClearance] = useState(0);
  useEffect(() => {
    const root = rootRef.current;
    const host = root?.parentElement;
    if (!root || !host) return;
    const measure = () => {
      const row = host.querySelector<HTMLElement>('[aria-label="Video slot actions"]');
      if (!row) { setSlotRowClearance(0); return; }
      const rr = row.getBoundingClientRect();
      const br = root.getBoundingClientRect();
      setSlotRowClearance(rr.height > 0 ? Math.max(0, Math.round(rr.bottom - br.top) + 8) : 0);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(host);
    const row = host.querySelector('[aria-label="Video slot actions"]');
    if (row) ro?.observe(row);
    // The row appears and disappears with Video A / Video B, and wraps when it grows.
    const mo = new MutationObserver(() => {
      const r = host.querySelector('[aria-label="Video slot actions"]');
      if (r) ro?.observe(r);
      measure();
    });
    mo.observe(host, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  const panelDefaultTop = Math.max(compact ? 8 : 12, slotRowClearance);

  const onPanelDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // Never start a drag from a control inside the header (the precision
    // toggle, the close button) — those need their own clicks.
    if ((e.target as HTMLElement).closest('button')) return;
    const panel = panelRef.current;
    if (!panel) return;
    const host = panel.offsetParent as HTMLElement | null;
    if (!host) return;
    const pr = panel.getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    // Resolve the current on-screen position, whether it came from the default
    // right-anchor or from a previous drag, so the panel never jumps on grab.
    panelDragRef.current = { dx: e.clientX - pr.left, dy: e.clientY - pr.top };
    setPanelPos({ x: pr.left - hr.left, y: pr.top - hr.top });
    panel.setPointerCapture(e.pointerId);
    e.preventDefault();
  }, []);

  const onPanelDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = panelDragRef.current;
    const panel = panelRef.current;
    if (!d || !panel) return;
    const host = panel.offsetParent as HTMLElement | null;
    if (!host) return;
    const hr = host.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    // Clamp so the panel can always be grabbed again — never fully off-frame.
    const maxX = Math.max(0, hr.width - pr.width);
    const maxY = Math.max(0, hr.height - pr.height);
    setPanelPos({
      x: Math.max(0, Math.min(maxX, e.clientX - hr.left - d.dx)),
      y: Math.max(0, Math.min(maxY, e.clientY - hr.top - d.dy)),
    });
  }, []);

  const onPanelDragEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    panelDragRef.current = null;
    if (panelRef.current?.hasPointerCapture(e.pointerId)) {
      panelRef.current.releasePointerCapture(e.pointerId);
    }
  }, []);

  const nextPointLabel = selectedPreset && isCalibrating
    ? selectedPreset.pointLabels[calibPoints.length] ?? ''
    : '';

  // Preview line while measuring
  const previewLine = drawStart && drawCurrent
    ? { p1: drawStart, p2: drawCurrent }
    : null;

  const previewDist = previewLine && calibration
    ? (calibration.method === 'homography' && calibration.homography
        ? measureWithHomography(calibration.homography, toLogical(previewLine.p1), toLogical(previewLine.p2))
        : measureWithScale(calibration.scale ?? 1, toLogical(previewLine.p1), toLogical(previewLine.p2)))
    : null;

  const savedLines = measurements.map(m => {
    const a = m.l1 ? toScreen(m.l1) : m.p1;
    const b = m.l2 ? toScreen(m.l2) : m.p2;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const label = formatLength(m.distanceM, unitSystem);
    return (
      <g key={m.id}>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#F59E0B" strokeWidth={2} />
        <circle cx={a.x} cy={a.y} r={4} fill="#F59E0B" />
        <circle cx={b.x} cy={b.y} r={4} fill="#F59E0B" />
        {/* Label background */}
        <rect x={mx - 28} y={my - 13} width={56} height={18} rx={4} fill="rgba(0,0,0,0.75)" />
        <text x={mx} y={my + 1} textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight="600" fill="#F59E0B">
          {label}
        </text>
      </g>
    );
  });

  // Closed: the measurement lines stay, display only (no panel, no clicks).
  if (!active) {
    if (measurements.length === 0) return null;
    return (
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 50 }} data-testid="ruler-lines">
        <svg width={containerWidth} height={containerHeight} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
          {savedLines}
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'auto',
        zIndex: 50,
        cursor: isCalibrating ? 'crosshair' : isMeasuring ? 'crosshair' : 'default',
      }}
    >
      {/* SVG canvas for drawings */}
      <svg
        ref={svgRef}
        width={containerWidth}
        height={containerHeight}
        style={{ position: 'absolute', inset: 0, overflow: 'visible' }}
        onPointerDown={(e) => {
          if (precision.onPointerDown(e)) return;
          if (isCalibrating) handleCalibClick(e);
          else if (isMeasuring) handleMeasureDown(e);
        }}
        onPointerMove={(e) => {
          if (precision.onPointerMove(e)) return;
          if (isMeasuring) handleMeasureMove(e);
        }}
        onPointerUp={(e) => {
          if (precision.onPointerUp(e)) return;
          if (isMeasuring) handleMeasureUp(e);
        }}
        onPointerCancel={(e) => { precision.onPointerCancel(e); }}
      >
        {/* Precision crosshair — same SVG space as every ruler mark, so what the
            coach sees and what gets committed are one number. */}
        {ENABLE_RULER_PRECISION && precisionActive && precision.crosshairRef.current ? (
          <g pointerEvents="none">
            <circle
              cx={precision.crosshairRef.current.x}
              cy={precision.crosshairRef.current.y}
              r={13}
              fill="none"
              stroke="rgba(0,0,0,0.8)"
              strokeWidth={4}
            />
            <circle
              cx={precision.crosshairRef.current.x}
              cy={precision.crosshairRef.current.y}
              r={13}
              fill="none"
              stroke="#007AFF"
              strokeWidth={2}
            />
            {[[-22, 0, -7, 0], [7, 0, 22, 0], [0, -22, 0, -7], [0, 7, 0, 22]].map(([dx1, dy1, dx2, dy2], i) => (
              <g key={i}>
                <line
                  x1={precision.crosshairRef.current!.x + dx1} y1={precision.crosshairRef.current!.y + dy1}
                  x2={precision.crosshairRef.current!.x + dx2} y2={precision.crosshairRef.current!.y + dy2}
                  stroke="rgba(0,0,0,0.8)" strokeWidth={4} strokeLinecap="round"
                />
                <line
                  x1={precision.crosshairRef.current!.x + dx1} y1={precision.crosshairRef.current!.y + dy1}
                  x2={precision.crosshairRef.current!.x + dx2} y2={precision.crosshairRef.current!.y + dy2}
                  stroke="#007AFF" strokeWidth={2} strokeLinecap="round"
                />
              </g>
            ))}
          </g>
        ) : null}

        {/* Calibration point markers */}
        {calibPoints.map(toScreen).map((pt, i) => (
          <g key={i}>
            <circle cx={pt.x} cy={pt.y} r={10} fill="rgba(59,130,246,0.2)" stroke="#3B82F6" strokeWidth={2} />
            <circle cx={pt.x} cy={pt.y} r={3} fill="#3B82F6" />
            <text x={pt.x + 13} y={pt.y + 4} fontSize={11} fill="#3B82F6" fontWeight="600"
              style={{ textShadow: '0 0 4px rgba(0,0,0,0.8)' }}>
              {i + 1}
            </text>
          </g>
        ))}

        {/* Lines between calibration points */}
        {calibPoints.length >= 2 && selectedPreset && calibPoints.map(toScreen).map((pt, i, all) => i + 1 >= all.length ? null : (
          <line key={i} x1={pt.x} y1={pt.y} x2={all[i + 1].x} y2={all[i + 1].y}
            stroke="#3B82F6" strokeWidth={1.5} strokeDasharray="4,3" opacity={0.7} />
        ))}

        {/* Saved measurements */}
        {savedLines}

        {/* Preview line while drawing */}
        {previewLine && (
          <g>
            <line x1={previewLine.p1.x} y1={previewLine.p1.y}
              x2={previewLine.p2.x} y2={previewLine.p2.y}
              stroke="#F59E0B" strokeWidth={2} strokeDasharray="5,3" opacity={0.8} />
            <circle cx={previewLine.p1.x} cy={previewLine.p1.y} r={4} fill="#F59E0B" />
            <circle cx={previewLine.p2.x} cy={previewLine.p2.y} r={4} fill="#F59E0B" />
            {previewDist !== null && (
              <>
                <rect
                  x={(previewLine.p1.x + previewLine.p2.x) / 2 - 28}
                  y={(previewLine.p1.y + previewLine.p2.y) / 2 - 13}
                  width={56} height={18} rx={4} fill="rgba(0,0,0,0.75)" />
                <text
                  x={(previewLine.p1.x + previewLine.p2.x) / 2}
                  y={(previewLine.p1.y + previewLine.p2.y) / 2 + 1}
                  textAnchor="middle" dominantBaseline="middle"
                  fontSize={11} fontWeight="600" fill="#F59E0B">
                  {formatLength(previewDist, unitSystem)}
                </text>
              </>
            )}
          </g>
        )}
      </svg>

      {/* Control panel */}
      <div
        ref={panelRef}
        data-tour-id="ruler-panel"
        onPointerDown={e => e.stopPropagation()}
        onPointerUp={e => e.stopPropagation()}
        onPointerMove={onPanelDragMove}
        onLostPointerCapture={onPanelDragEnd}
        style={{
        position: 'absolute',
        // Until the first drag: the top-right anchor, pushed down below the
        // video's action row when one is showing.
        ...(panelPos
          ? { left: panelPos.x, top: panelPos.y, right: 'auto' as const }
          : { top: panelDefaultTop, right: compact ? 8 : 12 }),
        width: compact ? (slim ? 'min(196px, calc(100% - 16px))' : 'min(236px, calc(100% - 16px))') : (slim ? 232 : 280),
        // At the default anchor the panel must fit below its (possibly lowered)
        // top. A dragged panel keeps its original sizing, so dragging it down
        // never shrinks it under the drag clamp that measures its height.
        maxHeight: panelPos
          ? (compact ? 'calc(100% - 16px)' : undefined)
          : `calc(100% - ${panelDefaultTop + (compact ? 8 : 12)}px)`,
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        background: 'rgba(15,15,20,0.95)',
        borderRadius: 12,
        border: '1px solid rgba(255,255,255,0.12)',
        color: 'var(--cl-text-on-fill)',
        fontSize: compact ? 12 : 13,
        boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
        // overflowX, not the overflow shorthand: the shorthand silently reset
        // overflowY above to hidden, so a height-capped panel clipped its
        // content instead of scrolling.
        overflowX: 'hidden',
      }}>
        {/* Header — also the drag handle for the whole panel. */}
        <div
          onPointerDown={onPanelDragStart}
          onPointerUp={onPanelDragEnd}
          title="Drag to move this panel"
          style={{
          display: 'flex', alignItems: 'center', gap: compact ? 6 : 8, padding: compact ? '7px 10px' : '10px 14px',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          cursor: panelDragRef.current ? 'grabbing' : 'grab',
          // The label must not select while dragging, or a drag turns into a
          // text selection on desktop and a magnifier loupe on iOS.
          userSelect: 'none',
          WebkitUserSelect: 'none',
          touchAction: 'none',
        }}>
          <Ruler size={15} color="#F59E0B" />
          <span style={{ fontWeight: 700, fontSize: compact ? 12 : 13, flex: 1 }}>Measurement Ruler</span>
          {ENABLE_RULER_PRECISION && precisionAvailable && (isCalibrating || isMeasuring) ? (
            <button
              type="button"
              onClick={() => setPrecisionOn((v) => !v)}
              title="Precision — crosshair sits above your finger; tap with a second finger to place the point there. Or hold still for 2 seconds."
              style={{
                padding: compact ? '3px 6px' : '3px 8px',
                borderRadius: 6,
                border: 'none',
                cursor: 'pointer',
                fontSize: compact ? 10 : 11,
                fontWeight: 700,
                background: precisionActive ? 'var(--cl-accent)' : 'rgba(255,255,255,0.12)',
                color: 'var(--cl-text-on-fill)',
              }}
            >
              Precision
            </button>
          ) : null}
          {calibration && (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                onClick={() => setMode(mode === 'calibrate' ? 'measure' : 'calibrate')}
                style={{
                  padding: '3px 8px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 11,
                  background: mode === 'measure' ? '#3B82F6' : 'rgba(255,255,255,0.12)',
                  color: 'var(--cl-text-on-fill)', fontWeight: 600,
                }}>
                {mode === 'measure' ? <><Crosshair size={10} style={{ display: 'inline', marginRight: 3 }} />Measuring</> : 'Measure'}
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Show the measurement panel' : 'Fold the measurement panel'}
            aria-expanded={!collapsed}
            data-testid="ruler-collapse"
            title={collapsed ? 'Show the panel' : 'Fold the panel (the lines stay)'}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.7)', padding: 2, display: 'flex' }}
          >
            {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
          <button onClick={onClose} aria-label="Close the ruler (the lines stay)" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.5)', padding: 2 }}>
            <X size={14} />
          </button>
        </div>

        {/* Everything under the title bar folds away with the arrow. */}
        <div style={{ display: collapsed ? 'none' : 'block' }}>

        {/*
          Units toggle — a pure DISPLAY switch. Calibration is stored in meters,
          so flipping this re-renders every existing measurement instantly and
          never invalidates the scale.
        */}
        {calibStep !== 'place-points' && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 6, padding: compact ? '5px 10px' : '7px 14px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}>
          <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', flex: 1 }}>Units</span>
          <div data-tour-id="ruler-units" style={{ display: 'flex', borderRadius: 6, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.15)' }}>
            {(['metric', 'imperial'] as const).map(sys => (
              <button
                key={sys}
                data-active={unitSystem === sys ? 'true' : undefined}
                onClick={() => {
                  if (sys !== unitSystem) emitTourSignal('ruler-units');
                  onUnitSystemChange(sys);
                  // Keep the typing unit sensible for the new system, but only
                  // when the coach hasn't already typed something — retyping
                  // their value out from under them would be worse.
                  if (!customDistance.trim()) setCustomUnit(defaultUnitFor(sys));
                }}
                style={{
                  padding: '3px 10px', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 600,
                  background: unitSystem === sys ? 'var(--cl-warning-text)' : 'transparent',
                  color: unitSystem === sys ? 'var(--cl-text-primary)' : 'rgba(255,255,255,0.6)',
                }}>
                {sys === 'metric' ? 'cm / m' : 'ft / in'}
              </button>
            ))}
          </div>
        </div>
        )}

        {/* Body */}
        <div style={{ padding: compact ? '8px 10px' : '10px 14px' }}>
          {/* STEP 1: Pick preset */}
          {calibStep === 'pick-preset' && (
            <>
              <p style={{ color: 'rgba(255,255,255,0.6)', marginBottom: 10, lineHeight: 1.4, fontSize: 12 }}>
                Choose a reference to calibrate the ruler:
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {RULER_PRESETS.map(preset => (
                  <button key={preset.id} data-tour-id={`ruler-preset-${preset.id}`} onClick={() => {
                    setSelectedPreset(preset);
                    setCalibStep('place-points');
                    setCalibPoints([]);
                  }} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 10px',
                    borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)',
                    background: 'rgba(255,255,255,0.05)', cursor: 'pointer', textAlign: 'left',
                    color: 'var(--cl-text-on-fill)', transition: 'background 0.15s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'rgba(59,130,246,0.2)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.05)')}>
                    <span style={{ fontSize: 18, lineHeight: 1 }}>{preset.icon}</span>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 2 }}>
                        {preset.label}
                        <span style={{
                          marginLeft: 6, fontSize: 10, padding: '1px 5px', borderRadius: 4,
                          background: preset.method === 'homography' ? 'rgba(139,92,246,0.3)' : 'rgba(34,197,94,0.2)',
                          color: preset.method === 'homography' ? '#A78BFA' : '#4ADE80',
                        }}>
                          {preset.method === 'homography' ? '4-pt perspective' : '2-pt simple'}
                        </span>
                      </div>
                      <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, lineHeight: 1.3 }}>
                        {preset.description}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}

          {/* STEP 2: Place calibration points */}
          {calibStep === 'place-points' && selectedPreset && (
            <>
              <div data-tour-id="ruler-place-points" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <button onClick={() => { setCalibStep('pick-preset'); setCalibPoints([]); setSelectedPreset(null); }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.5)', padding: 0 }}>
                  ← back
                </button>
                <span style={{ fontWeight: 700 }}>{selectedPreset.icon} {selectedPreset.label}</span>
              </div>

              {/* Custom length input: value + unit, or free-form text */}
              {selectedPreset.id === 'custom' && (
                <div style={{ marginBottom: 10 }}>
                  <label style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', display: 'block', marginBottom: 4 }}>
                    Known length of the object you’re drawing along:
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={customDistance}
                      placeholder={unitSystem === 'imperial' ? `27  or  5'11"` : '68.6  or  1.8 m'}
                      onChange={e => { setCustomDistance(e.target.value); setCalibError(null); }}
                      style={{
                        flex: 1, minWidth: 0, padding: '5px 8px', borderRadius: 6,
                        border: `1px solid ${customLenInvalid ? 'rgba(248,113,113,0.7)' : 'rgba(255,255,255,0.2)'}`,
                        background: 'rgba(255,255,255,0.08)',
                        color: 'var(--cl-text-on-fill)', fontSize: 13, boxSizing: 'border-box',
                      }}
                    />
                    <select
                      value={customUnit}
                      onChange={e => setCustomUnit(e.target.value as LengthUnit)}
                      aria-label="Unit"
                      style={{
                        padding: '5px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)',
                        background: 'rgba(30,30,36,0.95)', color: 'var(--cl-text-on-fill)', fontSize: 12, cursor: 'pointer',
                      }}>
                      {(['cm', 'm', 'in', 'ft', 'mm'] as const).map(u => (
                        <option key={u} value={u}>{LENGTH_UNIT_LABEL[u]}</option>
                      ))}
                    </select>
                  </div>
                  {/* One-tap prefill with a racket's length (the long tip text is gone: the panel is slim now) */}
                  <div style={{ marginTop: 6 }}>
                    <button
                      onClick={() => {
                        const pre = racketPrefill(unitSystem);
                        setCustomDistance(pre.value);
                        setCustomUnit(pre.unit);
                        setCalibError(null);
                      }}
                      style={{
                        width: '100%', padding: '5px 0', borderRadius: 6, border: 'none',
                        cursor: 'pointer', background: 'rgba(245,158,11,0.85)', color: 'var(--cl-text-primary)',
                        fontWeight: 700, fontSize: 11,
                      }}>
                      Use racket length ({unitSystem === 'imperial' ? '27 in' : '68.6 cm'})
                    </button>
                  </div>
                </div>
              )}

              {/* Non-custom presets: show the known length being assumed */}
              {selectedPreset.id !== 'custom' && selectedPreset.referenceDistance != null && (
                <div style={{
                  marginBottom: 10, fontSize: 11, color: 'rgba(255,255,255,0.6)',
                  padding: '5px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.05)',
                }}>
                  Assumed length:{' '}
                  <strong style={{ color: 'var(--cl-warning-text)' }}>
                    {formatLength(selectedPreset.referenceDistance, unitSystem)}
                  </strong>
                </div>
              )}

              {calibError && (
                <div style={{
                  marginBottom: 10, padding: '6px 9px', borderRadius: 6, fontSize: 11, lineHeight: 1.4,
                  background: 'rgba(248,113,113,0.12)', border: '1px solid rgba(248,113,113,0.35)',
                  color: '#FCA5A5',
                }}>
                  {calibError}
                </div>
              )}

              {/* Progress dots */}
              <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                {selectedPreset.pointLabels.map((_, i) => (
                  <div key={i} style={{
                    width: 20, height: 20, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 10, fontWeight: 700,
                    background: i < calibPoints.length ? '#3B82F6' : 'rgba(255,255,255,0.1)',
                    color: i < calibPoints.length ? 'var(--cl-text-on-fill)' : 'rgba(255,255,255,0.4)',
                    border: i === calibPoints.length ? '2px solid #3B82F6' : '2px solid transparent',
                  }}>{i + 1}</div>
                ))}
              </div>

              {/* Current instruction */}
              <div style={{
                padding: '8px 10px', borderRadius: 8,
                background: awaitingCustomLength ? 'rgba(255,255,255,0.06)' : 'rgba(59,130,246,0.15)',
                border: `1px solid ${awaitingCustomLength ? 'rgba(255,255,255,0.12)' : 'rgba(59,130,246,0.3)'}`,
                marginBottom: 8,
              }}>
                {awaitingCustomLength ? (
                  <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', lineHeight: 1.4 }}>
                    Enter the known length above, then click the two ends of the object.
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                      <MousePointer size={12} color="#60A5FA" />
                      <span style={{ fontSize: 11, fontWeight: 600, color: '#60A5FA' }}>
                        Click point {calibPoints.length + 1} of {selectedPreset.pointCount}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.8)', lineHeight: 1.4 }}>
                      {nextPointLabel}
                    </div>
                  </>
                )}
              </div>

              {/* Placed points list: only while the panel is not slim (it is slim here; the dots above show progress) */}
              {!slim && calibPoints.map((_, i) => (
                <div key={i} style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0',
                  color: 'rgba(255,255,255,0.5)', fontSize: 11,
                }}>
                  <CheckCircle size={12} color="#4ADE80" />
                  <span>Point {i + 1}: {selectedPreset.pointLabels[i]}</span>
                </div>
              ))}
            </>
          )}

          {/* STEP 3: Calibrated — measuring */}
          {calibStep === 'done' && calibration && (
            <>
              {/* Calibration status badge */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px',
                borderRadius: 8, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)',
                marginBottom: 10,
              }}>
                <CheckCircle size={13} color="#4ADE80" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#4ADE80' }}>Calibrated</div>
                  <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)' }}>
                    {RULER_PRESETS.find(p => p.id === calibration.presetId)?.label ?? ''}
                    {calibration.referenceMeters != null
                      ? ` · ${formatLength(calibration.referenceMeters, unitSystem)} ref`
                      : ''}
                    {' · '}
                    {calibration.method === 'homography' ? 'Perspective corrected' : 'Simple scale'}
                  </div>
                  {calibration.method === 'simple' && calibration.scale != null && (
                    <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', marginTop: 1 }}>
                      {formatScale(calibration.scale * pxPerUnit(box()), unitSystem)}
                    </div>
                  )}
                </div>
                <button
                  onClick={resetCalibration}
                  title="Re-calibrate"
                  aria-label="Re-calibrate"
                  style={{
                    background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.4)', padding: 2,
                  }}>
                  <RefreshCw size={12} />
                </button>
              </div>

              {mode === 'calibrate' && (
                <button onClick={() => setMode('measure')} style={{
                  width: '100%', padding: '8px 0', borderRadius: 8, border: 'none', cursor: 'pointer',
                  background: '#3B82F6', color: 'var(--cl-text-on-fill)', fontWeight: 700, fontSize: 13, marginBottom: 8,
                }}>
                  Start Measuring →
                </button>
              )}

              {mode === 'measure' && (
                <>
                  <div style={{
                    fontSize: 11, color: 'rgba(255,255,255,0.6)', padding: '6px 8px',
                    borderRadius: 6, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)',
                    marginBottom: 8, lineHeight: 1.4,
                  }}>
                    <Crosshair size={11} style={{ display: 'inline', marginRight: 4, color: 'var(--cl-warning-text)' }} />
                    Click and drag on the video to measure distances
                  </div>

                  {measurements.length > 0 && (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.7)' }}>
                          Measurements ({measurements.length})
                        </span>
                        <button onClick={clearMeasurements} style={{
                          background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.4)',
                          padding: 2, display: 'flex', alignItems: 'center', gap: 3, fontSize: 11,
                        }}>
                          <Trash2 size={11} /> Clear all
                        </button>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
                        {measurements.map((m, i) => (
                          <div key={m.id} style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '4px 8px', borderRadius: 6, background: 'rgba(245,158,11,0.1)',
                            border: '1px solid rgba(245,158,11,0.2)',
                          }}>
                            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>#{i + 1}</span>
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--cl-warning-text)' }}>
                              {formatLength(m.distanceM, unitSystem)}
                            </span>
                            <button onClick={() => setMeasurements(prev => prev.filter(x => x.id !== m.id))}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.3)', padding: 0 }}>
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {/* Footer tip */}
        {!slim && (
        <div style={{
          padding: '6px 14px', borderTop: '1px solid rgba(255,255,255,0.06)',
          fontSize: 10, color: 'rgba(255,255,255,0.3)', lineHeight: 1.4,
        }}>
          Tip: no court markings in frame? Use <strong style={{ color: 'rgba(255,255,255,0.5)' }}>Racket</strong> —
          it’s in almost every clip and most adult rackets are 27 in (68.6 cm). "Service Box" gives
          perspective-corrected measurements.
        </div>
        )}
        </div>
      </div>
    </div>
  );
}
