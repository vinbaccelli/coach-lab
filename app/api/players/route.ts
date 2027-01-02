import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { getEntitlement, requireFeature } from '@/lib/entitlements.server';
import { playerLimit, PLAYER_LIMIT_MESSAGE } from '@/lib/players/limits';
import { defaultTechnicalSheet } from '@/lib/players/technicalSheet';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { cleanPlayerInput } from '@/lib/players/playerInput';
import { dbFailure } from '@/lib/players/routeKit';

export async function GET() {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await session.supabase
    .from('players')
    .select('*')
    .order('display_name', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ players: data ?? [] });
}

export async function POST(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'players');
  if (denied) return denied;

  // Light: one player profile. Fails open on a read error, like requireFeature.
  try {
    const ent = await getEntitlement(session.supabase, { id: session.userId, email: session.email }, { startTrial: false });
    const limit = playerLimit(ent);
    if (Number.isFinite(limit)) {
      const { count } = await session.supabase.from('players').select('id', { count: 'exact', head: true });
      if ((count ?? 0) >= limit) {
        return NextResponse.json({ error: 'player_limit', required: 'pro', message: PLAYER_LIMIT_MESSAGE }, { status: 403 });
      }
    }
  } catch (e) {
    console.error('[players] limit check failed, allowing:', e instanceof Error ? e.message : e);
  }

  const body = await readJsonObject(req);
  if (!body) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  const input = cleanPlayerInput(body, 'create');
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });

  // New players start with the standard tracking rows (Forehand, Backhand, Serve, Volley, Footwork).
  // Everything else is added per player, so a coach's earlier template no longer applies.

  const { data, error } = await session.supabase
    .from('players')
    .insert({
      coach_id: session.userId,
      playing_hand: 'unknown',
      ...input.fields,
      technical_sheet: defaultTechnicalSheet(),
    })
    .select('*')
    .single();

  if (error) return dbFailure(error);
  return NextResponse.json({ player: data });
}
