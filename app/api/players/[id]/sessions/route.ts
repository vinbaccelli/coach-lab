import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { createSessionInsert } from '@/lib/sessions/db';
import { rowToPlayerSession } from '@/lib/sessions/types';
import type { CreateSessionRequest } from '@/lib/sessions/types';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { dbFailure } from '@/lib/players/routeKit';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id: playerId } = await ctx.params;

  const { data: player, error: pe } = await session.supabase
    .from('players')
    .select('id')
    .eq('id', playerId)
    .single();
  if (pe || !player) return NextResponse.json({ error: 'Player not found' }, { status: 404 });

  const { data, error } = await session.supabase
    .from('player_sessions')
    .select('*')
    .eq('player_id', playerId)
    .order('created_at', { ascending: false });

  if (error) return dbFailure(error);

  return NextResponse.json({
    sessions: (data ?? []).map((row) => rowToPlayerSession(row)),
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'players');
  if (denied) return denied;
  const { id: playerId } = await ctx.params;

  const { data: player, error: pe } = await session.supabase
    .from('players')
    .select('id')
    .eq('id', playerId)
    .single();
  if (pe || !player) return NextResponse.json({ error: 'Player not found' }, { status: 404 });

  const sent = await readJsonObject<CreateSessionRequest>(req);
  if (!sent) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  const body = sent as CreateSessionRequest;
  if (typeof body.title !== 'string' || !body.title.trim()) {
    return NextResponse.json({ error: 'title is required' }, { status: 400 });
  }
  const analysisType = body.analysisType ?? (body.status === 'draft' ? 'other' : undefined);
  if (!analysisType) {
    return NextResponse.json({ error: 'analysisType is required' }, { status: 400 });
  }

  const insert = createSessionInsert(session.userId, playerId, { ...body, analysisType });
  const { data, error } = await session.supabase
    .from('player_sessions')
    .insert(insert)
    .select('*')
    .single();

  if (error) return dbFailure(error);

  return NextResponse.json({ session: rowToPlayerSession(data) });
}
