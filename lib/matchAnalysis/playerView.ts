/**
 * What a PLAYER sees of a decoder report: only what was captured.
 *
 * The coach's view keeps its honest "Not available - <reason>" rows, the "Not available for this
 * side" lines, the notes, the coverage line and the consistency warnings, because the coach needs to
 * know what could not be read. A player (share link) does not: a ball-machine session has no
 * opponent, serve or return data, and listing every missing metric is noise. This trims the report
 * DATA, so every renderer of it shows the same thing.
 *
 * A stat row with a value stays (so do bullet rows, `label === '•'`). A row without one goes. A section
 * with no row left and no chart goes. A side with no section left goes. Remaining sections are
 * renumbered 1..n so the player never sees a gap.
 */
import type { ReportSection, SideReport } from '@/lib/matchAnalysis/reportModel';

const hasContent = (s: ReportSection) => s.rows.length > 0 || s.charts.length > 0;

export function playerView(reports: SideReport[]): SideReport[] {
  return reports
    .map((side) => {
      const sections = side.sections
        .map((s): ReportSection => ({
          ...s,
          rows: s.rows.filter((r) => r.value !== null),
          notes: [],
          coverage: undefined,
        }))
        .filter(hasContent)
        .map((s, i) => ({ ...s, number: i + 1, present: true }));
      return { ...side, sections };
    })
    .filter((side) => side.sections.length > 0);
}
