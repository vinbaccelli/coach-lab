import type { Metadata } from 'next';
import Link from 'next/link';
import JsonLd from '@/components/blog/JsonLd';
import PostCard from '@/components/blog/PostCard';
import { TrialCta } from '@/components/blog/BlogChrome';
import { getAuthor } from '@/lib/blog/authors';
import { CATEGORIES } from '@/lib/blog/categories';
import { getPublishedPosts, getUsedCategories } from '@/lib/blog/posts.server';
import { absoluteUrl, BLOG_OG_IMAGE, BLOG_OG_IMAGE_SIZE, ORGANIZATION_ID, SITE_NAME, WEBSITE_ID } from '@/lib/seo/site';

const TITLE = 'AngleMotion Academy: tennis video analysis';
const DESCRIPTION =
  'Free articles on analyzing tennis strokes on video: how to film, what to look for and how to measure it with AngleMotion.';

/** Where a new reader begins, in order. Only public articles are shown. */
const START_HERE = ['how-to-analyze-a-tennis-stroke-on-video'];

// Regenerated at most every 15 minutes, so a scheduled post (`publishAt`) appears without a deploy.
export const revalidate = 900;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: absoluteUrl('/academy'), types: { 'application/rss+xml': absoluteUrl('/academy/feed.xml') } },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_US',
    url: absoluteUrl('/academy'),
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: absoluteUrl(BLOG_OG_IMAGE), ...BLOG_OG_IMAGE_SIZE }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [absoluteUrl(BLOG_OG_IMAGE)] },
};

export default function AcademyHub() {
  const posts = getPublishedPosts();
  const categories = getUsedCategories();
  const start = START_HERE.flatMap((slug) => posts.filter((p) => p.slug === slug));
  const author = getAuthor('Vin Baccelli')!;
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'AngleMotion Academy',
          url: absoluteUrl('/academy'),
          description: DESCRIPTION,
          isPartOf: { '@id': WEBSITE_ID },
          publisher: { '@id': ORGANIZATION_ID },
        }}
      />
      <h1>AngleMotion Academy</h1>
      <p className="blog-lede">
        AngleMotion Academy is a free, public set of articles on analyzing tennis strokes on video, for players,
        parents and coaches. It covers how to film, what to look for and how to measure it in AngleMotion, a video
        analysis tool that runs in the browser. The tool measures; the coach decides.
      </p>
      {categories.length > 0 && (
        <nav className="blog-chips" aria-label="Topics">
          {categories.map((c) => (
            <Link key={c} href={`/academy/category/${c}`}>{CATEGORIES[c].label}</Link>
          ))}
        </nav>
      )}
      {start.length > 0 && (
        <section aria-label="Start here">
          <h2>Start here</h2>
          <ol>
            {start.map((p) => (
              <li key={p.slug}><Link href={`/academy/${p.slug}`}>{p.title}</Link></li>
            ))}
          </ol>
        </section>
      )}
      <section aria-label="Latest articles">
        <h2>Latest articles</h2>
        {posts.length === 0 ? <p>The first articles are on the way.</p> : posts.map((p) => <PostCard key={p.slug} post={p} minutes={p.readingMinutes} />)}
      </section>
      <section className="blog-author" aria-label="About the author">
        <h2>About {author.name}</h2>
        <p>{author.bio}</p>
        <p><Link href={author.url}>See {author.name}’s coaching profile</Link></p>
      </section>
      <TrialCta />
      <p>Subscriber? Your <Link href="/library" prefetch={false}>resource library and Q&amp;A</Link> are here.</p>
    </>
  );
}
