'use client';

/**
 * "Fix the ball" (AI Analytics): the user is always in control.
 *
 * After the analysis the user plays or steps through the clip. Wherever the ball track is wrong or missing, they stop and
 * click the ball. From that click the app follows the ball by itself, forward (and, on request, backward) until it loses
 * it, and the user's track replaces the tracker's in that stretch (lib/analytics/manualBall.ts withManualBall). The user can
 * also say where the ball bounced and where the racket made contact, or that the ball is not in the frame. Everything feeds
 * the effects, the speeds and the max height. Nothing is required.
 *
 * A full-screen dialog with its OWN hidden video, so it never touches the analysis canvas, the main video or any other tool.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DETECT_W, type AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { KIND_SHORT } from '@/lib/analytics/overlay';
import { detectMovingBalls } from '@/lib/analytics/ball/motionDetect';
import { detectionLag } from '@/lib/analytics/ball/frameSampling';
import { followBall, type FollowFrame } from '@/lib/analytics/ball/follow';
import {
  bounceState, clearContact, clearGap, gapAnswered, manualBounceFor, manualContactFor, markAbsent, markNoBounce, placeBounce, placeContact,
  placePoint, clearShot, shotWindow, suggestedTime, trackingGaps, withManualBall,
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

type Mode = 'ball' | 'bounce' | 'contact';
const STATE_LABEL: Record<BounceState, string> = { tracker: 'tracker', you: 'you', none: 'no bounce', missing: 'needs you' };
const STATE_COLOR: Record<BounceState, string> = { tracker: '#30d158', you: '#ff9f0a', none: '#8e8e93', missing: '#ff453a' };
/** Most frames one follow run visits (about 3 s of a 30 fps clip). */
const FOLLOW_MAX_FRAMES = 90;
/** The ball counts as lost after this long (real seconds) without a fitting find. */
const LOST_AFTER_S = 0.25;

export default function BallHelpDialog({ videoSrc, result, slow, manual: initial, onSave, onClose }: BallHelpDialogProps) {
  const shots = useMemo(() => result.shots.filter((s) => s.n), [result]);
  const [draft, setDraft] = useState<ManualBall>(initial);
  const [past, setPast] = useState<ManualBall[]>([]);
  const [t, setT] = useState(result.start);
  const [mode, setMode] = useState<Mode>('ball');
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stripRef = useRef<HTMLCanvasElement | null>(null);
  const stopRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const frameDt = 1 / Math.max(1, result.fps);

  /** Every change goes through here, so Undo can step back. */
  const commit = useCallback((next: ManualBall) => { setPast((p) => [...p.slice(-40), draftRef.current]); draftRef.current = next; setDraft(next); }, []);
  const undo = () => setPast((p) => { if (!p.length) return p; const prev = p[p.length - 1]; draftRef.current = prev; setDraft(prev); return p.slice(0, -1); });

  // The analysis with the user's say applied: what the track looks like now.
  const shown = useMemo(() => withManualBall(result, draft, slow), [result, draft, slow]);
  const windowOf = useCallback((i: number) => shotWindow(shots[i].t, shots[i + 1]?.t, slow), [shots, slow]);
  const trackerBounce = useCallback((i: number) => {
    const [lo, hi] = windowOf(i);
    return shown.ball.events.filter((e) => e.kind === 'bounce' && e.t > lo && e.t < hi).sort((a, b) => a.t - b.t)[0] ?? null;
  }, [shown, windowOf]);
  const stateOf = useCallback((i: number) => bounceState(draft, shots[i].t, windowOf(i), slow, !!trackerBounce(i)), [draft, shots, windowOf, slow, trackerBounce]);
  const covered = useMemo(() => shown.ball.segments.map((g) => [g.start, g.end] as [number, number]), [shown]);
  const gapsOf = useCallback((i: number): TrackGap[] => {
    const [lo, hi] = windowOf(i);
    const end = Math.min(hi, manualBounceFor(draft, [lo, hi])?.t ?? trackerBounce(i)?.t ?? hi);
    return trackingGaps(shots[i].t, Math.max(lo, shots[i].t), end, covered, slow);
  }, [windowOf, draft, trackerBounce, covered, shots, slow]);
  /** Everything still open, in time order: a lost-ball stretch (time = its middle) or a shot with no bounce. */
  const problems = useMemo(() => {
    const out: Array<{ t: number; what: string }> = [];
    shots.forEach((s, i) => {
      gapsOf(i).filter((g) => !gapAnswered(draft, g)).forEach((g) => out.push({ t: (g.t0 + g.t1) / 2, what: 'ball lost' }));
      if (stateOf(i) === 'missing') out.push({ t: suggestedTime(s.t, null, slow), what: 'no bounce' });
    });
    return out.sort((a, b) => a.t - b.t);
  }, [shots, gapsOf, stateOf, draft, slow]);

  const shotIndexAt = useCallback((time: number) => {
    let idx = 0;
    shots.forEach((s, i) => { if (s.t <= time + 0.05 * slow) idx = i; });
    return idx;
  }, [shots, slow]);

  // ── Drawing ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const draw = useCallback(() => {
    const v = videoRef.current, c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return;
    const w = result.w, h = result.h;
    if (c.width !== w) { c.width = w; c.height = h; }
    const g = c.getContext('2d'); if (!g) return;
    g.drawImage(v, 0, 0, w, h);
    const u = Math.max(1, w / 700);
    const now = v.currentTime;
    const near = (bt: number, frames = 1.5) => Math.abs(bt - now) <= frameDt * frames;
    // The ball track so far (the last 0.6 s real): green = the tracker, orange = you.
    for (const seg of shown.ball.segments) {
      if (seg.end < now - 0.6 * slow || seg.start > now) continue;
      const mine = seg.track >= 100000;
      g.strokeStyle = mine ? '#ff9f0a' : '#30d158'; g.lineWidth = 2 * u; g.beginPath();
      let pen = false;
      for (const p of seg.points) { if (p.t > now + 1e-6 || p.t < now - 0.6 * slow) continue; if (!pen) { g.moveTo(p.x, p.y); pen = true; } else g.lineTo(p.x, p.y); }
      g.stroke();
      const here = seg.points.find((p) => near(p.t, 0.6));
      if (here) {
        g.lineWidth = 3 * u; g.setLineDash(mine ? [] : [6 * u, 5 * u]); g.beginPath(); g.arc(here.x, here.y, 12 * u, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
      }
    }
    // Bounces and contacts.
    for (const e of shown.ball.events) {
      if (e.kind !== 'bounce' || !near(e.t)) continue;
      g.strokeStyle = '#30d158'; g.lineWidth = 3 * u; g.setLineDash([6 * u, 5 * u]); g.beginPath(); g.ellipse(e.x, e.y, 18 * u, 9 * u, 0, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    }
    for (const b of draft.bounces) {
      if (!near(b.t)) continue;
      g.strokeStyle = '#ff9f0a'; g.lineWidth = 3 * u; g.beginPath(); g.ellipse(b.x, b.y, 18 * u, 9 * u, 0, 0, Math.PI * 2); g.stroke();
    }
    for (const s of shown.shots) {
      if (!s.n || !near(s.t, 2)) continue;
      const mine = !!manualContactFor(draft, result.shots.find((r) => r.n === s.n)?.t ?? s.t, slow);
      g.strokeStyle = mine ? '#ff9f0a' : '#64d2ff'; g.lineWidth = 3 * u; g.beginPath(); g.rect(s.contact.x - 14 * u, s.contact.y - 14 * u, 28 * u, 28 * u); g.stroke();
      g.fillStyle = g.strokeStyle; g.font = `${14 * u}px sans-serif`; g.fillText('contact', s.contact.x + 18 * u, s.contact.y - 10 * u);
    }
  }, [result, shown, draft, slow, frameDt]);

  const drawStrip = useCallback(() => {
    const c = stripRef.current; if (!c) return;
    const W = c.clientWidth || 600, H = 26;
    if (c.width !== W) c.width = W; c.height = H;
    const g = c.getContext('2d'); if (!g) return;
    const span = Math.max(1e-6, result.end - result.start);
    const X = (time: number) => ((time - result.start) / span) * W;
    g.fillStyle = '#3a1d1d'; g.fillRect(0, 0, W, H);
    for (const seg of shown.ball.segments) { g.fillStyle = seg.track >= 100000 ? '#ff9f0a' : '#30d158'; g.fillRect(X(seg.start), 4, Math.max(2, X(seg.end) - X(seg.start)), H - 8); }
    g.fillStyle = '#fff'; for (const s of shots) g.fillRect(X(s.t) - 1, 0, 2, H);
    g.fillStyle = '#64d2ff'; for (const e of shown.ball.events) if (e.kind === 'bounce') g.fillRect(X(e.t) - 1, H - 6, 2, 6);
    g.fillStyle = '#ffd60a'; g.fillRect(X(videoRef.current?.currentTime ?? t) - 1, 0, 3, H);
  }, [result, shown, shots, t]);

  // ── Video plumbing ───────────────────────────────────────────────────────────────────────────────────────────────
  const seekTo = useCallback((to: number): Promise<void> => new Promise((res) => {
    const v = videoRef.current; if (!v) { res(); return; }
    const clamped = Math.max(result.start, Math.min(result.end, to));
    setT(clamped);
    if (Math.abs(v.currentTime - clamped) < 1e-4) { draw(); res(); return; }
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done); window.setTimeout(done, 2500);
    v.currentTime = clamped;
  }), [draw, result.start, result.end]);

  useEffect(() => {
    const v = videoRef.current; if (!v) return;
    const onSeeked = () => draw();
    const onMeta = () => setReady(true);
    v.addEventListener('seeked', onSeeked); v.addEventListener('loadedmetadata', onMeta);
    return () => { v.removeEventListener('seeked', onSeeked); v.removeEventListener('loadedmetadata', onMeta); };
  }, [draw]);
  useEffect(() => { if (ready) void seekTo(problems[0]?.t ?? shots[0]?.t ?? result.start); /* first frame */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  useEffect(() => { draw(); drawStrip(); }, [draw, drawStrip, draft]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); stopRef.current = true; };
  }, [onClose]);

  // ── Following the ball from a click ──────────────────────────────────────────────────────────────────────────────
  /** Track from `p` by itself, forward (dir 1) or backward (-1), until the ball is lost; the found points join the user's track. */
  const followFrom = useCallback(async (p: { t: number; x: number; y: number }, dir: 1 | -1) => {
    const v = videoRef.current; if (!v) return;
    stopRef.current = false;
    setBusy(dir === 1 ? 'Following the ball…' : 'Following the ball backward…'); setNote(null);
    const scale = Math.min(1, DETECT_W / v.videoWidth);
    const cw = Math.max(1, Math.round(v.videoWidth * scale)), ch = Math.max(1, Math.round(v.videoHeight * scale));
    const off = document.createElement('canvas'); off.width = cw; off.height = ch;
    const ctx = off.getContext('2d', { willReadFrequently: true }); if (!ctx) { setBusy(null); return; }
    const lag = detectionLag(result.fps);
    const bufs: Uint8ClampedArray[] = [];
    const frames: FollowFrame[] = [];
    let found: ReturnType<typeof followBall> = [];
    const opts = { frameDiagPx: Math.hypot(result.w, result.h), maxMissed: Math.ceil((LOST_AFTER_S * Math.max(1, slow)) / frameDt) };
    const grab = async (time: number) => { await seekTo(time); ctx.drawImage(v, 0, 0, cw, ch); return ctx.getImageData(0, 0, cw, ch).data; };
    try {
      // The finder compares a frame with two earlier ones: take them from before the click (in visiting order).
      for (let k = -2 * lag; k <= 0; k++) bufs.push(await grab(p.t + dir * k * frameDt));
      for (let k = 1; k <= FOLLOW_MAX_FRAMES && !stopRef.current; k++) {
        const time = p.t + dir * k * frameDt;
        if (time < result.start || time > result.end) break;
        const cur = await grab(time);
        const r = detectMovingBalls(cur, bufs[bufs.length - lag], bufs[bufs.length - 2 * lag], cw, ch);
        bufs.push(cur); if (bufs.length > 2 * lag + 1) bufs.shift();
        frames.push({ t: time, candidates: r.cameraMoved ? [] : r.candidates.map((c) => ({ x: c.x / scale, y: c.y / scale, score: c.score })) });
        if (k % 6 === 0) {
          found = followBall(p, frames, opts);
          // Lost: no fitting ball for a quarter of a second (real) since the last one found (or since the click).
          const lastT = found.length ? found[found.length - 1].t : p.t;
          if (Math.abs(time - lastT) > LOST_AFTER_S * Math.max(1, slow)) break;
        }
      }
      found = followBall(p, frames, opts);
      if (found.length) {
        let m = draftRef.current;
        for (const q of found) m = placePoint(m, q);
        commit(m);
        await seekTo(found[found.length - 1].t);
        setNote(`Followed the ball for ${found.length} frame${found.length === 1 ? '' : 's'}. Stopped where it was lost: click the ball again if it is still wrong.`);
      } else {
        await seekTo(p.t);
        setNote('The app could not follow the ball from there (it may be too slow or too small to see). Step a few frames and click it again.');
      }
    } finally { setBusy(null); }
  }, [result, frameDt, seekTo, commit]);

  const tap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current, v = videoRef.current; if (!c || !v || busy) return;
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * result.w, y = ((e.clientY - r.top) / r.height) * result.h;
    const time = v.currentTime;
    setNote(null);
    if (mode === 'bounce') {
      const i = shotIndexAt(time);
      if (!shots.length) { setNote('No shot was confirmed, so there is no flight to put a bounce on.'); return; }
      commit(placeBounce(draftRef.current, shots[i].t, windowOf(i), { t: time, x, y }, slow));
    } else if (mode === 'contact') {
      if (!shots.length) return;
      const i = shots.reduce((b, s, k) => (Math.abs(s.t - time) < Math.abs(shots[b].t - time) ? k : b), 0);
      if (Math.abs(shots[i].t - time) > 0.8 * Math.max(1, slow)) { setNote('No detected shot is near this moment. Contact marks correct a detected shot; step closer to it.'); return; }
      commit(placeContact(draftRef.current, shots[i].t, { t: time, x, y }, slow));
    } else {
      commit(placePoint(draftRef.current, { t: time, x, y }));
      if (auto) void followFrom({ t: time, x, y }, 1);
    }
  };

  const lastMine = () => {
    const v = videoRef.current; const now = v?.currentTime ?? t;
    return [...draftRef.current.points].sort((a, b) => Math.abs(a.t - now) - Math.abs(b.t - now))[0] ?? null;
  };
  const step = (n: number) => { if (!busy) void seekTo((videoRef.current?.currentTime ?? t) + n * frameDt); };
  const jump = (dir: 1 | -1) => {
    if (busy || !problems.length) return;
    const now = videoRef.current?.currentTime ?? t;
    const next = dir === 1 ? problems.find((p) => p.t > now + frameDt) ?? problems[0] : [...problems].reverse().find((p) => p.t < now - frameDt) ?? problems[problems.length - 1];
    void seekTo(next.t);
  };
  const onStrip = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (busy) return;
    const r = e.currentTarget.getBoundingClientRect();
    void seekTo(result.start + ((e.clientX - r.left) / r.width) * (result.end - result.start));
  };

  const counts = useMemo(() => {
    const c: Record<BounceState, number> = { tracker: 0, you: 0, none: 0, missing: 0 };
    shots.forEach((_, i) => { c[stateOf(i)] += 1; });
    return c;
  }, [shots, stateOf]);

  const modeBtn = (m: Mode, label: string, id: string) => (
    <button style={{ ...btn, borderColor: mode === m ? '#ffd60a' : undefined, fontWeight: mode === m ? 700 : 400 }} onClick={() => setMode(m)} data-testid={id}>{label}</button>
  );
  const hint = mode === 'ball' ? 'Stop on a frame where the ball track is wrong or missing and click the ball. The app follows it from there.'
    : mode === 'bounce' ? 'Step to the frame where the ball touches the ground and click that spot.'
    : 'Step to the frame where the racket meets the ball and click that spot.';
  const idx = shots.length ? shotIndexAt(t) : 0;
  const st = shots.length ? stateOf(idx) : 'none';

  const dialog = (
    <div role="dialog" aria-label="Fix the ball" data-testid="ball-help" style={overlay}>
      <video ref={videoRef} src={videoSrc} muted playsInline preload="auto" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
      <div style={{ padding: '8px 12px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid rgba(255,255,255,0.15)' }}>
        <b style={{ fontSize: 15 }}>Fix the ball</b>
        <span style={{ opacity: 0.85, flex: '1 1 160px', fontSize: 13 }}>
          {t.toFixed(2)} s{shots.length ? <> · near shot #{shots[idx].n} {KIND_SHORT[shots[idx].kind]} · <b style={{ color: STATE_COLOR[st] }}>{st === 'tracker' ? 'bounce: tracker' : st === 'you' ? 'bounce: you' : st === 'none' ? 'no bounce' : 'bounce: needs you'}</b></> : null}
        </span>
        <button style={btn} onClick={onClose}>Cancel</button>
        <button style={{ ...btn, background: '#0a84ff', borderColor: '#0a84ff', fontWeight: 700 }} disabled={!!busy} onClick={() => onSave(draft)} data-testid="ball-help-done">Done</button>
      </div>
      <div style={{ padding: '4px 12px', fontSize: 12, background: 'rgba(255,214,10,0.14)', color: '#ffe066' }}>
        {hint} Green = the tracker, orange = you. Nothing here is required.
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6 }}>
        <canvas ref={canvasRef} data-testid="ball-help-frame" onPointerUp={tap} style={{ maxWidth: '100%', maxHeight: '100%', touchAction: 'none', cursor: busy ? 'progress' : 'crosshair', background: '#000' }} />
        {!ready && <span style={{ position: 'absolute', opacity: 0.8 }}>Loading the video…</span>}
        {busy && (
          <div style={{ position: 'absolute', top: 10, left: '50%', transform: 'translateX(-50%)', background: 'rgba(0,0,0,0.8)', padding: '6px 12px', borderRadius: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
            <span>{busy}</span><button style={btn} onClick={() => { stopRef.current = true; }} data-testid="ball-help-stop">Stop</button>
          </div>
        )}
      </div>
      <div style={{ padding: '2px 12px' }}>
        <canvas ref={stripRef} data-testid="ball-help-strip" onPointerDown={onStrip} style={{ width: '100%', height: 26, display: 'block', cursor: 'pointer', borderRadius: 4 }} />
        <div style={{ fontSize: 11, opacity: 0.7 }}>Timeline: green = tracked, orange = you, red = the ball is not tracked, white = a shot, blue = a bounce.</div>
      </div>
      {note && <div style={{ padding: '2px 12px', fontSize: 12, color: '#ffd60a' }} data-testid="ball-help-note">{note}</div>}
      <div style={{ padding: '4px 12px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <span style={{ opacity: 0.8 }}>Frame</span>
        <button style={btn} onClick={() => step(-5)}>−5</button>
        <button style={btn} onClick={() => step(-1)} data-testid="ball-help-back">−1</button>
        <button style={btn} onClick={() => step(1)} data-testid="ball-help-fwd">+1</button>
        <button style={btn} onClick={() => step(5)}>+5</button>
        <span style={{ flex: 1 }} />
        <button style={btn} onClick={() => jump(-1)}>◀ Problem</button>
        <button style={btn} onClick={() => jump(1)} data-testid="ball-help-next-problem">Problem ▶</button>
        <span style={{ opacity: 0.75, whiteSpace: 'nowrap' }}>{problems.length ? `${problems.length} to look at` : 'all set'}</span>
      </div>
      <div style={{ padding: '4px 12px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <span style={{ opacity: 0.8 }}>Click =</span>
        {modeBtn('ball', 'Ball', 'ball-help-mode-ball')}
        {modeBtn('bounce', 'Bounce', 'ball-help-mode-bounce')}
        {modeBtn('contact', 'Contact', 'ball-help-mode-contact')}
        <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center', opacity: 0.9 }}>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} data-testid="ball-help-auto" /> follow by itself
        </label>
        <button style={btn} disabled={!!busy} onClick={() => { const p = lastMine(); if (p) void followFrom(p, 1); }} data-testid="ball-help-follow-fwd">Follow ▶</button>
        <button style={btn} disabled={!!busy} onClick={() => { const p = lastMine(); if (p) void followFrom(p, -1); }}>◀ Follow</button>
        <span style={{ flex: 1 }} />
        <button style={btn} disabled={!!busy} onClick={() => commit(markAbsent(draftRef.current, videoRef.current?.currentTime ?? t))} data-testid="ball-help-absent">Not in the frame</button>
        <button style={btn} disabled={!!busy || !shots.length} onClick={() => { const i = shotIndexAt(videoRef.current?.currentTime ?? t); commit(markNoBounce(draftRef.current, shots[i].t, windowOf(i), slow)); }} data-testid="ball-help-none">No bounce</button>
        <button style={btn} disabled={!!busy || !shots.length} onClick={() => { const i = shotIndexAt(videoRef.current?.currentTime ?? t); commit(clearContact(clearShot(draftRef.current, shots[i].t, windowOf(i), slow), shots[i].t, slow)); }}>Use the tracker here</button>
        <button style={btn} disabled={!!busy || !past.length} onClick={undo} data-testid="ball-help-undo">Undo</button>
      </div>
      <div style={{ padding: '4px 12px 10px', display: 'flex', gap: 6, overflowX: 'auto', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.15)' }}>
        {shots.map((sh, i) => (
          <button key={sh.n} onClick={() => { if (!busy) void seekTo(sh.t); }} data-testid={`ball-help-shot-${i}`}
            style={{ ...btn, flex: '0 0 auto', whiteSpace: 'nowrap', fontSize: 12, padding: '4px 8px', borderColor: i === idx ? '#ffd60a' : 'rgba(255,255,255,0.35)' }}>
            #{sh.n} <span style={{ color: STATE_COLOR[stateOf(i)] }}>● {STATE_LABEL[stateOf(i)]}</span>
          </button>
        ))}
        <span style={{ opacity: 0.75, fontSize: 12, whiteSpace: 'nowrap' }}>{counts.missing} bounce{counts.missing === 1 ? '' : 's'} open</span>
        {draft.points.length > 0 && <button style={btn} disabled={!!busy} onClick={() => { const v = videoRef.current?.currentTime ?? t; const g = { shotT: 0, t0: v - 0.5 * slow, t1: v + 0.5 * slow }; commit(clearGap(draftRef.current, g)); }}>Erase my points here</button>}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? null : createPortal(dialog, document.body);
}

const overlay: React.CSSProperties = { position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(0,0,0,0.96)', display: 'flex', flexDirection: 'column', color: '#fff', fontSize: 14 };
const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer', fontSize: 13, minHeight: 34 };
