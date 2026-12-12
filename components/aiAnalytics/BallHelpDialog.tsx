'use client';

/**
 * "Check the ball" (AI Analytics): the user helps the tracker, one shot at a time.
 *
 * The tracker finds each shot's bounce by itself. Where it cannot (or got it wrong) the user steps to the frame where the ball
 * touches the ground and taps it, or says there is no bounce in the video. A tap is a measurement (a time and a place): it
 * unlocks the max height, the landing spot and the speed for that shot (lib/analytics/rally.ts), and it wins over the tracker.
 * Nothing is required: if the tracker is sure, every shot says so and the user can just press Done.
 *
 * A full-screen dialog with its OWN hidden video, so it never touches the analysis canvas, the main video or any other tool.
 * Library of rules: lib/analytics/manualBall.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { KIND_SHORT } from '@/lib/analytics/overlay';
import {
  bounceState, clearGap, clearShot, gapAnswered, manualBounceFor, markAbsent, markNoBounce, placeBounce, placePoint, shotWindow, suggestedTime, trackingGaps,
  type BounceState, type ManualBall, type TrackGap,
} from '@/lib/analytics/manualBall';

export interface BallHelpDialogProps {
  videoSrc: string;
  result: AnalyticsResult;
  /** How many times slower than real life the clip plays (1 = normal). */
  slow: number;
  manual: ManualBall;
  onSave: (m: ManualBall) => void;
  onClose: () => void;
}

const STATE_LABEL: Record<BounceState, string> = { tracker: 'tracker', you: 'you', none: 'no bounce', missing: 'needs you' };
const STATE_COLOR: Record<BounceState, string> = { tracker: '#30d158', you: '#ff9f0a', none: '#8e8e93', missing: '#ff453a' };

export default function BallHelpDialog({ videoSrc, result, slow, manual: initial, onSave, onClose }: BallHelpDialogProps) {
  const shots = useMemo(() => result.shots.filter((s) => s.n), [result]);
  const [draft, setDraft] = useState<ManualBall>(initial);
  const [idx, setIdx] = useState(0);
  const [t, setT] = useState(0);
  // What a tap means: the ball where the tracker lost it, or the bounce.
  const [mode, setMode] = useState<'ball' | 'bounce'>('ball');
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameDt = 1 / Math.max(1, result.fps);

  const windowOf = useCallback((i: number) => shotWindow(shots[i].t, shots[i + 1]?.t, slow), [shots, slow]);
  const trackerBounce = useCallback((i: number) => {
    const [lo, hi] = windowOf(i);
    return result.ball.events.filter((e) => e.kind === 'bounce' && e.t > lo && e.t < hi).sort((a, b) => a.t - b.t)[0] ?? null;
  }, [result, windowOf]);
  const stateOf = useCallback((i: number, m: ManualBall) => bounceState(m, shots[i].t, windowOf(i), slow, !!trackerBounce(i)), [shots, windowOf, slow, trackerBounce]);
  // Where the tracker lost the ball inside each shot's flight (contact to bounce, or to the end of the flight window).
  const gapsOf = useCallback((i: number): TrackGap[] => {
    const [lo, hi] = windowOf(i);
    const tb = trackerBounce(i);
    const mine = manualBounceFor(draft, [lo, hi]);
    const end = Math.min(hi, (mine?.t ?? tb?.t ?? hi));
    const covered = result.ball.segments.map((g) => [g.start, g.end] as [number, number]);
    return trackingGaps(shots[i].t, Math.max(lo, shots[i].t), end, covered, slow);
  }, [windowOf, trackerBounce, draft, result, shots, slow]);
  const openGaps = useCallback((i: number) => gapsOf(i).filter((g) => !gapAnswered(draft, g)), [gapsOf, draft]);
  const counts = useMemo(() => {
    const c: Record<BounceState, number> = { tracker: 0, you: 0, none: 0, missing: 0 };
    shots.forEach((_, i) => { c[stateOf(i, draft)] += 1; });
    return c;
  }, [shots, draft, stateOf]);
  const gapCount = useMemo(() => shots.reduce((n, _, i) => n + openGaps(i).length, 0), [shots, openGaps]);

  // Draw the frame at the video's current time, then the markers.
  const draw = useCallback(() => {
    const v = videoRef.current, c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return;
    const w = result.w, h = result.h; // video pixels (the analysis size)
    if (c.width !== w) { c.width = w; c.height = h; }
    const g = c.getContext('2d'); if (!g) return;
    g.drawImage(v, 0, 0, w, h);
    const u = Math.max(1, w / 700);
    const near = (bt: number) => Math.abs(bt - v.currentTime) <= frameDt * 1.5;
    for (const p of draft.points) {
      if (Math.abs(p.t - v.currentTime) > frameDt * 0.5) continue;
      g.strokeStyle = '#ff9f0a'; g.lineWidth = 3 * u; g.beginPath(); g.arc(p.x, p.y, 10 * u, 0, Math.PI * 2); g.stroke();
    }
    if (shots.length) {
      const tb = trackerBounce(idx);
      if (tb && near(tb.t)) {
        g.strokeStyle = '#30d158'; g.lineWidth = 3 * u; g.setLineDash([6 * u, 5 * u]);
        g.beginPath(); g.ellipse(tb.x, tb.y, 18 * u, 9 * u, 0, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
      }
      const mine = manualBounceFor(draft, windowOf(idx));
      if (mine && near(mine.t)) {
        g.strokeStyle = '#ff9f0a'; g.fillStyle = '#ff9f0a'; g.lineWidth = 3 * u;
        g.beginPath(); g.moveTo(mine.x - 14 * u, mine.y); g.lineTo(mine.x + 14 * u, mine.y); g.moveTo(mine.x, mine.y - 14 * u); g.lineTo(mine.x, mine.y + 14 * u); g.stroke();
        g.beginPath(); g.arc(mine.x, mine.y, 4 * u, 0, Math.PI * 2); g.fill();
      }
    }
  }, [result, shots, idx, draft, windowOf, trackerBounce, frameDt]);

  const seek = useCallback((to: number) => {
    const v = videoRef.current; if (!v) return;
    const clamped = Math.max(result.start, Math.min(result.end, to));
    setT(clamped);
    if (Math.abs(v.currentTime - clamped) < 1e-4) { draw(); return; }
    v.currentTime = clamped;
  }, [draw, result.start, result.end]);

  // The video element: load, then draw after every seek.
  useEffect(() => {
    const v = videoRef.current; if (!v) return;
    const onSeeked = () => draw();
    const onMeta = () => { setReady(true); };
    v.addEventListener('seeked', onSeeked); v.addEventListener('loadedmetadata', onMeta);
    return () => { v.removeEventListener('seeked', onSeeked); v.removeEventListener('loadedmetadata', onMeta); };
  }, [draw]);

  // Jump to each shot's best first frame.
  useEffect(() => {
    if (!ready || !shots.length) return;
    seek(suggestedTime(shots[idx].t, trackerBounce(idx)?.t ?? null, slow));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, idx]);
  useEffect(() => { draw(); }, [draw, draft]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current, v = videoRef.current; if (!c || !v || !shots.length) return;
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * result.w, y = ((e.clientY - r.top) / r.height) * result.h;
    setDraft((m) => (mode === 'bounce' ? placeBounce(m, shots[idx].t, windowOf(idx), { t: v.currentTime, x, y }, slow) : placePoint(m, { t: v.currentTime, x, y })));
  };

  if (!shots.length) {
    return createPortal(
      <div role="dialog" aria-label="Check the ball" style={overlay}>
        <div style={{ padding: 16 }}>
          <b>Check the ball</b>
          <p style={{ opacity: 0.85 }}>No shot was confirmed in this section, so there is nothing to check yet.</p>
          <button style={btn} onClick={onClose}>Close</button>
        </div>
      </div>, document.body);
  }

  const s = shots[idx];
  const st = stateOf(idx, draft);
  const gaps = gapsOf(idx);
  const goGap = (g: TrackGap) => { setMode('ball'); seek((g.t0 + g.t1) / 2); };
  const step = (n: number) => seek((videoRef.current?.currentTime ?? t) + n * frameDt);
  const dialog = (
    <div role="dialog" aria-label="Check the ball" data-testid="ball-help" style={overlay}>
      <video ref={videoRef} src={videoSrc} muted playsInline preload="auto" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
      <div style={{ padding: '8px 12px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
        <b style={{ fontSize: 15 }}>Check the ball</b>
        <span style={{ opacity: 0.85, flex: '1 1 160px', fontSize: 13 }}>
          Shot {idx + 1} of {shots.length} · #{s.n} {KIND_SHORT[s.kind]} · {s.t.toFixed(2)} s ·{' '}
          <b style={{ color: STATE_COLOR[st] }}>{st === 'tracker' ? 'the tracker found the bounce' : st === 'you' ? 'your bounce' : st === 'none' ? 'no bounce in the video' : 'the tracker did not find the bounce'}</b>
        </span>
        <button style={btn} onClick={onClose}>Cancel</button>
        <button style={{ ...btn, background: '#0a84ff', borderColor: '#0a84ff', fontWeight: 700 }} onClick={() => onSave(draft)} data-testid="ball-help-done">Done</button>
      </div>
      <div style={{ padding: '4px 12px', fontSize: 12, background: 'rgba(255,214,10,0.14)', color: '#ffe066' }}>
        Where the tracker lost the ball, step to a frame, choose "Ball" and tap it (or "Not in the frame"). For the bounce choose "Bounce". Nothing here is required.
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6 }}>
        <canvas ref={canvasRef} data-testid="ball-help-frame" onPointerUp={tap} style={{ maxWidth: '100%', maxHeight: '100%', touchAction: 'none', cursor: 'crosshair', background: '#000' }} />
        {!ready && <span style={{ position: 'absolute', opacity: 0.8 }}>Loading the video…</span>}
      </div>
      <div style={{ padding: '4px 12px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }} data-testid="ball-help-gaps">
        <span style={{ opacity: 0.8 }}>The tracker lost the ball:</span>
        {gaps.length === 0 && <span style={{ opacity: 0.8 }}>nowhere in this shot</span>}
        {gaps.map((g, k) => {
          const done = gapAnswered(draft, g);
          return (
            <span key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
              <button style={{ ...btn, borderColor: done ? '#30d158' : '#ff453a' }} onClick={() => goGap(g)} data-testid={`ball-help-gap-${k}`}>
                {g.t0.toFixed(2)}–{g.t1.toFixed(2)} s {done ? '✓' : '?'}
              </button>
              {done && <button style={btn} onClick={() => setDraft((m) => clearGap(m, g))}>Undo</button>}
            </span>
          );
        })}
        <span style={{ flex: 1 }} />
        <button style={{ ...btn, borderColor: mode === 'ball' ? '#ffd60a' : undefined }} onClick={() => setMode('ball')} data-testid="ball-help-mode-ball">Ball</button>
        <button style={{ ...btn, borderColor: mode === 'bounce' ? '#ffd60a' : undefined }} onClick={() => setMode('bounce')} data-testid="ball-help-mode-bounce">Bounce</button>
        <button style={btn} onClick={() => setDraft((m) => markAbsent(m, videoRef.current?.currentTime ?? t))} data-testid="ball-help-absent">Not in the frame</button>
      </div>
      <div style={{ padding: '4px 12px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <span style={{ opacity: 0.8 }}>Frame</span>
        <button style={btn} onClick={() => step(-5)}>−5</button>
        <button style={btn} onClick={() => step(-1)} data-testid="ball-help-back">−1</button>
        <button style={btn} onClick={() => step(1)} data-testid="ball-help-fwd">+1</button>
        <button style={btn} onClick={() => step(5)}>+5</button>
        <span style={{ opacity: 0.7 }}>{t.toFixed(2)} s</span>
        <span style={{ flex: 1 }} />
        <button style={btn} onClick={() => setDraft((m) => markNoBounce(m, s.t, windowOf(idx), slow))} data-testid="ball-help-none">No bounce in the video</button>
        <button style={btn} onClick={() => setDraft((m) => clearShot(m, s.t, windowOf(idx), slow))}>Use the tracker</button>
      </div>
      <div style={{ padding: '4px 12px 10px', display: 'flex', gap: 6, overflowX: 'auto', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.15)' }}>
        <button style={btn} disabled={idx === 0} onClick={() => setIdx(idx - 1)}>Previous</button>
        {shots.map((sh, i) => {
          const si = stateOf(i, draft);
          return (
            <button key={sh.n} onClick={() => setIdx(i)} data-testid={`ball-help-shot-${i}`}
              style={{ ...btn, flex: '0 0 auto', whiteSpace: 'nowrap', fontSize: 12, padding: '4px 8px', borderColor: i === idx ? '#ffd60a' : 'rgba(255,255,255,0.35)' }}>
              #{sh.n} <span style={{ color: STATE_COLOR[si] }}>● {STATE_LABEL[si]}</span>
            </button>
          );
        })}
        <button style={btn} disabled={idx === shots.length - 1} onClick={() => setIdx(idx + 1)}>Next shot</button>
        <span style={{ opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap' }}>{counts.missing || gapCount ? `${counts.missing} bounce${counts.missing === 1 ? '' : 's'} · ${gapCount} lost-ball spot${gapCount === 1 ? '' : 's'} open` : 'all set'}</span>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? null : createPortal(dialog, document.body);
}

const overlay: React.CSSProperties = { position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(0,0,0,0.96)', display: 'flex', flexDirection: 'column', color: '#fff', fontSize: 14 };
const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer', fontSize: 13, minHeight: 34 };
