/**
 * The player change log: what the timeline shows when something that OVERWRITES its old value is saved
 * (the Blueprint first). Pure functions; the route writes the row, the history reads it.
 */
import {
  SCOPES, STROKE_KEYS, STROKE_LABELS, choiceLabel, sanitizeBlueprint, sheetChecks, variantsFor,
} from '@/lib/players/blueprint';

const MAX_LINES = 30;
const MAX_NOTE_IN_LINE = 200;

/** A short name for a check: the word before the first colon of the book's text ("Grip"), else its first words. */
function checkLabel(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim().replace(/\?$/, '');
  const colon = t.indexOf(':');
  if (colon > 0 && colon <= 40) return t.slice(0, colon);
  return t.length > 70 ? `${t.slice(0, 67)}…` : t;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * What changed between two Blueprints, one line each: a chosen option ("Forehand, Grip: Semi-western (was Eastern)"),
 * a check the coach marked or commented ("Forehand · Grip: Needs work — “wrist too loose”"), a check of their own added
 * or removed. The title says what kind of save it was. null when nothing changed (saving the same Blueprint again
 * leaves no stamp).
 */
export function summarizeBlueprintChange(prevRaw: unknown, nextRaw: unknown): { title: string; body: string } | null {
  const prev = sanitizeBlueprint(prevRaw);
  const next = sanitizeBlueprint(nextRaw);
  const choiceLines: string[] = [];
  const checkLines: string[] = [];

  for (const scope of SCOPES) {
    for (const g of variantsFor(scope)) {
      const a = prev.choices[scope]?.[g.id];
      const b = next.choices[scope]?.[g.id];
      if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
      const was = a ? choiceLabel(scope, g.id, a) : '';
      const now = b ? choiceLabel(scope, g.id, b) : '';
      const where = scope === 'general' ? g.label : `${STROKE_LABELS[scope]}, ${g.label}`;
      choiceLines.push(now ? `${where}: ${now}${was ? ` (was ${was})` : ''}` : `${where}: choice removed${was ? ` (was ${was})` : ''}`);
    }
  }
  for (const stroke of STROKE_KEYS) {
    const nextSheet = sheetChecks(stroke, next);
    const prevSheet = sheetChecks(stroke, prev);
    const name = (id: string) => (nextSheet.find((c) => c.id === id) ?? prevSheet.find((c) => c.id === id))?.text;
    // The coach's own checks added or removed.
    const nextCustom = new Set((next.custom?.[stroke] ?? []).map((c) => c.id));
    const prevCustom = new Set((prev.custom?.[stroke] ?? []).map((c) => c.id));
    nextCustom.forEach((id) => { if (!prevCustom.has(id)) checkLines.push(`${STROKE_LABELS[stroke]}: your own check added — “${clip(name(id) ?? '', 120)}”`); });
    prevCustom.forEach((id) => { if (!nextCustom.has(id)) checkLines.push(`${STROKE_LABELS[stroke]}: your own check removed — “${clip(name(id) ?? '', 120)}”`); });
    // Marks and comments.
    const a = prev.checks[stroke] ?? {};
    const b = next.checks[stroke] ?? {};
    const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
    ids.forEach((id) => {
      if (JSON.stringify(a[id] ?? null) === JSON.stringify(b[id] ?? null)) return;
      const text = name(id);
      if (!text) return;
      if (!b[id] && prevCustom.has(id) && !nextCustom.has(id)) return; // the check itself is gone: said above
      const label = `${STROKE_LABELS[stroke]} · ${checkLabel(text)}`;
      const was = a[id], now = b[id];
      if (!now) { checkLines.push(`${label}: mark removed (was ${was!.answer})`); return; }
      const note = now.note ? ` — “${clip(now.note, MAX_NOTE_IN_LINE)}”` : '';
      const changedFrom = was && was.answer !== now.answer ? ` (was ${was.answer})` : '';
      checkLines.push(`${label}: ${now.answer}${changedFrom}${note}`);
    });
  }

  const lines = [...choiceLines, ...checkLines];
  if (!lines.length) return null;
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > shown.length) shown.push(`…and ${lines.length - shown.length} more`);
  const title = choiceLines.length && checkLines.length ? 'Blueprint and fundamentals check updated' : checkLines.length ? 'Fundamentals check updated' : 'Blueprint updated';
  return { title, body: shown.join('\n') };
}
