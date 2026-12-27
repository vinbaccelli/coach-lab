import { getPublishedPosts } from '@/lib/blog/posts.server';
import { rssFeed } from '@/lib/seo/feeds';

export const revalidate = 900;

export function GET() {
  return new Response(rssFeed(getPublishedPosts()), { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
