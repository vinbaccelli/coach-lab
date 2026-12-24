'use client';

/** The two strips under the video: the whole match, and a close look at two minutes of it with every hit heard. Tap = go there. */
import { memo, useRef, type PointerEvent } from 'react';
import type { MatchDoc } from '@/lib/match/matchDoc';
import css from './match.module.css';

export const SIDE_COLOR = { A: '#007AFF', B: '#1D1D1F' } as const;
const OPEN = '#FF9500', ASIDE = '#B4B4BA';
const CLOSE_S = 120;

function Strip({ doc, from, to, height, now, selected, close, onSeek, onPoint, onAside }: {
  doc: MatchDoc; from: number; to: number; height: number; now: number; selected: number | null; close: boolean;
  onSeek: (t: number) => void; onPoint: (id: number) => void; onAside: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null), span = Math.max(1, to - from);
  const at = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return from + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span; };
  const tap = (e: PointerEvent) => {
    const t = at(e), slack = (span / (box.current?.clientWidth || 300)) * 8;
    const p = doc.points.find((q) => t >= q.start - slack && t <= q.end + slack);
    if (p) { onPoint(p.id); return; }
    const i = close ? doc.aside.findIndex((q) => t >= q.start - slack && t <= q.end + slack) : -1;
    if (i >= 0) onAside(i); else onSeek(t);
  };
  const x = (t: number) => ((t - from) / span) * 100;
  const box01 = (a: number, b: number) => ({ left: `${x(a)}%`, width: `max(${close ? 10 : 2}px, ${((b - a) / span) * 100}%)` });
  const inside = (a: number, b: number) => b >= from && a <= to;
  return (
    <div ref={box} className={css.strip} style={{ height }} onPointerDown={tap} data-testid={close ? 'strip-close' : 'strip-all'} role="presentation">
      {doc.aside.filter((q) => inside(q.start, q.end)).map((q, i) => <i key={`a${i}`} style={{ position: 'absolute', top: '35%', height: '30%', borderRadius: 3, background: ASIDE, ...box01(q.start, q.end) }} />)}
      {doc.points.filter((q) => inside(q.start, q.end)).map((q) => (
        <i key={q.id} style={{ position: 'absolute', top: close ? 4 : 2, bottom: close ? 4 : 2, borderRadius: 4, background: q.winner ? SIDE_COLOR[q.winner] : OPEN, outline: q.id === selected ? '2px solid #FF3B30' : undefined, outlineOffset: 1, ...box01(q.start, q.end) }} />
      ))}
      {close && doc.hits.filter((h) => h.p >= 0.5 && inside(h.t, h.t)).map((h, i) => <i key={`h${i}`} style={{ position: 'absolute', top: '40%', bottom: '40%', width: 2, marginLeft: -1, left: `${x(h.t)}%`, background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,.45)' }} />)}
      <i style={{ position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1, left: `${x(now)}%`, background: '#FF3B30' }} />
    </div>
  );
}

function MatchStrip(p: { doc: MatchDoc; length: number; now: number; selected: number | null; onSeek: (t: number) => void; onPoint: (id: number) => void; onAside: (i: number) => void }) {
  const from = Math.max(0, Math.min(p.now - CLOSE_S / 2, p.length - CLOSE_S)), to = Math.min(p.length, from + CLOSE_S);
  return (
    <div className={css.strips}>
      {p.length > CLOSE_S && <Strip {...p} from={0} to={p.length} height={16} close={false} />}
      <Strip {...p} from={from} to={Math.max(to, from + 1)} height={34} close />
    </div>
  );
}
export default memo(MatchStrip);
