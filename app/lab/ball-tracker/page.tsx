'use client';

/**
 * LAB: AI Analytics, everything connected (plan items A1-A3, D1-D5). Not part of the analysis page.
 *
 * Analyze plays the clip muted and slowly in a hidden video and, per frame:
 *  - D1 lib/analytics/ball/motionDetect.ts: ball candidates that MOVE and look like a ball (balls lying on
 *    the court, signs and banners are ignored);
 *  - D2 AI Track's own skeleton pipeline on the same frame: multi-person MediaPipe + the locked-player
 *    follow (lib/aiTrackLock.ts: the biggest person at the start is the player, everyone else is a known
 *    "other"), then AI Track's gap split + outlier repair + zero-lag smoothing (lib/trackSmoothing.ts).
 * Then: A1 tracks the ball, D3 finds shots (racket-wrist speed peaks, confirmed by the ball), A2 / D4 give
 * speeds (gravity side-on; contact-to-bounce with court taps). The playback rate drops on its own when
 * the device cannot keep up, so frames are not skipped.
 *
 * Nothing here is saved or uploaded. The video stays in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BallFrame, BallTrackResult } from '@/lib/analytics/ball/track';
import { calibrateCourt, type Calibration, type CourtPointName, type Tap } from '@/lib/analytics/calibration/court';
import { estimateSpeed, hitToBounceSpeed, SPEED_TIERS_VALIDATED_AGAINST_RADAR, type SpeedResult, type HitBounceSpeed } from '@/lib/analytics/speed';
import type { PoseSample, Shot } from '@/lib/analytics/shots';
import { ANALYSIS_RATES, runAnalysis, type AnalysisProgress, type AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { makeAnalyticsOverlay, DEFAULT_AI_OVERLAY } from '@/lib/analytics/overlay';

const DETECT_W = 640;
/** Slowest is 0.1x: Chromium refuses rates below 0.0625 (measured: 0.05 threw NotSupportedError and stalled the analysis). */
const RATES = [0.25, 0.15, 0.1] as const;
const TRAIL_SEC = 1.2;
const POSE_MAX_HZ = 30;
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
const BONES: Array<[string, string]> = [
  ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'], ['right_elbow', 'right_wrist'], ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'], ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
];
const KIND_SHORT: Record<Shot['kind'], string> = { forehand: 'FH', backhand: 'BH', overhead: 'OH', unknown: '?' };

/** The shared analysis result; `result` is the ball track (the lab's older name for `ball`). */
type Analysis = AnalyticsResult & { result: BallTrackResult };

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export default function AiAnalyticsLab() {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ frac: 0, rate: RATES[0] as number, stage: '' });
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taps, setTaps] = useState<Tap[]>([]);
  const [tapping, setTapping] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showUnconfirmed, setShowUnconfirmed] = useState(false);
  /** Section to analyse, like AI Track's section (null = clip start / end). */
  const [section, setSection] = useState<{ start: number | null; end: number | null }>({ start: null, end: null });
  /** The court point the next click places (the coach picks a visible one; near corners are often off-screen). */
  const [tapChoice, setTapChoice] = useState<CourtPointName | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const cancelRef = useRef<AbortController | null>(null);

  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);

  const calibration: Calibration | null = useMemo(() => (taps.length >= 4 ? calibrateCourt(taps) : null), [taps]);

  const flightSpeeds: Array<{ i: number; r: SpeedResult }> = useMemo(() => {
    if (!analysis) return [];
    return analysis.result.segments.map((s, i) => ({ i, r: estimateSpeed(s, { fps: analysis.fps, calibration }) }));
  }, [analysis, calibration]);

  const shotSpeeds: Array<{ shot: Shot; hb: HitBounceSpeed; off: SpeedResult | null }> = useMemo(() => {
    if (!analysis) return [];
    const bounces = analysis.result.events.filter((e) => e.kind === 'bounce');
    return analysis.shots.map((shot) => {
      const hb = hitToBounceSpeed(shot.t, shot.feet, bounces, calibration);
      // The flight leaving the racket: the first one starting just after contact.
      const out = analysis.result.segments.find((s) => s.start >= shot.t - 0.05 && s.start <= shot.t + 0.3);
      return { shot, hb, off: out ? estimateSpeed(out, { fps: analysis.fps, calibration }) : null };
    });
  }, [analysis, calibration]);

  const onFile = (f: File | null) => {
    if (!f) return;
    if (src) URL.revokeObjectURL(src);
    setSrc(URL.createObjectURL(f));
    setAnalysis(null); setError(null); setTaps([]); setTapping(false);
  };

  const analyze = useCallback(async () => {
    if (!src || busy) return;
    setBusy(true); setError(null); setAnalysis(null);
    const ac = new AbortController();
    cancelRef.current = ac;
    try {
      // The same engine as the AI Analytics tool in the analysis page (lib/analytics/runAnalysis.ts).
      const r = await runAnalysis(src, section, { signal: ac.signal, onProgress: (p: AnalysisProgress) => setProgress(p) });
      // Lab debugging aid: the raw analysis, readable from the browser console (nothing leaves the page).
      (window as unknown as { __aiLab?: unknown }).__aiLab = { frames: r.frames, poses: r.poses, fps: r.fps, w: r.w, h: r.h };
      setAnalysis({ ...r, result: r.ball });
    } catch (e) {
      setError(ac.signal.aborted ? 'Analysis cancelled.' : e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      setBusy(false);
    }
  }, [src, busy, section]);

  // Overlay: the shared AI Analytics effects (lib/analytics/overlay.ts) + the lab's calibration taps.
  useEffect(() => {
    const cv = overlayRef.current, vd = videoRef.current;
    if (!cv || !vd || !analysis) return;
    const fx = makeAnalyticsOverlay({ ...analysis, ball: analysis.result }, { ...DEFAULT_AI_OVERLAY, skeleton: showSkeleton, trail: true, shots: true, bounces: true, speeds: false, playerRing: false, courtLines: false, statsPanel: false, unconfirmed: showUnconfirmed, raw: showRaw });
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const w = analysis.w, h = analysis.h;
      if (cv.width !== w) { cv.width = w; cv.height = h; }
      const g = cv.getContext('2d'); if (!g) return;
      g.clearRect(0, 0, w, h);
      fx(g, vd.currentTime, { dx: 0, dy: 0, sx: 1, sy: 1 });
      const u = Math.max(1, w / 900);
      g.font = `${13 * u}px sans-serif`;
      taps.forEach((tp) => {
        g.fillStyle = '#0a84ff'; g.beginPath(); g.arc(tp.image.x, tp.image.y, 6 * u, 0, 6.3); g.fill();
        g.fillStyle = '#fff'; g.fillText(tp.name.replace(/_/g, ' '), tp.image.x + 9 * u, tp.image.y - 6 * u);
      });
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analysis, showRaw, showSkeleton, showUnconfirmed, taps]);

  const freePoints = TAP_ORDER.filter((n) => !taps.some((t) => t.name === n));
  const nextTap = tapChoice && freePoints.includes(tapChoice) ? tapChoice : freePoints[0] ?? null;
  const onOverlayClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!tapping || !nextTap || !analysis) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTaps((p) => [...p, { name: nextTap, image: { x: ((e.clientX - r.left) / r.width) * analysis.w, y: ((e.clientY - r.top) / r.height) * analysis.h } }]);
    setTapChoice(null);
  };
  const seek = (t: number) => { if (videoRef.current) { videoRef.current.pause(); videoRef.current.currentTime = Math.max(0, t); } };
  const tierColor = (t: string) => (t === 'measured' ? '#1f8a3b' : t === 'estimate' ? '#b25e00' : '#6e6e73');

  return (
    <div style={{ height: '100dvh', overflowY: 'auto', background: 'var(--cl-bg-primary)', color: 'var(--cl-text-primary)' }}>
    <main style={{ maxWidth: 980, margin: '0 auto', padding: '20px 16px 60px' }}>
      <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>AI Analytics lab</h1>
      <p style={{ opacity: 0.75, margin: '0 0 16px', fontSize: 14 }}>
        Experimental. Ball (moving yellow-green objects), skeleton, shots and speeds, all from this one video. The ball finder is
        classical (no trained model yet), so expect misses on small or blurred balls. Nothing is saved or uploaded.
      </p>

      <input type="file" accept="video/*" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />

      {src && (
        <div style={{ margin: '14px 0', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button style={btn} disabled={busy} onClick={() => setSection((x) => ({ ...x, start: videoRef.current?.currentTime ?? null }))}>Start here</button>
          <button style={btn} disabled={busy} onClick={() => setSection((x) => ({ ...x, end: videoRef.current?.currentTime ?? null }))}>End here</button>
          {(section.start !== null || section.end !== null) && <button style={btn} disabled={busy} onClick={() => setSection({ start: null, end: null })}>Whole clip</button>}
          <span style={{ fontSize: 13, opacity: 0.8 }}>Section: {(section.start ?? 0).toFixed(2)} s – {section.end !== null ? `${section.end.toFixed(2)} s` : 'end'}</span>
          <button onClick={analyze} disabled={busy} style={{ ...btn, fontWeight: 600 }}>{busy ? 'Analyzing…' : analysis ? 'Analyze again' : 'Analyze'}</button>
          {busy && <button onClick={() => { cancelRef.current?.abort(); }} style={btn}>Cancel</button>}
          {busy && <span style={{ fontSize: 13, opacity: 0.8 }}>{progress.stage} {Math.round(progress.frac * 100)}% · playing at {progress.rate}× so no frame is skipped</span>}
        </div>
      )}
      {error && <p role="alert" style={{ color: '#c62828' }}>{error}</p>}

      {src && (
        <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', lineHeight: 0 }}>
          <video ref={videoRef} src={src} controls playsInline muted style={{ maxWidth: '100%', maxHeight: '62vh', background: '#000' }} />
          {analysis && (
            <canvas ref={overlayRef} onClick={onOverlayClick}
              style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: tapping ? 'auto' : 'none', cursor: tapping ? 'crosshair' : 'default' }} />
          )}
        </div>
      )}

      {analysis && (
        <>
          <p style={{ fontSize: 13, opacity: 0.8 }}>
            {analysis.frames.length} frames at {analysis.fps.toFixed(0)} fps · analysed in {(analysis.ms / 1000).toFixed(0)} s (ended at {analysis.rate}× speed, skeleton {analysis.poseMs.toFixed(0)} ms/frame, ball model {analysis.heatMs ? `${analysis.heatMs} ms/picture` : 'not used'}) ·
            {' '}<b>{analysis.shots.length}</b> shots, <b>{analysis.result.segments.length}</b> ball flights, <b>{analysis.result.events.filter((e) => e.kind === 'bounce').length}</b> bounces
            {analysis.cameraMoves > 0 && <> · {analysis.cameraMoves} frames skipped for camera movement</>}
          </p>
          <div style={{ fontSize: 13, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <label><input type="checkbox" checked={showSkeleton} onChange={(e) => setShowSkeleton(e.target.checked)} /> skeleton</label>
            <label><input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} /> raw ball detections (white dots)</label>
            <label><input type="checkbox" checked={showUnconfirmed} onChange={(e) => setShowUnconfirmed(e.target.checked)} /> swings without the ball (dashed)</label>
          </div>
          <p style={{ fontSize: 12, opacity: 0.7, margin: '6px 0 10px' }}>
            Red circle + “#3 FH” = shot 3, forehand, at contact (the ball was seen reaching and leaving the racket). Yellow line = ball flight. Green oval = bounce.
          </p>

          <section style={card}>
            <b>Shots</b>
            {!SPEED_TIERS_VALIDATED_AGAINST_RADAR && <div style={{ fontSize: 12, color: '#b25e00', margin: '4px 0 6px' }}>Speeds are not yet checked against a radar.</div>}
            {shotSpeeds.filter((x) => x.shot.n).length === 0 && <div style={{ fontSize: 13, opacity: 0.8 }}>No shots confirmed by the ball.</div>}
            {shotSpeeds.filter((x) => x.shot.n).map(({ shot, hb, off }) => (
              <div key={shot.n} style={{ borderTop: '1px solid var(--cl-border-subtle)', padding: '8px 0', fontSize: 13 }}>
                <button style={{ ...btn, padding: '2px 8px' }} onClick={() => seek(shot.t - 0.6)}>#{shot.n} · {shot.t.toFixed(2)} s</button>{' '}
                <b>{shot.kind}</b> ({shot.hand}-handed){' '}
                · {shot.ballConfirmed ? 'ball confirms contact' : 'skeleton only (ball not seen at contact)'}
                {shot.contactHeight !== null && <> · contact height {shot.contactHeight < 0.35 ? 'low (below the waist)' : shot.contactHeight > 1 ? 'high (above the shoulders)' : 'waist to chest'}</>}
                <div>
                  Contact → bounce: {hb.kmh !== null ? <span style={{ color: tierColor(hb.tier), fontWeight: 600 }}>{hb.kmh.toFixed(0)} km/h (estimate)</span> : <span style={{ color: tierColor('unavailable') }}>unavailable</span>}
                  <span style={{ opacity: 0.7 }}> · {hb.why}</span>
                </div>
                {off && (
                  <div>
                    Off the racket (gravity method): {off.kmh !== null ? <span style={{ color: tierColor(off.tier), fontWeight: 600 }}>{off.kmh.toFixed(0)} km/h ({off.tier})</span> : <span style={{ color: tierColor('unavailable') }}>unavailable</span>}
                    <span style={{ opacity: 0.7 }}> · {off.why}</span>
                  </div>
                )}
              </div>
            ))}
            {analysis.shots.some((x) => !x.n) && (
              <details style={{ marginTop: 8, fontSize: 13 }}>
                <summary style={{ cursor: 'pointer' }}>Swings without the ball seen ({analysis.shots.filter((x) => !x.n).length}): may be shadow swings or missed balls</summary>
                {analysis.shots.filter((x) => !x.n).map((sh) => (
                  <div key={sh.t} style={{ padding: '4px 0' }}>
                    <button style={{ ...btn, padding: '1px 6px', fontSize: 12 }} onClick={() => seek(sh.t - 0.6)}>{sh.t.toFixed(2)} s</button> {sh.kind}
                  </div>
                ))}
              </details>
            )}
          </section>

          <section style={card}>
            <b>Court calibration (needed for contact → bounce speed)</b>
            <div style={{ fontSize: 13, opacity: 0.8, margin: '4px 0 8px' }}>
              Pause on a frame where the court lines are visible, press Start, choose a point you can see from the list, then click it on the video. Repeat. 4 points is the minimum; 6 lets it tell you which click to redo. The camera must not move during the clip.
            </div>
            <button style={btn} onClick={() => setTapping((x) => !x)}>{tapping ? 'Stop tapping' : 'Start tapping'}</button>{' '}
            <button style={btn} onClick={() => setTaps((p) => p.slice(0, -1))} disabled={!taps.length}>Undo last</button>{' '}
            <button style={btn} onClick={() => setTaps([])} disabled={!taps.length}>Clear</button>
            {tapping && nextTap && (
              <div style={{ marginTop: 8, fontSize: 14 }}>
                Next click places:{' '}
                <select value={nextTap} onChange={(e) => setTapChoice(e.target.value as CourtPointName)} style={{ fontSize: 14 }}>
                  {freePoints.map((n) => <option key={n} value={n}>{TAP_LABEL[n]}</option>)}
                </select>{' '}
                ({taps.length} placed). Pick a point you can see, then click it on the video.
              </div>
            )}
            {calibration && (
              <div style={{ marginTop: 8, fontSize: 13 }}>
                Calibrated with {calibration.taps} points. Average click error {calibration.rmsPx.toFixed(1)} px.
                {calibration.taps >= 6 && calibration.worst.px > 3 && <> Redo: <b>{TAP_LABEL[calibration.worst.name]}</b> ({calibration.worst.px.toFixed(0)} px off).</>}
                {calibration.taps < 6 && <> Add more points to check the clicks.</>}
              </div>
            )}
          </section>

          <details style={card}>
            <summary style={{ cursor: 'pointer' }}><b>Ball flights ({flightSpeeds.length})</b> (details)</summary>
            {flightSpeeds.map(({ i, r }) => {
              const s = analysis.result.segments[i];
              return (
                <div key={i} style={{ borderTop: '1px solid var(--cl-border-subtle)', padding: '6px 0', fontSize: 12 }}>
                  <button style={{ ...btn, padding: '1px 6px', fontSize: 12 }} onClick={() => seek(s.start - 0.2)}>{s.start.toFixed(2)}–{s.end.toFixed(2)} s</button>{' '}
                  confidence {(s.confidence * 100).toFixed(0)}% · {s.points.filter((p) => !p.interpolated).length} seen + {s.points.filter((p) => p.interpolated).length} filled ·{' '}
                  <span style={{ color: tierColor(r.tier) }}>{r.tier}{r.kmh !== null ? ` ${r.kmh.toFixed(0)} km/h` : ''}</span>
                </div>
              );
            })}
          </details>
        </>
      )}
    </main>
    </div>
  );
}

const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'inherit', cursor: 'pointer', fontSize: 13 };
const card: React.CSSProperties = { border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', borderRadius: 12, padding: 14, margin: '12px 0' };
