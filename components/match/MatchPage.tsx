'use client';

/**
 * The match page (/match?try=match). A video file is opened on the device, its sound is searched for points, and the user says who won each one.
 * Only those count: the score, the points list and the statistics come from the user's decisions (lib/match/matchDoc.ts). Saved after every tap.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tryFeature } from '@/lib/tryFeature';
import { fingerprintBlob } from '@/lib/analytics/persist';
import { findPoints } from '@/lib/match/findPoints';
import { nearHits } from '@/lib/match/guess';
import { winnerHint } from '@/lib/match/hint';
import { listenToMatch } from '@/lib/match/listen';
import { add, decide, joinNext, matchStartsAt, nearNow, newDoc, oddBreaks, remove, scoreOf, setEnd, setShots, setStart, shotsOf, split, takeBack, withFound, type MatchDoc, type MatchPoint, type Scored } from '@/lib/match/matchDoc';
import { allMatches, fromFile, loadMatch, loadSpot, loadUndo, mirrorMatch, removeMatch, savedAt, savedMatches, saveMatch, saveSpot, saveUndo, storageKeyOf, toFile, type SavedMatch } from '@/lib/match/matchStore';
import { when } from '@/lib/match/keep';
import { applyUndo, UNDO_MAX, undoStep, type UndoStep } from '@/lib/match/undo';
import { strokesFromPoses, strokesSeen, withLandings } from '@/lib/match/pictures';
import { FORMATS, pointWords, setWords, type Pair, type Score, type Side } from '@/lib/match/score';
import CourtMarkDialog, { type MarkFrame } from '@/components/aiAnalytics/CourtMarkDialog';
import MatchStrip, { SIDE_COLOR } from './MatchStrip';
import MatchDashboard from './MatchDashboard';
import css from './match.module.css';

/** Shown before the first and after the last hit of a point. */
const LEAD_S = 1.5, TAIL_S = 1.8;
const clock = (t: number) => { const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}:` : ''}${h ? String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`; };

/** The hits of the player near the camera in this point, the faulted serves too. */
function heardNear(d: MatchDoc, p: MatchPoint) {
  const s = scoreOf(d).before.get(p.id), near = nearNow(d, s);
  if (!near || !s?.server) return [];
  const faults = near === s.server ? d.hits.filter((h) => p.faults.some((t) => Math.abs(h.t - t) < 0.01)) : [];
  return [...faults, ...nearHits(p.hits, near === s.server)];
}

async function openFile(file: File): Promise<{ src: string; duration: number; mp4: boolean }> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer()), src = URL.createObjectURL(file);
  const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
  try {
    const duration = await new Promise<number>((res, rej) => {
      v.onerror = () => rej(new Error('This browser cannot open this video.'));
      // A recording made in a browser says its length only after a jump to its end.
      v.onloadedmetadata = () => { if (Number.isFinite(v.duration)) res(v.duration); else { v.ondurationchange = () => { if (Number.isFinite(v.duration)) res(v.duration); }; v.currentTime = 1e7; } };
      v.src = src;
    });
    return { src, duration, mp4: String.fromCharCode(...head.subarray(4, 8)) === 'ftyp' };
  } catch (e) { URL.revokeObjectURL(src); throw e; } finally { v.onloadedmetadata = v.ondurationchange = v.onerror = null; v.removeAttribute('src'); v.load(); }
}

function Board({ doc, s }: { doc: MatchDoc; s: Score }) {
  const pts = pointWords(s);
  return (
    <table className={css.board} data-testid="board"><tbody>
      {(['A', 'B'] as const).map((x, i) => (
        <tr key={x}>
          <td><i className={css.dot} style={{ background: SIDE_COLOR[x] }} />{doc.names[x]}{s.winner === x ? ' ✓' : ''}</td>
          <td style={{ padding: 0 }}>{s.server === x && <span role="img" aria-label="serves" title={`serves from the ${s.from ?? 'side the receiver chooses'}`}>🎾</span>}</td>
          {s.sets.map((q, k) => <td key={k} className={css.past} title={setWords(q)}>{q.matchTiebreak && q.tiebreak ? q.tiebreak[i] : q.games[i]}</td>)}
          {!s.winner && <><td>{s.games[i]}</td><td className={css.pts}>{pts[i]}</td></>}
        </tr>
      ))}
    </tbody></table>
  );
}

const PointList = memo(function PointList({ doc, scored, selected, onPick }: { doc: MatchDoc; scored: Scored; selected: number | null; onPick: (id: number) => void }) {
  const odd = useMemo(() => new Set(oddBreaks(doc, scored)), [doc, scored]);
  if (!doc.points.length) return <p className={css.p}>No points yet.</p>;
  return (
    <ol className={css.list} data-testid="points">
      {doc.points.map((p, i) => {
        const w = scored.played.get(p.id), n = shotsOf(p), g = w?.after;
        const head = w?.wonGame && !w.late ? (w.wonSet ? `Set: ${setWords(g!.sets[g!.sets.length - 1])}` : `Games ${g!.games.join('-')}`) : null;
        return (
          <li key={p.id}>
            {odd.has(p.id) && <p className={css.warn} style={{ padding: '6px 8px' }}>Long break before this point, but the score says the game is not over. A point may be missing or too many.</p>}
            <button type="button" className={`${css.item} ${p.id === selected ? css.itemOn : ''}`} onClick={() => onPick(p.id)}>
              <span style={{ color: 'var(--cl-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{clock(p.start)}</span>
              <span className={css.grow}>
                <b>{i + 1}.</b> {p.winner ? <><i className={css.dot} style={{ background: SIDE_COLOR[p.winner], marginLeft: 4 }} />{doc.names[p.winner]}</> : <span style={{ color: 'var(--cl-warning-text)' }}>Who won?</span>}
                {w?.late && <span className={css.small}> after the match, not counted</span>}
              </span>
              <span className={css.small}>{n === null ? '' : `${n} shot${n === 1 ? '' : 's'}`}{w && !w.late && !w.wonGame ? ` · ${pointWords(w.after).join('-')}` : ''}</span>
            </button>
            {head && <div className={css.game}>{head}</div>}
          </li>
        );
      })}
    </ol>
  );
});

function Num({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return <input className={css.field} aria-label={label} type="number" inputMode="numeric" min={0} max={9} value={value} onChange={(e) => onChange(Math.max(0, Math.min(9, Math.floor(Number(e.target.value) || 0))))} />;
}

function Setup({ doc, change }: { doc: MatchDoc; change: (f: (d: MatchDoc) => MatchDoc) => void }) {
  const s = doc.startScore, games = s.games ?? [0, 0], sets = s.sets ?? [];
  const setPair = (key: 'games' | number, i: 0 | 1, v: number) => change((d) => {
    const put = (p: Pair): Pair => (i === 0 ? [v, p[1]] : [p[0], v]);
    return { ...d, startScore: key === 'games' ? { ...d.startScore, games: put(d.startScore.games ?? [0, 0]) } : { ...d.startScore, sets: (d.startScore.sets ?? []).map((q, k) => (k === key ? put(q) : q)) } };
  });
  return (
    <div style={{ display: 'grid', gap: 12 }} data-testid="setup">
      <div className={css.two}>
        {(['A', 'B'] as const).map((x) => (
          <label key={x} className={css.label}><span><i className={css.dot} style={{ background: SIDE_COLOR[x] }} />{x === 'A' ? 'Player 1' : 'Player 2'}</span>
            <input className={css.field} maxLength={40} defaultValue={doc.names[x].match(/^Player [12]$/) ? '' : doc.names[x]} placeholder="Name" onBlur={(e) => { const v = e.target.value.trim() || (x === 'A' ? 'Player 1' : 'Player 2'); if (v !== doc.names[x]) change((d) => ({ ...d, names: { ...d.names, [x]: v } })); }} />
          </label>
        ))}
      </div>
      <div className={css.label}>Who serves first in the video?
        <div className={css.two}>{(['A', 'B'] as const).map((x) => <button key={x} type="button" aria-pressed={doc.first === x} className={`${css.btn} ${doc.first === x ? css.on : ''}`} onClick={() => change((d) => ({ ...d, first: x }))}>{doc.names[x]}</button>)}</div>
      </div>
      <div className={css.label}>Who starts near the camera?
        <div className={css.three}>{(['A', 'B', null] as const).map((x) => <button key={String(x)} type="button" aria-pressed={doc.near === x} className={`${css.btn} ${doc.near === x ? css.on : ''}`} onClick={() => change((d) => ({ ...d, near: x }))}>{x ? doc.names[x] : 'From the side, or not sure'}</button>)}</div>
      </div>
      <div className={css.label}>Left-handed?
        <div className={css.two}>{(['A', 'B'] as const).map((x) => <button key={x} type="button" aria-pressed={!!doc.left?.[x]} className={`${css.btn} ${doc.left?.[x] ? css.on : ''}`} onClick={() => change((d) => ({ ...d, left: { ...d.left, [x]: !d.left?.[x] }, pictures: {} }))}>{doc.names[x]}: {doc.left?.[x] ? 'left' : 'right'}</button>)}</div>
      </div>
      <label className={css.label}>Match
        <select className={css.field} value={doc.formatId} onChange={(e) => { const f = FORMATS.find((q) => q.id === e.target.value)!; change((d) => ({ ...d, formatId: f.id, format: { ...f.format, noAd: d.format.noAd } })); }}>{FORMATS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
      </label>
      <label className={css.tick}><input type="checkbox" checked={doc.format.noAd} onChange={(e) => { const noAd = e.target.checked; change((d) => ({ ...d, format: { ...d.format, noAd } })); }} />No advantage (one point decides at 40-40)</label>
      <details>
        <summary style={{ fontSize: 14, fontWeight: 600, minHeight: 32, cursor: 'pointer' }}>The video starts later in the match</summary>
        <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
          {sets.map((q, k) => <div key={k} className={css.label}>Set {k + 1}<div className={css.two}><Num label={`Set ${k + 1}, ${doc.names.A}`} value={q[0]} onChange={(v) => setPair(k, 0, v)} /><Num label={`Set ${k + 1}, ${doc.names.B}`} value={q[1]} onChange={(v) => setPair(k, 1, v)} /></div></div>)}
          <div className={css.label}>Games in the set being played<div className={css.two}><Num label={`Games, ${doc.names.A}`} value={games[0]} onChange={(v) => setPair('games', 0, v)} /><Num label={`Games, ${doc.names.B}`} value={games[1]} onChange={(v) => setPair('games', 1, v)} /></div></div>
          <div className={css.two}>
            <button type="button" className={css.btn} disabled={sets.length >= doc.format.sets - 1} onClick={() => change((d) => ({ ...d, startScore: { ...d.startScore, sets: [...(d.startScore.sets ?? []), [6, 4]] } }))}>Add a finished set</button>
            <button type="button" className={css.btn} disabled={!sets.length} onClick={() => change((d) => ({ ...d, startScore: { ...d.startScore, sets: (d.startScore.sets ?? []).slice(0, -1) } }))}>Remove it</button>
          </div>
        </div>
      </details>
    </div>
  );
}

export default function MatchPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<SavedMatch[]>([]);
  const [key, setKey] = useState<string | null>(null);
  const [doc, setDoc] = useState<MatchDoc | null>(null);
  const [video, setVideo] = useState<{ src: string; mp4: boolean; file: File } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [listening, setListening] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<'points' | 'numbers' | 'match'>('match');
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fast, setFast] = useState(false);
  const [kept, setKept] = useState(true);
  const [undo, setUndo] = useState<UndoStep[]>([]);
  const [marking, setMarking] = useState(false);
  const [reading, setReading] = useState<{ done: number; of: number; frac: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** What the last tap did, in a few words. */
  const [said, setSaid] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null), stopAt = useRef<number | null>(null), listen = useRef<AbortController | null>(null), read = useRef<AbortController | null>(null);
  const docRef = useRef<MatchDoc | null>(null), keyRef = useRef<string | null>(null);
  docRef.current = doc; keyRef.current = key;
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selected;
  const undoRef = useRef<UndoStep[]>([]);
  undoRef.current = undo;
  /** When this tab last saved or read the match: a newer one in the browser comes from another tab. */
  const seenAt = useRef(0), keptRef = useRef(true);
  keptRef.current = kept;

  /** Where to put the video once it is open. */
  const goTo = useRef<number | null>(null);
  const listSaved = useCallback(() => { setSaved(savedMatches()); void allMatches().then(setSaved); }, []);
  useEffect(() => { setAllowed(tryFeature('match')); listSaved(); }, [listSaved]);
  useEffect(() => () => { listen.current?.abort(); read.current?.abort(); }, []);
  useEffect(() => { const src = video?.src; return () => { if (src) URL.revokeObjectURL(src); }; }, [video]);

  /** Every change goes through here: kept in the browser at once. */
  const store = useCallback((k: string, d: MatchDoc) => {
    const at = seenAt.current = Date.now(), now = saveMatch(k, d, undefined, at);
    if (now) setKept(true);
    // The second place answers a moment later; only when both refuse is the work not safe.
    void mirrorMatch(k, d, at).then((ok) => { if (seenAt.current === at) setKept(now || ok); });
  }, []);
  const put = useCallback((next: MatchDoc) => { docRef.current = next; setDoc(next); if (keyRef.current) store(keyRef.current, next); }, [store]);
  const keepUndo = useCallback((u: UndoStep[]) => { setUndo(u); if (keyRef.current) saveUndo(keyRef.current, u); }, []);
  /** The same video open in two tabs: the one looked at takes over what the other has done, so neither writes over the other. */
  const catchUp = useCallback(() => {
    const k = keyRef.current;
    if (!k || !docRef.current || savedAt(k) <= seenAt.current) return;
    const d = loadMatch(k);
    if (d) { docRef.current = d; setDoc(d); seenAt.current = savedAt(k); setUndo(loadUndo(k)); setSelected((s) => (d.points.some((p) => p.id === s) ? s : null)); }
  }, []);
  useEffect(() => {
    const other = (e: StorageEvent) => { if (keyRef.current && e.key === storageKeyOf(keyRef.current)) catchUp(); };
    const back = () => { if (document.visibilityState === 'visible') catchUp(); else leave(); };
    // A name still being typed is kept too.
    const leave = () => { if (keyRef.current && player.current) saveSpot(keyRef.current, { selected: selectedRef.current, t: player.current.currentTime }); (document.activeElement as HTMLElement | null)?.blur?.(); };
    const ask = (e: BeforeUnloadEvent) => { if (keyRef.current && docRef.current?.points.length && !keptRef.current) e.preventDefault(); };
    window.addEventListener('storage', other); document.addEventListener('visibilitychange', back); window.addEventListener('pagehide', leave); window.addEventListener('beforeunload', ask);
    return () => { window.removeEventListener('storage', other); document.removeEventListener('visibilitychange', back); window.removeEventListener('pagehide', leave); window.removeEventListener('beforeunload', ask); };
  }, [catchUp]);
  const change = useCallback((f: (d: MatchDoc) => MatchDoc) => {
    const d = docRef.current;
    if (!d) return;
    const next = f(d);
    if (next === d) return;
    keepUndo([...undoRef.current.slice(1 - UNDO_MAX), undoStep(d, next, selected)]);
    put(next);
  }, [put, keepUndo, selected]);
  const goBack = useCallback(() => {
    const last = undoRef.current[undoRef.current.length - 1], d = docRef.current;
    if (!last || !d) return;
    keepUndo(undoRef.current.slice(0, -1)); setSaid('Taken back.');
    put(applyUndo(d, last)); setSelected(last.selected);
  }, [keepUndo, put]);

  const seek = useCallback((t: number, until: number | null = null, play = false) => {
    const v = player.current;
    setNow(t);
    if (!v) return;
    stopAt.current = until; v.currentTime = Math.max(0, t);
    if (play) void v.play().catch(() => { /* the user presses play */ }); else v.pause();
  }, []);
  const show = useCallback((id: number | null, play = true, d: MatchDoc | null = docRef.current) => {
    setSelected(id);
    const p = d?.points.find((q) => q.id === id);
    if (p) seek(Math.max(0, p.start - LEAD_S), p.end + TAIL_S, play);
  }, [seek]);
  /** On a phone the question is above the list: go back up to it. */
  const toTop = useCallback(() => window.requestAnimationFrame(() => {
    if (window.innerWidth >= 900) return;
    // On a small phone the tabs go under the video too, so that both names are in reach.
    const tabs = window.innerHeight < 700 && window.innerHeight > 520 ? top.current?.querySelector('[role=tablist]')?.getBoundingClientRect().height ?? 0 : 0;
    top.current?.closest('main')?.scrollTo({ top: tabs ? tabs + 10 : 0 });
  }), []);
  const pick = useCallback((id: number) => { setTab('points'); show(id); toTop(); }, [show, toTop]);

  const listenNow = useCallback(async (file: File, mp4: boolean) => {
    const d = docRef.current;
    if (!d) return;
    listen.current?.abort();
    const ac = new AbortController(); listen.current = ac;
    setListening(0); setNote(null);
    const heard = await listenToMatch(file, d.duration, mp4, { signal: ac.signal, onProgress: setListening }).catch(() => null);
    if (ac.signal.aborted) return;
    setListening(null);
    if (!heard) { setNote('The sound of this video cannot be read. Mark the points yourself: Add a point, then Start here and End here.'); return; }
    const hits = heard.hits, found = findPoints(hits), next = withFound(docRef.current!, hits, found);
    put(next); keepUndo([]); // an older state knows nothing of the points found
    const first = next.points.find((p) => !p.winner);
    const lost = heard.unread.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(', ');
    if (lost) setNote(`The sound could not be read from ${lost}. Points there are missing: add them yourself, or try Look for points again.`);
    if (first) { setSelected((s) => s ?? first.id); } else if (!lost) setNote(found.left.length ? `No points found. ${found.left.length} rallies were put aside (warm-up or practice, grey on the strip): tap one to take it.` : 'No points found. Mark them yourself with Add a point.');
  }, [put, keepUndo]);

  const stopListening = () => { listen.current?.abort(); setListening(null); setNote('Stopped. Start it again under Match, Look for points again; or mark the points yourself.'); };

  const open = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setOpening(true); setError(null); setNote(null);
    listen.current?.abort(); read.current?.abort(); read.current = null;
    try {
      if (/\.json$/i.test(file.name)) {
        const c = fromFile(await file.text());
        if (!c) throw new Error('This file is not a saved match.');
        if (loadMatch(c.key) && !window.confirm('This match is already saved here. Replace it with the copy from the file?')) return;
        keyRef.current = c.key; setKey(c.key); setVideo(null); setSelected(null); setTab('points'); put(c.doc); keepUndo([]);
        setNote('To watch the points, open the same video again.');
        return;
      }
      const [v, k] = await Promise.all([openFile(file), fingerprintBlob(file)]);
      const best = (await allMatches()).find((m) => m.key === k), old = best?.doc ?? null, spot = old ? loadSpot(k) : null, d = old ?? newDoc(file.name, v.duration);
      keyRef.current = k; docRef.current = d;
      setKey(k); setDoc(d); setVideo({ src: v.src, mp4: v.mp4, file }); setUndo(old ? loadUndo(k) : []); seenAt.current = best?.savedAt ?? Date.now(); setNow(spot?.t ?? 0); setListening(null); goTo.current = spot?.t ?? null; setReading(null);
      setSelected((d.points.find((p) => p.id === spot?.selected) ?? d.points.find((p) => !p.winner) ?? d.points[0])?.id ?? null);
      setTab(old && d.points.length ? 'points' : 'match');
      if (old) setKept(true); else store(k, d);
      if (old && d.points.length) setNote(best?.lost ? `Your work is back, except ${best.lost} point${best.lost === 1 ? '' : 's'} that could not be read.` : 'Your work on this match is back.');
      if (!d.heard) void listenNow(file, v.mp4);
    } catch (e) { setError(e instanceof Error ? e.message : 'The video could not be opened.'); } finally { setOpening(false); }
  }, [listenNow, put, keepUndo, store]);
  /** Score and statistics of a saved match, without its video. */
  const look = (m: SavedMatch) => { setKey(m.key); keyRef.current = m.key; docRef.current = m.doc; setDoc(m.doc); setVideo(null); setSelected(null); setUndo(loadUndo(m.key)); seenAt.current = m.savedAt; setKept(true); setTab('points'); setNote('To watch the points, open the same video again.'); };
  const copy = () => { if (!doc || !key) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toFile(key, doc)], { type: 'application/json' })); a.download = `${doc.names.A} - ${doc.names.B}.json`.replace(/[\\/:*?"<>|]/g, ' '); a.click(); window.setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  const close = () => { if (!kept && !window.confirm('This match is not saved on this device. Close it anyway?')) return; keyRef.current = null; listen.current?.abort(); read.current?.abort(); setDoc(null); setKey(null); setVideo(null); setNote(null); setListening(null); setReading(null); listSaved(); };

  const scored = useMemo(() => (doc ? scoreOf(doc) : null), [doc]);
  const point = doc?.points.find((p) => p.id === selected) ?? null, place = point && doc ? doc.points.indexOf(point) : -1;
  const before = point && scored ? scored.before.get(point.id) : undefined;
  const guess = useMemo(() => {
    if (!doc || !point || point.winner || !before) return null;
    const seen = doc.pictures[point.id]?.strokes, last = seen?.[seen.length - 1], end = point.hits[point.hits.length - 1]?.t;
    const landed = last && end !== undefined && Math.abs(last.t - end) < 0.4 ? last.land : null;
    return winnerHint({ hits: point.hits, faults: point.faults.length, server: before.server, near: nearNow(doc, before), landed }, doc.names);
  }, [doc, point, before]);

  const nextOpen = (d: MatchDoc, from: number) => d.points.find((p) => !p.winner && p.start > from) ?? d.points.find((p) => !p.winner) ?? null;
  const won = (side: Side) => {
    if (!doc || !point) return;
    change((d) => decide(d, point.id, side)); setSaid(`Point ${place + 1}: ${doc.names[side]}. To correct it, tap it in the list, or Undo.`);
    // A correction stays where it is; a new decision goes on to the next open point.
    const q = point.winner ? null : nextOpen({ ...doc, points: doc.points.filter((p) => p.id !== point.id) }, point.start);
    if (q) show(q.id, !!video); else if (!point.winner) player.current?.pause();
  };
  const drop = () => { if (!doc || !point) return; const q = nextOpen({ ...doc, points: doc.points.filter((p) => p.id !== point.id) }, point.start); change((d) => remove(d, point.id)); setSaid(`Point ${place + 1} removed. It is grey on the strip now: tap it to take it back.`); if (q) show(q.id, !!video); else setSelected(null); };
  const step = (k: 1 | -1) => { if (!doc?.points.length) return; const i = place < 0 ? 0 : Math.min(doc.points.length - 1, Math.max(0, place + k)); show(doc.points[i].id, !!video); };
  const at = () => player.current?.currentTime ?? now;
  const addHere = () => { if (!doc) return; const r = add(doc, at()); change(() => r.doc); setSelected(r.id); stopAt.current = null; };
  const aside = useCallback((i: number) => { const d = docRef.current; if (!d) return; const r = takeBack(d, i); if (r.id < 0) return; change(() => r.doc); setTab('points'); show(r.id, true, r.doc); toTop(); }, [change, show, toTop]);
  const toggle = () => { const v = player.current; if (!v) return; if (!v.paused) { v.pause(); return; } stopAt.current = null; void v.play().catch(() => {}); };
  const onStrip = useCallback((t: number) => { setSelected(null); seek(t, null, false); }, [seek]);

  // On a computer: 1 and 2 = who won, space, arrows, S and E, U.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (!doc || marking || e.metaKey || e.ctrlKey || e.altKey || el?.closest('input, select, textarea, summary') || (e.key === ' ' && el?.closest('button'))) return;
    const act: Record<string, () => void> = { '1': () => won('A'), '2': () => won('B'), ' ': toggle, ArrowRight: () => step(1), ArrowLeft: () => step(-1), u: goBack, s: () => point && change((d) => setStart(d, point.id, at())), e: () => point && change((d) => setEnd(d, point.id, at())), x: drop, a: addHere };
    const f = act[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (f) { e.preventDefault(); f(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);

  const getFrame = (): MarkFrame | null => {
    const v = player.current;
    if (!v?.videoWidth) return null;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    return { canvas: c, nativeW: v.videoWidth, nativeH: v.videoHeight };
  };
  /** Only ever started by a tap. `landings`: also the slow reading, for where the balls landed. */
  const readPictures = async (ids: number[], landings = false) => {
    if (!video || !ids.length || read.current) return;
    player.current?.pause();
    const ac = new AbortController(), of = keyRef.current; read.current = ac;
    setNote(null); setReading({ done: 0, of: ids.length, frac: 0 });
    let blind = 0;
    try {
      const { posesAtHits } = await import('@/lib/match/readStrokes');
      for (let i = 0; i < ids.length && !ac.signal.aborted; i++) {
        const start = docRef.current!, p = start.points.find((q) => q.id === ids[i]);
        if (!p) continue;
        const near = heardNear(start, p), side = nearNow(start, scoreOf(start).before.get(p.id));
        if (!near.length || !side) { blind++; continue; }
        const serves = [...p.faults, ...(p.hits.length ? [p.hits[0].t] : [])];
        const step = (frac: number) => setReading({ done: i, of: ids.length, frac });
        const seen = await posesAtHits(video.src, near.map((h) => h.t), { signal: ac.signal, onProgress: (f) => step(landings ? 0.1 * f : f) });
        let got = strokesFromPoses(seen.poses, near, serves, start.marks, start.left?.[side] ? 'left' : 'right', seen.ms);
        if (landings) {
          const { runAnalysis } = await import('@/lib/analytics/runAnalysis');
          const a = await runAnalysis(video.src, { start: Math.max(0, p.start - 1), end: p.end + 2 }, { signal: ac.signal, onProgress: (q) => step(0.1 + 0.9 * q.frac) });
          got = withLandings(got, strokesSeen(a, start.hits, near, serves, start.marks));
        }
        const d = docRef.current, same = d?.points.find((q) => q.id === p.id);
        // Another video opened, or this point's times changed meanwhile: what was read no longer fits.
        if (d && !ac.signal.aborted && keyRef.current === of && same && same.start === p.start && same.end === p.end) put({ ...d, pictures: { ...d.pictures, [p.id]: got } });
      }
      if (blind && !ac.signal.aborted) setNote(`${blind === 1 ? 'One point has' : `${blind} points have`} no hit heard of the player near the camera: nothing to read there.`);
    } catch (e) { if (!ac.signal.aborted) setNote(e instanceof Error ? e.message : 'The pictures could not be read.'); } finally { if (read.current === ac) { read.current = null; setReading(null); } }
  };
  const stopReading = () => { read.current?.abort(); read.current = null; setReading(null); };

  if (allowed === null) return null;
  if (!allowed) return <div className={css.narrow}><h1 className={css.h1}>Match</h1><p className={css.p}>This page is not open yet.</p></div>;

  if (!doc || !scored) {
    return (
      <div className={css.narrow}>
        <h1 className={css.h1}>Match</h1>
        <p className={css.p}>Open the video of a match. The points are looked for in its sound; you say who won each one, and the score follows. The video stays on this device.</p>
        <label className={`${css.btn} ${css.dark} ${css.file}`}>{opening ? 'Opening…' : 'Open a video'}<input type="file" accept="video/*,.mov,.mp4,.webm,.json" disabled={opening} data-testid="file" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {error && <p className={css.bad} role="alert">{error}</p>}
        {saved.length > 0 && (
          <section className={css.card}>
            <h2 className={css.title}>Continue the match from {when(saved[0].savedAt)}?</h2>
            <p className={css.small}>Everything you decided is kept. To watch it, open the same video again.</p>
            {saved.map((m, i) => {
              const s = scoreOf(m.doc);
              return (
                <div key={m.key} className={css.row} data-testid="saved">
                  <div className={css.grow} style={{ fontSize: 14, overflowWrap: 'anywhere' }}><b>{m.doc.names.A} – {m.doc.names.B}</b><br /><span className={css.small}>{[...s.now.sets.map(setWords), ...(s.now.winner ? [] : [s.now.games.join('-')])].join(', ')} · {s.open} open · {m.doc.file} · {new Date(m.savedAt).toLocaleDateString()}</span></div>
                  <button type="button" className={css.btn} onClick={() => look(m)}>{i ? 'See score' : 'Continue'}</button>
                  <button type="button" className={css.btn} onClick={() => { if (window.confirm(`Delete the match ${m.doc.names.A} – ${m.doc.names.B}? This cannot be undone.`)) void removeMatch(m.key).then(listSaved); }}>Delete</button>
                </div>
              );
            })}
          </section>
        )}
      </div>
    );
  }

  const length = doc.duration || 1, done = doc.points.length - scored.open, shots = point ? shotsOf(point) : null;
  const unread = doc.points.filter((p) => p.winner && (!doc.pictures[p.id] || (doc.marks.length >= 4 && !doc.pictures[p.id].court))).map((p) => p.id);
  /** Seconds per stroke on this device, from the points already read. */
  const pace = (() => { const v = Object.values(doc.pictures).filter((q) => q.strokes.length); return v.length ? v.reduce((a, q) => a + q.ms, 0) / 1000 / v.reduce((a, q) => a + q.strokes.length, 0) : null; })();
  const seconds = pace === null ? null : pace * doc.points.filter((p) => unread.includes(p.id)).reduce((t, p) => t + Math.max(1, p.hits.length / 2), 0);
  const early = doc.points.filter((p) => !p.winner && p.end < now).length;

  return (
    <div className={css.page} ref={top}>
      <div className={css.left}>
        <div className={`${css.stage} ${tab === 'points' ? '' : css.loose}`}>
          {video ? (
            <video ref={player} src={video.src} onLoadedMetadata={(e) => { if (goTo.current !== null) { e.currentTarget.currentTime = goTo.current; goTo.current = null; } }} className={css.video} playsInline preload="auto" onClick={toggle} onPlay={(e) => { e.currentTarget.playbackRate = fast ? 2 : 1; setPlaying(true); }} onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => { const v = e.currentTarget; setNow(v.currentTime); if (stopAt.current !== null && v.currentTime >= stopAt.current) { stopAt.current = null; v.pause(); } }} />
          ) : (
            <div className={css.novideo}><label className={`${css.btn} ${css.file}`}>{opening ? 'Opening…' : 'Open the video'}<input type="file" accept="video/*,.mov,.mp4,.webm" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label></div>
          )}
          {video && (
            <div className={css.play}>
              <button type="button" className={css.btn} onClick={() => step(-1)} aria-label="Point before">⏮</button>
              <button type="button" className={css.btn} onClick={() => { stopAt.current = null; const v = player.current; if (v) v.currentTime = Math.max(0, v.currentTime - 3); }} aria-label="3 seconds back">−3 s</button>
              <button type="button" className={`${css.btn} ${css.dark}`} onClick={toggle}>{playing ? 'Pause' : 'Play'} {clock(now)}</button>
              <button type="button" className={`${css.btn} ${fast ? css.on : ''}`} aria-pressed={fast} onClick={() => { const f = !fast; setFast(f); if (player.current) player.current.playbackRate = f ? 2 : 1; }}>2×</button>
              <button type="button" className={css.btn} onClick={() => step(1)} aria-label="Next point">⏭</button>
            </div>
          )}
          <MatchStrip doc={doc} length={length} now={now} selected={selected} onSeek={onStrip} onPoint={pick} onAside={aside} />
        </div>

        <div className={`${css.body} ${tab === 'points' ? '' : css.away}`}>
          {!kept && <p className={css.bad} role="alert">Your work cannot be saved: this browser’s storage is full or switched off. <button type="button" className={css.btn} onClick={copy}>Save a copy</button></p>}
          {error && <p className={css.bad} role="alert">{error}</p>}
          {listening !== null && <div className={css.card}><p className={css.small}>Looking for the points in the sound… {Math.round(100 * listening)}%</p><div className={css.bar}><i style={{ width: `${100 * listening}%` }} /></div><button type="button" className={css.btn} data-testid="stop-listening" onClick={stopListening}>Stop</button></div>}
          {note && tab === 'points' && <p className={css.small} data-testid="note">{note}</p>}

          {scored.open > 0 && !done && <p className={css.small} data-testid="legend">Each orange bar is a point. Watch it, then tap who won.{doc.aside.length ? ' Grey: not taken for a point. Tap it to take it.' : ''}</p>}
          <section className={css.card}>
            <Board doc={doc} s={scored.now} />
            {scored.gaps > 0 && <p className={css.warn}>{scored.gaps} earlier point{scored.gaps === 1 ? ' is' : 's are'} still open: the score is not right yet.</p>}
          </section>

          {point ? (
            <section className={css.card} data-testid="review">
              <div className={css.row}>
                <h2 className={`${css.title} ${css.grow}`}>{point.winner ? `Point ${place + 1}` : 'Who won this point?'}</h2>
                <span className={css.small}>{place + 1} of {doc.points.length} · {done} done</span>
              </div>
              <div className={css.two}>
                {(['A', 'B'] as const).map((x) => (
                  <button key={x} type="button" style={doc.names[x].length > 14 ? { fontSize: 15 } : undefined} className={`${css.who} ${point.winner === x ? (x === 'A' ? css.whoA : css.whoB) : guess?.side === x ? css.whoGuess : ''}`} aria-pressed={point.winner === x} onClick={() => won(x)} data-testid={`won-${x}`}>
                    {doc.names[x]}{guess?.side === x && <small>perhaps</small>}
                  </button>
                ))}
              </div>
              {said && <p className={css.small} role="status" data-testid="said">{said}</p>}
              {guess && <p className={css.small} data-testid="hint">{guess.why}{guess.side ? ' It counts only when you tap.' : ''}</p>}
              <div className={css.row}>
                <span className={css.small}>{before?.server ? `${doc.names[before.server]} serves` : ''}{before?.from ? ` from the ${before.from}` : ''}{point.faults.length ? ' · after a fault or let' : ''}{point.doubts.length ? ` · check: ${point.doubts.join(', ')}` : ''}</span>
              </div>
              <div className={css.three}>
                <button type="button" className={css.btn} onClick={drop}>Not a point</button>
                <button type="button" className={css.btn} disabled={!undo.length} onClick={goBack}>Undo</button>
                <button type="button" className={css.btn} onClick={() => step(1)}>Next point</button>
              </div>
              {point.winner && scored.open > 0 && <button type="button" className={`${css.btn} ${css.dark}`} onClick={() => { const q = nextOpen(doc, point.start); if (q) show(q.id, !!video); }}>Go on: next open point</button>}
              <h3 className={css.title} style={{ fontSize: 14, marginTop: 4 }}>Fix this point</h3>
              <p className={css.small}>Stop the video at the right moment, then tap.</p>
              <div className={css.three}>
                <button type="button" className={css.btn} disabled={!video} onClick={() => change((d) => setStart(d, point.id, at()))}>Start here</button>
                <button type="button" className={css.btn} disabled={!video} onClick={() => { change((d) => setEnd(d, point.id, at())); stopAt.current = null; }}>End here</button>
                <button type="button" className={css.btn} disabled={!video || now <= point.start + 0.3 || now >= point.end - 0.3} onClick={() => change((d) => split(d, point.id, at()))}>Split here</button>
                <button type="button" className={css.btn} disabled={place >= doc.points.length - 1} onClick={() => change((d) => joinNext(d, point.id))}>Join with next</button>
                <button type="button" className={css.btn} onClick={addHere}>Add a point</button>
                <button type="button" className={css.btn} disabled={!early} onClick={() => { if (window.confirm(`Put the ${early} open point${early === 1 ? '' : 's'} before ${clock(at())} aside as warm-up?`)) change((d) => matchStartsAt(d, at())); }}>Match starts here</button>
              </div>
              <div className={css.row}>
                <span className={`${css.small} ${css.grow}`}>{clock(point.start)} to {clock(point.end)} · {shots === null ? 'no shots heard' : `${shots} shot${shots === 1 ? '' : 's'}`}{point.shots !== undefined ? ' (yours)' : ''}</span>
                <button type="button" className={css.btn} aria-label="One shot less" disabled={(shots ?? 0) <= 1} onClick={() => change((d) => setShots(d, point.id, (shots ?? 1) - 1))}>−</button>
                <button type="button" className={css.btn} aria-label="One shot more" onClick={() => change((d) => setShots(d, point.id, (shots ?? 0) + 1))}>+</button>
              </div>
            </section>
          ) : (
            <section className={css.card}>
              {said && <p className={css.small} role="status" data-testid="said">{said}</p>}
              <p className={css.p}>{doc.points.length ? scored.open ? `${scored.open} points are waiting for you.` : 'All points are decided.' : listening !== null ? 'You can fill in the names meanwhile.' : 'No points yet.'}</p>
              <div className={css.three}>
                <button type="button" className={`${css.btn} ${css.dark}`} disabled={!scored.open} onClick={() => { const q = nextOpen(doc, now); if (q) show(q.id, !!video); }}>Next open point</button>
                <button type="button" className={css.btn} onClick={addHere} disabled={!video}>Add a point</button>
                <button type="button" className={css.btn} disabled={!undo.length} onClick={goBack}>Undo</button>
              </div>
              {done > 0 && !scored.open && <button type="button" className={`${css.btn} ${css.dark}`} onClick={() => { setTab('numbers'); toTop(); }}>See the statistics</button>}
            </section>
          )}
          <p className={`${css.small} ${css.keys}`}>Keys: 1 and 2 who won · X not a point · space play · arrows other point · S start · E end · A add · U undo</p>
        </div>
      </div>

      <div className={css.side}>
        <div className={css.tabsBox}><div className={css.tabs} role="tablist">
          {([['points', 'Points'], ['numbers', 'Statistics'], ['match', 'Match']] as const).map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`${css.tab} ${tab === id ? css.tabOn : ''}`} onClick={() => setTab(id)}>{name}</button>)}
        </div></div>
        <div className={css.tabBody}>
        {listening !== null && tab !== 'points' && <div className={css.row}><p className={`${css.small} ${css.grow}`}>Looking for the points in the sound… {Math.round(100 * listening)}%. Fill this in meanwhile.</p><button type="button" className={css.btn} data-testid="stop-listening" onClick={stopListening}>Stop</button></div>}
        {note && tab !== 'points' && <p className={css.small} data-testid="note">{note}</p>}
        {!kept && tab !== 'points' && <p className={css.bad} role="alert">Your work cannot be saved in this browser. <button type="button" className={css.btn} onClick={copy}>Save a copy</button></p>}
        {tab === 'points' && <section className={css.card} style={{ padding: 4 }}><PointList doc={doc} scored={scored} selected={selected} onPick={pick} /></section>}
        {tab === 'numbers' && (
          <MatchDashboard doc={doc}>
            <p className={css.small}>{unread.length} confirmed point{unread.length === 1 ? '' : 's'} not read yet{seconds !== null && unread.length ? `: about ${seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `${Math.round(seconds / 60)} minutes`} on this device` : ''}. For places: mark the court; the camera must not move.</p>
            {doc.near === null && <div className={css.label}>Who starts near the camera? (Filmed from the side: this cannot be read.)<div className={css.two}>{(['A', 'B'] as const).map((x) => <button key={x} type="button" className={css.btn} onClick={() => change((d) => ({ ...d, near: x }))}>{doc.names[x]}</button>)}</div></div>}
            {reading ? (
              <>
                <p className={css.small}>Point {reading.done + 1} of {reading.of}… {Math.round(100 * reading.frac)}%</p>
                <div className={css.bar}><i style={{ width: `${(100 * (reading.done + reading.frac)) / reading.of}%` }} /></div>
                <button type="button" className={css.btn} onClick={stopReading} data-testid="stop">Stop</button>
              </>
            ) : (
              <div className={css.three}>
                <button type="button" className={css.btn} disabled={!video} onClick={() => { player.current?.pause(); setMarking(true); }}>{doc.marks.length >= 4 ? 'Court marked ✓' : 'Mark the court'}</button>
                <button type="button" className={css.btn} disabled={!video || !point || !doc.near} onClick={() => point && void readPictures([point.id])}>{point ? `Read point ${place + 1}` : 'Read one point (choose it under Points)'}</button>
                <button type="button" className={css.btn} disabled={!video || !unread.length || !doc.near} onClick={() => void readPictures(unread)}>{unread.length ? `Read all ${unread.length}` : 'All read'}</button>
                <button type="button" className={css.btn} style={{ gridColumn: '1 / -1' }} disabled={!video || !point || !doc.near || doc.marks.length < 4} onClick={() => point && window.confirm('Look for where the balls landed in this point? This is slow: up to a few minutes. You can stop it.') && void readPictures([point.id], true)}>{point ? `Where the balls landed in point ${place + 1} (slow)` : 'Where the balls landed (slow): choose a point first'}</button>
              </div>
            )}
          </MatchDashboard>
        )}
        {tab === 'match' && (
          <section className={css.card}>
            <Setup key={key} doc={doc} change={change} />
            <button type="button" className={`${css.btn} ${css.dark}`} style={{ minHeight: 52 }} data-testid="go" onClick={() => { setTab('points'); toTop(); if (point && !point.winner) show(point.id, !!video); }}>{scored.open ? `Go to the points (${scored.open} open)` : 'Go to the points'}</button>
            <div className={css.two}>
              <button type="button" className={css.btn} disabled={!video || listening !== null} onClick={() => { if (video && (!doc.points.some((p) => !p.winner) || window.confirm('Look for the points again? Decided points stay; open ones are looked for again.'))) { put({ ...docRef.current!, heard: null }); void listenNow(video.file, video.mp4); } }}>Look for points again</button>
              <button type="button" className={css.btn} onClick={close}>Close this match</button>
            </div>
            <button type="button" className={css.btn} onClick={copy}>Save a copy as a file</button>
            <p className={css.small}>{kept ? 'Saved in this browser after every tap. Safari may forget it after a week without a visit: a copy is safe.' : 'Not saved in this browser.'} Open the copy like a video.</p>
          </section>
        )}
        </div>
      </div>
      {marking && <CourtMarkDialog getFrame={getFrame} marks={doc.marks} focus="court" intro="Mark at least four points of the court, so the places can be measured." onClose={() => setMarking(false)} onSave={(marks) => { change((d) => ({ ...d, marks })); setMarking(false); }} />}
    </div>
  );
}
