import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { isAdmin } from '@/lib/admin';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { dbError, dbFailure } from '@/lib/players/routeKit';

export async function GET() {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;

  const { data, error } = await session.supabase
    .from('academy_resources')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) return dbError(error, { resources: [] });
  return NextResponse.json({ resources: data ?? [] });
}

export async function POST(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;
  if (!isAdmin(session.email)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const body = await readJsonObject<{ title: string; description: string; category: string; pdf_url: string; sort_order: number }>(req);
  if (!body) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });

  if (typeof body.title !== 'string' || !body.title.trim() || typeof body.pdf_url !== 'string' || !body.pdf_url.trim()) {
    return NextResponse.json({ error: 'title and pdf_url are required' }, { status: 400 });
  }

  const { data, error } = await session.supabase
    .from('academy_resources')
    .insert({
      title: body.title.trim(),
      description: body.description ?? '',
      category: body.category ?? 'guide',
      pdf_url: body.pdf_url.trim(),
      sort_order: body.sort_order ?? 0,
      created_by: session.userId,
    })
    .select('*')
    .single();

  if (error) return dbFailure(error);
  return NextResponse.json({ resource: data });
}

export async function DELETE(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'academy');
  if (denied) return denied;
  if (!isAdmin(session.email)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const id = (await readJsonObject<{ id: string }>(req))?.id;
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  const { error } = await session.supabase
    .from('academy_resources')
    .delete()
    .eq('id', id);

  if (error) return dbFailure(error);
  return NextResponse.json({ ok: true });
}
