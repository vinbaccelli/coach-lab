'use client';

/**
 * AI Analytics: "Is the skeleton over the player?" before the skeleton pass, like AI Track (the coach's request, 2026-12-30).
 * Shows the skeleton found on one picture; yes = AI Track follows that person; no = tap the right one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LockTarget, TrackKp } from '@/lib/aiTrackLock';
import type { AiOverlayDraw } from '@/lib/analytics/overlay';
import { lockFor, pickPerson, type Point } from '@/lib/analytics/playerCheck';

export type FoundPlayers = { t: number; people: TrackKp[][]; available: boolean; w: number; h: number };
export type FindPlayers = (t: number, quality: 'fast' | 'balanced' | 'max', around?: Point) => Promise<FoundPlayers>;

type Ask = { kind: 'looking' } | { kind: 'ask'; kps: TrackKp[]; t: number; tap: Point | null; w: number; h: number } | { kind: 'tap'; why: string };
type Answer = 'yes' | 'no' | 'skip' | 'cancel' | (Point & { time: number });

const BONES: Array<[string, string]> = [
  ['left_shoulder', 'right_shoulder'], ['left_shoulder', 'left_elbow'], ['left_elbow', 'left_wrist'], ['right_shoulder', 'right_elbow'],
  ['right_elbow', 'right_wrist'], ['left_shoulder', 'left_hip'], ['right_shoulder', 'right_hip'], ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'], ['left_knee', 'left_ankle'], ['right_hip', 'right_knee'], ['right_knee', 'right_ankle'],
];

function skeletonDraw(kps: TrackKp[]): AiOverlayDraw {
  const by = new Map(kps.filter((k) => k.score >= 0.3).map((k) => [k.name, k]));
  return (ctx, _t, map) => {
    ctx.save();
    ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    for (const [a, b] of BONES) {
      const p = by.get(a), q = by.get(b);
      if (!p || !q) continue;
      ctx.beginPath(); ctx.moveTo(map.dx + p.x * map.sx, map.dy + p.y * map.sy); ctx.lineTo(map.dx + q.x * map.sx, map.dy + q.y * map.sy); ctx.stroke();
    }
    ctx.restore();
  };
}

export function usePlayerCheck(o: {
  find?: FindPlayers; setPicker: (pick: ((p: { x: number; y: number; time: number }) => void) | null, cursor?: string) => void;
  onPause: () => void; onShow?: () => void; onDone?: () => void;
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const answer = useRef<((a: Answer) => void) | null>(null);
  const reply = (a: Answer) => answer.current?.(a);
  const opts = useRef(o);
  opts.current = o;

  const tapping = ask?.kind === 'tap';
  const { setPicker } = o;
  useEffect(() => {
    if (!tapping) return;
    setPicker((p) => answer.current?.({ x: p.x, y: p.y, time: p.time }), 'crosshair');
    return () => setPicker(null);
  }, [tapping, setPicker]);
  useEffect(() => () => answer.current?.('cancel'), []);

  /** null = run without a locked player (as before). Throws an AbortError when the coach cancels. */
  const check = useCallback(async (start: number, end: number | null, quality: 'fast' | 'balanced' | 'max', tapped: Point | null, signal: AbortSignal): Promise<LockTarget | null> => {
    const { find, onPause, onShow, onDone } = opts.current;
    if (!find) return null;
    const stop = () => new DOMException('Cancelled', 'AbortError');
    const wait = () => new Promise<Answer>((resolve) => {
      const onAbort = () => answer.current?.('cancel');
      signal.addEventListener('abort', onAbort, { once: true });
      answer.current = (a) => { answer.current = null; signal.removeEventListener('abort', onAbort); resolve(a); };
    });
    const later = [0, 0.5, 1.5, 3].map((d) => start + d).filter((t) => t === start || end === null || t <= end);
    try {
      onPause(); onShow?.();
      setAsk({ kind: 'looking' });
      let found: FoundPlayers | null = null;
      for (const t of later) {
        found = await find(t, quality, tapped ?? undefined);
        if (signal.aborted) throw stop();
        if (!found.available) return null; // the model did not load: AI Track says so itself
        if (pickPerson(found.people, tapped, found) >= 0) break;
      }
      let tap = tapped;
      for (;;) {
        const i = found ? pickPerson(found.people, tap, found) : -1;
        const next: Ask = found && i >= 0
          ? { kind: 'ask', kps: found.people[i], t: found.t, tap, w: found.w, h: found.h }
          : { kind: 'tap', why: 'I found no skeleton there. Tap the player, on this moment or another one.' };
        const reply = wait();
        setAsk(next);
        const a = await reply;
        if (a === 'cancel') throw stop();
        if (a === 'skip') return null;
        if (a === 'yes' && next.kind === 'ask') return lockFor(next.kps, next.t, next.tap, next);
        if (a === 'no') {
          const tapped2 = wait();
          setAsk({ kind: 'tap', why: 'Tap the player to follow.' });
          const b = await tapped2;
          if (b === 'cancel') throw stop();
          if (b === 'skip') return null;
          if (typeof b === 'string') continue;
          tap = { x: b.x, y: b.y };
          setAsk({ kind: 'looking' });
          found = await find(Math.min(Math.max(b.time, start), end ?? b.time), quality, tap);
        } else if (typeof a !== 'string') {
          tap = { x: a.x, y: a.y };
          setAsk({ kind: 'looking' });
          found = await find(Math.min(Math.max(a.time, start), end ?? a.time), quality, tap);
        }
        if (signal.aborted) throw stop();
      }
    } finally { answer.current = null; setAsk(null); onDone?.(); }
  }, []);

  const draw = ask?.kind === 'ask' ? skeletonDraw(ask.kps) : null;
  const button = (label: string, a: Answer, primary = false) => (
    <button key={label} type="button" onClick={() => reply(a)}
      style={{ flex: 1, minHeight: 44, padding: '8px 10px', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer', border: 'none', background: primary ? 'var(--cl-accent)' : 'rgba(255,255,255,.18)', color: '#fff' }}>
      {label}
    </button>
  );
  const bar = ask && typeof document !== 'undefined' ? createPortal(
    <div role="dialog" aria-label="Check the player" data-testid="aa-player-check"
      style={{ position: 'fixed', left: 8, right: 8, bottom: 'calc(8px + env(safe-area-inset-bottom, 0px))', zIndex: 10000, maxWidth: 420, margin: '0 auto', padding: 12, borderRadius: 14, background: 'rgba(20,20,22,.94)', color: '#fff' }}>
      <div style={{ fontSize: 15, fontWeight: 700, textAlign: 'center' }}>
        {ask.kind === 'looking' ? 'Looking for the player…' : ask.kind === 'ask' ? 'Is the skeleton over the player?' : ask.why}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        {ask.kind === 'ask' && [button('Yes ✓', 'yes', true), button('No, tap the player', 'no')]}
        {ask.kind === 'tap' && button('Continue without', 'skip')}
        {button('Cancel', 'cancel')}
      </div>
    </div>, document.body) : null;

  return { check, draw, bar };
}
