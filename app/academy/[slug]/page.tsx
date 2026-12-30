import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import JsonLd from '@/components/blog/JsonLd';
import Markdown from '@/components/blog/Markdown';
import { CoachCta, InlineCta, TrialCta } from '@/components/blog/BlogChrome';
import YouTubeFacade from '@/components/blog/YouTubeFacade';
import LeadBox from '@/components/blog/LeadBox';
import { leadsConfigured } from '@/lib/leads';
import { faqFromBlocks } from '@/lib/blog/faq';
import PostCard, { formatDate } from '@/components/blog/PostCard';
import { getAuthor } from '@/lib/blog/authors';
import { CATEGORIES } from '@/lib/blog/categories';
import { getPostBySlug, getPublishedPosts } from '@/lib/blog/posts.server';
import { absoluteUrl, BLOG_OG_IMAGE, BLOG_OG_IMAGE_SIZE, ORGANIZATION_ID, personId, SITE_NAME, WEBSITE_ID } from '@/lib/seo/site';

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
  const url = absoluteUrl(`/academy/${post.slug}`);
  const image = absoluteUrl(post.image ?? BLOG_OG_IMAGE);
  const author = getAuthor(post.author);
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: url, types: { 'application/rss+xml': absoluteUrl('/academy/feed.xml') } },
    authors: author ? [{ name: author.name, url: absoluteUrl(author.url) }] : [{ name: post.author }],
    openGraph: {
      type: 'article',
      siteName: SITE_NAME,
      locale: 'en_US',
      url,
      title: post.title,
      description: post.description,
      publishedTime: post.publishAt ?? post.date,
      modifiedTime: post.updated ?? post.publishAt ?? post.date,
      authors: [post.author],
      images: [{ url: image, ...(post.image ? { alt: post.imageAlt } : BLOG_OG_IMAGE_SIZE) }],
    },
    twitter: { card: 'summary_large_image', title: post.title, description: post.description, images: [image] },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = getPostBySlug(slug);
  if (!post) notFound();

  const url = absoluteUrl(`/academy/${post.slug}`);
  const author = getAuthor(post.author);
  // The post's own picks first (only once they are public), then others from the same topic.
  const published = getPublishedPosts().filter((p) => p.slug !== post.slug);
  const picked = post.related.flatMap((s) => published.filter((p) => p.slug === s));
  const related = [...picked, ...published.filter((p) => p.category === post.category && !picked.includes(p))].slice(0, 3);
  const faq = faqFromBlocks(post.blocks);
  // The mid-article line goes before the second heading; a short post without one only has the boxes at the end.
  const headings = post.blocks.flatMap((b, i) => (b.t === 'h' && b.level === 2 ? [i] : []));
  const split = headings[1];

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
          articleSection: CATEGORIES[post.category].label,
          ...(post.tags.length ? { keywords: post.tags.join(', ') } : {}),
          isPartOf: { '@id': WEBSITE_ID },
          author: { '@type': 'Person', name: post.author, ...(author ? { '@id': personId(author.url.split('/').pop()!), url: absoluteUrl(author.url) } : {}) },
          publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID, name: SITE_NAME, logo: { '@type': 'ImageObject', url: absoluteUrl('/logo-square-new.jpg') } },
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
            { '@type': 'ListItem', position: 1, name: 'Academy', item: absoluteUrl('/academy') },
            { '@type': 'ListItem', position: 2, name: CATEGORIES[post.category].label, item: absoluteUrl(`/academy/category/${post.category}`) },
            { '@type': 'ListItem', position: 3, name: post.title, item: url },
          ],
        }}
      />
      <p className="blog-meta">
        <Link href="/academy">Academy</Link> / <Link href={`/academy/category/${post.category}`}>{CATEGORIES[post.category].label}</Link> / <span aria-current="page">{post.title}</span>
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
          <YouTubeFacade id={post.video.split('/').pop()!} title={post.title} />
          <p><a href={`https://www.youtube.com/watch?v=${post.video.split('/').pop()}`}>Watch on YouTube</a></p>
        </>
      )}
      {post.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="blog-hero" src={post.image} alt={post.imageAlt} />
      )}
      {split === undefined ? (
        <Markdown blocks={post.blocks} />
      ) : (
        <>
          <Markdown blocks={post.blocks.slice(0, split)} />
          <InlineCta />
          <Markdown blocks={post.blocks.slice(split)} />
        </>
      )}
      {post.pdf && <p><a href={post.pdf}>Download the PDF: {post.title}</a></p>}
      {faq.length > 0 && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
          }}
        />
      )}
      <TrialCta />
      <CoachCta />
      {leadsConfigured() && <LeadBox article={post.slug} />}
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
