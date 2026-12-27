'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { FileText, Trash2, ExternalLink } from 'lucide-react';
import PublishArticleForm from '@/components/academy/PublishArticleForm';
import AcademyForum from '@/components/academy/AcademyForum';
import { isAdmin } from '@/lib/admin';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

interface AcademyResource {
  id: string;
  title: string;
  description: string;
  category: string;
  pdf_url: string;
  sort_order: number;
}

const sectionTitle: React.CSSProperties = {
  fontSize: 13, fontWeight: 800, color: 'var(--cl-text-primary)', margin: '0 0 8px',
};

const body: React.CSSProperties = {
  fontSize: 12, lineHeight: 1.55, color: 'var(--cl-text-secondary)', margin: '0 0 14px',
};

const list: React.CSSProperties = {
  margin: '0 0 14px', paddingLeft: 18, fontSize: 12, lineHeight: 1.55, color: 'var(--cl-text-secondary)',
};

export default function AngleMotionAcademy() {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [resources, setResources] = useState<AcademyResource[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const sb = createSupabaseBrowserClient();
    sb?.auth.getUser().then(r => setUserEmail(r.data?.user?.email ?? null));
    fetch('/api/academy').then(r => r.json()).then(d => {
      setResources(d.resources ?? []);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const admin = isAdmin(userEmail);

  // V2: the members-only "Add PDF resource" upload was retired when the Academy went public. To bring it back,
  // restore it from git history (components/CoachLabAcademy.tsx): the API (app/api/academy) still accepts it.

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch('/api/academy', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) setResources(prev => prev.filter(r => r.id !== id));
  }, []);

  const guides = resources.filter(r => r.category === 'guide');
  const ebooks = resources.filter(r => r.category === 'ebook');
  const drills = resources.filter(r => r.category === 'drill');

  return (
    <div style={{ padding: '4px 2px 12px' }}>
      {admin && <PublishArticleForm />}

      {/* PDF Resources from DB */}
      {!loading && resources.length > 0 && (
        <>
          {ebooks.length > 0 && (
            <>
              <h3 style={sectionTitle}>eBooks</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                {ebooks.map(r => (
                  <ResourceCard key={r.id} resource={r} admin={admin} onDelete={handleDelete} />
                ))}
              </div>
            </>
          )}
          {guides.length > 0 && (
            <>
              <h3 style={sectionTitle}>Guides</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                {guides.map(r => (
                  <ResourceCard key={r.id} resource={r} admin={admin} onDelete={handleDelete} />
                ))}
              </div>
            </>
          )}
          {drills.length > 0 && (
            <>
              <h3 style={sectionTitle}>Drills &amp; Exercises</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                {drills.map(r => (
                  <ResourceCard key={r.id} resource={r} admin={admin} onDelete={handleDelete} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {loading && <p style={body}>Loading resources…</p>}

      {/* Q&A Forum */}
      <AcademyForum />
    </div>
  );
}

function ResourceCard({ resource, admin, onDelete }: { resource: AcademyResource; admin: boolean; onDelete: (id: string) => void }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px',
      borderRadius: 10, border: '1px solid var(--cl-border)', background: 'var(--cl-bg-panel)',
    }}>
      <FileText size={20} style={{ color: 'var(--cl-destructive)', flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--cl-text-primary)' }}>{resource.title}</div>
        {resource.description && (
          <div style={{ fontSize: 11, color: 'var(--cl-text-secondary)', marginTop: 2 }}>{resource.description}</div>
        )}
      </div>
      <a
        href={resource.pdf_url}
        target="_blank"
        rel="noreferrer"
        style={{
          display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px',
          borderRadius: 6, background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill)',
          fontSize: 11, fontWeight: 600, textDecoration: 'none', flexShrink: 0,
        }}
      >
        <ExternalLink size={12} /> Open
      </a>
      {admin && (
        <button
          type="button"
          onClick={() => onDelete(resource.id)}
          style={{ background: 'none', border: 'none', color: 'var(--cl-destructive)', cursor: 'pointer', padding: 4, flexShrink: 0 }}
        >
          <Trash2 size={14} />
        </button>
      )}
    </div>
  );
}
