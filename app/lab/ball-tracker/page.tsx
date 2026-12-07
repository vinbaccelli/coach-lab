'use client';

/**
 * LAB: ball tracker viewer (AI Analytics plan, steps A1-A3). Not part of the analysis page.
 *
 * Open a tennis clip, press Analyze: the clip plays muted and slowly in a hidden video, each frame goes through
 * the PLACEHOLDER colour detector (lib/ballDetection.ts, yellow-green blobs; our own model replaces it later),
 * and lib/analytics/ball/track.ts links the detections into flights, fills gaps and finds bounces/hits.
 * Optionally tap court points to calibrate (lib/analytics/calibration/court.ts) for the speed cross-check.
 *
 * Nothing here is saved or uploaded. The video stays in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectBallInImageData } from '@/lib/ballDetection';
import { trackBall, evalPoly, type BallFrame, type BallTrackResult } from '@/lib/analytics/ball/track';
import { calibrateCourt, COURT_POINTS, type Calibration, type CourtPointName, type Tap } from '@/lib/analytics/calibration/court';
import { estimateSpeed, SPEED_TIERS_VALIDATED_AGAINST_RADAR, type SpeedResult } from '@/lib/analytics/speed';

const DETECT_W = 480;
const ANALYSIS_RATE = 0.25;
const TRAIL_SEC = 1.2;
const TAP_ORDER: CourtPointName[] = [
  'near_left_baseline', 'near_right_baseline', 'far_left_baseline', 'far_right_baseline', 'near_left_service', 'far_right_service',
  'near_right_service', 'far_left_service', 'near_center_service', 'far_center_service', 'near_center_baseline', 'far_center_baseline',
];
const TAP_LABEL: Record<CourtPointName, string> = {
  near_left_baseline: 'near baseline, left corner', near_right_baseline: 'near baseline, right corner',
  far_left_baseline: 'far baseline, left corner', far_right_baseline: 'far baseline, right corner',
  near_left_service: 'near service line, left sideline', near_right_service: 'near service line, right sideline',
  far_left_service: 'far service line, left sideline', far_right_service: 'far service line, right sideline',
  near_center_service: 'near service line, centre', far_center_service: 'far service line, centre',
  near_center_baseline: 'near baseline, centre', far_center_baseline: 'far baseline, centre',
};

interface Analysis { frames: BallFrame[]; fps: number; w: number; h: number; result: BallTrackResult; ms: number }

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export default function BallTrackerLab() {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taps, setTaps] = useState<Tap[]>([]);
  const [tapping, setTapping] = useState(false);
  const [showRaw, setShowRaw] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const cancelRef = useRef(false);

  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);

  const calibration: Calibration | null = useMemo(() => (taps.length >= 4 ? calibrateCourt(taps) : null), [taps]);

  const speeds: Array<{ i: number; r: SpeedResult }> = useMemo(() => {
    if (!analysis) return [];
    return analysis.result.segments.map((s, i) => ({ i, r: estimateSpeed(s, { fps: analysis.fps, calibration }) }));
  }, [analysis, calibration]);

  const onFile = (f: File | null) => {
    if (!f) return;
    if (src) URL.revokeObjectURL(src);
    setSrc(URL.createObjectURL(f));
    setAnalysis(null); setError(null); setTaps([]); setTapping(false);
  };

  const analyze = useCallback(async () => {
    if (!src || busy) return;
    setBusy(true); setError(null); setProgress(0); setAnalysis(null);
    cancelRef.current = false;
    const t0 = performance.now();
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
    try {
      await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
      if (typeof v.requestVideoFrameCallback !== 'function') throw new Error('This browser cannot read exact video frames (requestVideoFrameCallback).');
      const scale = Math.min(1, DETECT_W / v.videoWidth);
      const cw = Math.max(1, Math.round(v.videoWidth * scale)), ch = Math.max(1, Math.round(v.videoHeight * scale));
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('No 2D canvas available.');
      const frames: BallFrame[] = [];
      let lastT = -1;
      v.playbackRate = ANALYSIS_RATE;
      await new Promise<void>((resolve, reject) => {
        const cb = (_now: number, meta: VideoFrameCallbackMetadata) => {
          if (cancelRef.current) { v.pause(); resolve(); return; }
          if (meta.mediaTime > lastT + 1e-4) {
            lastT = meta.mediaTime;
            ctx.drawImage(v, 0, 0, cw, ch);
            const hit = detectBallInImageData(ctx.getImageData(0, 0, cw, ch), cw, ch);
            frames.push({ t: meta.mediaTime, candidates: hit ? [{ x: hit.x / scale, y: hit.y / scale, score: 0.8 }] : [] });
            if (v.duration > 0) setProgress(Math.min(1, meta.mediaTime / v.duration));
          }
          if (!v.ended) v.requestVideoFrameCallback(cb);
        };
        v.onended = () => resolve();
        v.onerror = () => reject(new Error('Playback failed during analysis.'));
        v.requestVideoFrameCallback(cb);
        v.play().catch(reject);
      });
      if (cancelRef.current) { setError('Analysis cancelled.'); return; }
      if (frames.length < 10) throw new Error('Too few video frames were read.');
      const diffs: number[] = [];
      for (let i = 1; i < frames.length; i++) diffs.push(frames[i].t - frames[i - 1].t);
      const fps = 1 / Math.max(1e-3, median(diffs));
      const diag = Math.hypot(v.videoWidth, v.videoHeight);
      const result = trackBall(frames, { fps, frameDiagPx: diag });
      setAnalysis({ frames, fps, w: v.videoWidth, h: v.videoHeight, result, ms: performance.now() - t0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      v.pause(); v.removeAttribute('src'); v.load();
      setBusy(false);
    }
  }, [src, busy]);

  // Overlay: trail of the tracked ball, bounce / hit markers, raw detections, calibration taps.
  useEffect(() => {
    const cv = overlayRef.current, vd = videoRef.current;
    if (!cv || !vd || !analysis) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const w = analysis.w, h = analysis.h;
      if (cv.width !== w) { cv.width = w; cv.height = h; }
      const g = cv.getContext('2d'); if (!g) return;
      g.clearRect(0, 0, w, h);
      const t = vd.currentTime;
      const u = Math.max(1, w / 900);
      if (showRaw) {
        g.fillStyle = 'rgba(255,255,255,0.55)';
        for (const f of analysis.frames) {
          if (f.t > t || f.t < t - TRAIL_SEC) continue;
          for (const c of f.candidates) { g.beginPath(); g.arc(c.x, c.y, 3 * u, 0, 6.3); g.fill(); }
        }
      }
      for (const seg of analysis.result.segments) {
        if (seg.start > t || seg.end < t - TRAIL_SEC) continue;
        g.lineWidth = 3 * u; g.lineCap = 'round';
        let prev: { x: number; y: number; t: number } | null = null;
        for (const p of seg.points) {
          if (p.t > t) break;
          if (prev && p.t >= t - TRAIL_SEC) {
            g.strokeStyle = `rgba(255,214,10,${Math.max(0.15, 1 - (t - p.t) / TRAIL_SEC)})`;
            g.setLineDash(p.interpolated ? [6 * u, 6 * u] : []);
            g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(p.x, p.y); g.stroke();
          }
          prev = p;
        }
        g.setLineDash([]);
        if (t >= seg.start && t <= seg.end) {
          g.fillStyle = '#ffd60a'; g.beginPath(); g.arc(evalPoly(seg.fitX, t), evalPoly(seg.fitY, t), 6 * u, 0, 6.3); g.fill();
        }
      }
      for (const e of analysis.result.events) {
        if (e.t > t || e.t < t - 1.5) continue;
        g.strokeStyle = e.kind === 'bounce' ? '#30d158' : '#ff453a'; g.lineWidth = 3 * u;
        g.beginPath(); g.arc(e.x, e.y, 14 * u, 0, 6.3); g.stroke();
        g.fillStyle = g.strokeStyle; g.font = `${14 * u}px sans-serif`; g.fillText(e.kind, e.x + 18 * u, e.y - 8 * u);
      }
      g.font = `${13 * u}px sans-serif`;
      taps.forEach((tp) => {
        g.fillStyle = '#0a84ff'; g.beginPath(); g.arc(tp.image.x, tp.image.y, 6 * u, 0, 6.3); g.fill();
        g.fillStyle = '#fff'; g.fillText(tp.name.replace(/_/g, ' '), tp.image.x + 9 * u, tp.image.y - 6 * u);
      });
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analysis, showRaw, taps]);

  const nextTap = TAP_ORDER.find((n) => !taps.some((t) => t.name === n)) ?? null;
  const onOverlayClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!tapping || !nextTap || !analysis) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTaps((p) => [...p, { name: nextTap, image: { x: ((e.clientX - r.left) / r.width) * analysis.w, y: ((e.clientY - r.top) / r.height) * analysis.h } }]);
  };

  const tierColor = (t: SpeedResult['tier']) => (t === 'measured' ? '#1f8a3b' : t === 'estimate' ? '#b25e00' : '#6e6e73');

  return (
    <div style={{ height: '100dvh', overflowY: 'auto', background: 'var(--cl-bg-primary)', color: 'var(--cl-text-primary)' }}>
    <main style={{ maxWidth: 980, margin: '0 auto', padding: '20px 16px 60px' }}>
      <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>Ball tracker lab</h1>
      <p style={{ opacity: 0.75, margin: '0 0 16px', fontSize: 14 }}>
        Experimental. Detection uses a placeholder yellow-green colour finder, so expect misses on clips where the ball is small or the background is yellow.
        What you are testing here is the tracking, trail, bounce/hit detection and speed logic. Nothing is saved or uploaded.
      </p>

      <input type="file" accept="video/*" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />

      {src && (
        <div style={{ margin: '14px 0', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button onClick={analyze} disabled={busy} style={btn}>{busy ? 'Analyzing…' : analysis ? 'Analyze again' : 'Analyze'}</button>
          {busy && <button onClick={() => { cancelRef.current = true; }} style={btn}>Cancel</button>}
          {busy && <span style={{ fontSize: 13, opacity: 0.8 }}>{Math.round(progress * 100)}% (plays at {ANALYSIS_RATE}× speed, so it takes about {ANALYSIS_RATE > 0 ? Math.round(1 / ANALYSIS_RATE) : 0}× the clip length)</span>}
        </div>
      )}
      {error && <p role="alert" style={{ color: '#c62828' }}>{error}</p>}

      {src && (
        <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', lineHeight: 0 }}>
          <video ref={videoRef} src={src} controls playsInline muted style={{ maxWidth: '100%', maxHeight: '62vh', background: '#000' }} />
          {analysis && (
            <canvas ref={overlayRef} onClick={onOverlayClick}
              style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: 'calc(100% - 54px)', pointerEvents: tapping ? 'auto' : 'none', cursor: tapping ? 'crosshair' : 'default' }} />
          )}
        </div>
      )}

      {analysis && (
        <>
          <p style={{ fontSize: 13, opacity: 0.8 }}>
            {analysis.frames.length} frames read at about {analysis.fps.toFixed(1)} fps in {(analysis.ms / 1000).toFixed(1)} s ·
            {' '}{analysis.frames.filter((f) => f.candidates.length).length} frames with a detection ·
            {' '}<b>{analysis.result.segments.length}</b> flights, <b>{analysis.result.events.length}</b> bounce/hit moments.
            {' '}<label><input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} /> show raw detections (white dots)</label>
          </p>
          <p style={{ fontSize: 12, opacity: 0.7, margin: '0 0 10px' }}>
            Yellow line = tracked flight (dashed = filled in where the detector missed). Green ring = bounce candidate, red ring = hit/deflection candidate.
          </p>

          <section style={card}>
            <b>Court calibration (optional, for the speed cross-check)</b>
            <div style={{ fontSize: 13, opacity: 0.8, margin: '4px 0 8px' }}>
              Pause on a frame where the court lines are visible, press Start, then click each point in order. 4 points is the minimum; 6 lets it tell you which click to redo.
            </div>
            <button style={btn} onClick={() => setTapping((x) => !x)}>{tapping ? 'Stop tapping' : 'Start tapping'}</button>{' '}
            <button style={btn} onClick={() => setTaps((p) => p.slice(0, -1))} disabled={!taps.length}>Undo last</button>{' '}
            <button style={btn} onClick={() => setTaps([])} disabled={!taps.length}>Clear</button>
            {tapping && nextTap && <div style={{ marginTop: 8, fontSize: 14 }}>Click: <b>{TAP_LABEL[nextTap]}</b> ({taps.length} placed)</div>}
            {calibration && (
              <div style={{ marginTop: 8, fontSize: 13 }}>
                Calibrated with {calibration.taps} points. Average click error {calibration.rmsPx.toFixed(1)} px.
                {calibration.taps >= 6 && calibration.worst.px > 3 && <> Redo: <b>{TAP_LABEL[calibration.worst.name]}</b> ({calibration.worst.px.toFixed(0)} px off).</>}
                {calibration.taps < 6 && <> Add 2 more points to check the clicks.</>}
              </div>
            )}
          </section>

          <section style={card}>
            <b>Flights and speed</b>
            {!SPEED_TIERS_VALIDATED_AGAINST_RADAR && (
              <div style={{ fontSize: 12, color: '#b25e00', margin: '4px 0 8px' }}>
                Speeds are NOT yet checked against a radar. “measured” is a provisional label until that test is done.
              </div>
            )}
            {speeds.length === 0 && <div style={{ fontSize: 13, opacity: 0.8 }}>No ball flights found. Try a clip where the ball is larger or the background is not yellow.</div>}
            {speeds.map(({ i, r }) => {
              const s = analysis.result.segments[i];
              return (
                <div key={i} style={{ borderTop: '1px solid var(--cl-border-subtle)', padding: '8px 0', fontSize: 13 }}>
                  <button style={{ ...btn, padding: '2px 8px' }} onClick={() => { if (videoRef.current) videoRef.current.currentTime = Math.max(0, s.start - 0.2); }}>
                    {s.start.toFixed(2)}–{s.end.toFixed(2)} s
                  </button>{' '}
                  confidence {(s.confidence * 100).toFixed(0)}% · {s.points.filter((p) => !p.interpolated).length} detected + {s.points.filter((p) => p.interpolated).length} filled ·{' '}
                  <span style={{ color: tierColor(r.tier), fontWeight: 600 }}>{r.tier}</span>
                  {r.kmh !== null && <b> {r.kmh.toFixed(0)} km/h</b>}
                  <div style={{ opacity: 0.7 }}>{r.why}</div>
                  {r.courtMetersPerPx !== null && r.metersPerPx !== null && (
                    <div style={{ opacity: 0.55 }}>scale from gravity {(r.metersPerPx * 1000).toFixed(2)} mm/px · from court {(r.courtMetersPerPx * 1000).toFixed(2)} mm/px</div>
                  )}
                </div>
              );
            })}
            {analysis.result.events.length > 0 && (
              <div style={{ borderTop: '1px solid var(--cl-border-subtle)', paddingTop: 8, fontSize: 13 }}>
                Moments: {analysis.result.events.map((e) => `${e.kind} at ${e.t.toFixed(2)} s`).join(', ')}
              </div>
            )}
          </section>
        </>
      )}
      <p style={{ fontSize: 12, opacity: 0.5, marginTop: 20 }}>Court points available: {Object.keys(COURT_POINTS).length}.</p>
    </main>
    </div>
  );
}

const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'inherit', cursor: 'pointer', fontSize: 13 };
const card: React.CSSProperties = { border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', borderRadius: 12, padding: 14, margin: '12px 0' };
