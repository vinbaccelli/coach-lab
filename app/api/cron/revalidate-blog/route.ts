import { timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Called by the Vercel cron (vercel.json) so a post whose `publishAt` has passed
 * appears that morning (docs/BLOG.md). Vercel sends `Authorization: Bearer
 * $CRON_SECRET`; without the variable set, every call is refused.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const wanted = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  revalidatePath('/academy', 'layout');
  revalidatePath('/academy/feed.xml');
  revalidatePath('/sitemap.xml');
  revalidatePath('/llms.txt');
  return NextResponse.json({ revalidated: true });
}
