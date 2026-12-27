import { getPublishedPosts } from '@/lib/blog/posts.server';
import { llmsText } from '@/lib/seo/feeds';

export const revalidate = 900;

export function GET() {
  return new Response(llmsText(getPublishedPosts()), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
