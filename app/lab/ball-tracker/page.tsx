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
import { detectMovingBalls } from '@/lib/analytics/ball/motionDetect';
import { trackBall, evalPoly, type BallFrame, type BallTrackResult } from '@/lib/analytics/ball/track';
import { calibrateCourt, type Calibration, type CourtPointName, type Tap } from '@/lib/analytics/calibration/court';
import { estimateSpeed, hitToBounceSpeed, SPEED_TIERS_VALIDATED_AGAINST_RADAR, type SpeedResult, type HitBounceSpeed } from '@/lib/analytics/speed';
import { detectShots, type PoseSample, type Shot } from '@/lib/analytics/shots';
import { detectLockedPose, TRACK_QUALITY } from '@/lib/mediapipePose';
import { followStep, MAX_TRACK_POSES, poseBox, splitAtGaps, startFollow, TRACK_GAP_SPLIT_SEC, type Box, type FollowState } from '@/lib/aiTrackLock';
import { smoothBakedTrack, type TrackSample } from '@/lib/trackSmoothing';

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

interface Analysis {
  frames: BallFrame[]; poses: PoseSample[]; fps: number; w: number; h: number;
  result: BallTrackResult; shots: Shot[]; ms: number; rate: number; cameraMoves: number; poseMs: number;
}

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
  const cancelRef = useRef(false);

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
    cancelRef.current = false;
    const t0 = performance.now();
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
    try {
      await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('This browser could not open the video.')); });
      if (typeof v.requestVideoFrameCallback !== 'function') throw new Error('This browser cannot read exact video frames (requestVideoFrameCallback).');
      const vw = v.videoWidth, vh = v.videoHeight;
      const scale = Math.min(1, DETECT_W / vw);
      const cw = Math.max(1, Math.round(vw * scale)), ch = Math.max(1, Math.round(vh * scale));
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('No 2D canvas available.');

      const secStart = Math.max(0, section.start ?? 0);
      const secEnd = Math.min(v.duration || Infinity, section.end ?? Infinity);
      if (!(secEnd > secStart + 0.2)) throw new Error('The section is too short: set the end after the start.');
      setProgress({ frac: 0, rate: RATES[0], stage: 'Loading the skeleton model…' });
      // Go to the section start and warm AI Track's multi-person model there, so the first frames are not
      // dropped while it loads.
      await new Promise<void>((res) => { v.onseeked = () => res(); v.currentTime = secStart; setTimeout(res, 3000); });
      await detectLockedPose(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, () => -1).catch(() => null);
      let follow: FollowState | null = null;

      const frames: BallFrame[] = [];
      const poses: PoseSample[] = [];
      const prev: Uint8ClampedArray[] = [];
      let lastT = -1;
      let lastPoseT = -Infinity;
      let rateIdx = 0;
      let busyMs = 0, poseMsSum = 0, poseN = 0, cameraMoves = 0;
      const dts: number[] = [];
      v.playbackRate = RATES[rateIdx];
      setProgress({ frac: 0, rate: RATES[0], stage: 'Analyzing' });
      await new Promise<void>((resolve, reject) => {
        let working = false;
        const cb = async (_now: number, meta: VideoFrameCallbackMetadata) => {
          if (cancelRef.current) { v.pause(); resolve(); return; }
          if (meta.mediaTime >= secEnd) { v.pause(); resolve(); return; }
          if (!v.ended) v.requestVideoFrameCallback(cb);
          if (working || meta.mediaTime <= lastT + 1e-4) return;
          working = true;
          const s0 = performance.now();
          try {
            if (lastT >= 0) dts.push(meta.mediaTime - lastT);
            lastT = meta.mediaTime;
            ctx.drawImage(v, 0, 0, cw, ch);
            const rgba = ctx.getImageData(0, 0, cw, ch).data;
            let cands: BallFrame['candidates'] = [];
            if (prev.length === 2) {
              const r = detectMovingBalls(rgba, prev[1], prev[0], cw, ch);
              if (r.cameraMoved) cameraMoves++;
              cands = r.candidates.map((k) => ({ x: k.x / scale, y: k.y / scale, score: k.score }));
            }
            prev.push(rgba); if (prev.length > 2) prev.shift();
            frames.push({ t: meta.mediaTime, candidates: cands });
            if (meta.mediaTime - lastPoseT >= 1 / POSE_MAX_HZ - 1e-3) {
              const p0 = performance.now();
              const t = meta.mediaTime;
              const r = await detectLockedPose(v, TRACK_QUALITY.fast, MAX_TRACK_POSES, (cands) => {
                if (!follow) {
                  // First sighting: the biggest person (nearest the camera) is the player being filmed.
                  let best = -1, bestH = 0;
                  cands.forEach((k, i) => { const b = poseBox(k); if (b && b.y1 - b.y0 > bestH) { bestH = b.y1 - b.y0; best = i; } });
                  if (best >= 0) {
                    const others = cands.filter((_, j) => j !== best).map((k) => poseBox(k)).filter((b): b is Box => !!b);
                    follow = startFollow(poseBox(cands[best])!, t, others);
                  }
                  return best;
                }
                const step = followStep(follow, cands, t);
                follow = step.state;
                return step.index;
              }).catch(() => ({ pose: null }));
              poseMsSum += performance.now() - p0; poseN++;
              poses.push({ t, kps: r.pose });
              lastPoseT = meta.mediaTime;
            }
          } finally {
            const spent = performance.now() - s0;
            busyMs = busyMs * 0.8 + spent * 0.2;
            // Keep up or slow down: the wall time between two video frames at this rate is (1/fps)/rate.
            const fpsEst = dts.length > 5 ? 1 / Math.max(1e-3, median(dts.slice(-30))) : 30;
            const budget = (1000 / fpsEst) / RATES[rateIdx];
            if (busyMs > 0.8 * budget && rateIdx < RATES.length - 1) {
              rateIdx++;
              try { v.playbackRate = RATES[rateIdx]; } catch { rateIdx--; }
            }
            const span = (Number.isFinite(secEnd) ? secEnd : v.duration) - secStart;
            if (span > 0) setProgress({ frac: Math.min(1, (meta.mediaTime - secStart) / span), rate: RATES[rateIdx], stage: 'Analyzing' });
            working = false;
          }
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
      const result = trackBall(frames, { fps, frameDiagPx: Math.hypot(vw, vh) });
      // AI Track's post-processing: split at gaps, then outlier repair + zero-lag smoothing per run.
      const seen: TrackSample[] = poses.filter((p) => p.kps).map((p) => ({ t: p.t, kps: p.kps! }));
      const smoothPoses: PoseSample[] = splitAtGaps(seen, TRACK_GAP_SPLIT_SEC).flatMap((run) => smoothBakedTrack(run));
      poses.length = 0; poses.push(...smoothPoses);
      // Shots the ball confirms are numbered 1..n; swings the skeleton saw without the ball get n = 0.
      let k = 0;
      const shots = detectShots(poses, result).map((sh) => ({ ...sh, n: sh.ballConfirmed ? ++k : 0 }));
      // Lab debugging aid: the raw analysis, readable from the browser console (nothing leaves the page).
      (window as unknown as { __aiLab?: unknown }).__aiLab = { frames, poses, fps, w: vw, h: vh };
      setAnalysis({ frames, poses, fps, w: vw, h: vh, result, shots, ms: performance.now() - t0, rate: RATES[rateIdx], cameraMoves, poseMs: poseN ? poseMsSum / poseN : 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      v.pause(); v.removeAttribute('src'); v.load();
      setBusy(false);
    }
  }, [src, busy, section]);

  // Overlay: skeleton, ball trail, bounces, numbered shots, calibration taps.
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
      if (showSkeleton && analysis.poses.length) {
        let best = analysis.poses[0];
        for (const p of analysis.poses) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
        if (best.kps && Math.abs(best.t - t) < 0.1) {
          const by = new Map(best.kps.map((k) => [k.name, k]));
          g.strokeStyle = 'rgba(10,132,255,0.9)'; g.lineWidth = 3 * u;
          for (const [a, b] of BONES) {
            const p = by.get(a), q = by.get(b);
            if (!p || !q || p.score < 0.3 || q.score < 0.3) continue;
            g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
          }
        }
      }
      if (showRaw) {
        g.fillStyle = 'rgba(255,255,255,0.6)';
        for (const f of analysis.frames) {
          if (f.t > t || f.t < t - TRAIL_SEC) continue;
          for (const c of f.candidates) { g.beginPath(); g.arc(c.x, c.y, 3 * u, 0, 6.3); g.fill(); }
        }
      }
      for (const seg of analysis.result.segments) {
        if (seg.start > t || seg.end < t - TRAIL_SEC) continue;
        g.lineWidth = 3 * u; g.lineCap = 'round';
        let prev: { x: number; y: number } | null = null;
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
      g.font = `bold ${15 * u}px sans-serif`;
      for (const e of analysis.result.events) {
        if (e.kind !== 'bounce' || e.t > t || e.t < t - 1.5) continue;
        g.strokeStyle = '#30d158'; g.lineWidth = 3 * u;
        g.beginPath(); g.ellipse(e.x, e.y, 16 * u, 8 * u, 0, 0, 6.3); g.stroke();
      }
      for (const s of analysis.shots) {
        if (s.t > t || s.t < t - 1.5) continue;
        if (!s.ballConfirmed && !showUnconfirmed) continue;
        g.strokeStyle = s.ballConfirmed ? '#ff453a' : 'rgba(255,69,58,0.55)'; g.lineWidth = 3 * u;
        g.setLineDash(s.ballConfirmed ? [] : [5 * u, 5 * u]);
        g.beginPath(); g.arc(s.contact.x, s.contact.y, 18 * u, 0, 6.3); g.stroke(); g.setLineDash([]);
        g.fillStyle = '#ff453a'; g.fillText(s.n ? `#${s.n} ${KIND_SHORT[s.kind]}` : `swing? ${KIND_SHORT[s.kind]}`, s.contact.x + 22 * u, s.contact.y - 10 * u);
      }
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
          {busy && <button onClick={() => { cancelRef.current = true; }} style={btn}>Cancel</button>}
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
            {analysis.frames.length} frames at {analysis.fps.toFixed(0)} fps · analysed in {(analysis.ms / 1000).toFixed(0)} s (ended at {analysis.rate}× speed, skeleton {analysis.poseMs.toFixed(0)} ms/frame) ·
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
