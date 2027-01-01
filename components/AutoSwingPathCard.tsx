'use client';

import React, { useEffect, useState } from 'react';
import type { AutoSwingPath } from '@/hooks/useAutoSwingPath';
import { aboutTime } from '@/lib/swingPath/range';

const TOUCH = 44;
/**
 * The toolbar row opens the card when the finger lifts; the browser's click for that same tap comes after, and lands on whatever is
 * under the finger by then: the card's own Close. So the card takes no touches for its first moment.
 */
const ARM_MS = 400;

/**
 * The small card of "Auto swing path". Not a full-screen dialog on purpose: the coach has to reach the timeline's green handles
 * while it is open. It sits at the top, over the picture, away from the timeline and the toolbar.
 */
export default function AutoSwingPathCard({ auto }: { auto: AutoSwingPath }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!auto.open) return;
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => { clearTimeout(t); setArmed(false); };
  }, [auto.open]);
  if (!auto.open) return null;
  const pct = Math.round(auto.progress * 100);
  const button: React.CSSProperties = {
    minHeight: TOUCH, padding: '0 16px', borderRadius: 11, fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer', touchAction: 'manipulation',
  };
  const plain: React.CSSProperties = { ...button, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)' };
  return (
    <div
      className="auto-swing-card"
      role="dialog"
      aria-label="Auto swing path"
      data-testid="auto-swing-card"
      style={{
        position: 'fixed', zIndex: 230, transform: 'translateX(-50%)', pointerEvents: armed ? 'auto' : 'none',
        top: 'calc(env(safe-area-inset-top, 0px) + 12px)', maxHeight: '60vh', overflowY: 'auto', boxSizing: 'border-box', borderRadius: 16, background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)',
        border: '1px solid var(--cl-border)', boxShadow: '0 12px 36px rgba(0,0,0,0.25)',
      }}
    >
      {/* A phone held sideways: the timeline starts at ~150 px, so the card becomes a low, wide strip above it. */}
      <style>{`
        .auto-swing-card{left:50%;width:min(340px,calc(100vw - 24px));padding:14px}
        /* Beside the phone's toolbar rail (73 px), not over it. */
        @media (max-width:600px){.auto-swing-card{left:calc(50% + 36px);width:calc(100vw - 93px)}}
        .auto-swing-row{margin-top:12px}
        @media (max-height:480px) and (orientation:landscape){
          .auto-swing-card{width:min(520px,calc(100vw - 330px));padding:8px 12px}
          .auto-swing-title{display:none}
          .auto-swing-body{display:flex;align-items:center;gap:12px}
          .auto-swing-text{flex:1;min-width:0}
          .auto-swing-row{margin-top:0;flex-shrink:0}
        }
      `}</style>
      <div className="auto-swing-title" style={{ fontSize: 15, fontWeight: 800 }}>Auto swing path</div>
      {auto.running ? (
        <div className="auto-swing-body">
          <div className="auto-swing-text">
          <div role="status" style={{ fontSize: 13, margin: '6px 0 8px', color: 'var(--cl-text-secondary)' }}>{`Following the racket… ${pct}%`}</div>
          <div role="progressbar" aria-label="Following the racket" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={{ height: 6, borderRadius: 3, background: 'var(--cl-border)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--cl-accent)' }} />
          </div>
          </div>
          <div className="auto-swing-row" style={{ display: 'flex' }}>
            <button type="button" data-testid="auto-swing-cancel" onClick={auto.cancel} style={{ ...plain, flex: 1 }}>Cancel</button>
          </div>
        </div>
      ) : auto.ask ? (
        <div>
          <div role="alert" data-testid="auto-swing-ask" style={{ fontSize: 13, lineHeight: 1.4, margin: '8px 0 0' }}>
            {`This device is slow for this: ${aboutTime(auto.ask.seconds)} for this section. Every second picture takes ${aboutTime(auto.ask.everySecond)} and is a little less exact. Keep this page open.`}
          </div>
          <div className="auto-swing-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" data-testid="auto-swing-half" onClick={() => auto.startWith(2)} style={{ ...button, flex: 1, border: 'none', background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill)' }}>Every second picture</button>
            <button type="button" data-testid="auto-swing-full" onClick={() => auto.startWith(1)} style={{ ...plain, flex: 1 }}>Every picture</button>
            <button type="button" onClick={auto.cancel} style={plain}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          {auto.strokes.length > 0 && (
            <div role="radiogroup" aria-label="Stroke" style={{ display: 'flex', gap: 6, overflowX: 'auto', marginTop: 8, paddingBottom: 2 }}>
              {auto.strokes.map((s) => {
                const on = s.n === auto.chosenStroke;
                return (
                  <button
                    key={s.n} type="button" role="radio" aria-checked={on} onClick={() => auto.pickStroke(s.n)}
                    style={{ ...plain, flexShrink: 0, padding: '0 12px', fontSize: 13, border: on ? '2px solid var(--cl-accent)' : '1px solid var(--cl-border)' }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}
          {auto.racket && (
            <div style={{ marginTop: 6 }}>
              {([['show', 'Show the racket on the video', auto.racket.show, auto.racket.setShow], ['speed', 'Racket head speed', auto.racket.speed, auto.racket.setSpeed]] as const).map(([k, label, on, set]) => (
                <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: TOUCH, fontSize: 14, cursor: 'pointer' }}>
                  <input type="checkbox" data-testid={`auto-swing-${k}`} checked={on} onChange={(e) => set(e.target.checked)} style={{ width: 20, height: 20, accentColor: 'var(--cl-accent)' }} />
                  {label}
                </label>
              ))}
              {auto.racket.speed && <div style={{ fontSize: 12, lineHeight: 1.4, color: 'var(--cl-text-secondary)' }}>As a share of the fastest moment found in this clip. The km/h is measured with the racket itself (68.5 cm), or with the court when it is marked in AI Analytics. Movement towards the camera is not seen, so the real speed can be higher.</div>}
            </div>
          )}
          <div className="auto-swing-body">
          <div className="auto-swing-text">
          {!auto.problem && <div data-testid="auto-swing-hint" style={{ fontSize: 13, lineHeight: 1.4, margin: '8px 0 0', color: 'var(--cl-text-secondary)' }}>{auto.hint}</div>}
          {auto.problem && <div role="alert" data-testid="auto-swing-problem" style={{ fontSize: 13, lineHeight: 1.4, marginTop: 8, fontWeight: 600 }}>{auto.problem}</div>}
          </div>
          <div className="auto-swing-row" style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={auto.close} style={plain}>Close</button>
            <button
              type="button" data-testid="auto-swing-start" disabled={!auto.check.ok} onClick={auto.start}
              style={{ ...button, flex: 1, border: 'none', background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill)', opacity: auto.check.ok ? 1 : 0.45, cursor: auto.check.ok ? 'pointer' : 'default' }}
            >
              Draw path
            </button>
          </div>
          </div>
        </>
      )}
    </div>
  );
}
