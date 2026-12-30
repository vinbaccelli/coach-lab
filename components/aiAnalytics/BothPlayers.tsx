'use client';

/**
 * AI Analytics, both players (?try=players, OFF by default): the second skeleton, the two rows and the two maps. Its own state and its own pass over
 * the clip (lib/analytics/players); the analysis of the followed player is only read. With the switch off none of this is mounted.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Repeat, Trash2, Users, X, Loader2 } from 'lucide-react';
import type { AnalyticsResult } from '@/lib/analytics/runAnalysis';
import type { AiOverlayDraw } from '@/lib/analytics/overlay';
import { asFloorCalibration, type CameraCalibration } from '@/lib/analytics/calibration/camera';
import type { ManualBall } from '@/lib/analytics/manualBall';
import { getAiAnalytics, setAiAnalytics } from '@/lib/analytics/store';
import { nearBox, PlayersError, readPlayers, type PlayersProblem, type PlayersResult } from '@/lib/analytics/players/readPlayers';
import { SOLE } from '@/lib/analytics/players/position';
import { playerAt, twoPlayers, type TwoPlayers } from '@/lib/analytics/players/match';
import { drawFarSkeleton, drawPlayers, farPoseAt, layoutRects, panelLayout, playerName, playersLayout } from '@/lib/analytics/players/drawPlayers';
import type { Contact } from '@/lib/analytics/sound/joinHits';
import { sameAnalysis } from '@/lib/analytics/placeBounces';
import type { Rect } from '@/lib/analytics/players/court';

const WHY: Record<PlayersProblem, string> = {
  'no sound': 'The other player’s hits were not heard in this clip, so they cannot be followed.',
  'no court': 'The marked court does not show the other side. Film from behind and mark the far baseline too.',
  'no engine': 'This device could not start the skeleton.',
  'no near player': 'The near player is never seen whole in this section.',
  frozen: 'This device showed one frozen picture. Close other apps and try again.',
};

/** Both datasets for what is on screen: the user's own bounces and strokes win, as everywhere else. */
export function twoPlayersOf(shown: AnalyticsResult, read: PlayersResult | null, cal: CameraCalibration, manual: ManualBall, ends: readonly number[], slow: number): TwoPlayers {
  const heard = shown.contacts ?? [];
  const near: Contact[] = shown.shots.filter((s) => s.n).map((s) => ({ t: s.t, who: 'near', kind: s.kind, sound: true, arm: true, ball: true, sure: 1, shot: null }));
  const own = manual.bounces, found = shown.ball.events.filter((e) => e.kind === 'bounce' && !own.some((b) => Math.abs(b.t - e.t) < 0.2 * slow));
  return twoPlayers({ cal: asFloorCalibration(cal), contacts: [...near, ...heard.filter((c) => c.who === 'far')], near: shown.poses, far: read, bounces: [...found, ...own], ends, slow, sole: SOLE });
}

export interface BothPlayers { two: TwoPlayers | null; read: PlayersResult | null; ends: number[]; /** Drawn over the picture: the second skeleton; in the generated video also the card and the maps. */ overlay: (view: 'screen' | 'video') => AiOverlayDraw | null; /** What the data column keeps clear of in the video. */ avoid: (w: number, h: number) => Rect[] }

/** `on` false (the switch is off): nothing is computed and nothing is drawn. */
export function useBothPlayers(on: boolean, result: AnalyticsResult | null, shown: AnalyticsResult | null, cal: CameraCalibration | null, manual: ManualBall, slow: number, stored: { players?: PlayersResult | null; ends?: number[] }): BothPlayers {
  const read = on && stored.players && sameAnalysis(stored.players.of, result) ? stored.players : null;
  const ends = useMemo(() => (on ? stored.ends ?? [] : []), [on, stored.ends]);
  const two = useMemo(() => (on && shown && cal && read ? twoPlayersOf(shown, read, cal, manual, ends, slow) : null), [on, shown, cal, read, manual, ends, slow]);
  // Where both players were (shares of the picture), so that the maps are put where nobody is.
  const bodies = useMemo(() => {
    if (!two || !read || !shown) return [];
    const out: Rect[] = [];
    for (const list of [shown.poses, read.poses]) for (let i = 0; i < list.length; i += 6) { const b = nearBox([list[i]], list[i].t); if (b) out.push({ x: b.x / shown.w, y: b.y / shown.h, w: b.w / shown.w, h: b.h / shown.h }); }
    return out;
  }, [two, read, shown]);
  const overlay = useCallback((view: 'screen' | 'video'): AiOverlayDraw | null => (!two || !read || !shown ? null : (ctx, t, map) => {
    if (t < shown.start - 0.05 || t > shown.end + 1.5) return;
    ctx.save(); ctx.translate(map.dx, map.dy); ctx.scale(map.sx, map.sy);
    ctx.beginPath(); ctx.rect(0, 0, shown.w, shown.h); ctx.clip();
    const kps = farPoseAt(read.poses, t, slow);
    if (kps) drawFarSkeleton(ctx, kps, playerAt('far', t, ends), 1 / Math.max(1e-6, map.sx));
    if (view === 'video') drawPlayers(ctx, two, t, playersLayout(shown.w, shown.h, bodies), ends);
    ctx.restore();
  }), [two, read, shown, ends, slow, bodies]);
  const avoid = useCallback((w: number, h: number) => (two ? layoutRects(playersLayout(w, h, bodies)) : []), [two, bodies]);
  return { two, read, ends, overlay, avoid };
}

type RowProps = { sl: boolean; icon: React.ReactNode; label: string; sub?: string | null; active?: boolean; disabled?: boolean; onPress: () => void; testId?: string };

export default function BothPlayersSection({ Row, sl, videoSrc, result, cal, both, slow, busy, getCurrentTime, onSeek, onMark }: {
  Row: React.ComponentType<RowProps>; sl: boolean; videoSrc: string; result: AnalyticsResult; cal: CameraCalibration | null; both: BothPlayers; slow: number; busy: boolean;
  getCurrentTime: () => number; onSeek: (t: number) => void; onMark: () => void;
}) {
  const [run, setRun] = useState<{ frac: number; stage: string } | null>(null), [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null), canvas = useRef<HTMLCanvasElement | null>(null), wrap = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const { two, read, ends } = both;
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { abort.current?.abort(); setError(null); }, [videoSrc, result.frames]); // not on `result`: bounces are added to it while the other player is read
  const drawn = !!two;
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const see = () => setWidth(el.clientWidth); see();
    const o = new ResizeObserver(see); o.observe(el);
    return () => o.disconnect();
  }, [drawn]);
  const layout = useMemo(() => (width > 60 ? panelLayout(width) : null), [width]);
  useEffect(() => {
    const c = canvas.current; if (!c || !layout || !two) return;
    const k = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(width * k); c.height = Math.round(layout.h * k);
    const g = c.getContext('2d'); if (!g) return;
    g.setTransform(k, 0, 0, k, 0, 0); drawPlayers(g, two, Infinity, layout, ends);
  }, [layout, two, ends, width]);

  const start = async () => {
    if (!cal) { onMark(); return; }
    const ac = new AbortController(); abort.current = ac;
    setError(null); setRun({ frac: 0, stage: 'Getting ready for the other player…' });
    try {
      const r = await readPlayers(videoSrc, result, asFloorCalibration(cal), { signal: ac.signal, slow, onProgress: (frac, stage) => { if (!ac.signal.aborted) setRun({ frac, stage }); } });
      if (!ac.signal.aborted && sameAnalysis(getAiAnalytics().result, result)) setAiAnalytics({ players: r });
    } catch (e) { if (!ac.signal.aborted) setError(e instanceof PlayersError ? WHY[e.problem] : 'The other player could not be read.'); }
    finally { if (abort.current === ac) { abort.current = null; setRun(null); } }
  };
  const heard = (result.contacts ?? []).some((c) => c.who === 'far');
  return (
    <div data-testid="aa-players" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <Row sl={sl} testId="aa-players-read" icon={run ? <Loader2 size={18} className="animate-spin" /> : <Users size={18} />} label={read ? 'Both players: read again' : 'Both players'} active={!!read}
        sub={run ? `${run.stage} ${Math.round(run.frac * 100)}%` : !cal ? 'tap to mark the court' : !heard ? 'the other player was not heard' : read ? `other player seen in ${Math.round((100 * read.found) / Math.max(1, read.looked))}% of the pictures` : 'adds the other player'}
        disabled={busy || !!run || (!!cal && !heard)} onPress={() => void start()} />
      {run && <Row sl={sl} testId="aa-players-cancel" icon={<X size={18} />} label="Cancel" onPress={() => abort.current?.abort()} />}
      {error && <p role="alert" style={{ ...note, color: '#c62828' }}>{sl ? error : '!'}</p>}
      {two && sl && (
        <>
          <div ref={wrap} style={{ width: '100%' }}>
            <canvas ref={canvas} role="img" style={{ width: '100%', height: layout?.h ?? 0, display: 'block' }}
              aria-label={two.rows.map((r) => `${playerName(r.player, ends)}: ${r.hits} hits, ${r.forehands} forehands, ${r.backhands} backhands, ${r.landedIn} of ${r.landed} seen landings in`).join('. ')} />
          </div>
          <p style={note}>Filled = in, hollow = out. Far player: depth is good to about 1 m.</p>
          <Row sl={sl} testId="aa-players-ends" icon={<Repeat size={18} />} label="They changed ends here" sub={ends.length ? `marked at ${ends.map((e) => `${e.toFixed(1)} s`).join(', ')}` : 'at the moment on screen'} onPress={() => setAiAnalytics({ ends: [...ends, getCurrentTime()].sort((a, b) => a - b) })} />
          {ends.length > 0 && <Row sl={sl} testId="aa-players-ends-clear" icon={<Trash2 size={18} />} label="Forget the changes of ends" onPress={() => setAiAnalytics({ ends: [] })} />}
          <details data-testid="aa-players-hits" style={note}>
            <summary style={{ cursor: 'pointer', minHeight: 28 }}>Every hit</summary>
            {two.hits.map((h) => {
              const land = two.landings.find((x) => x.hit === h.id), back = h.stand ? (h.side === 'near' ? -h.stand.court.y : h.stand.court.y - 23.77) : null;
              return (
                <button key={h.id} type="button" onClick={() => onSeek(Math.max(0, h.t))} style={hitRow}>
                  <b>{playerName(h.player, ends)}</b> {h.kind === 'unknown' ? 'hit' : h.kind} {h.t.toFixed(2)} s
                  {back !== null ? ` · ${h.stand!.depthErrM > 0.5 ? '≈ ' : ''}${Math.abs(back).toFixed(1)} m ${back >= 0 ? 'behind the line' : 'inside the court'}` : ' · place not seen'}
                  {land ? ` · ${land.inside ? 'in' : 'out'}` : ''}
                </button>
              );
            })}
            {two.refused.map((t) => (
              <button key={`no-${t}`} type="button" data-testid="aa-players-refused" onClick={() => onSeek(Math.max(0, t))} style={{ ...hitRow, color: 'var(--cl-text-secondary)' }}>Heard at {t.toFixed(2)} s, not counted: the picture shows no swing</button>
            ))}
          </details>
        </>
      )}
    </div>
  );
}

const note: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: 1.45, color: 'var(--cl-text-secondary)' };
const hitRow: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', minHeight: 36, padding: '6px 8px', margin: '2px 0', borderRadius: 8, border: '1px solid var(--cl-border-subtle)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', cursor: 'pointer', fontSize: 12 };
