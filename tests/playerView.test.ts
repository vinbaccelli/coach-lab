import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerView } from '../lib/matchAnalysis/playerView';
import type { SideReport, ReportSection, ReportStatRow } from '../lib/matchAnalysis/reportModel';

const row = (label: string, value: string | null): ReportStatRow => ({ label, value, note: value === null ? 'Not available - no data' : undefined, tier: 'simple' });
const sec = (id: string, number: number, rows: ReportStatRow[], extra: Partial<ReportSection> = {}): ReportSection => ({
  id, number, heading: id, explanation: '', rows, charts: [], notes: ['a note'], present: rows.some((r) => r.value !== null), coverage: 'Based on 0 of 0 points', ...extra,
});

test('a ball-machine session: only captured rows and sections remain, renumbered, no notes or coverage', () => {
  const side: SideReport = {
    sideId: 'A', label: 'Player',
    sections: [
      sec('serve', 1, [row('Aces', null), row('Double faults', null)]),
      sec('rally', 2, [row('Winners', '12'), row('Unforced errors', '7'), row('Return depth', null)]),
      sec('return', 3, [row('Return points won', null)]),
      sec('shots', 4, [row('Forehands', '40')]),
    ],
  };
  const out = playerView([side, { sideId: 'B', label: 'Machine', sections: [sec('serve', 1, [row('Aces', null)])] }]);
  assert.equal(out.length, 1, 'the empty side is gone');
  assert.deepEqual(out[0].sections.map((s) => [s.id, s.number]), [['rally', 1], ['shots', 2]]);
  assert.deepEqual(out[0].sections[0].rows.map((r) => r.label), ['Winners', 'Unforced errors']);
  for (const s of out[0].sections) { assert.deepEqual(s.notes, []); assert.equal(s.coverage, undefined); assert.equal(s.present, true); }
});

test('a section that only has a chart stays', () => {
  const out = playerView([{ sideId: 'A', label: 'P', sections: [sec('c', 1, [row('x', null)], { charts: ['<svg/>'] })] }]);
  assert.equal(out[0].sections.length, 1);
  assert.equal(out[0].sections[0].rows.length, 0);
});

test('bullet rows (label "•") with text stay', () => {
  const out = playerView([{ sideId: 'A', label: 'P', sections: [sec('s', 1, [row('•', 'Strong forehand')])] }]);
  assert.equal(out[0].sections[0].rows.length, 1);
});

test('a report with nothing captured is empty', () => {
  assert.deepEqual(playerView([{ sideId: 'A', label: 'P', sections: [sec('s', 1, [row('x', null)])] }]), []);
});
