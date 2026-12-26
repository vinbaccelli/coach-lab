import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import JsonLd from '@/components/blog/JsonLd';
import PostCard from '@/components/blog/PostCard';
import { CATEGORIES, isCategory } from '@/lib/blog/categories';
import { getPublishedPosts, getUsedCategories } from '@/lib/blog/posts.server';
import { absoluteUrl, BLOG_OG_IMAGE, BLOG_OG_IMAGE_SIZE, SITE_NAME } from '@/lib/seo/site';

// A category's first post can be a scheduled one, so categories not known at build time must be allowed.
// Unknown or empty categories still 404 below.
export const dynamicParams = true;
// Regenerated at most every 15 minutes, so a scheduled post (`publishAt`) appears without a deploy.
export const revalidate = 900;

export function generateStaticParams() {
  return getUsedCategories().map((category) => ({ category }));
}

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  if (!isCategory(category)) return {};
  const { label, description } = CATEGORIES[category];
  const title = `${label}: AngleMotion Academy`;
  const url = absoluteUrl(`/academy/category/${category}`);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', siteName: SITE_NAME, url, title, description, images: [{ url: absoluteUrl(BLOG_OG_IMAGE), ...BLOG_OG_IMAGE_SIZE }] },
    twitter: { card: 'summary_large_image', title, description, images: [absoluteUrl(BLOG_OG_IMAGE)] },
  };
}

export default async function CategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  if (!isCategory(category)) notFound();
  const posts = getPublishedPosts().filter((p) => p.category === category);
  if (posts.length === 0) notFound();
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Academy', item: absoluteUrl('/academy') },
            { '@type': 'ListItem', position: 2, name: CATEGORIES[category].label, item: absoluteUrl(`/academy/category/${category}`) },
          ],
        }}
      />
      <p className="blog-meta"><Link href="/academy">Academy</Link> / {CATEGORIES[category].label}</p>
      <h1>{CATEGORIES[category].label}</h1>
      <p className="blog-lede">{CATEGORIES[category].description}</p>
      {posts.map((p) => <PostCard key={p.slug} post={p} minutes={p.readingMinutes} />)}
    </>
  );
}
