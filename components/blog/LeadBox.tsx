'use client';

import React, { useState } from 'react';
import Link from 'next/link';

export default function LeadBox({ article }: { article: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setState('sending');
    setError('');
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          name: form.get('name'),
          website: form.get('website'),
          consent: form.get('consent') === 'on',
          article,
        }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error);
      setState('done');
    } catch (err) {
      setError((err instanceof Error && err.message) || 'Could not sign you up. Please try again.');
      setState('idle');
    }
  };

  const field: React.CSSProperties = {
    display: 'block', width: '100%', minHeight: 44, margin: '0 0 10px', padding: '0 12px',
    borderRadius: 10, border: '1px solid var(--cl-border)', fontSize: 16, fontFamily: 'inherit',
  };

  if (state === 'done') return <p role="status">Thank you. You are on the list.</p>;
  return (
    <form onSubmit={submit} aria-label="Email updates" style={{ margin: '40px 0', maxWidth: 420 }}>
      <h2>Get the next article by email</h2>
      <input name="name" autoComplete="given-name" placeholder="First name (optional)" aria-label="First name" style={field} />
      <input name="email" type="email" required autoComplete="email" placeholder="Email" aria-label="Email" style={field} />
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: -9999 }} />
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', margin: '4px 0 14px', fontSize: 14, lineHeight: 1.5 }}>
        <input name="consent" type="checkbox" required style={{ marginTop: 3, width: 18, height: 18 }} />
        <span>
          Email me tennis tips and AngleMotion news. I can stop at any time. <Link href="/privacy">Privacy</Link>
        </span>
      </label>
      <button type="submit" className="blog-btn" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Sign up'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
