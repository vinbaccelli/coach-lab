import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { cleanPost, QUESTION_COLS } from '@/lib/academy/forum';
import { dbFailure } from '@/lib/players/routeKit';

export async function GET() {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const { data, error } = await session.supabase
    .from('academy_questions')
    .select(QUESTION_COLS)
    .order('created_at', { ascending: false });

  if (error) return dbFailure(error);
  return NextResponse.json({ questions: data ?? [] });
}

export async function POST(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const post = cleanPost(await readJsonObject(req), 'question');
  if (!post.ok) return NextResponse.json({ error: post.error }, { status: 400 });

  const { data, error } = await session.supabase
    .from('academy_questions')
    .insert({
      user_id: session.userId,
      user_email: session.email ?? '',
      user_name: session.email?.split('@')[0] ?? '',
      title: post.title,
      body: post.body,
      category: post.category,
    })
    .select(QUESTION_COLS)
    .single();

  if (error) return dbFailure(error);
  return NextResponse.json({ question: data });
}

export async function DELETE(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const id = (await readJsonObject<{ id: string }>(req))?.id;
  if (!id) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  const { error } = await session.supabase
    .from('academy_questions')
    .delete()
    .eq('id', id)
    .eq('user_id', session.userId);

  if (error) return dbFailure(error);
  return NextResponse.json({ ok: true });
}
