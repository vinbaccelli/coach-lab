import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { isAdmin } from '@/lib/admin';
import { readJsonObject } from '@/lib/api/readJson';
import { cleanPost, REPLY_COLS } from '@/lib/academy/forum';
import { dbFailure } from '@/lib/players/routeKit';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const { id } = await params;

  const { data, error } = await session.supabase
    .from('academy_replies')
    .select(REPLY_COLS)
    .eq('question_id', id)
    .order('created_at', { ascending: true });

  if (error) return dbFailure(error);
  return NextResponse.json({ replies: data ?? [] });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const { id } = await params;
  const post = cleanPost(await readJsonObject(req), 'reply');
  if (!post.ok) return NextResponse.json({ error: post.error }, { status: 400 });

  const { data, error } = await session.supabase
    .from('academy_replies')
    .insert({
      question_id: id,
      user_id: session.userId,
      user_email: session.email ?? '',
      user_name: session.email?.split('@')[0] ?? '',
      body: post.body,
      is_coach_answer: isAdmin(session.email),
    })
    .select(REPLY_COLS)
    .single();

  if (error) return dbFailure(error);
  return NextResponse.json({ reply: data });
}
