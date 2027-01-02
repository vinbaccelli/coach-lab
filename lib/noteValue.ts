/** A whole number as typed ("1.5", "1,5", "-3"), or null. parseFloat read "1,5" as 1 and "7 of 10" as 7. */
export function readNumber(text: string | null | undefined): number | null {
  const s = (text ?? '').trim().replace(',', '.');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

/** A note for the data column, asked with the browser's own boxes. A value that is not a number is kept as text beside the label. */
export function askNote(ask: (question: string) => string | null): { label: string; value: number; unit: string } | null {
  const label = ask('Label (left side):')?.trim();
  if (!label) return null;
  const typed = ask('Value (right side, leave empty for text-only):')?.trim() ?? '';
  const value = readNumber(typed);
  if (value === null) return { label: typed ? `${label}: ${typed}` : label, value: 0, unit: '' };
  return { label, value, unit: ask('Unit (°, px, m, etc):')?.trim() ?? '' };
}
