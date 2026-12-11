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
 *  - the section is the timeline's green handles (the same section AI Track and Metrics use);
 *  - the skeleton is drawn with the app's AI Track skeleton look (Canvas drawSkeletonOverlay), and Generate can
 *    also carry the coach's drawings and data column (Canvas drawExportOverlay), like the Metrics export.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { runAnalysis, type AnalysisProgress } from '@/lib/analytics/runAnalysis';
import { makeAnalyticsOverlay, makeCourtOverlay, analyticsPoseAt, EFFECTS, KIND_SHORT, type AiOverlayDraw, type AiOverlayOptions } from '@/lib/analytics/overlay';
import type { CanvasHandle } from '@/components/Canvas';
import CourtMarkDialog, { type MarkFrame } from '@/components/aiAnalytics/CourtMarkDialog';
import { calibrateCamera, MARK_LABELS } from '@/lib/analytics/calibration/camera';
import type { ColumnRow } from '@/lib/exportOverlay';
import { bindAiAnalyticsVideo, getAiAnalytics, setAiAnalytics, subscribeAiAnalytics } from '@/lib/analytics/store';
import { estimateSpeed } from '@/lib/analytics/speed';
import { exportEditedVideo } from '@/lib/cropExport';
import { exportQualityOptions } from '@/lib/exportEstimate';
import { drawVideoWatermark } from '@/lib/videoWatermark';

const SPEEDS = [1, 0.5, 0.25, 0.1] as const;

export interface AiAnalyticsPanelProps {
  /** The uploaded video file's URL, or null (YouTube / embedded / nothing loaded). */
  videoSrc: string | null;
  /** Why this video cannot be analysed (shown instead of the controls), if it cannot. */
  blockedReason?: string | null;
  /** Current time of the main video. */
  getCurrentTime: () => number;
  /** Seek the main video (paused) to t. */
  onSeek: (t: number) => void;
  /** Play / pause the main video at a rate (review). */
  onPlay: (rate: number) => void;
  onPause: () => void;
  /** A still of the video's current frame, for marking the court. */
  getFrame: () => MarkFrame | null;
  /** Hand the canvas a read-only draw function (null = draw nothing). */
  setOverlay: (draw: AiOverlayDraw | null) => void;
  /** The timeline's section (null = the whole video). */
  section: { start: number; end: number } | null;
  /** The canvas's export overlay: the coach's drawings, the AI Track skeleton look and the data column. */
  drawExportOverlay: CanvasHandle['drawExportOverlay'];
  /** The coach's own data-column rows for the export. */
  getLiveColumn: () => { rows: readonly ColumnRow[]; title: string };
}

type Phase = 'idle' | 'analyzing' | 'rendering' | 'done' | 'error';

export default function AiAnalyticsPanel({ videoSrc, blockedReason, getCurrentTime, onSeek, onPlay, onPause, getFrame, setOverlay, section: tlSection, drawExportOverlay, getLiveColumn }: AiAnalyticsPanelProps) {
  useEffect(() => { bindAiAnalyticsVideo(videoSrc); }, [videoSrc]);
  const st = useSyncExternalStore(subscribeAiAnalytics, getAiAnalytics, getAiAnalytics);
  const result = st.src === videoSrc ? st.result : null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{ label: string; frac: number }>({ label: '', frac: 0 });
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [file, setFile] = useState<{ url: string; name: string; blob: Blob } | null>(null);
  const [rate, setRate] = useState<(typeof SPEEDS)[number]>(0.25);
  const [playing, setPlaying] = useState(false);
  const [incDrawings, setIncDrawings] = useState(true);
  const [incColumn, setIncColumn] = useState(false);
  const resultVideoRef = useRef<HTMLVideoElement | null>(null);
  // What Generate was asked for and what the renderer did, so a video that is not the length of the selection says why.
  const [report, setReport] = useState<{ start: number; end: number; asked: number; used: number | null; lines: string[] } | null>(null);
  const [fileSec, setFileSec] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = phase === 'analyzing' || phase === 'rendering';

  // Effects on the canvas while this panel is open; nothing once it closes.
  const court = st.court;
  const cal = useMemo(() => calibrateCamera(court.marks), [court.marks]);
  const [markOpen, setMarkOpen] = useState(false);
  const draw = useMemo(() => (result ? makeAnalyticsOverlay(result, st.options, cal) : cal && st.options.courtLines ? makeCourtOverlay(cal) : null), [result, st.options, cal]);
  useEffect(() => { setOverlay(draw); }, [draw, setOverlay]);
  useEffect(() => () => setOverlay(null), [setOverlay]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);
  useEffect(() => () => { onPause(); }, [onPause]);
  useEffect(() => { if (resultVideoRef.current) resultVideoRef.current.playbackRate = rate; }, [rate, file]);

  // The section is the timeline's green handles; none set = the whole video.
  const section = useMemo(() => ({ start: tlSection ? tlSection.start : null, end: tlSection ? tlSection.end : null }), [tlSection]);

  // Review: play the section on the video at the chosen speed, looping back to its start.
  const reviewStart = result?.start ?? section.start ?? 0;
  const reviewEnd = result?.end ?? section.end ?? Infinity;
  useEffect(() => {
    if (!playing) return;
    let raf = 0; let restarting = false;
    const tick = () => {
      const t = getCurrentTime();
      if (!restarting && (t >= reviewEnd - 0.03 || t < reviewStart - 0.2)) {
        restarting = true;
        onSeek(reviewStart);
        window.setTimeout(() => { restarting = false; onPlay(rate); }, 200);
      }
      raf = requestAnimationFrame(tick);
    };
    onPlay(rate);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); };
  }, [playing, rate, reviewStart, reviewEnd, getCurrentTime, onSeek, onPlay]);
  const togglePlay = () => { if (playing) { setPlaying(false); onPause(); } else { onSeek(reviewStart); window.setTimeout(() => setPlaying(true), 150); } };
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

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
    setReport(null); setFileSec(null);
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
      // The skeleton, the coach's drawings and the data column come from the canvas's own export overlay (the same
      // drawing code as the Metrics export); the ball effects come from ours. The analysed player's pose is
      // preferred over any stored AI Track, so the skeleton is the player the analysis followed.
      setPlaying(false); onPause();
      const fx = makeAnalyticsOverlay(r, { ...st.options, skeleton: false }, cal);
      const frozen = drawExportOverlay(null, r.start, 1, 1, { skeleton: false, drawings: false });
      const col = incColumn && st.options.skeleton ? getLiveColumn() : null;
      const diagLines: string[] = [];
      const out = await exportEditedVideo(src, {
        trim: { start: r.start, end: r.end },
        onDiag: (m) => { if (diagLines.length < 60 && /render start|speed probe|audio|no frame|stalled|ended/i.test(m)) diagLines.push(m); },
        maxHeight: quality.maxHeight,
        videoBitsPerSecond: quality.videoBitsPerSecond,
        signal: ac.signal,
        pauseWhenHidden: true,
        playbackRate: speed,
        includeAudio: false,
        drawOverlay: (ctx, t, w, h) => {
          drawExportOverlay(ctx, t, w, h, {
            skeleton: st.options.skeleton,
            drawings: incDrawings,
            frozen,
            preferLivePose: true,
            livePose: (tt) => analyticsPoseAt(r!, tt),
            ...(col ? { dataColumn: { ownRows: col.rows, title: col.title } } : null),
          });
          fx(ctx, t, { dx: 0, dy: 0, sx: w / r!.w, sy: h / r!.h });
          drawVideoWatermark(ctx, w, h);
        },
        onRenderProgress: (f) => setProgress({ label: 'Generating the video…', frac: f }),
      });
      if (ac.signal.aborted) { setPhase('idle'); return; }
      setReport({ start: r.start, end: r.end, asked: speed, used: out.ok ? out.rate ?? null : null, lines: diagLines });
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
        <div style={note}>
          {section.start !== null && section.end !== null
            ? `${section.start.toFixed(2)} s – ${section.end.toFixed(2)} s (the green handles on the timeline)`
            : 'Whole video. Drag the green handles on the timeline to analyze only one section.'}
        </div>
      </div>

      <div>
        <div style={label}>Court and net</div>
        <div style={note}>
          {cal
            ? `Marked: ${cal.floorMarks} floor marks, error ${cal.rmsPx.toFixed(1)} px${cal.P ? `; net height from ${cal.raisedMarks} net marks` : '; net height not marked'}.${cal.worst.px > 4 ? ` Check: ${MARK_LABELS[cal.worst.name]} (${cal.worst.px.toFixed(0)} px off).` : ''}`
            : 'Not marked. Marking the court (and the net) is needed for the ball placement map, net clearance and speed from behind. Pause the video on a frame that shows the lines first.'}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          <button style={btn} disabled={busy} onClick={() => setMarkOpen(true)}>{cal ? 'Edit marks' : 'Mark court and net'}</button>
          {court.marks.length > 0 && <button style={btn} disabled={busy} onClick={() => setAiAnalytics({ court: { ...court, marks: [] } })}>Clear marks</button>}
        </div>
        {cal && (
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
            <input type="checkbox" checked={st.options.courtLines} onChange={(e) => setOpt('courtLines', e.target.checked)} /> Show the court and net lines on the video (to check the marks)
          </label>
        )}
        <label style={{ ...note, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          Filmed in slow motion? How many times slower than real life:
          <input type="number" min={1} max={40} step={0.5} value={court.slowFactor} disabled={busy}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setAiAnalytics({ court: { ...court, slowFactor: Math.min(40, Math.max(1, v)) } }); }}
            style={{ width: 64, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--cl-border)' }} />
          <span>(1 = normal speed; iPhone 240 fps played at 30 fps = 8)</span>
        </label>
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
          {result.stoppedEarly && <p role="alert" style={{ ...note, color: '#c62828' }}>This device stopped delivering video frames at {result.end.toFixed(1)} s, so only the part up to there was analysed. Try again, or select a shorter section.</p>}
          <div style={note}>{shots.length} shots · {result.ball.segments.length} ball flights · {result.ball.events.filter((e) => e.kind === 'bounce').length} bounces</div>
          <div>
            <div style={label}>Effects</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {EFFECTS.map((e) => (
                <label key={e.label} style={{ display: 'flex', gap: 6, alignItems: 'center', opacity: e.ready ? 1 : 0.55 }}>
                  <input type="checkbox" disabled={!e.ready || !e.key || (e.key === 'courtLines' && !cal)} checked={e.ready && e.key ? st.options[e.key] : false} onChange={(ev) => e.key && setOpt(e.key, ev.target.checked)} />
                  <span>{e.label}{e.note ? <span style={{ ...note, marginLeft: 4 }}>({e.note})</span> : null}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <div style={label}>Review</div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={{ ...btn, minWidth: 74 }} disabled={busy} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
              {SPEEDS.map((s2) => (
                <button key={s2} onClick={() => setRate(s2)} style={{ ...btn, padding: '4px 10px', ...(rate === s2 ? { background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' } : null) }}>{s2}×</button>
              ))}
            </div>
            <div style={{ ...note, marginTop: 4 }}>Plays the section on the video with the effects above, and loops. The effects switch on and off live.</div>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 6 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={incDrawings} onChange={(e) => setIncDrawings(e.target.checked)} /> Include my drawings
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={incColumn} onChange={(e) => setIncColumn(e.target.checked)} /> Include the data column (needs the skeleton)
          </label>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={note}>Video speed</span>
          {SPEEDS.map((s) => (
            <button key={s} disabled={busy} onClick={() => setSpeed(s)} style={{ ...btn, padding: '4px 10px', ...(speed === s ? { background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' } : null) }}>{s}×</button>
          ))}
        </div>
        <button style={{ ...btn, marginTop: 8, width: '100%', fontWeight: 700, background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' }} disabled={busy} onClick={() => void onGenerate()}>
          Generate
        </button>
        <div style={{ ...note, marginTop: 4 }}>{result && sameSection(result) ? 'Uses this analysis and the effects switched on above.' : 'Analyzes the section first, then generates.'} The video is silent for now.</div>
        {file && (
          <div style={{ marginTop: 8 }}>
            <video ref={resultVideoRef} src={file.url} controls playsInline loop style={{ width: '100%', borderRadius: 8, background: '#000' }}
              onLoadedMetadata={(e) => { const d = e.currentTarget.duration; setFileSec(Number.isFinite(d) ? d : null); }} />
            {report && (() => {
              const selected = report.end - report.start;
              const used = report.used ?? report.asked;
              const expected = selected / used;
              const short = fileSec !== null && Math.abs(fileSec - expected) > Math.max(0.5, 0.04 * expected);
              return (
                <div style={{ ...note, marginTop: 6, color: short ? '#c62828' : undefined }}>
                  Selected {report.start.toFixed(2)}–{report.end.toFixed(2)} s ({selected.toFixed(1)} s) at {used}× → should be {expected.toFixed(1)} s.
                  {fileSec !== null ? ` Generated: ${fileSec.toFixed(1)} s.` : ' Generated length not readable by this browser.'}
                  {report.used !== null && report.used !== report.asked ? ` This device could not play at ${report.asked}×; it used ${report.used}×.` : ''}
                  {short && (
                    <details style={{ marginTop: 4 }}>
                      <summary style={{ cursor: 'pointer' }}>The video is not the length selected. Details to send to Vin</summary>
                      <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, margin: '4px 0' }}>{[`selected ${report.start.toFixed(3)}-${report.end.toFixed(3)} s, asked ${report.asked}x, used ${used}x, generated ${fileSec?.toFixed(2)} s`, ...report.lines].join('\n')}</pre>
                      <button style={btn} onClick={() => { try { void navigator.clipboard.writeText(document.querySelector('details[open] pre')?.textContent ?? ''); } catch { /* copy by hand */ } }}>Copy</button>
                    </details>
                  )}
                </div>
              );
            })()}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
              <span style={note}>Preview speed</span>
              {SPEEDS.map((s2) => (
                <button key={s2} onClick={() => setRate(s2)} style={{ ...btn, padding: '4px 10px', ...(rate === s2 ? { background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill, #fff)', borderColor: 'var(--cl-accent)' } : null) }}>{s2}×</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              <button style={btn} onClick={download}>Download</button>
              {shareFile && <button style={btn} onClick={() => void share()}>Share / Save</button>}
              <a href={file.url} target="_blank" rel="noreferrer" style={{ ...btn, textDecoration: 'none' }}>Open</a>
            </div>
          </div>
        )}
      </div>
      {markOpen && (
        <CourtMarkDialog getFrame={getFrame} marks={court.marks}
          onSave={(marks) => { setAiAnalytics({ court: { ...court, marks } }); setMarkOpen(false); }}
          onClose={() => setMarkOpen(false)} />
      )}
    </div>
  );
}

const note: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: 1.45, color: 'var(--cl-text-secondary)' };
const label: React.CSSProperties = { fontSize: 12, fontWeight: 700, margin: '0 0 6px', color: 'var(--cl-text-primary)' };
const btn: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 13, minHeight: 32 };
const rowBtn: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px', margin: '2px 0', borderRadius: 8, border: '1px solid var(--cl-border-subtle)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 12 };
