'use client';

/**
 * The affiliate contract, /agreement/<token>: public, by the secret token in the
 * contract email, never indexed. Shows the agreement for THEIR terms, and an
 * "I agree" form (typed name + checkbox). Accepting switches their link on.
 * Logic: lib/affiliates.server.ts agreementView / acceptAgreement.
 */

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { AgreementView } from '@/lib/affiliates.server';

const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });

export default function AgreementPage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<AgreementView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [name, setName] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await fetch(`/api/affiliate-agreement/${token}`, { cache: 'no-store' });
    if (!res.ok) { setState('missing'); return; }
    setView((await res.json()) as AgreementView);
    setState('ready');
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const accept = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/affiliate-agreement/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, agree }) });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) { setError(b.error ?? 'Something went wrong'); return; }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const accepted = view?.status === 'accepted' || view?.status === 'exempt';
  return (
    <div style={{ height: '100dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', background: 'linear-gradient(160deg, #0a0a10 0%, #0f1420 100%)', color: 'var(--cl-text-on-fill)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
      <meta name="robots" content="noindex,nofollow" />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '28px 16px 48px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {state === 'loading' && <p style={{ opacity: 0.8 }}>Loading…</p>}
        {state === 'missing' && (
          <div style={card}><h1 style={h1}>Agreement not found</h1><p style={p}>This link is not valid. Please use the link from the latest email, or ask AngleMotion to send it again.</p></div>
        )}
        {state === 'ready' && view && (
          <>
            <div style={card}>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 700, opacity: 0.7 }}>AngleMotion affiliate agreement · version {view.version}</p>
              <h1 style={h1}>{view.name}</h1>
              <p style={p}>
                Commission: <strong>{view.pct}%</strong> on {view.recurring ? 'every payment (renewals included)' : 'the first payment only'}.
              </p>
            </div>
            <div style={card}>
              {view.sections.map((s) => (
                <section key={s.title} style={{ marginBottom: 14 }}>
                  <h2 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 800 }}>{s.title}</h2>
                  <p style={{ ...p, margin: 0 }}>{s.body}</p>
                </section>
              ))}
            </div>
            {accepted ? (
              <div style={{ ...card, borderColor: 'rgba(48,209,88,0.5)' }} role="status">
                <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 800 }}>{view.status === 'accepted' ? 'Accepted — thank you' : 'No acceptance needed'}</h2>
                <p style={p}>
                  {view.status === 'accepted' && view.acceptedAt
                    ? `Accepted by ${view.acceptedName ?? view.name} on ${fmt(view.acceptedAt)}. Your link is now active and your private page shows your numbers.`
                    : 'Your link is already active.'}
                </p>
              </div>
            ) : (
              <div style={card}>
                <h2 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 800 }}>Accept the agreement</h2>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 600 }}>
                  Your full name
                  <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={input} />
                </label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12, fontSize: 14, lineHeight: 1.4 }}>
                  <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 3 }} />
                  <span>I have read the agreement above and I agree to it.</span>
                </label>
                {error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--cl-destructive-text)', fontWeight: 600 }}>{error}</p>}
                <button type="button" disabled={busy || !agree || name.trim().length < 2} onClick={() => void accept()} style={btn}>
                  {busy ? 'Saving…' : 'I agree'}
                </button>
                <p style={{ ...p, fontSize: 12, opacity: 0.7, marginTop: 8 }}>Your link starts counting only after you accept.</p>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const card: React.CSSProperties = { padding: 20, borderRadius: 14, background: 'rgba(15, 15, 18, 0.65)', border: '1px solid rgba(255,255,255,0.12)' };
const h1: React.CSSProperties = { margin: '4px 0 8px', fontSize: 22, fontWeight: 800 };
const p: React.CSSProperties = { margin: '4px 0 0', fontSize: 14, lineHeight: 1.55, opacity: 0.9 };
const input: React.CSSProperties = { minHeight: 44, borderRadius: 10, padding: '0 12px', fontSize: 16, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.06)', color: 'inherit', boxSizing: 'border-box', width: '100%' };
const btn: React.CSSProperties = { marginTop: 14, minHeight: 44, padding: '0 20px', borderRadius: 10, border: 'none', background: 'var(--cl-accent)', color: 'var(--cl-text-on-fill)', fontWeight: 700, fontSize: 15, cursor: 'pointer' };
