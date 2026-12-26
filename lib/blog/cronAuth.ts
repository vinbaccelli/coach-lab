import { timingSafeEqual } from 'node:crypto';

/**
 * The 401 for a cron call without `Authorization: Bearer $CRON_SECRET`, or null
 * when the call may proceed. Without the variable set, every call is refused.
 * Kept free of Next imports so the test runner can load it.
 */
export function cronRefusal(req: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const wanted = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}
