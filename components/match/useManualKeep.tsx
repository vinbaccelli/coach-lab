'use client';

/**
 * Keeps the match of the manual recorder on this device after every tap, and offers it again after a reload, a closed tab or a crash.
 * OFF by default: with MANUAL_KEEP_ON false nothing is written or shown. To try it: /match-report?try=match
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { canon, drop, keep, keptAll, localKey, readLocal, when, type Kept } from '@/lib/match/keep';
import { DRAFT_V, MANUAL_KEEP_ON, readDraft, stamp, type DraftTimes, type ManualDraft } from '@/lib/match/manualDraft';
import { formatFormattedScoreLine } from '@/lib/tennis/matchFormat';
import { tryFeature } from '@/lib/tryFeature';

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const btn = { minHeight: 48, padding: '0 14px', borderRadius: 12, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)', fontSize: 15, fontWeight: 700, cursor: 'pointer' } as const;
const box = { border: '1px solid var(--cl-border)', borderRadius: 14, padding: 14, margin: '0 0 14px', background: 'var(--cl-bg-panel)', color: 'var(--cl-text-primary)' } as const;

export function useManualKeep(phase: 'setup' | 'record' | 'summary', draft: Omit<ManualDraft, 'phase'>, restore: (d: ManualDraft) => void): { on: boolean; notice: ReactNode } {
  const [on, setOn] = useState(false), [list, setList] = useState<Kept[]>([]), [failed, setFailed] = useState(false), [said, setSaid] = useState<string | null>(null);
  const id = useRef<string | null>(null), times = useRef<DraftTimes>({ startedAt: 0, points: [] }), tab = useRef(''), last = useRef(''), seen = useRef(0), turn = useRef(0), put = useRef(restore);
  put.current = restore;
  const refresh = useCallback(() => { void keptAll('manual').then(setList); }, []);
  useEffect(() => { tab.current = newId(); if (MANUAL_KEEP_ON || tryFeature('match')) { setOn(true); refresh(); } }, [refresh]);

  // Saved after every change while recording and in the summary; a match starts when the recorder leaves its first page.
  const text = phase === 'setup' ? '' : canon({ ...draft, phase });
  useEffect(() => {
    if (!on) return;
    if (!text) { if (id.current) { id.current = null; last.current = ''; setFailed(false); refresh(); } return; }
    if (text === last.current) return;
    if (!id.current) { id.current = newId(); times.current = { startedAt: Date.now(), points: [] }; setSaid(null); void navigator.storage?.persist?.().catch(() => false); }
    last.current = text;
    const now = Date.now(), d = JSON.parse(text) as ManualDraft, mine = ++turn.current;
    times.current = stamp(times.current, d.points.length, now); seen.current = now;
    void keep({ v: 1, kind: 'manual', id: id.current, savedAt: now, tab: tab.current, state: { v: DRAFT_V, draft: d, times: times.current } }).kept.then((ok) => { if (turn.current === mine) setFailed(!ok); });
  }, [on, text, refresh]);

  const take = useCallback((k: Kept): boolean => {
    const r = readDraft(k.state);
    if (!r) return false;
    id.current = k.id; times.current = r.times; seen.current = k.savedAt;
    // What was just read is not a change to save again (two tabs would answer each other for ever).
    last.current = r.lost ? '' : canon(r.draft);
    put.current(r.draft);
    setSaid(r.lost ? `${r.lost} point${r.lost === 1 ? '' : 's'} at the end could not be read. The score is counted up to there: enter the rest again.` : null);
    return true;
  }, []);

  // The same match open in two tabs: the one looked at takes over what the other has done.
  useEffect(() => {
    if (!on) return;
    const catchUp = () => { const k = id.current && readLocal('manual', id.current); if (k && k.tab !== tab.current && k.savedAt > seen.current) take(k); };
    const other = (e: StorageEvent) => { if (id.current ? e.key === localKey('manual', id.current) : e.key?.startsWith(localKey('manual', ''))) { if (id.current) catchUp(); else refresh(); } };
    const back = () => { if (document.visibilityState === 'visible') catchUp(); };
    window.addEventListener('storage', other); document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('storage', other); document.removeEventListener('visibilitychange', back); };
  }, [on, take, refresh]);
  useEffect(() => { if (!failed) return; const ask = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask); }, [failed]);

  if (!on) return { on, notice: null };
  if (phase !== 'setup') return { on, notice: (
    <>
      {failed && <p role="alert" style={{ ...box, borderColor: 'var(--cl-destructive)', color: 'var(--cl-destructive-text)', fontSize: 14 }}>This match cannot be saved: the storage of this browser is full or switched off. Do not close or reload this page before you have finished and saved the report.</p>}
      {said && <p role="status" style={{ ...box, fontSize: 14 }}>{said}</p>}
    </>
  ) };
  const read = list.map((k) => ({ k, r: readDraft(k.state) }));
  const remove = (k: Kept, name: string) => { if (window.confirm(`Delete ${name}? This cannot be undone.`)) void drop('manual', k.id).then(refresh); };
  const row = ({ k, r }: (typeof read)[number], first: boolean) => {
    if (!r) return (
      <div key={k.id} style={box} data-testid="kept-broken">
        <p style={{ margin: '0 0 10px', fontSize: 14 }}>A match saved at {when(k.savedAt)} cannot be read by this version.</p>
        <button type="button" style={btn} onClick={() => remove(k, 'the match that cannot be read')}>Delete</button>
      </div>
    );
    const d = r.draft, names = `${d.playerName} – ${d.opponentName}`, from = when(r.times.startedAt || k.savedAt), n = d.points.length;
    return (
      <div key={k.id} style={box} data-testid="kept">
        {first && <p style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 800 }}>{d.phase === 'summary' ? `Open the finished match from ${from}?` : `Continue the match from ${from}?`}</p>}
        <p style={{ margin: '0 0 10px', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{names}{first ? '' : `, ${from}`}<br /><span style={{ color: 'var(--cl-text-secondary)' }}>{formatFormattedScoreLine(d.board, d.format, { player: d.playerName, opponent: d.opponentName })} · {n} point{n === 1 ? '' : 's'}</span></p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button type="button" style={{ ...btn, background: 'var(--cl-action-primary)', color: 'var(--cl-text-on-fill)' }} onClick={() => { take(k); }}>{d.phase === 'summary' ? 'Open' : 'Continue'}</button>
          <button type="button" style={btn} onClick={() => remove(k, `the match ${names}`)}>Delete</button>
        </div>
      </div>
    );
  };
  return { on, notice: !read.length ? null : (
    <>
      {row(read[0], true)}
      {read.length > 1 && <details style={{ margin: '0 0 14px' }}><summary style={{ fontSize: 14, fontWeight: 600, cursor: 'pointer', minHeight: 32 }}>Older matches on this device ({read.length - 1})</summary><div style={{ paddingTop: 8 }}>{read.slice(1).map((q) => row(q, false))}</div></details>}
    </>
  ) };
}
