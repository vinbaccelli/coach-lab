/**
 * AI Analytics, both players: everything about the two players in one place. TWO datasets, joined by the hit:
 *  - `hits`: who hit, when, with which stroke, and WHERE EACH PLAYER STOOD at that moment;
 *  - `landings`: where that hit's ball came down.
 * Either can be missing for a hit without spoiling the other. Pure, unit-tested; the card, the maps and the panel all read this.
 */
import { applyH, COURT_LENGTH, SINGLES_WIDTH, type Calibration, type Pt } from '@/lib/analytics/calibration/court';
import type { Contact } from '@/lib/analytics/sound/joinHits';
import type { PoseSample, StrokeKind } from '@/lib/analytics/shots';
import { NET_Y, type Side } from '@/lib/analytics/players/court';
import { standAt, type Stand } from '@/lib/analytics/players/position';

export type PlayerId = 'A' | 'B';
/** A = the player who starts on the camera's side. Who is who after a change of ends is the user's word (`ends`), never guessed. */
export function playerAt(side: Side, t: number, ends: readonly number[] = []): PlayerId {
  const swapped = ends.filter((e) => e <= t).length % 2 === 1;
  return (side === 'near') !== swapped ? 'A' : 'B';
}

export interface PlayerHit { id: number; t: number; side: Side; player: PlayerId; kind: StrokeKind; /** Of the one who hit, and of the other one at the same moment. */ stand: Stand | null; other: Stand | null; /** Heard, not only worked out from the rhythm. */ heard: boolean }
export interface Landing { hit: number; t: number; player: PlayerId; image: Pt; court: Pt; inside: boolean }
export interface PlayerRow { player: PlayerId; hits: number; forehands: number; backhands: number; landed: number; landedIn: number; /** Middle distance behind their own baseline at their hits (m; negative = inside the court). */ behindM: number | null }
export interface TwoPlayers { hits: PlayerHit[]; landings: Landing[]; rows: [PlayerRow, PlayerRow]; /** Hits heard from the far side at which nobody swung: the picture says no. Not counted. */ refused: number[] }

export interface FarRead { poses: PoseSample[]; /** Per far hit, in order: the stroke, and false when it was not the opponent's (a coach's feed). */ strokes: Array<{ t: number; kind: StrokeKind; theirs: boolean }> }

/** No ball lands sooner than this after a hit, nor later (s, real time). */
const LAND_MIN_S = 0.12, LAND_MAX_S = 2.6;
/** A place this far outside the court is a wrong place, not a landing (m). */
const OUT_M = 2.5;

export function twoPlayers(o: { cal: Calibration; contacts: readonly Contact[]; near: readonly PoseSample[]; far: FarRead | null; bounces: ReadonlyArray<{ t: number; x: number; y: number }>; ends?: readonly number[]; slow?: number; /** See standAt. */ sole?: number }): TwoPlayers {
  const slow = Math.max(1, o.slow ?? 1), ends = o.ends ?? [];
  const readOf = (t: number) => o.far?.strokes.find((s) => Math.abs(s.t - t) < 0.02) ?? null;
  const contacts = [...o.contacts].sort((a, b) => a.t - b.t).filter((c) => c.who === 'near' || readOf(c.t)?.theirs !== false);
  const hits: PlayerHit[] = contacts.map((c, id) => {
    const own = c.who === 'near' ? o.near : o.far?.poses ?? [], opp = c.who === 'near' ? o.far?.poses ?? [] : o.near;
    return { id, t: c.t, side: c.who, player: playerAt(c.who, c.t, ends), kind: c.who === 'near' ? c.kind : readOf(c.t)?.kind ?? c.kind, stand: standAt(o.cal, own, c.t, c.who, slow, o.sole), other: standAt(o.cal, opp, c.t, c.who === 'near' ? 'far' : 'near', slow, o.sole), heard: c.sound };
  });
  const bounces = [...o.bounces].sort((a, b) => a.t - b.t);
  const landings: Landing[] = [];
  hits.forEach((h, i) => {
    const end = Math.min(h.t + LAND_MAX_S * slow, hits[i + 1]?.t ?? Infinity);
    for (const b of bounces) {
      if (b.t < h.t + LAND_MIN_S * slow || b.t >= end) continue;
      const court = applyH(o.cal.toCourt, { x: b.x, y: b.y });
      // The first bounce on the OTHER side of the net is where this ball landed. (On the hitter's own side: into the net, or a stray.)
      if (!court || (court.y < NET_Y) !== (h.side === 'far') || court.x < -OUT_M || court.x > SINGLES_WIDTH + OUT_M || court.y < -OUT_M || court.y > COURT_LENGTH + OUT_M) continue;
      const wide = court.x < 0 || court.x > SINGLES_WIDTH, back = hits[i + 1];
      const long = h.side === 'near' ? court.y > COURT_LENGTH : court.y < 0;
      // A ball that looks a little long but was played back was in: far away one picture line is up to half a metre of depth.
      const playedBack = long && h.side === 'near' && !!back && back.side === 'far' && back.t - b.t < 1.5 * slow, inside = !wide && (!long || playedBack);
      landings.push({ hit: h.id, t: b.t, player: h.player, image: { x: b.x, y: b.y }, court: inside && long ? { x: court.x, y: COURT_LENGTH } : court, inside }); // it was in: at most on the line
      break;
    }
  });
  const row = (player: PlayerId): PlayerRow => {
    const mine = hits.filter((h) => h.player === player), land = landings.filter((l) => l.player === player);
    const d = mine.flatMap((h) => (h.stand ? [h.side === 'near' ? -h.stand.court.y : h.stand.court.y - COURT_LENGTH] : [])).sort((a, b) => a - b);
    return { player, hits: mine.length, forehands: mine.filter((h) => h.kind === 'forehand').length, backhands: mine.filter((h) => h.kind === 'backhand').length, landed: land.length, landedIn: land.filter((l) => l.inside).length, behindM: d.length ? d[d.length >> 1] : null };
  };
  return { hits, landings, rows: [row('A'), row('B')], refused: o.contacts.filter((c) => c.who === 'far' && readOf(c.t)?.theirs === false).map((c) => c.t).sort((a, b) => a - b) };
}
