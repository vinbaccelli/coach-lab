import Link from 'next/link';
import { pageMetadata } from '@/lib/seo/site';

export const metadata = pageMetadata({
  title: 'Privacy Policy — AngleMotion',
  description: 'How AngleMotion, the tennis video analysis app, collects, uses and protects your data.',
  path: '/privacy',
});

/**
 * Public privacy policy — required for Google OAuth verification of the
 * sensitive scopes (documents, drive.file, youtube.upload). The Google API
 * section intentionally includes the Limited Use disclosure Google reviewers
 * look for. Served at https://www.anglemotion.com/privacy
 */
export default function PrivacyPage() {
  return (
    <div style={{
      // The app shell sets body{overflow:hidden}; this page must scroll itself.
      height: '100dvh',
      overflowY: 'auto',
      WebkitOverflowScrolling: 'touch',
      background: 'linear-gradient(160deg, #0a0a10 0%, #0f1420 100%)',
      color: 'var(--cl-text-on-fill)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '12px 20px', borderBottom: '1px solid rgba(255,255,255,0.07)',
        background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(12px)',
        position: 'sticky', top: 0, zIndex: 20,
      }}>
        <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none' }}>
          <img src="/logo-square-new.jpg" alt="AngleMotion" style={{ width: 28, height: 28, borderRadius: 6 }} />
          <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--cl-text-on-fill)' }}>
            Angle<span style={{ color: 'var(--cl-accent)' }}>Motion</span>
          </span>
        </Link>
        <Link href="/pricing" style={{
          fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.7)', textDecoration: 'none',
          padding: '6px 14px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.2)',
        }}>
          Pricing
        </Link>
      </div>

      <main style={{ maxWidth: 760, margin: '0 auto', padding: '48px 20px 80px', lineHeight: 1.65 }}>
        <h1 style={{ fontSize: 32, fontWeight: 900, letterSpacing: -0.5, margin: '0 0 6px' }}>Privacy Policy</h1>
        <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: 13, margin: '0 0 36px' }}>Last updated: December 29, 2026</p>

        <Section title="Who we are">
          AngleMotion (&ldquo;we&rdquo;, &ldquo;us&rdquo;) is a video-analysis platform for tennis coaches, available at{' '}
          <a href="https://www.anglemotion.com" style={a}>www.anglemotion.com</a>. This policy explains what data we
          collect, how we use it, and the choices you have. Questions: <a href="mailto:vinbaccelli@gmail.com" style={a}>vinbaccelli@gmail.com</a>.
        </Section>

        <Section title="Your videos stay on your device">
          Videos you analyze in AngleMotion are processed <strong>locally in your browser</strong>. We do not upload,
          store, or view your video files on our servers. When you choose to export, videos go directly from your
          browser to <strong>your own</strong> YouTube account, and reports to <strong>your own</strong> Google Drive.
        </Section>

        <Section title="Information we collect">
          <ul style={ul}>
            <li><strong>Account information:</strong> when you sign in with Google we receive your name, email address, and profile picture.</li>
            <li><strong>Content you create:</strong> player profiles, notes, measurements, and analysis screenshots you choose to save are stored in our database (hosted by Supabase) so you can access them across devices.</li>
            <li><strong>Payment information:</strong> subscriptions are processed by Stripe. We never see or store your card details — we only store your subscription status.</li>
            <li><strong>Technical basics:</strong> authentication cookies to keep you signed in. We do not run third-party advertising.</li>
            <li><strong>Visitor statistics:</strong> our host, Vercel, counts page views (page address, referring site, country, device and browser type) without cookies. Private links are not counted.</li>
            <li><strong>Email updates:</strong> if you type your email in the sign-up box on an Academy article and tick the box, we keep it, with your name if given, the article and the date, in our contact list to send you tennis tips and AngleMotion news. Ask us to remove you at any time.</li>
          </ul>
        </Section>

        <Section title="How we use Google user data">
          AngleMotion requests three Google permissions, used <strong>only when you explicitly trigger an export</strong>:
          <ul style={ul}>
            <li><strong>Google Docs</strong> (create documents): to generate the coaching reports you request.</li>
            <li><strong>Google Drive</strong> (per-file access): to organize the reports and folders <em>created by AngleMotion</em> in your Drive. We cannot see, read, or modify any other files in your Drive.</li>
            <li><strong>YouTube</strong> (upload videos): to upload analysis videos you export to your own channel, as Unlisted, on your request.</li>
          </ul>
          We never read your Google data for any other purpose, never use it for advertising, and no humans read it.
          You can revoke AngleMotion&rsquo;s access at any time at{' '}
          <a href="https://myaccount.google.com/permissions" style={a}>myaccount.google.com/permissions</a> — the app
          keeps working; only the export features stop.
          <p style={{ marginTop: 12 }}>
            AngleMotion&rsquo;s use and transfer of information received from Google APIs adheres to the{' '}
            <a href="https://developers.google.com/terms/api-services-user-data-policy" style={a}>
              Google API Services User Data Policy
            </a>, including the Limited Use requirements.
          </p>
        </Section>

        <Section title="Who we share data with">
          We do not sell your data. We share it only with the processors that run the service: Supabase (database and
          authentication), Stripe (payments), Google (only the exports you trigger), and Vercel (hosting), plus Trustpilot
          through the review widget described below.
          <p style={{ marginTop: 12 }}>
            Our landing page shows a Trustpilot review widget. When it loads, Trustpilot receives your IP address and
            basic browser information, as described in{' '}
            <a href="https://legal.trustpilot.com/for-reviewers/privacy-policy" style={a}>Trustpilot&rsquo;s privacy policy</a>.
            We don&rsquo;t use this for advertising.
          </p>
        </Section>

        <Section title="YouTube API Services">
          AngleMotion publishes videos to its own YouTube channels (the coach channel Vin Baccelli | Tennis Coach and the
          AngleMotion channel) using YouTube API Services. Only the channel owner connects the accounts, through
          Google&rsquo;s sign-in screen, and only the &ldquo;upload videos&rdquo; permission is requested. We store the
          resulting authorization tokens securely and use them solely to upload and schedule AngleMotion&rsquo;s own
          videos. We do not collect, store or share viewers&rsquo; personal data through this connection. By using
          AngleMotion&rsquo;s YouTube content you also agree to the{' '}
          <a href="https://www.youtube.com/t/terms" style={a}>YouTube Terms of Service</a>{' '}
          (<a href="https://www.youtube.com/t/terms" style={a}>https://www.youtube.com/t/terms</a>), and
          Google&rsquo;s use of data is described in the{' '}
          <a href="https://policies.google.com/privacy" style={a}>Google Privacy Policy</a>{' '}
          (<a href="https://policies.google.com/privacy" style={a}>https://policies.google.com/privacy</a>). The channel
          owner can revoke access at any time at{' '}
          <a href="https://myaccount.google.com/permissions" style={a}>https://myaccount.google.com/permissions</a>.
        </Section>

        <Section title="TikTok Services">
          AngleMotion publishes videos to its own TikTok account (@vinbaccellitennis) using TikTok Login Kit and the
          Content Posting API. Only the account owner connects the account, through TikTok&rsquo;s own authorization
          screen, and only two permissions are requested: user.info.basic (to show the connected account name) and
          video.upload (to send a video to the owner&rsquo;s TikTok inbox as a draft). Nothing is published
          automatically: the owner opens the draft in the TikTok app, edits it and posts it. We store the resulting
          authorization token securely and use it solely to upload AngleMotion&rsquo;s own videos. We do not collect,
          store or share viewers&rsquo; personal data through this connection. By using AngleMotion&rsquo;s TikTok
          content you also agree to TikTok&rsquo;s Terms of Service (
          <a href="https://www.tiktok.com/legal/terms-of-service" style={a}>https://www.tiktok.com/legal/terms-of-service</a>)
          and TikTok&rsquo;s Privacy Policy (
          <a href="https://www.tiktok.com/legal/privacy-policy" style={a}>https://www.tiktok.com/legal/privacy-policy</a>).
          The account owner can revoke access at any time in the TikTok app under Settings and privacy, Security
          &amp; permissions, Apps and services permissions.
        </Section>

        <Section title="Data retention and deletion">
          Your saved content is kept while your account is active. To delete your account and all associated data,
          email <a href="mailto:vinbaccelli@gmail.com" style={a}>vinbaccelli@gmail.com</a> and we will remove it within
          30 days. Reports and videos already exported to your Google Drive and YouTube belong to you and are
          unaffected by deletion of your AngleMotion account.
        </Section>

        <Section title="Security">
          Data is transmitted over HTTPS and stored with row-level security so each coach can only access their own
          data. Google access tokens are used transiently for the exports you request and are not stored on our servers.
        </Section>

        <Section title="Children">
          AngleMotion is a tool for coaches and is not directed at children under 13. Player profiles created by
          coaches should comply with local regulations and parental consent where applicable.
        </Section>

        <Section title="Changes to this policy">
          We will post any changes on this page and update the date above. Material changes will be announced in the app.
        </Section>
      </main>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginBottom: 32 }}>
      <h2 style={{ fontSize: 19, fontWeight: 800, margin: '0 0 10px', letterSpacing: -0.2 }}>{title}</h2>
      <div style={{ fontSize: 14.5, color: 'rgba(255,255,255,0.82)' }}>{children}</div>
    </section>
  );
}

const a: React.CSSProperties = { color: '#4DA3FF', textDecoration: 'underline' };
const ul: React.CSSProperties = { margin: '10px 0 0', paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 };
