import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { cronRefusal } from '@/lib/blog/cronAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Called by the Vercel cron (vercel.json) so a post whose `publishAt` has passed
 * appears that morning (docs/BLOG.md). Vercel sends `Authorization: Bearer
 * $CRON_SECRET` (lib/blog/cronAuth.ts).
 */
export async function GET(req: Request) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  revalidatePath('/academy', 'layout');
  revalidatePath('/academy/feed.xml');
  revalidatePath('/sitemap.xml');
  revalidatePath('/llms.txt');
  return NextResponse.json({ revalidated: true });
}
