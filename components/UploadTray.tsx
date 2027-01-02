'use client';

/**
 * The tray for background uploads (lib/uploads/backgroundUploads.ts). Mounted once in the app shell, so a video
 * going to YouTube stays visible and keeps uploading while the coach moves between pages or starts an analysis.
 * Finished uploads disappear by themselves; failed ones stay until dismissed. A video waiting for YouTube to be connected
 * shows a Connect button (a real click, so the Google popup is allowed) and goes up by itself once connected.
 * While one runs, or waits, closing the tab asks first.
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckCircle2, AlertTriangle, Youtube, X } from 'lucide-react';
import { uploadQueue, type UploadJob } from '@/lib/uploads/backgroundUploads';
import { openYouTubeConnectPopup } from '@/lib/youtube/connectPopup';

const EMPTY: UploadJob[] = [];

export default function UploadTray() {
  const jobs = useSyncExternalStore(uploadQueue.subscribe, uploadQueue.getSnapshot, () => EMPTY);
  const active = jobs.some((j) => j.status === 'queued' || j.status === 'uploading' || j.status === 'saving' || j.status === 'needs_connect');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  // Called straight from the button's onClick: openYouTubeConnectPopup opens the window before anything is awaited.
  const connectYouTube = () => {
    setConnectError(null);
    setConnecting(true);
    void openYouTubeConnectPopup().then((r) => {
      setConnecting(false);
      if (r.ok) uploadQueue.retryAllNeedingConnect();
      else setConnectError(r.error ?? 'Could not connect YouTube.');
    });
  };

  // Closing or reloading the tab ends the upload (the file is in this page's memory): ask first.
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);

  // Finished uploads leave on their own after a few seconds.
  useEffect(() => {
    const timers = jobs.filter((j) => j.status === 'done').map((j) => window.setTimeout(() => uploadQueue.dismiss(j.id), 6000));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [jobs]);

  if (jobs.length === 0) return null;
  return (
    <div
      data-testid="upload-tray"
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed', left: 'calc(env(safe-area-inset-left, 0px) + 12px)', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
        zIndex: 9000, display: 'flex', flexDirection: 'column', gap: 8, width: 'min(300px, calc(100vw - 24px))',
      }}
    >
      {jobs.map((j) => {
        const busy = j.status === 'queued' || j.status === 'uploading' || j.status === 'saving';
        const pct = Math.round(j.progress * 100);
        return (
          <div key={j.id} data-upload-status={j.status} style={{ background: 'rgba(20,20,22,0.94)', color: '#fff', borderRadius: 12, padding: '10px 12px', fontSize: 12, boxShadow: '0 6px 24px rgba(0,0,0,0.35)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {j.status === 'done' ? <CheckCircle2 size={14} color="#4ADE80" /> : j.status === 'error' || j.status === 'needs_connect' ? <AlertTriangle size={14} color={j.status === 'needs_connect' ? '#FBBF24' : '#F87171'} /> : null}
              <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.label}</strong>
              {!busy && (
                <button type="button" aria-label="Dismiss" onClick={() => uploadQueue.dismiss(j.id)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.6)', cursor: 'pointer', padding: 2 }}>
                  <X size={13} />
                </button>
              )}
            </div>
            <div style={{ marginTop: 4, color: j.status === 'error' ? '#FCA5A5' : 'rgba(255,255,255,0.75)', lineHeight: 1.4 }}>
              {j.status === 'queued' && 'Waiting for the other upload…'}
              {j.status === 'uploading' && `Uploading to YouTube… ${pct}% — you can keep working`}
              {j.status === 'saving' && 'Adding it to the timeline…'}
              {j.status === 'done' && 'Uploaded and added.'}
              {j.status === 'error' && j.error}
              {j.canRetry ? (
                <button type="button" onClick={() => uploadQueue.retry(j.id)} style={{ display: 'block', marginTop: 6, minHeight: 36, padding: '0 14px', borderRadius: 8, border: 'none', background: '#fff', color: '#111', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                  Try again
                </button>
              ) : null}
              {j.status === 'needs_connect' && (
                <>
                  {j.error}
                  <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={connectYouTube}
                      disabled={connecting}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, border: 'none', background: '#CC0000', color: '#fff', fontSize: 12, fontWeight: 700, cursor: connecting ? 'wait' : 'pointer' }}
                    >
                      <Youtube size={13} /> {connecting ? 'Connecting…' : 'Connect YouTube'}
                    </button>
                    {connectError ? <span style={{ color: '#FCA5A5' }}>{connectError}</span> : null}
                  </div>
                </>
              )}
            </div>
            {(j.status === 'uploading' || j.status === 'saving') && (
              <div style={{ marginTop: 6, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.15)', overflow: 'hidden' }}>
                <div style={{ width: `${j.status === 'saving' ? 100 : pct}%`, height: '100%', background: '#4ADE80', transition: 'width 200ms' }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
