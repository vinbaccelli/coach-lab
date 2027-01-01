import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  ArrowRight,
  ChevronRight,
  Users,
  ClipboardList,
  Sparkles,
  UserCircle,
  Globe,
  CreditCard,
  GraduationCap,
  Settings,
} from 'lucide-react';

/**
 * Control Panel — the authenticated home screen.
 *
 * Operate surface, not a marketing one: it uses the app's own design system
 * (DESIGN.md "Quiet Instrument"), not the landing page's marketing type scale.
 * Every colour comes from a --cl-* token; System Blue stays reserved for the
 * primary action, per the One Voice Rule, which is why the tool icons are ink
 * rather than a per-tool palette.
 *
 * A returning coach wants the analysis lab, so the lab is the single dominant
 * entry and everything else is quiet beneath it. Each tool carries a short
 * explanation plus a collapsed "How it works" walkthrough — native <details>,
 * so the page stays clean by default, needs no client-side JS, and remains
 * keyboard-operable. Every step describes behaviour the app actually has.
 *
 * Deliberately NOT here: competitor comparisons, plan pitches and testimonials
 * all live on the landing page. A signed-in coach came to work, not to be sold
 * to.
 */

const shell: CSSProperties = {
  width: '100%',
  maxWidth: 1120,
  margin: '0 auto',
  padding: '20px 16px calc(100px + env(safe-area-inset-bottom, 0px))',
  color: 'var(--cl-text-primary)',
};

type Tool = {
  href: string;
  name: string;
  Icon: React.ElementType;
  what: string;
  /** Short, truthful walkthrough. Omitted for settings screens, which need none. */
  steps?: string[];
};

const PLAYER_TOOLS: Tool[] = [
  {
    href: '/players',
    name: 'Player database',
    Icon: Users,
    what: 'Every player’s file: technique and match reports, all season.',
    steps: [
      'Add a player and open their profile.',
      'Send analysis output — frames, composites, readings — into their technical document.',
      'Match tools write into their match-analysis document automatically.',
      'Share either document with the player or their parent when you want them to see it.',
    ],
  },
  {
    href: '/library',
    name: 'Academy library',
    Icon: GraduationCap,
    what: 'eBooks, guides and drills: what to film and what to look for.',
    steps: [
      'Open the library and pick a category — eBooks, guides, or drills and exercises.',
      'Read or download the PDF.',
      'Apply it on your next analysis: framing, camera angle, which phase actually explains the fault.',
    ],
  },
];

const MATCH_TOOLS: Tool[] = [
  {
    href: '/match-report',
    name: 'Manual match report',
    Icon: ClipboardList,
    what: 'Log a live match point by point, courtside, on your phone.',
    steps: [
      'Start a match and set who serves.',
      'Log each point: first or second serve, stroke, rally length, and the cause of any error.',
      'Tap undo if you mis-record a point — nothing is locked in.',
      'Finish to get the full statistical report, into the player’s match document or as a PDF.',
    ],
  },
  {
    href: '/decoder',
    name: 'AI match decoder',
    Icon: Sparkles,
    what: 'Turn SwingVision screenshots into stats SwingVision doesn’t show.',
    steps: [
      'Export or screenshot the match summary from SwingVision.',
      'Upload the images here.',
      'The decoder reads them and works out ratios and patterns behind the raw numbers.',
      'Review the output, then send it to the player’s match document.',
    ],
  },
];

const BUSINESS_TOOLS: Tool[] = [
  {
    href: '/profile',
    name: 'Coach profile',
    Icon: UserCircle,
    what: 'Your services, rates and payment links.',
  },
  {
    href: '/catalog',
    name: 'Public catalog',
    Icon: Globe,
    what: 'Get listed in the AngleMotion coaches directory.',
  },
  {
    href: '/pricing',
    name: 'Plans',
    Icon: CreditCard,
    what: 'Light, Pro and Academy.',
  },
  {
    href: '/billing',
    name: 'Account & billing',
    Icon: Settings,
    what: 'Subscription, invoices and payment method.',
  },
];

function ToolCard({ tool }: { tool: Tool }) {
  const { href, name, Icon, what, steps } = tool;
  return (
    <div className="cp-card" data-tour-id={`cp-${href.slice(1)}`}>
      <Link href={href} className="cp-tool-link">
        <span className="cp-icon" aria-hidden="true"><Icon size={20} strokeWidth={2} /></span>
        <span className="cp-tool-text">
          <span className="cp-tool-name">{name}</span>
          <span className="cp-tool-what">{what}</span>
        </span>
        <ChevronRight size={18} className="cp-chev" aria-hidden="true" />
      </Link>
      {steps ? <Walkthrough steps={steps} /> : null}
    </div>
  );
}

/** Collapsed by default: the dashboard reads clean, the explanation is one tap away. */
function Walkthrough({ steps }: { steps: string[] }) {
  return (
    <details className="cp-details">
      <summary className="cp-summary">How it works</summary>
      <ol className="cp-steps">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </details>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="cp-group">{label}</h2>
      <div className="cp-grid">{children}</div>
    </section>
  );
}

export default function ControlPanelHome() {
  return (
    <div style={shell}>
      <style>{CSS}</style>

      {/* ── Primary entry: the analysis lab ─────────────────────────────── */}
      <header className="cp-hero">
        <div className="cp-hero-copy">
          <p className="cp-slogan">Your game, from every angle.</p>
          <h1>Video analysis</h1>
          <p className="cp-hero-text">Skeleton and joint angles, drawing and ruler tools, Motion Layer composites and recording.</p>
          <Link href="/analysis" className="cp-primary" data-tour-id="cp-analysis">
            Open the lab <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <details className="cp-details cp-details-hero">
            <summary className="cp-summary">How it works</summary>
            <ol className="cp-steps">
              <li>Bring a video in — upload a file, or pull it from Google Drive.</li>
              <li>Step frame by frame to the moment that matters and snapshot it as a phase.</li>
              <li>Run the AI skeleton and Detect Angles, then drag any point the AI got wrong. Your correction wins.</li>
              <li>Build a Motion Layer composite from the frames you choose, as a still or a video.</li>
              <li>Record the explanation with your screen, webcam and mic while you talk it through.</li>
              <li>Publish to YouTube as unlisted and drop everything into the player’s document.</li>
            </ol>
          </details>
        </div>
        <div className="cp-hero-shot">
          <Image
            src="/marketing/landing/web/hero-skeleton-overlay.webp"
            alt=""
            width={1920}
            height={1274}
            priority
            sizes="(max-width: 860px) 100vw, 620px"
          />
        </div>
      </header>

      <Group label="Players &amp; learning">
        {PLAYER_TOOLS.map((t) => <ToolCard key={t.href} tool={t} />)}
      </Group>

      <Group label="Match intelligence">
        {MATCH_TOOLS.map((t) => <ToolCard key={t.href} tool={t} />)}
      </Group>

      <Group label="Your business">
        {BUSINESS_TOOLS.map((t) => <ToolCard key={t.href} tool={t} />)}
      </Group>
    </div>
  );
}

const CSS = `
.cp-hero {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); align-items: stretch;
  margin-bottom: 34px; border-radius: 22px; overflow: hidden;
  background: #101114; color: #fff; box-shadow: 0 24px 50px -28px rgba(0,0,0,.55);
}
.cp-hero-copy { padding: clamp(22px, 3.4vw, 40px); align-self: center; }
.cp-slogan { margin: 0 0 14px; font-size: 13px; font-weight: 600; color: #7DB8FF; }
.cp-hero h1 { margin: 0 0 10px; font-size: clamp(30px, 4vw, 44px); font-weight: 800; letter-spacing: -0.035em; line-height: 1.05; }
.cp-hero-text { margin: 0 0 22px; max-width: 40ch; font-size: 15px; line-height: 1.55; color: rgba(255,255,255,.72); }
.cp-primary {
  display: inline-flex; align-items: center; gap: 8px; min-height: 48px; padding: 0 24px; border-radius: 999px;
  background: #0071EB; color: #fff; font-size: 15px; font-weight: 700; text-decoration: none;
  transition: background .18s cubic-bezier(.16,1,.3,1);
}
.cp-primary:hover { background: #0A84FF; }
.cp-primary:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
.cp-hero-shot { position: relative; min-height: 260px; }
.cp-hero-shot img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 45% 40%; }
@media (max-width: 860px) {
  .cp-hero { grid-template-columns: 1fr; }
  .cp-hero-shot { order: -1; min-height: 0; aspect-ratio: 16 / 9; }
}

.cp-group { margin: 0 0 12px; font-size: 17px; font-weight: 700; letter-spacing: -0.02em; }
.cp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 12px; margin-bottom: 30px; align-items: start; }
.cp-card {
  border-radius: 18px; background: var(--cl-bg-panel); padding: 6px 16px;
  box-shadow: 0 1px 2px rgba(0,0,0,.05), 0 8px 24px -16px rgba(0,0,0,.18);
  transition: box-shadow .2s cubic-bezier(.16,1,.3,1), transform .2s cubic-bezier(.16,1,.3,1);
}
.cp-card:hover { transform: translateY(-2px); box-shadow: 0 2px 4px rgba(0,0,0,.05), 0 18px 34px -18px rgba(0,0,0,.28); }
.cp-tool-link { display: flex; align-items: center; gap: 14px; min-height: 76px; color: inherit; text-decoration: none; }
.cp-tool-link:focus-visible { outline: 2px solid var(--cl-accent); outline-offset: 2px; border-radius: 10px; }
.cp-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 44px; height: 44px; border-radius: 12px; background: #101114; color: #fff; }
.cp-tool-text { display: block; flex: 1; min-width: 0; }
.cp-tool-name { display: block; font-size: 16px; font-weight: 700; letter-spacing: -0.015em; }
.cp-tool-what { display: block; margin-top: 2px; font-size: 13px; line-height: 1.45; color: var(--cl-text-secondary); }
.cp-chev { flex: none; color: var(--cl-text-muted); }

.cp-summary {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 44px; cursor: pointer; list-style: none;
  font-size: 13px; font-weight: 600; color: var(--cl-text-secondary);
}
.cp-details-hero .cp-summary, .cp-details-hero .cp-steps { color: rgba(255,255,255,.72); }
.cp-details-hero { display: block; margin-top: 6px; }
.cp-summary::-webkit-details-marker { display: none; }
.cp-summary::after {
  content: ''; width: 6px; height: 6px; flex: none;
  border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translate(-1px, -1px);
  transition: transform .2s cubic-bezier(.16,1,.3,1);
}
.cp-details[open] .cp-summary::after { transform: rotate(-135deg) translate(-2px, -2px); }
.cp-summary:focus-visible { outline: 2px solid var(--cl-accent); outline-offset: 3px; border-radius: 8px; }
.cp-steps { margin: 2px 0 10px; padding: 0 0 0 20px; display: grid; gap: 7px; font-size: 13px; line-height: 1.5; color: var(--cl-text-secondary); }

@media (prefers-reduced-motion: reduce) {
  .cp-card, .cp-primary, .cp-summary::after { transition: none; }
  .cp-card:hover { transform: none; }
}
`;
