import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import JsonLd from '@/components/blog/JsonLd';
import Markdown from '@/components/blog/Markdown';
import { TrialCta } from '@/components/blog/BlogChrome';
import PostCard, { formatDate } from '@/components/blog/PostCard';
import { getAuthor } from '@/lib/blog/authors';
import { CATEGORIES } from '@/lib/blog/categories';
import { getPostBySlug, getPublishedPosts } from '@/lib/blog/posts.server';
import { absoluteUrl, BLOG_OG_IMAGE, BLOG_OG_IMAGE_SIZE, SITE_NAME } from '@/lib/seo/site';

// Slugs that were not public at build time are rendered on demand, so a scheduled post can appear later.
// A draft, a future post or an unknown slug is still a real 404 (notFound below).
export const dynamicParams = true;
// Regenerated at most every 15 minutes, so a scheduled post (`publishAt`) appears without a deploy.
export const revalidate = 900;

export function generateStaticParams() {
  return getPublishedPosts().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) return {};
  const url = absoluteUrl(`/blog/${post.slug}`);
  const image = absoluteUrl(post.image ?? BLOG_OG_IMAGE);
  const author = getAuthor(post.author);
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: url },
    authors: author ? [{ name: author.name, url: absoluteUrl(author.url) }] : [{ name: post.author }],
    openGraph: {
      type: 'article',
      siteName: SITE_NAME,
      url,
      title: post.title,
      description: post.description,
      publishedTime: post.publishAt ?? post.date,
      modifiedTime: post.updated ?? post.publishAt ?? post.date,
      authors: [post.author],
      images: [{ url: image, ...(post.image ? {} : BLOG_OG_IMAGE_SIZE) }],
    },
    twitter: { card: 'summary_large_image', title: post.title, description: post.description, images: [image] },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) notFound();

  const url = absoluteUrl(`/blog/${post.slug}`);
  const author = getAuthor(post.author);
  const related = getPublishedPosts().filter((p) => p.category === post.category && p.slug !== post.slug).slice(0, 3);

  return (
    <article>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.description,
          datePublished: post.publishAt ?? post.date,
          dateModified: post.updated ?? post.publishAt ?? post.date,
          image: [absoluteUrl(post.image ?? BLOG_OG_IMAGE)],
          mainEntityOfPage: { '@type': 'WebPage', '@id': url },
          author: { '@type': 'Person', name: post.author, ...(author ? { url: absoluteUrl(author.url) } : {}) },
          publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: absoluteUrl('/logo-square-new.jpg') } },
        }}
      />
      {post.video && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: post.title,
            description: post.description,
            thumbnailUrl: [`https://i.ytimg.com/vi/${post.video.split('/').pop()}/hqdefault.jpg`],
            uploadDate: post.videoDate,
            embedUrl: post.video,
          }}
        />
      )}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: absoluteUrl('/') },
            { '@type': 'ListItem', position: 2, name: 'Academy', item: absoluteUrl('/blog') },
            { '@type': 'ListItem', position: 3, name: post.title, item: url },
          ],
        }}
      />
      <p className="blog-meta">
        <Link href="/blog">Academy</Link> / <Link href={`/blog/category/${post.category}`}>{CATEGORIES[post.category].label}</Link>
      </p>
      <h1>{post.title}</h1>
      <p className="blog-byline">
        By {author ? <Link href={author.url}>{post.author}</Link> : post.author}
        <span aria-hidden="true"> · </span>
        <time dateTime={post.date}>{formatDate(post.date)}</time>
        {post.updated && <> <span aria-hidden="true">· </span>Updated <time dateTime={post.updated}>{formatDate(post.updated)}</time></>}
        <span aria-hidden="true"> · </span>
        {post.readingMinutes} min read
      </p>
      {post.video && (
        <>
          {/* `credentialless`: every page sends COEP (next.config.js), which blocks a plain YouTube frame. */}
          <iframe className="blog-video" src={post.video} title={post.title} loading="lazy" allowFullScreen {...{ credentialless: '' }} />
          <p><a href={`https://www.youtube.com/watch?v=${post.video.split('/').pop()}`}>Watch on YouTube</a></p>
        </>
      )}
      <Markdown blocks={post.blocks} />
      <TrialCta />
      {author && (
        <section className="blog-author" aria-label="About the author">
          <h2>About {author.name}</h2>
          <p>{author.bio}</p>
          <p><Link href={author.url}>See {author.name}’s coaching profile</Link></p>
        </section>
      )}
      {related.length > 0 && (
        <section aria-label="Related articles">
          <h2>Related articles</h2>
          {related.map((p) => <PostCard key={p.slug} post={p} minutes={p.readingMinutes} />)}
        </section>
      )}
    </article>
  );
}
