import { getPublishedPosts } from '@/lib/blog/posts.server';
import { llmsText } from '@/lib/seo/feeds';
import { getLivePrices } from '@/lib/billing/livePrices';

export const revalidate = 900;

export async function GET() {
  return new Response(llmsText(getPublishedPosts(), await getLivePrices()), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
