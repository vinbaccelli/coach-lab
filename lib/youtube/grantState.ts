/**
 * "The stored YouTube grant is dead" — a client-side fact the server's status endpoint cannot give.
 *
 * /api/youtube/status answers "is there a stored grant" and deliberately does NOT ask Google whether it still
 * works (app/api/youtube/status/route.ts). After the coach revokes access at myaccount.google.com the row stays,
 * so status keeps saying `connected: true` while every upload comes back `needsConnect`. Every caller then
 * re-read the status ("refresh") and still saw "connected", so no Connect button ever appeared.
 *
 * The upload path (lib/export/exportService.ts uploadVideoToYouTube) sets this flag when the server says
 * `needsConnect`; the connection hook reports `connected = serverSaysConnected && !stale`, so every existing
 * Connect button works for a revoked grant. A successful connect clears it. No server change, no extra round-trip.
 *
 * Module-level (one per browser tab), like the upload queue. No React here, so it is unit-tested.
 */

let stale = false;
const listeners = new Set<() => void>();

export function isYouTubeGrantStale(): boolean { return stale; }

export function markYouTubeGrantStale(): void {
  if (stale) return;
  stale = true;
  listeners.forEach((l) => l());
}

export function clearYouTubeGrantStale(): void {
  if (!stale) return;
  stale = false;
  listeners.forEach((l) => l());
}

export function subscribeYouTubeGrant(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
