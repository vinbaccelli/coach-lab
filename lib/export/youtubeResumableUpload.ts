/**
 * Browser-side resumable upload to YouTube.
 *
 * The bytes go STRAIGHT from the page to Google. Nothing large crosses our
 * serverless functions, which is what makes this immune to the 4.5 MB Vercel
 * request-body limit that made every real recording fail with 413. The server's
 * only job is minting the session URL (app/api/youtube/upload-session), because
 * that is the step that needs the YouTube credential.
 *
 * Protocol (Google resumable upload):
 *   - PUT each chunk with `Content-Range: bytes <start>-<end>/<total>`
 *   - 308 Resume Incomplete  → more to send; the `Range` response header is the
 *     AUTHORITATIVE record of what Google actually stored, so the next offset is
 *     read from it rather than assumed
 *   - 200 / 201              → finished; the body is the video resource
 *   - 5xx or a network drop  → retry that chunk with backoff, after asking
 *     Google where it got to (`Content-Range: bytes *\/<total>`)
 *   - 4xx (other than 308)   → fatal; the session is dead, do not retry
 */

import { YOUTUBE_UPLOAD_COULD_NOT_START } from '@/lib/youtube/uploadOrigin';

/**
 * Google requires every chunk except the last to be a multiple of 256 KiB.
 * 8 MiB keeps the request count low on a long recording without making a single
 * retry expensive on a poor connection.
 */
const CHUNK_SIZE = 8 * 1024 * 1024;

/**
 * The daily YouTube API quota is shared by every coach using AngleMotion. When
 * it runs out YouTube answers 403 (the same status as a revoked grant), but
 * reconnecting cannot help, so it gets its own message and no reconnect prompt.
 */
export const YOUTUBE_QUOTA_MESSAGE =
  "YouTube's daily upload limit for AngleMotion has been reached. Try again tomorrow, or download the video and upload it to YouTube yourself.";

/**
 * `error.errors[].reason` values that mean "the daily quota is spent".
 * `quotaExceeded` is YouTube Data API's own reason; `dailyLimitExceeded` is the
 * generic Google API one. NOT included on purpose: `rateLimitExceeded` and
 * `userRateLimitExceeded` (short bursts, "try again tomorrow" would be wrong)
 * and `uploadLimitExceeded` (the channel's own upload cap, not our quota).
 * Names are from Google's documented error reasons, not checked against a live
 * response (KNOWN_ISSUES 079).
 */
const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded']);

/** True when a YouTube/Google error body (JSON text) carries a daily-quota reason. */
export function isYouTubeQuotaError(body: string | null | undefined): boolean {
  if (!body) return false;
  try {
    const parsed = JSON.parse(body) as { error?: { errors?: Array<{ reason?: unknown }>; status?: unknown } };
    const reasons = parsed?.error?.errors;
    return Array.isArray(reasons) && reasons.some((r) => typeof r?.reason === 'string' && QUOTA_REASONS.has(r.reason));
  } catch {
    return false;
  }
}
const MAX_RETRIES_PER_CHUNK = 5;

export interface ResumableUploadResult {
  ok: boolean;
  videoId?: string;
  url?: string;
  error?: string;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function finished(res: Response): Promise<ResumableUploadResult> {
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  if (!data.id) return { ok: false, error: 'YouTube accepted the upload but returned no video id. Check your channel.' };
  return { ok: true, videoId: data.id, url: `https://www.youtube.com/watch?v=${data.id}` };
}

/**
 * Ask Google how much of the file it has: the next byte offset to send, or the
 * finished upload (its answer was lost; this one carries the video id again).
 */
async function queryUploadOffset(uploadUrl: string, total: number): Promise<number | ResumableUploadResult> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Range': `bytes */${total}` },
  });
  if (res.status === 200 || res.status === 201) return finished(res);
  if (res.status === 308) {
    const range = res.headers.get('range');
    // No Range header means Google has stored nothing yet — start from zero.
    if (!range) return 0;
    const end = Number(range.split('-')[1]);
    return Number.isFinite(end) ? end + 1 : 0;
  }
  if (res.status >= 500 || res.status === 429) throw new Error(`YouTube returned ${res.status}`); // ask again later
  return { ok: false, error: `The upload to YouTube ended (${res.status}). Try again.` };
}

/**
 * Uploads `blob` to an already-minted resumable session URL.
 * `onProgress` receives 0..1.
 */
export async function uploadToResumableSession(
  uploadUrl: string,
  blob: Blob,
  onProgress?: (fraction: number) => void,
): Promise<ResumableUploadResult> {
  const total = blob.size;
  let offset = 0;
  // True once Google has answered a chunk at all. A failure before that means
  // the upload never started (a blocked or unreachable session URL surfaces as
  // a bare "Failed to fetch"), which gets one clear message instead.
  let started = false;

  // Failures in a row. After one, Google is asked how much it has before anything is sent: it may have stored part of the piece
  // that appeared to fail. The piece is then cut again from THAT place (resending the old one with new numbers was refused).
  let failures = 0;
  while (offset < total) {
    try {
      if (failures > 0) {
        await sleep(Math.min(1000 * 2 ** (failures - 1), 16_000));
        const at = await queryUploadOffset(uploadUrl, total);
        if (typeof at !== 'number') {
          if (at.ok) onProgress?.(1);
          return !at.ok && !started ? { ok: false, error: YOUTUBE_UPLOAD_COULD_NOT_START } : at;
        }
        offset = at;
      }
      const end = Math.min(offset + CHUNK_SIZE, total);
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${total}` },
        body: blob.slice(offset, end),
      });
      started = true;
      if (res.status === 200 || res.status === 201) {
        onProgress?.(1);
        return finished(res);
      }
      if (res.status === 308) {
        // Trust Google's Range over our own arithmetic: a chunk can be
        // partially stored, and assuming otherwise corrupts the upload.
        const range = res.headers.get('range');
        const confirmedEnd = range ? Number(range.split('-')[1]) : NaN;
        offset = Number.isFinite(confirmedEnd) ? confirmedEnd + 1 : end;
        failures = 0;
        onProgress?.(offset / total);
        continue;
      }
      // Server-side trouble is worth retrying; anything else is fatal.
      if (res.status >= 500) throw new Error(`YouTube returned ${res.status}`);
      const detail = await res.text().catch(() => '');
      if (isYouTubeQuotaError(detail)) return { ok: false, error: YOUTUBE_QUOTA_MESSAGE };
      return {
        ok: false,
        error: `YouTube rejected the upload (${res.status}). ${detail.slice(0, 200)}`.trim(),
      };
    } catch (e) {
      failures += 1;
      if (failures > MAX_RETRIES_PER_CHUNK) {
        if (!started) return { ok: false, error: YOUTUBE_UPLOAD_COULD_NOT_START };
        const text = e instanceof Error ? e.message : '';
        return { ok: false, error: !text || e instanceof TypeError ? 'The connection was lost during the upload.' : text };
      }
    }
  }

  // Everything is stored but no answer said so: ask once more, the answer carries the id.
  const last = await queryUploadOffset(uploadUrl, total).catch(() => null);
  return last && typeof last !== 'number' ? last : { ok: false, error: 'Upload ended without confirmation from YouTube.' };
}
