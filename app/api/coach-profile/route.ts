import { NextResponse } from 'next/server';
import { getRouteSession } from '@/lib/auth/routeSession';
import { requireFeature } from '@/lib/entitlements.server';
import { sanitizeSubscriptionOffer } from '@/lib/analysisPricing';
import { BAD_REQUEST_BODY, readJsonObject } from '@/lib/api/readJson';
import { cleanLinks, cleanServices, replaceProfileRows } from '@/lib/coach/profileInput';
import { dbFailure } from '@/lib/players/routeKit';

/** Generous, but small enough that an accidental paste of a document is caught. */
const MAX_BIO_CHARS = 4000;
const MAX_URL_CHARS = 2048;

type ProfileClient = NonNullable<Awaited<ReturnType<typeof getRouteSession>>>['supabase'];

/** The coach's own profile row. An account with two rows (the table allowed it) gets the one saved last, not none. */
function ownProfile(db: ProfileClient, userId: string, columns: string) {
  return db.from('coach_profiles').select(columns).eq('user_id', userId)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle<{ id: string; slug?: string }>();
}

/** The address (slug) belongs to another coach: a sentence instead of the database's own text. */
const slugTaken = (error: { code?: string }) => (error.code === '23505'
  ? NextResponse.json({ error: 'This page address is already taken. Choose another URL slug.' }, { status: 409 })
  : null);

export async function GET() {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // A failed read must say so. Answered as "no profile yet", the editor opened empty and the next save replaced the
  // coach's whole page with nothing (docs/KNOWN_ISSUES.md 162).
  const { data: profile, error } = await ownProfile(session.supabase, session.userId, '*');
  if (error) return dbFailure(error);
  if (!profile) return NextResponse.json({ profile: null });

  const [servicesRes, linksRes] = await Promise.all([
    session.supabase.from('coach_services').select('*').eq('profile_id', profile.id).order('sort_order'),
    session.supabase.from('coach_links').select('*').eq('profile_id', profile.id).order('sort_order'),
  ]);
  if (servicesRes.error) return dbFailure(servicesRes.error);
  if (linksRes.error) return dbFailure(linksRes.error);

  return NextResponse.json({
    profile,
    services: servicesRes.data ?? [],
    links: linksRes.data ?? [],
  });
}

export async function PUT(req: Request) {
  const session = await getRouteSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const denied = await requireFeature(session.supabase, { id: session.userId, email: session.email }, 'coachProfile');
  if (denied) return denied;

  const body = await readJsonObject<{
    profile: { slug: string; name: string; tagline?: string; bio?: string; avatar_url?: string | null; accent_color?: string };
    services: unknown[];
    links: unknown[];
    subscription: unknown;
  }>(req);
  const profileData = body?.profile;
  if (!profileData || [profileData.slug, profileData.name, profileData.tagline, profileData.bio, profileData.avatar_url, profileData.accent_color].some((v) => v != null && typeof v !== 'string')) {
    return NextResponse.json({ error: BAD_REQUEST_BODY }, { status: 400 });
  }
  // A list that was not sent stays as it is; an empty list empties it.
  const services = body.services === undefined ? null : Array.isArray(body.services) ? cleanServices(body.services) : { ok: false as const, error: BAD_REQUEST_BODY };
  if (services && !services.ok) return NextResponse.json({ error: services.error }, { status: 400 });
  const links = body.links === undefined ? null : Array.isArray(body.links) ? cleanLinks(body.links) : { ok: false as const, error: BAD_REQUEST_BODY };
  if (links && !links.ok) return NextResponse.json({ error: links.error }, { status: 400 });

  if (!profileData.name?.trim() || !profileData.slug?.trim()) {
    return NextResponse.json({ error: 'Name and URL slug are both required.' }, { status: 400 });
  }

  /* Explicit limits with explicit messages. Without these, an oversized value
     surfaces as an opaque 500 from Postgres and the editor shows nothing at
     all — the failure mode reported for avatar uploads. */
  if (profileData.name.length > 120) {
    return NextResponse.json({ error: 'Display name must be under 120 characters.' }, { status: 400 });
  }
  if (profileData.slug.length > 80) {
    return NextResponse.json({ error: 'URL slug must be under 80 characters.' }, { status: 400 });
  }
  if ((profileData.tagline ?? '').length > 200) {
    return NextResponse.json({ error: 'Tagline must be under 200 characters.' }, { status: 400 });
  }
  if ((profileData.bio ?? '').length > MAX_BIO_CHARS) {
    return NextResponse.json(
      { error: `Bio is too long (${profileData.bio!.length.toLocaleString()} characters). Keep it under ${MAX_BIO_CHARS.toLocaleString()}.` },
      { status: 400 },
    );
  }
  if ((profileData.avatar_url ?? '').length > MAX_URL_CHARS) {
    return NextResponse.json(
      { error: 'Profile photo URL is too long to store. Re-upload the photo.' },
      { status: 400 },
    );
  }
  /* A data: URL here means a raw image is being pushed into a text column —
     the classic cause of a silent oversized-payload 500. Uploads must go
     through Supabase Storage and store a URL. */
  if (/^data:/i.test(profileData.avatar_url ?? '')) {
    return NextResponse.json(
      { error: 'Profile photo must be uploaded, not embedded. Choose the photo again.' },
      { status: 400 },
    );
  }

  const { data: existing, error: readError } = await ownProfile(session.supabase, session.userId, 'id,slug');
  if (readError) return dbFailure(readError);
  // Checked for a NEW address only: a page that is already published keeps the one it has.
  if (profileData.slug.trim() !== existing?.slug && !/^[a-z0-9-]+$/.test(profileData.slug.trim())) {
    return NextResponse.json({ error: 'The URL slug may only have small letters, numbers and dashes.' }, { status: 400 });
  }

  let profileId: string;

  if (existing) {
    profileId = existing.id;
    const { error } = await session.supabase
      .from('coach_profiles')
      .update({
        slug: profileData.slug.trim(),
        name: profileData.name.trim(),
        tagline: profileData.tagline ?? '',
        bio: profileData.bio ?? '',
        avatar_url: profileData.avatar_url ?? null,
        accent_color: profileData.accent_color ?? '#007AFF',
        updated_at: new Date().toISOString(),
      })
      .eq('id', profileId);
    if (error) return slugTaken(error) ?? dbFailure(error);
  } else {
    const { data, error } = await session.supabase
      .from('coach_profiles')
      .insert({
        user_id: session.userId,
        slug: profileData.slug.trim(),
        name: profileData.name.trim(),
        tagline: profileData.tagline ?? '',
        bio: profileData.bio ?? '',
        avatar_url: profileData.avatar_url ?? null,
        accent_color: profileData.accent_color ?? '#007AFF',
      })
      .select('id')
      .single();
    if (error) return slugTaken(error) ?? dbFailure(error);
    profileId = data.id;
  }

  for (const [label, table, list] of [['services', 'coach_services', services], ['links', 'coach_links', links]] as const) {
    if (!list) continue;
    const wrong = await replaceProfileRows(session.supabase, table, profileId, list.rows);
    if (wrong) {
      return NextResponse.json({ error: `Saved your profile, but the ${label} could not be updated: ${wrong}` }, { status: 500 });
    }
  }

  /* Analysis subscription offer (docs/ANALYSIS_SUBSCRIPTIONS_PLAN.md). Written in its own update and
     only when the editor sent it, so a database that has not got the column yet never breaks the
     rest of the profile save. Sanitised here: the browser is not trusted. */
  if (body.subscription !== undefined) {
    const { error } = await session.supabase
      .from('coach_profiles')
      .update({ subscription_offer: sanitizeSubscriptionOffer(body.subscription) })
      .eq('id', profileId);
    if (error) {
      return NextResponse.json(
        { error: `Saved your profile, but the subscription options could not be saved: ${error.message}` },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ ok: true, profileId });
}
