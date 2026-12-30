import { NextResponse } from 'next/server';
import { leadsConfigured, parseLead } from '@/lib/leads';

/** Public: an Academy reader asks for email updates. Passed on to the CRM sheet (scripts/crm/). Never logged. */
export async function POST(req: Request) {
  if (!leadsConfigured()) return NextResponse.json({ error: 'Not available' }, { status: 503 });
  const lead = parseLead(await req.json().catch(() => null));
  if (!lead) return NextResponse.json({ error: 'Enter a valid email and tick the box.' }, { status: 400 });
  try {
    const res = await fetch(process.env.LEADS_WEBHOOK_URL!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...lead, secret: process.env.LEADS_SECRET }),
      signal: AbortSignal.timeout(20_000),
    });
    const out = (await res.json()) as { ok?: boolean };
    if (!res.ok || !out.ok) throw new Error('rejected');
  } catch {
    return NextResponse.json({ error: 'Could not sign you up. Please try again.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
