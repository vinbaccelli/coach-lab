'use client';

/** The statistics of the confirmed points (lib/match/matchStats.ts). A missing number shows a dash and its reason, never a zero. */
import { memo, useMemo } from 'react';
import { COURT_LENGTH, SINGLES_WIDTH, SERVICE_LINE_FROM_NET } from '@/lib/analytics/calibration/court';
import type { MatchDoc } from '@/lib/match/matchDoc';
import { matchStats, show, type From, type Placed, type Row } from '@/lib/match/matchStats';
import type { Side } from '@/lib/match/score';
import { SIDE_COLOR } from './MatchStrip';
import css from './match.module.css';

const FROM: Record<From, string> = { score: 'Sure: your own decisions', sound: 'Fairly sure: heard in the sound', pictures: 'Less sure: read from the pictures' };

function Rows({ rows, from }: { rows: Row[]; from: From }) {
  return (
    <div>
      {rows.filter((r) => r.from === from).map((r) => {
        const why = !r.A.present && !r.B.present ? r.A.reason : null;
        return (
          <div key={r.id} className={css.stat} data-testid={`stat-${r.id}`}>
            <b>{show(r.A, r.unit)}{r.A.present && r.of && <small>{r.of.A}</small>}{!why && !r.A.present && <small>{r.A.reason}</small>}</b>
            <span>{r.label}{why && <small>{why}</small>}</span>
            <b>{show(r.B, r.unit)}{r.B.present && r.of && <small>{r.of.B}</small>}{!why && !r.B.present && <small>{r.B.reason}</small>}</b>
          </div>
        );
      })}
    </div>
  );
}

/** One full court seen from above, the hitter at the bottom. */
function CourtMap({ dots, title }: { dots: Placed[]; title: string }) {
  const M = 3.2, y = (v: number) => COURT_LENGTH - v, clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const line = { stroke: 'var(--cl-text-muted)', strokeWidth: 0.09, fill: 'none' }, net = COURT_LENGTH / 2;
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`${-M} ${-M} ${SINGLES_WIDTH + 2 * M} ${COURT_LENGTH + 2 * M}`} style={{ width: '100%', maxHeight: 420, display: 'block', background: 'var(--cl-bg-secondary)', borderRadius: 10 }} role="img" aria-label={`${title}: ${dots.length} places`}>
        <rect x={0} y={0} width={SINGLES_WIDTH} height={COURT_LENGTH} {...line} />
        <line x1={0} x2={SINGLES_WIDTH} y1={net - SERVICE_LINE_FROM_NET} y2={net - SERVICE_LINE_FROM_NET} {...line} />
        <line x1={0} x2={SINGLES_WIDTH} y1={net + SERVICE_LINE_FROM_NET} y2={net + SERVICE_LINE_FROM_NET} {...line} />
        <line x1={SINGLES_WIDTH / 2} x2={SINGLES_WIDTH / 2} y1={net - SERVICE_LINE_FROM_NET} y2={net + SERVICE_LINE_FROM_NET} {...line} />
        <line x1={-0.9} x2={SINGLES_WIDTH + 0.9} y1={net} y2={net} {...line} strokeWidth={0.2} />
        {dots.map((d, i) => {
          const cx = clamp(d.at.x, -M + 0.4, SINGLES_WIDTH + M - 0.4), cy = clamp(y(d.at.y), -M + 0.4, COURT_LENGTH + M - 0.4), out = d.inside === false;
          return <circle key={i} cx={cx} cy={cy} r={0.34} fill={out ? 'var(--cl-bg-panel)' : SIDE_COLOR[d.side]} stroke={SIDE_COLOR[d.side]} strokeWidth={0.14}><title>{`${d.kind}${out ? ', out' : ''}`}</title></circle>;
        })}
      </svg>
      <figcaption className={css.small} style={{ marginTop: 4 }}>{title}</figcaption>
    </figure>
  );
}

function Dashboard({ doc, children }: { doc: MatchDoc; children?: React.ReactNode }) {
  const s = useMemo(() => matchStats(doc), [doc]);
  const names = doc.names, most = Math.max(1, ...s.buckets.map((b) => b.A + b.B)), longest = Math.max(1, ...s.lengths.map((l) => l.shots ?? 0));
  const Name = ({ side }: { side: Side }) => <span style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--cl-text-primary)', fontWeight: 700, overflowWrap: 'anywhere' }}><i className={css.dot} style={{ background: SIDE_COLOR[side] }} />{names[side]}</span>;
  return (
    <>
      <section className={css.card} data-testid="dashboard">
        <div className={css.stat} style={{ paddingTop: 0 }}><Name side="A" /><span>{s.points} confirmed point{s.points === 1 ? '' : 's'}</span><Name side="B" /></div>
        <p className={css.small}>{FROM.score}</p>
        <Rows rows={s.rows} from="score" />
      </section>

      <section className={css.card}>
        <h2 className={css.title}>Shots and rallies</h2>
        <p className={css.small}>{FROM.sound}</p>
        <Rows rows={s.rows} from="sound" />
        <div className={css.stat}>
          <b>{show(s.average)}</b><span>average · all shots · longest<small>shots per point</small></span><b>{show(s.totalShots)} · {show(s.longest)}</b>
        </div>
        {s.average.present ? (
          <>
            <p className={css.small}>Points won, by rally length</p>
            {s.buckets.map((b) => (
              <div key={b.label} style={{ display: 'grid', gridTemplateColumns: '82px 1fr 52px', gap: 8, alignItems: 'center', fontSize: 13 }}>
                <span>{b.label}</span>
                <span style={{ display: 'flex', gap: 2, height: 16 }}>
                  {(['A', 'B'] as const).map((x) => b[x] > 0 && <i key={x} title={`${names[x]}: ${b[x]}`} style={{ width: `${(100 * b[x]) / most}%`, background: SIDE_COLOR[x], borderRadius: 3 }} />)}
                </span>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{b.A} : {b.B}</span>
              </div>
            ))}
            <p className={css.small}>Every point in order; the taller, the longer</p>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 64 }}>
              {s.lengths.map((l) => <i key={l.id} title={l.shots === null ? 'nothing heard' : `${l.shots} shots, won by ${names[l.winner]}`} style={{ flex: '1 1 0', maxWidth: 14, minWidth: 1, height: l.shots === null ? 2 : `${Math.max(6, (100 * l.shots) / longest)}%`, background: l.shots === null ? 'var(--cl-text-muted)' : SIDE_COLOR[l.winner], borderRadius: '3px 3px 0 0' }} />)}
            </div>
          </>
        ) : <p className={css.small}>No rally lengths: {s.average.reason}.</p>}
        <p className={css.small}>{s.soundNote} Who hit which shot follows from the server and from taking turns.</p>
      </section>

      <section className={css.card}>
        <h2 className={css.title}>Forehands, backhands and places</h2>
        <p className={css.small}>{FROM.pictures}. Only the player near the camera can be read, in {s.seen} of {s.points} confirmed points so far.</p>
        <Rows rows={s.rows} from="pictures" />
        {s.landings.length > 0 || s.contacts.length > 0 ? (
          <div className={css.two}>
            <CourtMap dots={s.landings} title={`Where the ball landed (${s.landings.length}). Hollow = out`} />
            <CourtMap dots={s.contacts} title={`Where the player stood (${s.contacts.length})`} />
          </div>
        ) : <p className={css.small}>No places yet: the court must be marked and the pictures read.</p>}
        {children}
      </section>
    </>
  );
}
export default memo(Dashboard);
