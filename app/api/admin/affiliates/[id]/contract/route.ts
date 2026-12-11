import { NextResponse } from 'next/server';
import { adminInvoicesAccess } from '@/lib/billing/invoicing/adminAccess';
import { issueContract } from '@/lib/affiliates.server';

/**
 * Admin: (re)send the collaboration contract to the affiliate's email.
 * Body: { reaccept?: true }. Without it an already-accepted affiliate is left alone;
 * with it they go back to pending (the link stops counting until they accept the new terms).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const access = await adminInvoicesAccess();
  if ('response' in access) return access.response;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { reaccept?: unknown };
  try {
    const result = await issueContract(access.db, id, { reaccept: body.reaccept === true });
    if (!result) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (result.status === 'accepted') return NextResponse.json({ error: 'Already accepted. Use "Ask to accept new terms" if the terms changed.' }, { status: 409 });
    if (!result.email.ok) {
      const why = result.email.reason === 'not_configured' ? 'Email is not set up yet (RESEND_API_KEY is missing)' : `The email could not be sent (${result.email.detail ?? result.email.reason})`;
      return NextResponse.json({ error: why }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}
