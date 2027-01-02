import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { getEntitlement, TRIAL_MS } from '@/lib/entitlements.server';

/**
 * Remaining free-trial time for the current coach. READ-ONLY — it never starts a
 * trial (middleware does that on the first gated request); it only reports the
 * clock so the UI can show a countdown. Returns `subscribed` for paying coaches
 * and admins so the banner stays hidden for them.
 */
export async function GET() {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // The SAME decision as the page gate. This route used to look at the coach's own subscription only, so Academy seat
  // members and coaches with a complimentary grant were sent to /pricing in the middle of their work, and so was a paying
  // coach after one failed read (docs/KNOWN_ISSUES.md 164). A read that fails answers 503, which the banner ignores.
  const unknown = (why: string) => {
    console.error('[trial/status]', why);
    return NextResponse.json({ error: 'Could not read your plan.' }, { status: 503 });
  };
  try {
    const ent = await getEntitlement(session.supabase, { id: session.userId, email: session.email }, { startTrial: false });
    if (ent.admin || ent.plan) return NextResponse.json({ state: 'subscribed' });
  } catch (e) {
    return unknown(e instanceof Error ? e.message : String(e));
  }

  const { data: trial, error } = await session.supabase
    .from('trials')
    .select('started_at')
    .eq('user_id', session.userId)
    .maybeSingle<{ started_at: string }>();
  if (error) return unknown(error.message);

  if (!trial?.started_at) {
    return NextResponse.json({ state: 'none', remainingMs: TRIAL_MS });
  }
  const remainingMs = Math.max(0, TRIAL_MS - (Date.now() - new Date(trial.started_at).getTime()));
  return NextResponse.json({ state: remainingMs > 0 ? 'active' : 'expired', remainingMs });
}
