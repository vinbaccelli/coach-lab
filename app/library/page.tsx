import WorkspaceChrome from '@/components/WorkspaceChrome';
import AngleMotionAcademy from '@/components/CoachLabAcademy';
import Link from 'next/link';
import { getPublishedPosts } from '@/lib/blog/posts.server';
import { ChevronLeft } from 'lucide-react';

// Members' uploads and Q&A. Private: gated in middleware.ts, disallowed and never indexed.
export const metadata = { title: 'Academy library – AngleMotion', robots: { index: false, follow: false } };

// The article list changes when a scheduled post comes due.
export const revalidate = 900;

export default function LibraryPage() {
  const posts = getPublishedPosts().slice(0, 10);
  return (
    <WorkspaceChrome>
      <div
        style={{
          width: '100%',
          maxWidth: 720,
          margin: '0 auto',
          padding: '24px 16px calc(80px + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <Link
          href="/"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 14,
            fontWeight: 700,
            color: 'var(--cl-accent)',
            textDecoration: 'none',
            marginBottom: 16,
          }}
        >
          <ChevronLeft size={18} />
          Control Panel
        </Link>
        <h1 style={{ margin: '0 0 8px', fontSize: 26, fontWeight: 900, color: '#111827' }}>
          Academy library
        </h1>
        <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--cl-text-secondary)', lineHeight: 1.5 }}>
          How to prepare, store, and import videos for V1 — upload files into AngleMotion after using
          YouTube, Drive, or your camera roll.
        </p>
        <Link
          href="/academy"
          style={{ display: 'block', marginBottom: 20, fontSize: 15, fontWeight: 700, color: 'var(--cl-accent)' }}
        >
          Read the AngleMotion Academy articles
        </Link>
        <ul style={{ margin: '0 0 24px', paddingLeft: 18, fontSize: 14, lineHeight: 1.9 }}>
          {posts.map((p) => (
            <li key={p.slug}>
              <Link href={`/academy/${p.slug}`} style={{ color: 'var(--cl-text-primary)' }}>{p.title}</Link>
            </li>
          ))}
        </ul>
        <AngleMotionAcademy />
      </div>
    </WorkspaceChrome>
  );
}
