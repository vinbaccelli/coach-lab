'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';
import { scrubAnalyticsUrl } from '@/lib/analyticsUrl';

/** Vercel Web Analytics: page views only, no cookies. Private-token links are never sent. */
export default function SiteAnalytics() {
  return (
    <Analytics
      beforeSend={(event: BeforeSendEvent) => {
        const url = scrubAnalyticsUrl(event.url);
        return url ? { ...event, url } : null;
      }}
    />
  );
}
