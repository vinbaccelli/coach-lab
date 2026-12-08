'use client';

/**
 * AI Analytics panel (toolbar screen "AI Analytics", plan items I1, I3-I5).
 *
 * Its own tool, separate from Metrics and Motion Layer:
 *  - its own analysis run (lib/analytics/runAnalysis.ts: AI Track's skeleton pipeline + ball tracking, on its
 *    own hidden video), its own results (lib/analytics/store.ts);
 *  - its own effects on the video, drawn read-only by the canvas while this panel is open
 *    (components/Canvas.tsx setAiAnalyticsOverlay; lib/analytics/overlay.ts);
 *  - its own Generate: one button that analyses the section if needed, then renders the video with the
 *    AI Analytics effects through the shared video renderer (lib/cropExport.ts exportEditedVideo). The
 *    Metrics export panel is not involved.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { runAnalysis, type AnalysisProgress } from '@/lib/analytics/runAnalysis';
import { makeAnalyticsOverlay, KIND_SHORT, type AiOverlayDraw, type AiOverlayOptions } from '@/lib/analytics/overlay';
import { bindAiAnalyticsVideo, getAiAnalytics, setAiAnalytics, subscribeAiAnalytics } from '@/lib/analytics/store';
import { estimateSpeed } from '@/lib/analytics/speed';
import { exportEditedVideo } from '@/lib/cropExport';
import { exportQualityOptions } from '@/lib/exportEstimate';
import { drawVideoWatermark } from '@/lib/videoWatermark';

const SPEEDS = [1, 0.5, 0.25] as const;

export interface AiAnalyticsPanelProps {
  /** The uploaded video file's URL, or null (YouTube / embedded / nothing loaded). */
  videoSrc: string | null;
  /** Why this video cannot be analysed (shown instead of the controls), if it cannot. */
  blockedReason?: string | null;
  /** Current time of the main video. */
  getCurrentTime: () => number;
  /** Seek the main video (paused) to t. */
  onSeek: (t: number) => void;
  /** Hand the canvas a read-only draw function (null = draw nothing). */
  setOverlay: (draw: AiOverlayDraw | null) => void;
}

type Phase = 'idle' | 'analyzing' | 'rendering' | 'done' | 'error';

export default function AiAnalyticsPanel({ videoSrc, blockedReason, getCurrentTime, onSeek, setOverlay }: AiAnalyticsPanelProps) {
  useEffect(() => { bindAiAnalyticsVideo(videoSrc); }, [videoSrc]);
  const st = useSyncExternalStore(subscribeAiAnalytics, getAiAnalytics, getAiAnalytics);
  const result = st.src === videoSrc ? st.result : null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{ label: string; frac: number }>({ label: '', frac: 0 });
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [file, setFile] = useState<{ url: string; name: string; blob: Blob } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = phase === 'analyzing' || phase === 'rendering';

  // Effects on the canvas while this panel is open; nothing once it closes.
  const draw = useMemo(() => (result ? makeAnalyticsOverlay(result, st.options) : null), [result, st.options]);
  useEffect(() => { setOverlay(draw); }, [draw, setOverlay]);
  useEffect(() => () => setOverlay(null), [setOverlay]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  const section = st.section;
  const setSection = (s: { start: number | null; end: number | null }) => setAiAnalytics({ section: s });
  const sameSection = (r: typeof result) => !!r
    && Math.abs(r.start - (section.start ?? 0)) < 0.05
    && (section.end === null || Math.abs(r.end - section.end) < 0.05);

  const analyze = useCallback(async (signal: AbortSignal) => {
    if (!videoSrc) throw new Error('Load a video file first.');
    const r = await runAnalysis(videoSrc, section, {
      signal,
      onProgress: (p: AnalysisProgress) => setProgress({ label: `${p.stage === 'Analyzing' ? `Analyzing (${p.rate}× speed)` : p.stage}`, frac: p.frac }),
    });
    setAiAnalytics({ result: r });
    return r;
  }, [videoSrc, section]);

  const onAnalyze = async () => {
    if (busy) return;
    const ac = new AbortController(); abortRef.current = ac;
    setError(null); setPhase('analyzing');
    try { await analyze(ac.signal); setPhase('idle'); }
    catch (e) { if (ac.signal.aborted) { setPhase('idle'); return; } setError(e instanceof Error ? e.message : 'Analysis failed.'); setPhase('error'); }
  };

  /** I5: one button — analyse the section when needed, then render the video with the effects. */
  const onGenerate = async () => {
    if (busy || !videoSrc) return;
    const ac = new AbortController(); abortRef.current = ac;
    setError(null);
    if (file) { URL.revokeObjectURL(file.url); setFile(null); }
    try {
      let r = result;
      if (!sameSection(r)) { setPhase('analyzing'); r = await analyze(ac.signal); }
      if (!r) throw new Error('Nothing to generate.');
      setPhase('rendering');
      setProgress({ label: 'Generating the video…', frac: 0 });
      const src = await (await fetch(videoSrc, { signal: ac.signal })).blob();
      const quality = exportQualityOptions(r.w, r.h).find((q) => q.id === '1080p' && !q.disabled)
        ?? exportQualityOptions(r.w, r.h).find((q) => q.id === '720p' && !q.disabled)
        ?? exportQualityOptions(r.w, r.h)[2];
      const fx = makeAnalyticsOverlay(r, st.options);
      const out = await exportEditedVideo(src, {
        trim: { start: r.start, end: r.end },
        maxHeight: quality.maxHeight,
        videoBitsPerSecond: quality.videoBitsPerSecond,
        signal: ac.signal,
        pauseWhenHidden: true,
        playbackRate: speed,
        includeAudio: false,
        drawOverlay: (ctx, t, w, h) => {
          fx(ctx, t, { dx: 0, dy: 0, sx: w / r!.w, sy: h / r!.h });
          drawVideoWatermark(ctx, w, h);
        },
        onRenderProgress: (f) => setProgress({ label: 'Generating the video…', frac: f }),
      });
      if (ac.signal.aborted) { setPhase('idle'); return; }
      if (!out.ok) throw new Error(out.error);
      const name = `anglemotion-ai-analytics-${Date.now()}.${out.ext}`;
      setFile({ url: URL.createObjectURL(out.blob), name, blob: out.blob });
      setPhase('done');
    } catch (e) {
      if (ac.signal.aborted) { setPhase('idle'); return; }
      setError(e instanceof Error ? e.message : 'Generate failed.');
      setPhase('error');
    }
  };

  const cancel = () => { abortRef.current?.abort(); };
  const download = () => { if (!file) return; const a = document.createElement('a'); a.href = file.url; a.download = file.name; a.click(); };
  const shareFile = useMemo(() => {
    if (!file || typeof navigator === 'undefined' || typeof File === 'undefined') return null;
    try {
      const f = new File([file.blob], file.name, { type: file.blob.type || 'video/mp4' });
      return typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }) ? f : null;
    } catch { return null; }
  }, [file]);
  const share = async () => { if (shareFile) { try { await navigator.share({ files: [shareFile], title: 'AngleMotion video' }); } catch { /* dismissed */ } } };

  const setOpt = (k: keyof AiOverlayOptions, v: boolean) => setAiAnalytics({ options: { ...st.options, [k]: v } });
  const shots = result?.shots.filter((s) => s.n) ?? [];
  const swings = result?.shots.filter((s) => !s.n) ?? [];
  const flightAfter = (t: number) => result?.ball.segments.find((s) => s.start >= t - 0.05 && s.start <= t + 0.3) ?? null;

  if (!videoSrc) {
    return <p style={note}>{blockedReason ?? 'Upload a video file to use AI Analytics.'}</p>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 4px 10px', fontSize: 13, color: 'var(--cl-text-primary)' }}>
      <p style={note}>Finds the ball, the player&apos;s skeleton and every shot (forehand / backhand, contact), then generates a video with the effects. Experimental: best filmed from behind.</p>

      <div>
        <div style={label}>Section</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button style={btn} disabled={busy} onClick={() => setSection({ ...section, start: getCurrentTime() })}>Start here</button>
          <button style={btn} disabled={busy} onClick={() => setSection({ ...section, end: getCurrentTime() })}>End here</button>
          {(section.start !== null || section.end !== null) && <button style={btn} disabled={busy} onClick={() => setSection({ start: null, end: null })}>Whole video</button>}
        </div>
        <div style={{ ...note, marginTop: 4 }}>{(section.start ?? 0).toFixed(2)} s – {section.end !== null ? `${section.end.toFixed(2)} s` : 'end of the video'}</div>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={btn} disabled={busy} onClick={() => void onAnalyze()}>{result && sameSection(result) ? 'Analyze again' : 'Analyze'}</button>
        {busy && <button style={btn} onClick={cancel}>Cancel</button>}
      </div>
      {busy && (
        <div>
          <div style={note}>{progress.label} {Math.round(progress.frac * 100)}%</div>
          <div style={{ height: 4, background: 'var(--cl-border-subtle)', borderRadius: 2 }}>
            <div style={{ height: 4, width: `${Math.round(progress.frac * 100)}%`, background: 'var(--cl-accent)', borderRadius: 2 }} />
          </div>
        </div>
      )}
      {error && <p role="alert" style={{ ...note, color: '#c62828' }}>{error}</p>}

      {result && (
        <>
          <div style={note}>{shots.length} shots · {result.ball.segments.length} ball flights · {result.ball.events.filter((e) => e.kind === 'bounce').length} bounces</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {([['skeleton', 'Skeleton'], ['trail', 'Ball trail'], ['shots', 'Shot numbers at contact'], ['bounces', 'Bounces'], ['unconfirmed', 'Swings without the ball']] as const).map(([k, l]) => (
              <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={st.options[k]} onChange={(e) => setOpt(k, e.target.checked)} /> {l}
              </label>
            ))}
          </div>
          <div>
            <div style={label}>Shots</div>
            {shots.length === 0 && <div style={note}>No shot confirmed by the ball in this section.</div>}
            {shots.map((s) => {
              const f = flightAfter(s.t);
              const sp = f ? estimateSpeed(f, { fps: result.fps }) : null;
              return (
                <button key={s.n} style={{ ...rowBtn }} onClick={() => onSeek(Math.max(0, s.t - 0.6))}>
                  <b>#{s.n} {KIND_SHORT[s.kind]}</b> {s.kind} · {s.t.toFixed(2)} s
                  {sp && sp.kmh !== null && <span style={{ color: 'var(--cl-text-secondary)' }}> · ~{sp.kmh.toFixed(0)} km/h ({sp.tier})</span>}
                </button>
              );
            })}
            {swings.length > 0 && <div style={{ ...note, marginTop: 4 }}>{swings.length} swing{swings.length === 1 ? '' : 's'} without the ball seen (turn on “Swings without the ball” to show them).</div>}
            <div style={{ ...note, marginTop: 4 }}>Speeds are rough estimates (side views only) and not yet checked against a radar. Court taps for speed from behind are in the lab for now.</div>
          </div>
        </>
      )}

      <div style={{ borderTop: '1px solid var(--cl-border-subtle)', paddingTop: 10 }}>
        <div style={label}>Generate video</div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={note}>Speed</span>
          {SPEEDS.map((s) => (
            <button key={s} disabled={busy} onClick={() => setSpeed(s)} style={{ ...btn, padding: '4px 10px', ...(speed === s ? { background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' } : null) }}>{s}×</button>
          ))}
        </div>
        <button style={{ ...btn, marginTop: 8, width: '100%', fontWeight: 700, background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' }} disabled={busy} onClick={() => void onGenerate()}>
          Generate
        </button>
        <div style={{ ...note, marginTop: 4 }}>{result && sameSection(result) ? 'Uses this analysis.' : 'Analyzes the section first, then generates.'} The video is silent for now.</div>
        {file && (
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <button style={btn} onClick={download}>Download</button>
            {shareFile && <button style={btn} onClick={() => void share()}>Share / Save</button>}
            <a href={file.url} target="_blank" rel="noreferrer" style={{ ...btn, textDecoration: 'none' }}>Open</a>
          </div>
        )}
      </div>
    </div>
  );
}

const note: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: 1.45, color: 'var(--cl-text-secondary)' };
const label: React.CSSProperties = { fontSize: 12, fontWeight: 700, margin: '0 0 6px', color: 'var(--cl-text-primary)' };
const btn: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 13, minHeight: 32 };
const rowBtn: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px', margin: '2px 0', borderRadius: 8, border: '1px solid var(--cl-border-subtle)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 12 };
