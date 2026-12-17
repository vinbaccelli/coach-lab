'use client';

/**
 * The last-resort error page. Without it Next.js shows its bare "Application error: a client-side exception has occurred",
 * which hides the message (bug list 1a: a crash after a video export on iPhone). The message and the place it happened are
 * shown so the coach can send a screenshot; nothing is sent anywhere.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const where = (error.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()).join('\n');
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#000', color: '#e8e8e8', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
        <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, textAlign: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Something went wrong</h2>
          <p style={{ margin: 0, maxWidth: 420, fontSize: 14, color: '#aaa', lineHeight: 1.5 }}>
            Please take a screenshot of this screen and send it to us, then reload.
          </p>
          <pre data-testid="global-error-message" style={{ margin: 0, maxWidth: 'min(90vw, 560px)', padding: 12, borderRadius: 8, background: '#1a1a1a', color: '#f88', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', textAlign: 'left' }}>
            {`${error.name}: ${error.message || '(no message)'}${error.digest ? `\ndigest ${error.digest}` : ''}${where ? `\n${where}` : ''}`}
          </pre>
          <div style={{ display: 'flex', gap: 12 }}>
            <button type="button" onClick={() => reset()} style={{ padding: '10px 20px', borderRadius: 8, border: 'none', background: '#333', color: '#fff', fontWeight: 600 }}>Try again</button>
            <button type="button" onClick={() => window.location.reload()} style={{ padding: '10px 20px', borderRadius: 8, border: '1px solid #444', background: 'transparent', color: '#e8e8e8' }}>Reload page</button>
          </div>
        </div>
      </body>
    </html>
  );
}
