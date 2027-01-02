import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { google } from 'googleapis';
import { requireFeature } from '@/lib/entitlements.server';
import { trashDriveFile } from '@/lib/google/drive';
import { deletePlayer, listStorageObjects, supabaseDeleteStore } from '@/lib/players/deletePlayer';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { cleanPlayerInput } from '@/lib/players/playerInput';
import { dbFailure } from '@/lib/players/routeKit';
import { summarizeBlueprintChange } from '@/lib/players/changes';

// googleapis (Drive trash on DELETE) needs the Node runtime; a delete touches Drive and Storage.
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await ctx.params;

  // The two reads do not depend on each other (both are filtered by the id and RLS), so run them together.
  const [{ data: player, error: pe }, { data: entries, error: ee }] = await Promise.all([
    session.supabase.from('players').select('*').eq('id', id).single(),
    session.supabase.from('player_entries').select('*').eq('player_id', id).order('created_at', { ascending: false }),
  ]);
  if (pe || !player) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (ee) return NextResponse.json({ error: ee.message }, { status: 500 });

  return NextResponse.json({ player, entries: entries ?? [] });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'players');
  if (denied) return denied;
  const { id } = await ctx.params;

  const body = await readJsonObject(req);
  if (!body) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  // Only the fields a coach may change, cleaned (the Blueprint too): the browser is not trusted.
  const input = cleanPlayerInput(body, 'update');
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const fields = input.fields;
  let blueprintBefore: unknown;
  if ('blueprint' in fields) {
    // What it was, to stamp the change on the timeline afterwards (best effort: a failed read just means no stamp).
    const prev = await session.supabase.from('players').select('blueprint').eq('id', id).maybeSingle<{ blueprint: unknown }>();
    blueprintBefore = prev.data?.blueprint;
  }

  const { data, error } = await session.supabase
    .from('players')
    .update({
      ...fields,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) return dbFailure(error);
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // The timeline records when the Blueprint was saved or changed (player_changes). Never fails the save: if
  // the table does not exist yet or the insert fails, the Blueprint is saved all the same, without a stamp.
  if ('blueprint' in fields) {
    const change = summarizeBlueprintChange(blueprintBefore, fields.blueprint);
    if (change) {
      try {
        await session.supabase.from('player_changes').insert({ coach_id: session.userId, player_id: id, section: 'technical', ...change });
      } catch { /* no stamp */ }
    }
  }
  return NextResponse.json({ player: data });
}

/**
 * Delete a player, their reports, their Drive folder (to the Drive TRASH) and stored images.
 * Body: { confirm_name } — the player's name, checked here too. See lib/players/deletePlayer.ts
 * for the order of operations and the result shape.
 *
 * NOT gated by the Pro plan, on purpose: a coach who stopped paying must still be able to
 * delete their players. (The previous handler required the 'players' feature and did neither
 * the name check nor any Drive / Storage cleanup; nothing in the app called it.)
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { confirm_name?: unknown };

  const googleToken = session.googleAccessToken;
  const result = await deletePlayer(
    { playerId: id, typedName: body.confirm_name },
    {
      store: supabaseDeleteStore(session.supabase, session.userId),
      coachId: session.userId,
      hasGoogleAccess: Boolean(googleToken),
      trashDriveItem: async (fileId) => {
        const oauth2 = new google.auth.OAuth2();
        oauth2.setCredentials({ access_token: googleToken });
        await trashDriveFile(google.drive({ version: 'v3', auth: oauth2 }), fileId);
      },
      removeStorageObjects: async (paths) => {
        const { error } = await session.supabase.storage.from('player-assets').remove(paths);
        if (error) throw new Error(error.message);
      },
      listStorageFolder: (folder) => listStorageObjects(session.supabase.storage.from('player-assets'), folder),
    },
  );
  return NextResponse.json(result.body, { status: result.status });
}
