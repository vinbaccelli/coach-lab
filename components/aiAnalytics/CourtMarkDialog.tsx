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
}

/** Net clearance: the net first, from its centre (the strap holds it at a known 0.914 m), then the posts, then the floor. */
export const NET_FIRST_ORDER: MarkName[] = [
  'net_centre_top', 'net_centre_base', 'net_left_top', 'net_right_top', 'net_left_base', 'net_right_base',
  ...MARK_ORDER.filter((n) => !n.startsWith('net_')),
];

/** Precision: on a touch screen the crosshair sits this far (screen pixels) above the finger, so the finger never hides the spot. */
const PRECISION_OFFSET_PX = 72;
const LOUPE = 132;
const ZOOM = 4;
const DOT = 7;

export default function CourtMarkDialog({ getFrame, marks: initial, onSave, onClose, focus, intro }: CourtMarkDialogProps) {
  const order = focus === 'net' ? NET_FIRST_ORDER : MARK_ORDER;
  const [frame] = useState<MarkFrame | null>(() => getFrame());
  const [marks, setMarks] = useState<Mark[]>(initial);
  const [skipped, setSkipped] = useState<MarkName[]>([]);
  const [picked, setPicked] = useState<MarkName | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null); // video px, while a finger / mouse is down
  const drag = useRef<{ name: MarkName | null; precise?: boolean } | null>(null);
  // Precision (touch): slide one finger to move a crosshair above it, then place it with a second finger's tap or "Place here".
  const [precise, setPrecise] = useState<boolean>(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  const [pend, setPend] = useState<{ x: number; y: number } | null>(null); // video px: the crosshair waiting to be placed
  const downIds = useRef<Set<number>>(new Set());
  const ignoreIds = useRef<Set<number>>(new Set());
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  const loupeRef = useRef<HTMLCanvasElement | null>(null);

  const placed = useMemo(() => new Set(marks.map((m) => m.name)), [marks]);
  // The mark the next tap places: the one picked in the list (even an already placed one: it is placed again), else the next in order.
  const next: MarkName | null = picked ?? order.find((n) => !placed.has(n) && !skipped.includes(n)) ?? null;
  const last = marks.length ? marks[marks.length - 1] : null;
  const cal = useMemo(() => calibrateCamera(marks), [marks]);
  // The two taps at the centre of the net are enough to save: they give an approximate net clearance. More marks make it exact.
  const netPair = useMemo(() => !!netRefFromMarks(marks), [marks]);
  const canSave = !!cal || netPair;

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

  // The magnifier.
  useEffect(() => {
    const c = loupeRef.current;
    if (!c || !frame) return;
    c.width = LOUPE; c.height = LOUPE;
    const g = c.getContext('2d'); if (!g) return;
    g.fillStyle = '#000'; g.fillRect(0, 0, LOUPE, LOUPE);
    const at = cursor ?? pend;
    if (!at) return;
    const s = frame.canvas.width / frame.nativeW;
    const half = LOUPE / ZOOM / 2;
    g.imageSmoothingEnabled = false;
    g.drawImage(frame.canvas, at.x * s - half, at.y * s - half, half * 2, half * 2, 0, 0, LOUPE, LOUPE);
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(LOUPE / 2, 0); g.lineTo(LOUPE / 2, LOUPE); g.moveTo(0, LOUPE / 2); g.lineTo(LOUPE, LOUPE / 2); g.stroke();
  }, [cursor, pend, frame]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toVideo = useCallback((e: React.PointerEvent, liftPx = 0): { x: number; y: number } | null => {
    const c = overRef.current; if (!c || !frame) return null;
    const r = c.getBoundingClientRect();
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
  const nudge = (dx: number, dy: number) => setPend((q) => (q && frame ? { x: Math.max(0, Math.min(frame.nativeW, q.x + dx)), y: Math.max(0, Math.min(frame.nativeH, q.y + dy)) } : q));

  const onDown = (e: React.PointerEvent) => {
    downIds.current.add(e.pointerId);
    // A second finger's tap places the crosshair of the first (the same gesture as the toolbar's Precision).
    if (isPrecise(e) && downIds.current.size >= 2) {
      ignoreIds.current.add(e.pointerId);
      if (pend && next) { place(pend); setPend(null); }
      return;
    }
    const p = toVideo(e, isPrecise(e) ? PRECISION_OFFSET_PX : 0); if (!p || !frame) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const r = overRef.current!.getBoundingClientRect();
    const dist = (m: Mark) => Math.hypot(((m.image.x - p.x) / frame.nativeW) * r.width, ((m.image.y - p.y) / frame.nativeH) * r.height);
    // While a mark is still to be placed, a tap places it, even right next to another mark (far lines are close together on
    // screen): only the mark just placed can be dragged (to fine-tune it); any other is re-placed from the list.
    // When everything is placed, any mark can be dragged.
    const grab = next ? (last && !picked && dist(last) < 16 ? last : null) : marks.find((m) => dist(m) < 22) ?? null;
    drag.current = { name: grab ? grab.name : null, precise: isPrecise(e) };
    setCursor(p);
    if (isPrecise(e) && !grab) setPend(p);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current || ignoreIds.current.has(e.pointerId)) return;
    const p = toVideo(e, drag.current.precise ? PRECISION_OFFSET_PX : 0); if (!p) return;
    setCursor(p);
    const d = drag.current.name;
    if (d) setMarks((ms) => ms.map((m) => (m.name === d ? { ...m, image: p } : m)));
    else if (drag.current.precise) setPend(p);
  };
  const onUp = (e: React.PointerEvent) => {
    downIds.current.delete(e.pointerId);
    if (ignoreIds.current.delete(e.pointerId)) return; // the second finger's tap: already handled in onDown
    const d = drag.current; drag.current = null;
    const p = toVideo(e, d?.precise ? PRECISION_OFFSET_PX : 0);
    setCursor(null);
    if (d?.precise) return; // Precision: lifting leaves the crosshair there; "Place here" or a second finger's tap places it
    if (d && !d.name && p && next) place(p);
  };

  const undo = () => setMarks((ms) => ms.slice(0, -1));
  const quality = cal
    ? `${cal.floorMarks} floor marks, average error ${cal.rmsPx.toFixed(1)} px${cal.P ? `; net height: ${cal.raisedMarks} marks, error ${cal.raisedRmsPx!.toFixed(1)} px` : '; net height: mark 2 or more net tops'}`
    : netPair ? 'Net marked (approximate net clearance). Save now, or add court points for the exact one.' : `${marks.filter((m) => markWorld(m.name).z === 0).length} floor marks: 4 are needed for the court, or just the net's centre top and bottom`;
  const redo = cal && cal.worst.px > 4 ? `Check: ${MARK_LABELS[cal.worst.name]} (${cal.worst.px.toFixed(0)} px off). Drag it to the right place.` : null;

  const dialog = (
    <div role="dialog" aria-label="Mark the court and the net" style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(0,0,0,0.94)', display: 'flex', flexDirection: 'column', color: '#fff', fontSize: 14 }}>
      <div style={{ padding: '10px 12px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
        <b style={{ fontSize: 15 }}>Mark the court and the net</b>
        <span style={{ opacity: 0.8, flex: '1 1 220px' }}>
          {next ? <>{placed.has(next) ? 'Place again' : precise ? 'Slide one finger: the crosshair sits above it. Tap with a second finger or press Place here' : 'Touch and slide to the spot, lift to place'}: <b>{MARK_LABELS[next]}</b></> : 'All marks placed. Drag any dot to adjust, then Save.'}
        </span>
        <button style={{ ...btn, borderColor: precise ? '#ffd60a' : undefined }} onClick={() => { setPrecise((v) => !v); setPend(null); }} data-testid="cm-precision" aria-pressed={precise}>Precision {precise ? 'on' : 'off'}</button>
        <button style={btn} onClick={undo} disabled={!marks.length}>Undo</button>
        <button style={btn} onClick={() => next && setSkipped((s) => [...s, next])} disabled={!next || placed.has(next)}>Not visible</button>
        <button style={btn} onClick={() => { setMarks([]); setSkipped([]); setPicked(null); }} disabled={!marks.length && !skipped.length}>Clear</button>
        <button style={btn} onClick={onClose}>Cancel</button>
        <button style={{ ...btn, background: '#0a84ff', borderColor: '#0a84ff', fontWeight: 700 }} onClick={() => onSave(marks)} disabled={!canSave}>Save</button>
      </div>
      {intro && <div role="note" style={{ padding: '4px 12px', fontSize: 12, lineHeight: 1.35, background: 'rgba(255,214,10,0.14)', color: '#ffe066', borderBottom: '1px solid rgba(255,214,10,0.3)' }}>{intro}</div>}
      <div style={{ padding: '4px 12px', fontSize: 12, opacity: 0.85 }}>
        {quality}{redo ? <span style={{ color: '#ffd60a' }}> · {redo}</span> : null}
        <details style={{ display: 'inline', marginLeft: 6 }}>
          <summary style={{ cursor: 'pointer', display: 'inline' }}>Help</summary>
          Blue = floor, orange = top of the net. Mark every point you can see: the nearest ones matter most. To move an earlier mark, press it in the list below. The camera must not move or zoom during the clip.
        </details>
      </div>
      {pend && (
        <div style={{ padding: '4px 12px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: 'rgba(255,255,255,0.08)' }} data-testid="cm-pending">
          <span style={{ fontSize: 12, opacity: 0.85 }}>Crosshair: nudge 1 px</span>
          <button style={btn} onClick={() => nudge(-1, 0)} aria-label="Nudge left">←</button>
          <button style={btn} onClick={() => nudge(1, 0)} aria-label="Nudge right">→</button>
          <button style={btn} onClick={() => nudge(0, -1)} aria-label="Nudge up">↑</button>
          <button style={btn} onClick={() => nudge(0, 1)} aria-label="Nudge down">↓</button>
          <button style={{ ...btn, background: '#34c759', borderColor: '#34c759', fontWeight: 700 }} disabled={!next} onClick={() => { place(pend); setPend(null); }} data-testid="cm-place">Place here</button>
          <button style={btn} onClick={() => setPend(null)}>Drop</button>
        </div>
      )}
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
        {frame ? (
          <div style={{ position: 'relative', maxWidth: '100%', maxHeight: '100%', aspectRatio: `${frame.nativeW} / ${frame.nativeH}`, height: '100%' }}>
            <canvas ref={baseRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            <canvas ref={overRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair' }} />
            <canvas ref={loupeRef} width={LOUPE} height={LOUPE} style={{ position: 'absolute', right: 6, top: 6, width: LOUPE, height: LOUPE, borderRadius: '50%', border: '2px solid #fff', visibility: cursor || pend ? 'visible' : 'hidden', pointerEvents: 'none' }} />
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
