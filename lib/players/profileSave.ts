/**
 * Saving the player's profile (docs/KNOWN_ISSUES.md 171), without the page:
 *  - one save at a time, always ending with the newest version (two quick notes used to race, and a slow first
 *    request put the older sheet back);
 *  - a save that failed is kept and can be sent again;
 *  - only the fields the coach changed are sent, so a page opened earlier cannot put old values back over what was
 *    saved on another device.
 */
export type SaveState = { saving: boolean; error: string | null };

export function createSaveQueue(send: (fields: Record<string, unknown>) => Promise<void>, onState: (s: SaveState) => void) {
  let pending: Record<string, unknown> | null = null;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    let error: string | null = null;
    while (pending && !error) {
      const batch: Record<string, unknown> = pending;
      pending = null;
      onState({ saving: true, error: null });
      try { await send(batch); } catch (e) {
        error = e instanceof Error && e.message ? e.message : 'Could not save';
        pending = { ...batch, ...((pending as Record<string, unknown> | null) ?? {}) }; // a newer version of a field wins over the one that failed
      }
    }
    running = false;
    onState({ saving: false, error });
  };
  return {
    save(fields: Record<string, unknown>) { pending = { ...(pending ?? {}), ...fields }; return run(); },
    retry: run,
    hasUnsaved: () => running || pending !== null,
  };
}

/** What a failed request means for a coach. The browsers' own words for "no connection" are not for reading. */
export function saveErrorText(e: unknown): string {
  const text = e instanceof Error ? e.message : '';
  return !text || e instanceof TypeError || /failed to fetch|load failed|networkerror/i.test(text) ? 'No connection.' : text;
}

export type ProfileForm = { display_name: string; date_of_birth?: string | null; notes?: string | null };
type Row = { label: string; value: string };
export type ProfileChanges = { display_name?: string; date_of_birth?: string | null; notes?: string | null; profile_fields?: unknown; nationality?: string | null };

/** The fields that differ from the last copy of the server. `rows` only when the coach changed them. */
export function profileChanges(server: ProfileForm, form: ProfileForm, rows: Row[] | null): ProfileChanges {
  const out: ProfileChanges = {};
  const name = form.display_name.trim() || 'Player';
  if (name !== server.display_name) out.display_name = name;
  if ((form.date_of_birth || null) !== (server.date_of_birth || null)) out.date_of_birth = form.date_of_birth || null;
  if ((form.notes || null) !== (server.notes || null)) out.notes = form.notes || null;
  if (rows) {
    out.profile_fields = rows;
    // The Players list shows the nationality from its own column: it follows the row, also when the row is emptied or removed.
    out.nationality = rows.find((r) => r.label.trim().toLowerCase() === 'nationality')?.value.trim() || null;
  }
  return out;
}

/** After a save: the server's copy, except for what was typed while it was being saved. */
export function keepTyped<T extends ProfileForm>(now: T, sent: ProfileForm, saved: T): T {
  const out = { ...saved };
  if (now.display_name !== sent.display_name) out.display_name = now.display_name;
  if ((now.date_of_birth || null) !== (sent.date_of_birth || null)) out.date_of_birth = now.date_of_birth;
  if ((now.notes || null) !== (sent.notes || null)) out.notes = now.notes;
  return out;
}
