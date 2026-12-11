import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { acceptAgreement, agreementView } from '@/lib/affiliates.server';

/** Public, by secret token (the link in the contract email). GET: the contract. POST { name }: accept it. */
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const db = createSupabaseServiceClient();
  if (!db) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  const view = await agreementView(db, token).catch(() => null);
  if (!view) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; agree?: unknown };
  if (body.agree !== true) return NextResponse.json({ error: 'Please tick the box to agree' }, { status: 400 });
  const db = createSupabaseServiceClient();
  if (!db) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim().slice(0, 64) || null;
  try {
    const r = await acceptAgreement(db, token, body.name, ip);
    if (r === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (r === 'bad_name') return NextResponse.json({ error: 'Please type your full name' }, { status: 400 });
    return NextResponse.json({ ok: true, already: r === 'already' });
  } catch {
    return NextResponse.json({ error: 'Could not save your acceptance, please try again' }, { status: 500 });
  }
}
