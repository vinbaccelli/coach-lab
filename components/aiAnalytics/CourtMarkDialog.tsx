'use client';

/**
 * Mark the court and the net on one still frame of the video (plan item E5).
 *
 * A full-screen dialog so it does not touch the analysis canvas (zoom / pan / other tools). The coach taps the points the
 * dialog asks for, in the order MARK_ORDER; a point can be dragged afterwards. While a finger is down a magnifier shows the
 * spot (the finger hides it), and the tap lands when the finger lifts, so it can be slid to the exact place. Once the floor
 * marks allow it, the court lines are drawn over the frame at once: a mark that is off shows as a line that misses.
 * Marks are in VIDEO pixels (the frame may be shown smaller).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { netRefFromMarks } from '@/lib/analytics/netApprox';
import { markToGrab } from '@/lib/analytics/calibration/markGrab';
import { ENABLE_COURT_FINDER } from '@/lib/featureFlags';
import { findCourtInClip } from '@/lib/analytics/calibration/clipCourt';
import { tryFeature } from '@/lib/tryFeature';
import { calibrateCamera, courtLines, MARK_LABELS, MARK_ORDER, markWorld, type Mark, type MarkName } from '@/lib/analytics/calibration/camera';

export interface MarkFrame { canvas: HTMLCanvasElement; nativeW: number; nativeH: number }
export interface CourtMarkDialogProps {
  getFrame: () => MarkFrame | null;
  marks: Mark[];
  onSave: (marks: Mark[]) => void;
  onClose: () => void;
  /**
   * What the marks are for. 'net' (net clearance) asks for the net first, starting with the top of the net at the centre;
   * 'court' (placement map) asks for the floor lines first. Default: the back-view order.
   */
  focus?: 'net' | 'court';
  /** A short line shown at the top, saying what to mark and why. */
  intro?: string;
  /** The clip itself: "Find the court" (?try=court) reads more pictures of it when the one on screen is not enough. */
  videoSrc?: string | null;
}

/** Net clearance: the net first, from its centre (the strap holds it at a known 0.914 m), then the posts, then the floor. */
export const NET_FIRST_ORDER: MarkName[] = [
  'net_centre_top', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_left_base', 'net_right_base',
  ...MARK_ORDER.filter((n) => !n.startsWith('net_')),
];

/** Precision (the same gesture and the same ratio as the toolbar's Precision): the crosshair sits this share of the picture's height above the finger. */
const PRECISION_OFFSET_RATIO = 0.2;
const DOT = 7;

export default function CourtMarkDialog({ getFrame, marks: initial, onSave, onClose, focus, intro, videoSrc }: CourtMarkDialogProps) {
  const order = focus === 'net' ? NET_FIRST_ORDER : MARK_ORDER;
  const [frame] = useState<MarkFrame | null>(() => getFrame());
  const [marks, setMarks] = useState<Mark[]>(initial);
  const [skipped, setSkipped] = useState<MarkName[]>([]);
  const [picked, setPicked] = useState<MarkName | null>(null);
  const drag = useRef<{ name: MarkName | null; precise?: boolean } | null>(null);
  // Precision (touch), the app's own two-finger gesture: one finger moves a crosshair above it, a second finger's tap places the point.
  const [precise, setPrecise] = useState<boolean>(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  const [pend, setPend] = useState<{ x: number; y: number } | null>(null); // video px: the crosshair waiting to be placed
  const downIds = useRef<Set<number>>(new Set());
  const ignoreIds = useRef<Set<number>>(new Set());
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  // The picture as large as fits, in the video's own shape: width or height, whichever runs out first (KNOWN_ISSUES: it was stretched on an upright phone).
  const roomRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = roomRef.current;
    if (!el || !frame) return;
    const fit = () => {
      const w = el.clientWidth - 16, h = el.clientHeight - 16, k = Math.min(w / frame.nativeW, h / frame.nativeH); // 16 = the padding of 8 on both sides
      if (k > 0) setBox({ w: frame.nativeW * k, h: frame.nativeH * k });
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);

  const placed = useMemo(() => new Set(marks.map((m) => m.name)), [marks]);
  // The mark the next tap places: the one picked in the list (even an already placed one: it is placed again), else the next in order.
  const next: MarkName | null = picked ?? order.find((n) => !placed.has(n) && !skipped.includes(n)) ?? null;
  const last = marks.length ? marks[marks.length - 1] : null;
  const cal = useMemo(() => calibrateCamera(marks), [marks]);
  // The two taps at the centre of the net are enough to save: they give an approximate net clearance. More marks make it exact.
  const netPair = useMemo(() => !!netRefFromMarks(marks), [marks]);
  const canSave = !!cal || netPair;

  // "Find the court" (ENABLE_COURT_FINDER): the app proposes the marks, the coach checks and drags them.
  const [canFind] = useState(() => ENABLE_COURT_FINDER || tryFeature('court'));
  const [finding, setFinding] = useState<'no' | 'busy' | 'sure' | 'unsure' | 'none'>('no');
  const findRun = useRef<AbortController | null>(null);
  const find = useCallback(async () => {
    if (!frame) return;
    findRun.current?.abort();
    const run = findRun.current = new AbortController();
    setFinding('busy');
    const got = await findCourtInClip(frame, videoSrc ?? null, run.signal).catch(() => null);
    if (run.signal.aborted) return;
    if (!got?.marks.length) { setFinding('none'); return; }
    setMarks(got.marks); setPicked(null); setPend(null);
    setPrecise(false); // nothing is left to place: a finger on a dot drags it (Precision can be switched on again)
    // Everything visible is proposed: what is not is "Not visible", so that any mark can be dragged at once.
    setSkipped(MARK_ORDER.filter((n) => !got.marks.some((m) => m.name === n)));
    setFinding(got.sure ? 'sure' : 'unsure');
  }, [frame, videoSrc]);
  const stopFinding = () => { if (finding === 'busy') { findRun.current?.abort(); setFinding('no'); } };
  // Shown when the dialog opens with nothing marked yet.
  useEffect(() => {
    if (canFind && !initial.length) void find();
    return () => findRun.current?.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);

  // The frame, once.
  useEffect(() => {
    const c = baseRef.current;
    if (!c || !frame) return;
    c.width = frame.canvas.width; c.height = frame.canvas.height;
    c.getContext('2d')?.drawImage(frame.canvas, 0, 0);
  }, [frame]);

  // Marks and (once the floor marks allow it) the court lines, over the frame.
  useEffect(() => {
    const c = overRef.current;
    if (!c || !frame) return;
    c.width = frame.canvas.width; c.height = frame.canvas.height;
    const g = c.getContext('2d'); if (!g) return;
    const s = c.width / frame.nativeW; // video px -> canvas px
    const u = Math.max(1, c.width / 900); // one "screen-ish" pixel
    g.clearRect(0, 0, c.width, c.height);
    if (cal) {
      g.strokeStyle = 'rgba(52,199,89,0.95)'; g.lineWidth = 2 * u;
      for (const [p, q] of courtLines(cal)) { g.beginPath(); g.moveTo(p.x * s, p.y * s); g.lineTo(q.x * s, q.y * s); g.stroke(); }
    }
    if (pend) {
      g.strokeStyle = '#fff'; g.lineWidth = 2 * u;
      g.beginPath(); g.arc(pend.x * s, pend.y * s, 12 * u, 0, Math.PI * 2);
      g.moveTo(pend.x * s - 22 * u, pend.y * s); g.lineTo(pend.x * s + 22 * u, pend.y * s);
      g.moveTo(pend.x * s, pend.y * s - 22 * u); g.lineTo(pend.x * s, pend.y * s + 22 * u); g.stroke();
      g.strokeStyle = '#ffd60a'; g.lineWidth = 1 * u;
      g.beginPath(); g.arc(pend.x * s, pend.y * s, 12 * u, 0, Math.PI * 2); g.stroke();
    }
    marks.forEach((m) => {
      const raised = markWorld(m.name).z > 0;
      g.fillStyle = raised ? '#ff9f0a' : '#0a84ff'; g.strokeStyle = '#fff'; g.lineWidth = 2 * u;
      g.beginPath(); g.arc(m.image.x * s, m.image.y * s, DOT * u, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = `700 ${12 * u}px sans-serif`;
      g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 3 * u;
      const n = String(order.indexOf(m.name) + 1);
      g.strokeText(n, m.image.x * s + 10 * u, m.image.y * s - 8 * u); g.fillText(n, m.image.x * s + 10 * u, m.image.y * s - 8 * u);
    });
  }, [marks, cal, frame, order, pend]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toVideo = useCallback((e: React.PointerEvent, lifted = false): { x: number; y: number } | null => {
    const c = overRef.current; if (!c || !frame) return null;
    const r = c.getBoundingClientRect();
    const liftPx = lifted ? PRECISION_OFFSET_RATIO * r.height : 0;
    return { x: Math.max(0, Math.min(frame.nativeW, ((e.clientX - r.left) / r.width) * frame.nativeW)), y: Math.max(0, Math.min(frame.nativeH, ((e.clientY - r.top - liftPx) / r.height) * frame.nativeH)) };
  }, [frame]);
  /** Touch with Precision on (a mouse is accurate already and places at once). */
  const isPrecise = (e: React.PointerEvent) => precise && e.pointerType !== 'mouse';
  /** Put the next mark where the crosshair is. */
  const place = (p: { x: number; y: number }) => {
    if (!next) return;
    setMarks((ms) => (ms.some((m) => m.name === next) ? ms.map((m) => (m.name === next ? { ...m, image: p } : m)) : [...ms, { name: next, image: p }]));
    setPicked(null);
  };


  const onDown = (e: React.PointerEvent) => {
    stopFinding(); // the coach started by hand: a late proposal must not replace the marks
    downIds.current.add(e.pointerId);
    // A second finger's tap places the crosshair of the first (the same gesture as the toolbar's Precision).
    if (isPrecise(e) && downIds.current.size >= 2) {
      ignoreIds.current.add(e.pointerId);
      if (pend && next) { place(pend); setPend(null); }
      return;
    }
    const p = toVideo(e, isPrecise(e)); if (!p || !frame) return;
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* a pointer that is already gone */ }
    const r = overRef.current!.getBoundingClientRect();
    const dist = (m: Mark) => Math.hypot(((m.image.x - p.x) / frame.nativeW) * r.width, ((m.image.y - p.y) / frame.nativeH) * r.height);
    // While a mark is still to be placed, a tap places it, even right next to another mark (far lines are close together on
    // screen): only the mark just placed can be dragged (to fine-tune it), and never by a Precision touch (markGrab.ts);
    // any other is re-placed from the list. When everything is placed, any mark can be dragged.
    const grab = markToGrab({ next, picked, precise: isPrecise(e), last, marks, dist });
    drag.current = { name: grab ? grab.name : null, precise: isPrecise(e) };
    if (isPrecise(e) && !grab) setPend(p);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current || ignoreIds.current.has(e.pointerId)) return;
    const p = toVideo(e, !!drag.current.precise); if (!p) return;
    const d = drag.current.name;
    if (d) setMarks((ms) => ms.map((m) => (m.name === d ? { ...m, image: p } : m)));
    else if (drag.current.precise) setPend(p);
  };
  const onUp = (e: React.PointerEvent) => {
    downIds.current.delete(e.pointerId);
    if (ignoreIds.current.delete(e.pointerId)) return; // the second finger's tap: already handled in onDown
    const d = drag.current; drag.current = null;
    const p = toVideo(e, !!d?.precise);
    if (d?.precise) { setPend(null); return; } // Precision: the crosshair goes when the finger lifts; only a second finger's tap places the point
    if (d && !d.name && p && next) place(p);
  };

  const undo = () => setMarks((ms) => ms.slice(0, -1));
  const quality = cal
    ? `${cal.floorMarks} floor marks, average error ${cal.rmsPx.toFixed(1)} px${cal.P ? `; net height: ${cal.raisedMarks} marks, error ${(cal.raisedRmsPx ?? 0).toFixed(1)} px` : '; net height: mark 2 or more net tops'}`
    : netPair ? 'Net marked (approximate net clearance). Save now, or add court points for the exact one.' : `${marks.filter((m) => markWorld(m.name).z === 0).length} floor marks: 4 are needed for the court, or just the net's centre top and bottom`;
  const redo = cal && cal.worst.px > 4 ? `Check: ${MARK_LABELS[cal.worst.name]} (${cal.worst.px.toFixed(0)} px off). Drag it to the right place.` : null;

  const dialog = (
    <div role="dialog" aria-label="Mark the court and the net" style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(0,0,0,0.94)', display: 'flex', flexDirection: 'column', color: '#fff', fontSize: 14 }}>
      <div style={{ padding: '10px 12px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
        <b style={{ fontSize: 15 }}>Mark the court and the net</b>
        <span style={{ opacity: 0.8, flex: '1 1 220px' }}>
          {next ? <>{placed.has(next) ? 'Place again' : precise ? 'Touch with one finger to move the crosshair, tap with a second finger to place the point' : 'Touch and slide to the spot, lift to place'}: <b>{MARK_LABELS[next]}</b></> : 'All marks placed. Drag any dot to adjust, then Save.'}
        </span>
        <button style={{ ...btn, borderColor: precise ? '#ffd60a' : undefined }} onClick={() => { setPrecise((v) => !v); setPend(null); }} data-testid="cm-precision" aria-pressed={precise}>Precision {precise ? 'on' : 'off'}</button>
        {canFind && <button style={btn} onClick={() => (finding === 'busy' ? stopFinding() : void find())} disabled={!frame} data-testid="cm-find">{finding === 'busy' ? 'Stop looking' : 'Find the court'}</button>}
        <button style={btn} onClick={undo} disabled={!marks.length}>Undo</button>
        <button style={btn} onClick={() => next && setSkipped((s) => [...s, next])} disabled={!next || placed.has(next)}>Not visible</button>
        <button style={btn} onClick={() => { stopFinding(); if (finding !== 'busy') setFinding('no'); setMarks([]); setSkipped([]); setPicked(null); }} disabled={!marks.length && !skipped.length}>Clear</button>
        <button style={btn} onClick={onClose}>Cancel</button>
        <button style={{ ...btn, background: '#0a84ff', borderColor: '#0a84ff', fontWeight: 700 }} onClick={() => onSave(marks)} disabled={!canSave}>Save</button>
      </div>
      {intro && <div role="note" style={{ padding: '4px 12px', fontSize: 12, lineHeight: 1.35, background: 'rgba(255,214,10,0.14)', color: '#ffe066', borderBottom: '1px solid rgba(255,214,10,0.3)' }}>{intro}</div>}
      {canFind && finding !== 'no' && (
        <div role="status" data-testid="cm-find-status" style={{ padding: '4px 12px', fontSize: 13, lineHeight: 1.35, color: finding === 'unsure' || finding === 'none' ? '#ffd60a' : '#fff', background: finding === 'sure' ? 'rgba(52,199,89,0.22)' : 'rgba(255,255,255,0.08)' }}>
          {finding === 'busy' ? 'Looking for the court…'
            : finding === 'sure' ? 'Court found. Check that the green lines lie on the court, drag a dot that is off, then Save.'
            : finding === 'unsure' ? 'Not sure about this one. Check every dot and drag the wrong ones, or press Clear and mark by hand.'
            : 'The court was not found in this picture. Mark it by hand.'}
        </div>
      )}
      <div style={{ padding: '4px 12px', fontSize: 12, opacity: 0.85 }}>
        {quality}{redo ? <span style={{ color: '#ffd60a' }}> · {redo}</span> : null}
        <details style={{ display: 'inline', marginLeft: 6 }}>
          <summary style={{ cursor: 'pointer', display: 'inline' }}>Help</summary>
          Blue = floor, orange = top of the net. Mark every point you can see: the nearest ones matter most. To move an earlier mark, press it in the list below. The camera must not move or zoom during the clip.
        </details>
      </div>
      <div ref={roomRef} style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
        {frame ? (
          <div style={{ position: 'relative', flex: '0 0 auto', width: box?.w ?? 0, height: box?.h ?? 0 }}>
            <canvas ref={baseRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            <canvas ref={overRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair' }} />
          </div>
        ) : <p>The video frame is not ready. Close this, press pause on the video, and try again.</p>}
      </div>
      <div style={{ flex: '0 0 auto', overflowX: 'auto', padding: '6px 12px 10px', borderTop: '1px solid rgba(255,255,255,0.15)', display: 'flex', flexWrap: 'nowrap', gap: 6 }}>
        {order.map((n, i) => {
          const done = placed.has(n), skip = skipped.includes(n);
          return (
            <button key={n} onClick={() => { setSkipped((s) => s.filter((x) => x !== n)); setPicked(n); }}
              style={{ ...btn, fontSize: 12, padding: '4px 8px', whiteSpace: 'nowrap', flex: '0 0 auto', opacity: done ? 0.55 : 1, borderColor: n === next ? '#ffd60a' : 'rgba(255,255,255,0.35)' }}>
              {i + 1}. {MARK_LABELS[n]} {done ? '✓' : skip ? '(not visible)' : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? null : createPortal(dialog, document.body);
}

const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer', fontSize: 13, minHeight: 34 };
