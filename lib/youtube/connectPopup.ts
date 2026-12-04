/**
 * The Google consent popup for YouTube, in ONE place (the connection hook and the upload tray both use it).
 *
 * WHY A POPUP AND NOT A REDIRECT
 * The analysis session lives entirely in memory (ADR-012). Navigating the tab to Google's consent screen would
 * throw away the coach's draft, annotations and unsaved frames. The popup keeps the workspace alive and reports
 * back by postMessage (app/api/youtube/connect/callback).
 *
 * MUST BE CALLED SYNCHRONOUSLY FROM A USER CLICK. window.open is the first thing this does (nothing is awaited
 * before it); a call made from an async continuation is blocked by the browser. That is why the background upload
 * queue cannot open it on its own: the tray row has a button whose onClick calls this.
 */
import { clearYouTubeGrantStale, isYouTubeGrantStale } from '@/lib/youtube/grantState';

const POPUP_W = 520;
const POPUP_H = 640;
/** A popup that reads as closed within this long of opening was cut loose by cross-origin isolation, not closed by the coach. */
const CUT_LOOSE_MS = 3000;
/** How long, and how often, to look for the new grant in that case (the coach is still on Google's screen). */
const WATCH_MS = 120_000;
const WATCH_EVERY_MS = 2000;

/** Matches the payload posted by app/api/youtube/connect/callback. */
interface ConnectMessage { type?: string; ok?: boolean; error?: string }

export interface ConnectResult { ok: boolean; error?: string }

/** What /api/youtube/status says: is there a stored grant, and when it was stored (a new connect changes it). */
export async function fetchYouTubeStatus(): Promise<{ connected: boolean; connectedAt?: string }> {
  try {
    const res = await fetch('/api/youtube/status', { cache: 'no-store' });
    const body = (await res.json().catch(() => ({}))) as { connected?: boolean; connectedAt?: string };
    return { connected: res.ok && body.connected === true, connectedAt: body.connectedAt };
  } catch {
    return { connected: false };
  }
}

/** Is there a stored grant on the server (the same question as /api/youtube/status). */
export async function fetchYouTubeConnected(): Promise<boolean> {
  return (await fetchYouTubeStatus()).connected;
}

/**
 * Open the consent popup. Resolves when the coach finishes, cancels or closes it.
 * `check` re-reads the connection state (the hook passes its own refresh so its state updates too).
 */
export function openYouTubeConnectPopup(check: () => Promise<boolean> = fetchYouTubeConnected): Promise<ConnectResult> {
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - POPUP_W) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - POPUP_H) / 2));
  const popup = window.open(
    '/api/youtube/connect',
    'anglemotion-youtube-connect',
    `width=${POPUP_W},height=${POPUP_H},left=${left},top=${top},noopener=no`,
  );

  if (!popup) {
    return Promise.resolve({ ok: false, error: 'Your browser blocked the pop-up. Allow pop-ups for this site, then try again.' });
  }

  // When was the stored grant written, before this popup? A connect writes a new one, so a changed timestamp proves a
  // fresh grant even when the popup could not post its message (cross-origin isolation can cut the opener link).
  const before = fetchYouTubeStatus();

  return new Promise<ConnectResult>((resolve) => {
    let settled = false;

    const finish = (r: ConnectResult) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      window.clearInterval(pollId);
      resolve(r);
    };

    const onMessage = async (ev: MessageEvent) => {
      // Same-origin only: the callback posts with our origin as targetOrigin, so anything else is not ours.
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as ConnectMessage | null;
      if (!data || data.type !== 'youtube-connect') return;

      if (data.ok) {
        // A freshly stored grant replaces any dead one.
        clearYouTubeGrantStale();
        // Trust the server, not the message: re-read status so `connected` reflects a row that actually exists.
        const ok = await check();
        finish(ok ? { ok: true } : { ok: false, error: 'Connected, but the status check failed. Try again.' });
      } else {
        finish({ ok: false, error: data.error || 'Could not connect YouTube.' });
      }
    };

    window.addEventListener('message', onMessage);

    // The coach may close the popup without finishing, in which case no message ever arrives. Poll for that so
    // nothing hangs on "Connecting…". A popup that reads as CLOSED within a moment of opening was not closed by the
    // coach: cross-origin isolation (COOP) cut it loose from this page while Google's consent screen is still open.
    // That case keeps watching the server for the new grant instead of giving up after one look.
    const openedAt = Date.now();
    const pollId = window.setInterval(() => {
      if (!popup.closed) return;
      window.clearInterval(pollId);
      const cutLoose = Date.now() - openedAt < CUT_LOOSE_MS;
      // A success message can land in the same tick the window closes; give it a beat before declaring cancellation.
      window.setTimeout(() => {
        if (settled) return;
        void (async () => {
          const deadline = Date.now() + (cutLoose ? WATCH_MS : 0);
          for (;;) {
            if (settled) return;
            const [was, now] = await Promise.all([before, fetchYouTubeStatus()]);
            // A dead grant still has its row, so "the server says connected" is not enough: it must be a NEWER row.
            const fresh = now.connected && now.connectedAt !== was.connectedAt;
            if (fresh) clearYouTubeGrantStale();
            if (now.connected && !isYouTubeGrantStale()) {
              const ok = await check();
              finish(ok && !isYouTubeGrantStale() ? { ok: true } : { ok: false, error: 'Connected, but the status check failed. Try again.' });
              return;
            }
            if (Date.now() >= deadline) { finish({ ok: false, error: 'Connection window was closed before finishing.' }); return; }
            await new Promise((r) => setTimeout(r, WATCH_EVERY_MS));
          }
        })();
      }, 400);
    }, 500);
  });
}
