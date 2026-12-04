'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { openYouTubeConnectPopup } from '@/lib/youtube/connectPopup';
import { isYouTubeGrantStale, subscribeYouTubeGrant } from '@/lib/youtube/grantState';

/**
 * Whether this coach has authorized YouTube uploads, and how to get them there.
 *
 * YouTube is a SEPARATE Google grant from sign-in — Google refuses to issue
 * `youtube.upload` alongside `drive.file`, so the Docs/Drive export keeps the
 * session's token and YouTube has its own, stored server-side. Consequently
 * "signed in" tells you nothing about "can upload"; only /api/youtube/status does.
 *
 * WHY A POPUP AND NOT A REDIRECT
 * The analysis session lives entirely in memory (ADR-012 — no cloud persistence
 * in V1). Navigating the tab to Google's consent screen would throw away the
 * coach's Motion Layer draft, annotations and unsaved frames on the way out. The
 * popup keeps the workspace alive and reports back by postMessage (the popup itself lives in
 * lib/youtube/connectPopup.ts, shared with the upload tray).
 */

export interface YouTubeConnection {
  connected: boolean;
  /** True while the initial status check is in flight (avoids a UI flash). */
  loading: boolean;
  /** True while a consent popup is open. */
  connecting: boolean;
  channelTitle: string | null;
  error: string | null;
  /** Opens the consent popup; resolves true once the grant is stored. */
  connect: () => Promise<boolean>;
  disconnect: () => Promise<boolean>;
  refresh: () => Promise<boolean>;
}

interface StatusBody {
  connected?: boolean;
  channelTitle?: string | null;
  error?: string;
}

export function useYouTubeConnection(enabled = true): YouTubeConnection {
  // What the server's status says: a stored grant exists. A revoked grant still has its row, so this alone can lie
  // (see lib/youtube/grantState.ts); the value returned below also requires the grant not to be known-dead.
  const [serverConnected, setConnected] = useState(false);
  const grantStale = useSyncExternalStore(subscribeYouTubeGrant, isYouTubeGrantStale, () => false);
  const connected = serverConnected && !grantStale;
  const [channelTitle, setChannelTitle] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Guards against setting state after unmount (the popup outlives fast navigations). */
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!enabled) { setLoading(false); return false; }
    try {
      const res = await fetch('/api/youtube/status', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as StatusBody;
      const isConnected = res.ok && body.connected === true;
      if (aliveRef.current) {
        setConnected(isConnected);
        setChannelTitle(body.channelTitle ?? null);
      }
      return isConnected && !isYouTubeGrantStale();
    } catch {
      if (aliveRef.current) setConnected(false);
      return false;
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [enabled]);

  useEffect(() => { void refresh(); }, [refresh]);

  const connect = useCallback(async (): Promise<boolean> => {
    if (!enabled) return false;
    setError(null);
    setConnecting(true);
    // The popup must open synchronously inside the click that called us: openYouTubeConnectPopup does window.open first.
    const result = await openYouTubeConnectPopup(refresh);
    if (aliveRef.current) {
      setConnecting(false);
      if (!result.ok && result.error) setError(result.error);
    }
    return result.ok;
  }, [enabled, refresh]);

  const disconnect = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/youtube/disconnect', { method: 'POST' });
      if (!res.ok) return false;
      if (aliveRef.current) {
        setConnected(false);
        setChannelTitle(null);
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  return { connected, loading, connecting, channelTitle, error, connect, disconnect, refresh };
}
