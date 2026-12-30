'use client';

import React, { useState } from 'react';
import { CATEGORIES } from '@/lib/blog/categories';
import { buildDraftFile, type DraftInput } from '@/lib/blog/draftFile';

/** GitHub refuses very long addresses; past this the file is copied and pasted instead. */
const MAX_URL = 6000;
const NEW_FILE = 'https://github.com/vinbaccelli/coach-lab/new/main';

const EMPTY: DraftInput = { slug: '', title: '', description: '', category: 'articles', publishAt: '', image: '', imageAlt: '', pdf: '', body: '' };
const field: React.CSSProperties = { padding: '8px 12px', borderRadius: 8, border: '1px solid var(--cl-border)', fontSize: 13, width: '100%' };

/**
 * Admin only. Writes the article file and hands it to GitHub, where it becomes a
 * pull request. Nothing is saved or published by the app itself (docs/BLOG.md).
 */
export default function PublishArticleForm() {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState(EMPTY);
  const [message, setMessage] = useState('');
  const set = (k: keyof DraftInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setD((v) => ({ ...v, [k]: e.target.value }));

  const create = async () => {
    try {
      const file = buildDraftFile(d);
      const name = `content/blog/${d.slug}.md`;
      let url = `${NEW_FILE}?filename=${encodeURIComponent(name)}&value=${encodeURIComponent(file)}`;
      if (url.length > MAX_URL) {
        await navigator.clipboard.writeText(file);
        url = `${NEW_FILE}?filename=${encodeURIComponent(name)}`;
        setMessage('The article is copied. Paste it into the GitHub editor.');
      } else {
        setMessage('');
      }
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not create the file.');
    }
  };

  const input = (k: keyof DraftInput, label: string, type = 'text') => (
    <label style={{ fontSize: 12 }}>{label}
      <input type={type} value={d[k]} onChange={set(k)} style={field} />
    </label>
  );

  return (
    <div style={{ marginBottom: 16 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        style={{ padding: '10px 16px', borderRadius: 10, border: '1px solid var(--cl-accent)', background: 'rgba(0,122,255,0.06)', color: 'var(--cl-accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer', width: '100%' }}>
        Publish Academy article or PDF (public/SEO)
      </button>
      {open && (
        <div style={{ padding: 16, marginTop: 8, borderRadius: 12, border: '1px solid var(--cl-border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ fontSize: 12, margin: 0, color: 'var(--cl-text-secondary)' }}>
            Nothing is live until the pull request is merged and the publish date has passed; a future date stays hidden until then. Everything here becomes public once approved. Never attach a keyword-gated PDF. This creates a draft on GitHub: choose
            “Create a new branch and start a pull request”.
          </p>
          {input('title', 'Title (70 characters at most)')}
          {input('slug', 'Address, e.g. racket-lag-what-to-measure')}
          {input('description', 'Search description (160 characters at most)')}
          <label style={{ fontSize: 12 }}>Topic
            <select value={d.category} onChange={set('category')} style={field}>
              {Object.entries(CATEGORIES).map(([key, c]) => <option key={key} value={key}>{c.label}</option>)}
            </select>
          </label>
          {input('publishAt', 'Publish at (Rome time)', 'datetime-local')}
          {input('image', 'Share image path (optional)')}
          {input('imageAlt', 'Image alt text (required with an image)')}
          {input('pdf', 'PDF path, e.g. /academy-pdfs/name.pdf (optional; upload it to public/academy-pdfs/ on GitHub)')}
          <label style={{ fontSize: 12 }}>Article (Markdown)
            <textarea value={d.body} onChange={set('body')} rows={8} style={field} />
          </label>
          <button type="button" onClick={create} style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill)', fontWeight: 600, cursor: 'pointer' }}>
            Create draft on GitHub
          </button>
          {message && <p role="status" style={{ fontSize: 12, margin: 0 }}>{message}</p>}
        </div>
      )}
    </div>
  );
}
