import * as Sentry from '@sentry/nextjs';
import { analytics } from '@heycatch/sdk';
import { isPrivatePath, scrubAnalyticsEvent } from '@/lib/analyticsUrl';
import { sentryBaseOptions, sentryEnvFromProcess } from '@/lib/sentryConfig';

/**
 * Browser Sentry (docs/SENTRY.md). Off unless NEXT_PUBLIC_SENTRY_DSN is a
 * non-empty EU DSN. No session replay and no performance tracing: the replay
 * integration is never added and the default BrowserTracing integration is
 * filtered out. The "Report a problem" button is components/ReportProblemButton.tsx
 * (the feedback widget's own floating trigger is off: autoInject false).
 */
const base = sentryBaseOptions(sentryEnvFromProcess());

Sentry.init({
  ...base,
  integrations: (defaults) => {
    const kept = defaults.filter((i) => i.name !== 'BrowserTracing');
    if (!base.enabled) return kept;
    return [
      ...kept,
      Sentry.feedbackIntegration({
        autoInject: false,
        colorScheme: 'system',
        showBranding: false,
        showName: false,
        showEmail: false,
        isEmailRequired: false,
        enableScreenshot: false,
        triggerLabel: 'Report a problem',
        formTitle: 'Report a problem',
        submitButtonLabel: 'Send',
        messageLabel: 'What went wrong?',
        messagePlaceholder: 'What went wrong? Please do not include emails or personal details.',
        successMessageText: 'Thank you, your report was sent.',
      }),
    ];
  },
});

/**
 * HeyCatch analytics. One init, at module scope, statically imported, in the client entry that runs on every page
 * (https://heycatch.ai/agents.md steps 1-2). The project key is publishable, so it is inlined (no env var). Autocapture
 * covers pageviews, clicks and route changes: nothing is hand-instrumented. No `site` tag: the landing page and the app are
 * one project, so they are told apart by host and page in the dashboard. Server-side events (step 3) are not part of this.
 * Private pages (a player's link, a contract, one player's file) never start it and never send anything: their address is the key
 * to the page (lib/analyticsUrl.ts, docs/KNOWN_ISSUES.md 157).
 */
if (!isPrivatePath(window.location.pathname)) {
  analytics.init({
    projectKey: 'hck_pk_q7-R8ea9jyETbUVyiH7W63NULvshfu-c',
    install: {
      framework: 'nextjs',
      frameworkVersion: '15',
      agent: 'claude-code',
    },
    beforeSend: (event) => scrubAnalyticsEvent(event, window.location.pathname),
  });
}
