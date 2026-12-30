import WorkspaceChrome from '@/components/WorkspaceChrome';
import GuidedTour from '@/components/GuidedTour';
import ControlPanelHome from '@/components/ControlPanelHome';
import LandingPage from '@/components/LandingPage';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getLivePrices } from '@/lib/billing/livePrices';
import JsonLd from '@/components/blog/JsonLd';
import { absoluteUrl, ORGANIZATION_ID, personId, SITE_DESCRIPTION, SITE_NAME, SOFTWARE_ID, WEBSITE_ID } from '@/lib/seo/site';
import { planFeatures, planOffers } from '@/lib/seo/feeds';
import { TRUSTPILOT_PROFILE_URL } from '@/lib/trustpilot';
import { getCuratedProfile } from '@/lib/coach/curated';
import { getPublishedPosts } from '@/lib/blog/posts.server';

export const dynamic = 'force-dynamic';

/**
 * Root route: public marketing landing for logged-out visitors, the coach
 * dashboard for signed-in users. (Middleware lets `/` through publicly; the
 * auth check happens here.)
 */
export default async function HomePage() {
  let signedIn = false;
  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    signedIn = !!data.user;
  } catch {
    signedIn = false;
  }

  // Prices only for the logged-out landing (cached; lib/billing/livePrices.ts).
  if (!signedIn) {
    const prices = await getLivePrices();
    return (
      <>
        <JsonLd
          data={[
            {
              '@context': 'https://schema.org',
              '@type': 'Organization',
              '@id': ORGANIZATION_ID,
              name: SITE_NAME,
              url: absoluteUrl('/'),
              logo: absoluteUrl('/logo-square-new.jpg'),
              sameAs: [TRUSTPILOT_PROFILE_URL],
              description: SITE_DESCRIPTION,
              founder: {
                '@type': 'Person',
                '@id': personId('vinbaccelli'),
                name: 'Vin Baccelli',
                url: absoluteUrl('/coach/vinbaccelli'),
                // Only the links already on the public profile.
                sameAs: getCuratedProfile('vinbaccelli')?.socials.filter((s) => s.icon !== 'whatsapp').map((s) => s.url),
              },
            },
            { '@context': 'https://schema.org', '@type': 'WebSite', '@id': WEBSITE_ID, name: SITE_NAME, url: absoluteUrl('/'), publisher: { '@id': ORGANIZATION_ID } },
            {
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              '@id': SOFTWARE_ID,
              name: SITE_NAME,
              url: absoluteUrl('/'),
              description: SITE_DESCRIPTION,
              applicationCategory: 'SportsApplication',
              operatingSystem: 'Web browser',
              featureList: [...planFeatures('light'), ...planFeatures('pro').map((f) => `${f} (Pro)`)],
              publisher: { '@id': ORGANIZATION_ID },
              offers: planOffers(prices),
            },
          ]}
        />
        <LandingPage
          prices={prices}
          posts={getPublishedPosts().slice(0, 3).map(({ slug, title }) => ({ slug, title }))}
        />
      </>
    );
  }

  return (
    <WorkspaceChrome>
      <ControlPanelHome />
      <GuidedTour page="control-panel" />
    </WorkspaceChrome>
  );
}
