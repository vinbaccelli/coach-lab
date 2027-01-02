import { NextResponse } from 'next/server';
import { google } from 'googleapis';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { REPORTS_IN_APP } from '@/lib/featureFlags';
import { withSections } from '@/lib/reports/entrySections';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { dbFailure } from '@/lib/players/routeKit';
import {
  ensurePlayerDoc,
  insertSessionAtTop,
  isGoogleQuotaError,
  type PlayerDocRow,
} from '@/lib/google/playerDocs';

/**
 * Whether the Match Analysis doc was actually updated.
 *
 * The entry save and the Docs write are separate outcomes, and they used to be
 * collapsed into one 200: a missing Google grant skipped the doc silently, and a
 * Docs failure was caught and logged SERVER-SIDE ONLY. The caller was told
 * "saved" either way, so a report that never reached Google looked identical to
 * one that did. Reporting the doc outcome alongside the entry keeps the rule
 * that a Docs problem must never fail the save, without hiding it.
 */
export type EntryDocStatus = { ok: true; documentId: string } | { ok: false; reason: string };

/**
 * This route does the SLOWEST work in the app and had neither declaration,
 * unlike every sibling Google route (upload-image, google-doc, create-document
 * all set `runtime`; upload-image also sets `maxDuration`).
 *
 * A match save here runs: a Supabase insert, a Drive folder lookup/create, a
 * Docs text batchUpdate, and then an image batchUpdate during which GOOGLE
 * FETCHES THE IMAGE SERVER-SIDE. On the platform default (~10s) a full-report
 * capture could not finish that last step, and the function was killed AFTER
 * the text had been written — which is exactly the symptom seen live: the Doc
 * left holding a bare "Session — <date> / Screenshots" stub with no image.
 */
export const runtime = 'nodejs';
export const maxDuration = 60;

/** What the app sends to save a report entry. */
interface EntryBody {
  category: 'technique' | 'match';
  folder_label: string;
  body_text?: string;
  youtube_url?: string | null;
  opponent_name?: string | null;
  match_date?: string | null;
  screenshots?: string[];
  source?: string;
  metadata?: Record<string, unknown>;
  /**
   * Pre-structured Docs sections (heading / lines / notes / one image each).
   *
   * ADDITIVE: callers that don't send this keep the previous behaviour exactly
   * — sections are derived from `screenshots`. The match decoder's 6-section
   * report needs headings and bullet lines, which the screenshots-only shape
   * cannot express, and `insertSessionAtTop` already accepts this structure.
   */
  sections?: Array<{
    heading?: string;
    imageUrl?: string;
    lines?: string[];
    notes?: string;
    headingLevel?: 'h2' | 'h3';
    imageObjectSizePt?: { width: number; height: number };
  }>;
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'players');
  if (denied) return denied;
  const { id: playerId } = await ctx.params;

  const sent = await readJsonObject<EntryBody>(req);
  if (!sent) return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  if (!sent.category || typeof sent.folder_label !== 'string' || !sent.folder_label.trim()) {
    return NextResponse.json({ error: 'category and folder_label are required' }, { status: 400 });
  }
  if ((sent.sections != null && !Array.isArray(sent.sections)) || (sent.screenshots != null && !Array.isArray(sent.screenshots))) {
    return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  }
  const body = sent as EntryBody;

  const { data, error } = await session.supabase
    .from('player_entries')
    .insert({
      coach_id: session.userId,
      player_id: playerId,
      category: body.category,
      folder_label: body.folder_label.trim(),
      body_text: body.body_text ?? '',
      youtube_url: body.youtube_url ?? null,
      opponent_name: body.opponent_name ?? null,
      match_date: body.match_date ?? null,
      screenshots: body.screenshots ?? [],
      source: body.source ?? 'app',
      metadata: withSections(body.metadata ?? {}, body.sections),
    })
    .select('*')
    .single();

  if (error) return dbFailure(error);

  // Match reports also land in the player's Match Analysis doc (standard
  // two-doc layout, newest session first). Best-effort: a Docs failure must
  // never fail the entry save — but it IS reported back, see EntryDocStatus.
  let doc: EntryDocStatus | undefined;

  // With REPORTS_IN_APP the report is read in the app, so the Google Doc write is skipped
  // (kept below as the backup path for when the switch is off).
  if (body.category === 'match' && !REPORTS_IN_APP) {
    if (!session.googleAccessToken) {
      // Same actionable wording as the screenshot route: a session created
      // without the Docs/Drive grant needs a fresh sign-in, and "nothing
      // happened" gives the coach no way to work that out.
      console.error('[entries] No Google access token in session — user must sign out/in to grant scopes.');
      doc = {
        ok: false,
        reason: 'Google access not granted — sign out and sign in again to enable Docs export.',
      };
    } else {
      try {
        const { data: player } = await session.supabase
          .from('players')
          .select('id, display_name, google_doc_id, google_match_doc_id')
          .eq('id', playerId)
          .single<PlayerDocRow>();
        if (!player) {
          doc = { ok: false, reason: 'Player not found for the Google Doc update.' };
        } else {
          const oauth2 = new google.auth.OAuth2();
          oauth2.setCredentials({ access_token: session.googleAccessToken });
          const docs = google.docs({ version: 'v1', auth: oauth2 });
          const drive = google.drive({ version: 'v3', auth: oauth2 });
          const docId = await ensurePlayerDoc(docs, drive, session.supabase, player, 'match');
          await insertSessionAtTop(docs, docId, {
            title: body.folder_label.trim(),
            sections: body.sections?.length
              ? body.sections
              : (body.screenshots ?? []).map((url) => ({ imageUrl: url })),
            youtubeUrl: body.youtube_url ?? undefined,
            notes: body.body_text?.trim() || undefined,
          });
          doc = { ok: true, documentId: docId };
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Google Docs update failed';
        console.error('[entries] match doc update failed:', msg);
        doc = {
          ok: false,
          // Docs/Sheets/Slides count against the 15GB account quota, so a full
          // Drive blocks the write itself. Naming that beats a raw API message.
          reason: isGoogleQuotaError(e)
            ? 'Your Google Drive is full — free up space (empty Drive Trash, and check Gmail and Google Photos, which share the same storage) and try again.'
            : msg,
        };
      }
    }
  }

  return NextResponse.json(doc ? { entry: data, doc } : { entry: data });
}
