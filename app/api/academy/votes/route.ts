import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { readJsonObject } from '@/lib/api/readJson';
import { dbFailure } from '@/lib/players/routeKit';

/**
 * Vote for a question or a reply, or take the vote back. The number shown (`upvotes`) is kept by the database itself
 * (trigger academy_votes_count, migration 20270102100000): this route used to write it with the member's own rights,
 * which the table refuses, so the count never moved.
 */
export async function POST(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const { question_id, reply_id } = (await readJsonObject<{ question_id: string; reply_id: string }>(req)) ?? {};
  if (!question_id && !reply_id) return NextResponse.json({ error: 'question_id or reply_id required' }, { status: 400 });

  const column = question_id ? 'question_id' : 'reply_id';
  const targetId = question_id || reply_id;

  const { data: existing, error: readError } = await session.supabase
    .from('academy_votes')
    .select('id')
    .eq('user_id', session.userId)
    .eq(column, targetId)
    .maybeSingle();
  if (readError) return dbFailure(readError);

  const { error } = existing
    ? await session.supabase.from('academy_votes').delete().eq('id', existing.id)
    : await session.supabase.from('academy_votes').insert({ user_id: session.userId, [column]: targetId });
  if (error) return dbFailure(error);

  return NextResponse.json({ voted: !existing });
}
