'use client';

/**
 * Public marketing landing page shown to logged-out visitors.
 *
 * Direction: "The Timeline Spine" — the page is one player's development read
 * forward in time, and each dated entry opens to the capability that produced
 * it. See .impeccable/surfaces/components-landingpage-tsx.md (seed key
 * anglemotion-landing-1) and the contract emitted in app/layout.tsx.
 *
 * Content rules this file is held to:
 *  - The reviews in FOUNDER_REVIEWS are real and supplied by the founder.
 *    Nothing here may be added without that same provenance. No club logos,
 *    user counts, benchmarks or press exist for this product; none are
 *    invented or implied.
 *  - Trustpilot: as of 2026-10-03 the founder states ONE Trustpilot profile
 *    (www.trustpilot.com/review/anglemotion.com — TRUSTPILOT_URL below)
 *    covers both the app and his coaching analysis, and that every review on
 *    it is 5 stars. The star line beside the reviews says exactly that and no
 *    more — no count, no TrustScore. The closing section embeds Trustpilot's
 *    Review Collector widget (components/TrustpilotReviewCollector.tsx), an
 *    invitation to write a review that shows no rating either.
 *  - No competitor prices or competitor feature claims. The comparison table
 *    was removed at launch pricing (2026-10-03): only two of its cells had a
 *    recorded source. It may return only with a cited source per cell.
 *  - Prices are the live Stripe amounts passed in as `prices` (app/page.tsx
 *    reads them via lib/billing/livePrices.ts) and render through
 *    formatMaybePrice (EUR); the tax line is PRICE_TAX_NOTE. Never hardcode a
 *    price, a saving percentage or a currency sign.
 *  - The example player's dates and readings are illustrative and are labelled
 *    as such on the page, not passed off as a real customer.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Check, ChevronDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import {
  PLANS, DEMO, EBOOK_TITLE, PRICE_TAX_NOTE, formatMaybePrice, planPrice, yearlyPerMonth,
  yearlySavingsLabel, maxYearlySavingsPct, yearlySavingsSentence, planBonusLines, YEARLY_BONUS_COPY, YEARLY_BONUS_TEXT,
  type PlanPrices,
} from '@/lib/plans';
import { TRUSTPILOT_PROFILE_URL } from '@/lib/trustpilot';
import TrustpilotReviewCollector from '@/components/TrustpilotReviewCollector';
import JsonLd from '@/components/blog/JsonLd';

/* ────────────────────────────────────────────────────────────────────────────
   Product screenshots.

   Real captures of the product, supplied by the founder. The originals sit in
   marketing-originals/ at the repo root, exactly as taken and outside public/
   so they never ship; what the page loads are crops of them in
   public/marketing/landing/web/, cut to the product itself — no browser
   chrome, desktop notifications or other tabs. Width and height below are each
   crop's real pixel size, so next/image reserves the right box before load.
   ──────────────────────────────────────────────────────────────────────────── */

const ACCENT = 'var(--cl-accent)';

const SHOT_DIR = '/marketing/landing/web';

type Shot = { src: string; width: number; height: number; alt: string; caption?: string };

/**
 * A looping screen capture with a still twin used as its poster. Visitors who
 * asked for reduced motion see the still behind controls, the same rule the
 * Motion Layer clip follows.
 */
type AnimatedShot = { src: string; still: string; width: number; height: number; alt: string };

const HERO_SHOT: Shot = {
  src: `${SHOT_DIR}/hero-skeleton-overlay.webp`,
  width: 1920,
  height: 1274,
  alt: 'A forehand mid-swing with the AI-detected skeleton drawn over the player and a panel of ten joint angles beside it — elbows, knees, feet, shoulder and hip lines.',
};

/** The Motion Layer composite, as the moving clip it exports. */
const MOTION_LAYER_CLIP = {
  src: '/marketing/landing/7d.mp4',
  width: 464,
  height: 832,
  label: 'A Motion Layer composite playing: the whole swing laid over a single frame.',
};

/* ────────────────────────────────────────────────────────────────────────────
   The spine.
   ──────────────────────────────────────────────────────────────────────────── */

type Entry = {
  date: string;
  title: string;
  body: string;
  micro?: string;
  /** One shot, or a short sequence read top to bottom (before → after). */
  shots?: Shot[];
  /** The Motion Layer entry shows the exported clip instead of a still. */
  clip?: true;
  /** A looping screen capture shown in place of a still. */
  animated?: AnimatedShot;
};

/**
 * One example player's season. The chain runs exactly as the product does:
 * measure → calibrate → correct → composite → phase → match data → the two
 * files → published and handed over.
 */
const ENTRIES: Entry[] = [
  {
    date: 'MAR 04',
    title: 'The stroke, measured.',
    body:
      'Elbows, knees, shoulder line, hip line — AngleMotion reads the joint angles off the frame and keeps every number in a data column beside the player. Draw your own angle arrows on top, compare two of them as a differential, and back every note with a real measurement instead of a guess.',
    shots: [
      {
        src: `${SHOT_DIR}/season-angles.webp`,
        width: 1920,
        height: 1082,
        alt: 'Two angle arrows drawn on a player’s shoulder and hip lines, with a data column listing both angles, their differential, and the elbow and knee angles.',
      },
    ],
  },
  {
    date: 'MAR 11',
    title: 'Centimetres, not pixels.',
    body:
      'Calibrate once against something of known size — a racket, a net post, the service box — and the ruler measures real distance anywhere in the frame. Stance width, contact point, how far a knee travels: measured, not eyeballed.',
    shots: [
      {
        src: `${SHOT_DIR}/season-ruler-reference.webp`,
        width: 1920,
        height: 1185,
        alt: 'The ruler panel asking for a calibration reference: racket, net post, net width, service box, singles court or a custom distance.',
        caption: 'Pick a reference the clip already contains.',
      },
      {
        src: `${SHOT_DIR}/season-ruler-measured.webp`,
        width: 1920,
        height: 1100,
        alt: 'The ruler calibrated against the racket at 68.6 cm, measuring 39.7 cm between the player’s knees.',
        caption: 'Calibrated on the racket: 39.7 cm, knee to knee.',
      },
    ],
  },
  {
    date: 'MAR 18',
    title: 'The AI drafts. You decide.',
    body:
      'Every skeleton keypoint and every angle the AI detects is yours to move. Drag any point, correct any angle, trust the read. AI-fast for the 90%, coach-accurate for the 10% that matters — no black box you can’t touch.',
    micro: 'Trust the AI for speed. Trust yourself for the truth.',
    // Screen capture supplied by the founder (marketing-originals/Skeleton/WhatsApp Video
    // 2026-10-03 at 14.34.06.mp4), cropped to the canvas: the live skeleton
    // through a whole forehand, then snapshot frames with shoulder and hip
    // angle arrows. Native capture width is 390px, so it is not upscaled.
    animated: {
      src: `${SHOT_DIR}/skeleton-track.mp4`,
      still: `${SHOT_DIR}/skeleton-track-still.webp`,
      width: 390,
      height: 296,
      alt: 'The AI skeleton following a forehand from backswing to finish with live joint angles in the data column, then frozen frames with angle arrows drawn on the shoulder and hip lines.',
    },
  },
  {
    date: 'APR 09',
    title: 'The whole stroke, at once.',
    body:
      'Motion Layer turns a swing into a multi-position composite — as a still and as video. You choose the frames and the layers, so the trail shows the path you want the player to see. The demo that sells your coaching and the shareable that markets it.',
    micro: 'Plus — it looks incredible.',
    clip: true,
  },
  {
    date: 'APR 27',
    title: 'Phase by phase, in slow motion.',
    body:
      'Snapshot every phase of the stroke and replay it frame-by-frame in slow motion, side-by-side, with angle overlays. Then screen-record it with your webcam and mic to deliver a same-day coaching video your player can rewatch until it clicks.',
    shots: [
      {
        src: `${SHOT_DIR}/season-angle-differential.webp`,
        width: 1920,
        height: 1246,
        alt: 'A paused contact point marked up by hand: a dashed ellipse at the hips and a 107° forearm-to-racket angle, logged in the data column.',
      },
    ],
  },
  {
    date: 'MAY 16',
    title: 'The match, in numbers.',
    body:
      'Follow a player through a live match and log every point by hand, or let the Match Decoder read your SwingVision screenshots and derive the stats SwingVision doesn’t surface. Either way the match ends as data, not an impression.',
    shots: [
      {
        src: `${SHOT_DIR}/season-match-decoder.webp`,
        width: 1136,
        height: 1344,
        alt: 'A decoded match report: shot and spin distribution charts, then a coach’s summary where every line names the numbers it rests on.',
      },
    ],
  },
  {
    date: 'JUN 02',
    title: 'A profile that outlives the session.',
    body:
      'Every player gets a profile page in AngleMotion: their info, dated notes with screenshots, and all their technical and match reports in one place, plus a player database and progress tracking across the whole season. Rivals hand you a clip and stop. This is the client file, the deliverable, and the storefront in one place.',
    micro: 'Every student’s technical story in one file — from first lesson to nationals.',
    shots: [
      {
        // TODO retake after profile merge: shows the old Technical/Match Analysis Doc buttons (alt text matches the image).
        src: `${SHOT_DIR}/season-player-reports.webp`,
        width: 1320,
        height: 1396,
        alt: 'A player’s reports page: dated technique analyses, one with a YouTube link, and buttons that open the Technical Analysis Doc, the Match Analysis Doc and the Drive folder.',
      },
    ],
  },
  {
    date: 'JUN 21',
    title: 'Published, linked, handed over.',
    body:
      'Push the finished video to your own YouTube channel as unlisted and save the link to the player’s profile. No AngleMotion storage limit: your videos live on your YouTube and your screenshots in your own Google Drive. Unlisted means anyone with the link can watch, and Google’s own account limits still apply.',
    micro: 'Every plan has the player database. YouTube upload and Docs export are part of Pro and Academy.',
    shots: [
      {
        src: `${SHOT_DIR}/season-recording-complete.webp`,
        width: 1920,
        height: 1134,
        alt: 'A finished coaching recording — the analysed clip with the coach on camera — and the actions that follow it: Connect YouTube, Crop, Trim and Download MP4.',
      },
    ],
  },
];

/** Steps for the tutorial section, each with the screen it happens on. */
const TUTORIAL_STEPS: Array<{ t: string; b: string; shot: Shot }> = [
  {
    t: 'Bring the video in',
    b: 'Upload from your camera roll or pull from Google Drive. Nothing to install.',
    shot: { src: `${SHOT_DIR}/step-upload.webp`, width: 1920, height: 1328, alt: 'The empty workspace with Upload Video, the tennis-court strategy board and the demo clip.' },
  },
  {
    t: 'Find the frame',
    b: 'Step frame-by-frame to the moment that matters and snapshot it as a phase.',
    shot: { src: `${SHOT_DIR}/step-frames.webp`, width: 1920, height: 1040, alt: 'Five frames marked along the clip’s timeline, each listed with its timestamp.' },
  },
  {
    t: 'Let the AI read it',
    b: 'Run pose detection and AI Detect Angles, then correct any point the AI got wrong.',
    shot: { src: `${SHOT_DIR}/step-ai-track.webp`, width: 1300, height: 1000, alt: 'The AI Track dialog offering three tracking speeds, from extremely precise to fastest.' },
  },
  {
    t: 'Build the composite',
    b: 'Pick your frames and layers and generate the Motion Layer still or video.',
    shot: { src: `${SHOT_DIR}/step-mask-editor.webp`, width: 1880, height: 1340, alt: 'The Motion Layer mask editor with the player and racket detected automatically and highlighted, ready to cut from the background.' },
  },
  {
    t: 'Record the explanation',
    b: 'Capture screen, webcam and mic in one hub while you talk the player through it.',
    shot: { src: `${SHOT_DIR}/step-record.webp`, width: 1920, height: 1079, alt: 'A recording in progress: the clip on screen, the coach in a floating camera window with a timer, Pause and Stop.' },
  },
  {
    t: 'Send the report',
    b: 'Publish to YouTube, save the link and the screenshots to the player’s profile, and send the video link.',
    // TODO retake after profile merge: shows the "Save to Google Docs" button (alt text matches the image).
    shot: { src: `${SHOT_DIR}/step-coach-summary.webp`, width: 1136, height: 680, alt: 'A coach’s summary of six numbered observations above a Save to Google Docs button.' },
  },
];

/**
 * Real reviews of Vin Baccelli's coaching analysis, supplied by the founder.
 * These are reviews of the COACHING SERVICE, not of AngleMotion the product —
 * the section header and intro say so plainly, because implying they were app
 * reviews would be false.
 *
 * `source` is displayed per review. It is deliberately not aggregated into a
 * star rating: see the provenance note at the top of this file.
 */
type Review = { name: string; where?: string; source: 'Google' | 'Trustpilot'; quote: string };

const FOUNDER_REVIEWS: Review[] = [
  {
    name: 'Lalito Ayob', source: 'Google',
    quote: 'Vin is truly an expert in biomechanics. He did an incredible job analyzing my son’s forehand, providing insights and analysis at a level I’ve never encountered before.',
  },
  {
    name: 'Gerardo Serna', source: 'Google',
    quote: 'Vin gave me an amazing review about my swing… he saw areas of improvement my coach has never detected before… he really cares that I improve my game.',
  },
  {
    name: 'Nathan Matthews', source: 'Google',
    quote: 'I’ve recently come across Vin’s content and I’ve been really impressed so far. Communication has been great and he has taken the time to answer all my questions.',
  },
  {
    name: 'Philipp Irsara', where: 'IT', source: 'Trustpilot',
    quote: 'Thank you Vin, your feedback was so, so useful — very professional, technical, and precise… your analysis is worth far more than the price… none went into this level of detail.',
  },
  {
    name: 'Angelica Ayoub', where: 'US', source: 'Trustpilot',
    quote: 'Vin’s expertise in biomechanics is remarkable. His thorough analysis of my son’s forehand revealed insights at a depth I’ve never experienced.',
  },
  {
    name: 'Robert', where: 'SE', source: 'Trustpilot',
    quote: 'Outstanding tennis video analysis — clear, detailed and highly professional. A clear, structured breakdown of his stroke mechanics.',
  },
  {
    name: 'Luca', where: 'IT', source: 'Trustpilot',
    quote: 'Great experience — great analysis, highly recommended.',
  },
];

/**
 * The ONE Trustpilot profile, covering both the app and Vin's coaching
 * analysis (founder's decision, 2026-10-03). Every Trustpilot link on this
 * page points here. Until 2026-10-03 the page kept a separate coaching
 * profile (it.trustpilot.com/review/vinbaccelli.com) apart from this one.
 */
const TRUSTPILOT_URL = TRUSTPILOT_PROFILE_URL;

function buildFaqs(prices: PlanPrices) {
  return [
    { q: 'What is AngleMotion?', a: 'A browser-based tennis video-analysis platform: AI skeleton + angle detection you can edit by hand, Motion Layer composites, slow-motion phase replays, a recording hub, and a profile page for every player with their notes, screenshots and reports — all in one place.' },
    { q: 'Does the AI replace my judgment?', a: 'No. Every skeleton point and angle the AI detects is editable — drag it, correct it, trust it. AI does the fast 90%; you own the 10% that matters.' },
    { q: 'Where do my videos live?', a: 'On Pro and Academy, a recording you publish goes to your own YouTube channel as an unlisted video, and its link is saved to the player’s profile. No AngleMotion storage limit: your videos live on your YouTube and your screenshots in your own Google Drive; the report text is kept in AngleMotion. Unlisted means anyone with the link can watch, and Google’s own account limits still apply. The footage you analyse is processed in your browser; a Motion Layer clip you save to a player’s session is stored by AngleMotion with that session.' },
    { q: 'What do I need to run it?', a: 'Just a browser — nothing to install. A laptop or desktop with graphics acceleration on gives the smoothest AI skeleton.' },
    { q: 'Is this only for coaches?', a: 'No. Plenty of players and parents run their own analysis and build their own record over time. The Academy exists so you can learn what to film and what to look for.' },
    { q: 'How does yearly billing and the ebook work?', a: `${yearlySavingsSentence(prices) ?? ''} Pro and Academy billed yearly include the ${EBOOK_TITLE} ebook, downloaded from your account page.${YEARLY_BONUS_COPY ? ` ${YEARLY_BONUS_TEXT}` : ''} ${PRICE_TAX_NOTE}`.trim() },
    { q: 'Can I use my SwingVision data?', a: 'Yes — the Match Decoder reads SwingVision screenshots and folds match stats into the player’s file.' },
  ];
}

/* ────────────────────────────────────────────────────────────────────────────
   Page
   ──────────────────────────────────────────────────────────────────────────── */

/** Plays a muted looping clip, unless the visitor asked for reduced motion (then it waits behind controls). */
function useAutoPlayUnlessReduced(ref: React.RefObject<HTMLVideoElement | null>) {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setReduced(prefersReduced);
    if (!prefersReduced) ref.current?.play().catch(() => { /* autoplay refused: the clip shows its first frame */ });
  }, [ref]);
  return reduced;
}

/** A looping screen capture: a small video, with its still as the poster. */
function ScreenCaptureClip({ clip }: { clip: AnimatedShot }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const reduced = useAutoPlayUnlessReduced(ref);
  return (
    <video
      ref={ref}
      src={clip.src}
      poster={clip.still}
      width={clip.width}
      height={clip.height}
      muted
      loop
      playsInline
      preload="none"
      controls={reduced}
      aria-label={clip.alt}
    />
  );
}

/**
 * The Motion Layer clip. It plays on its own, muted and looping, like the
 * still it replaces — unless the visitor asked for reduced motion, in which
 * case it waits behind its controls.
 */
function MotionLayerClip() {
  const ref = useRef<HTMLVideoElement | null>(null);
  const reduced = useAutoPlayUnlessReduced(ref);
  return (
    <video
      ref={ref}
      className="am-clip"
      src={MOTION_LAYER_CLIP.src}
      width={MOTION_LAYER_CLIP.width}
      height={MOTION_LAYER_CLIP.height}
      muted
      loop
      playsInline
      preload="metadata"
      controls={reduced}
      aria-label={MOTION_LAYER_CLIP.label}
    />
  );
}

export default function LandingPage({ prices, posts = [] }: { prices: PlanPrices; posts?: { slug: string; title: string }[] }) {
  const FAQS = buildFaqs(prices);
  const maxSaving = maxYearlySavingsPct(prices);
  const [annual, setAnnual] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const spineRef = useRef<HTMLDivElement | null>(null);

  /**
   * The travelling band: the one authored motion on this page. It reports how
   * far the reader has moved through the player's season, written to a CSS
   * custom property so the paint stays off the React render path.
   */
  const onScroll = useCallback(() => {
    const el = spineRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const total = rect.height - vh * 0.5;
    const progress = total <= 0 ? 0 : Math.min(1, Math.max(0, (vh * 0.5 - rect.top) / total));
    el.style.setProperty('--am-progress', String(progress));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      spineRef.current?.style.setProperty('--am-progress', '1');
      return;
    }
    // `.am-root` is the scroll container (100dvh + overflow-y:auto, kept from
    // the previous page because the document-level alternative loses the last
    // control under iOS Safari's collapsing toolbar). The window therefore
    // never scrolls — listen on the container instead, or the band sits dead
    // at zero. The rect math is viewport-relative and stays correct either way.
    const scroller = rootRef.current;
    if (!scroller) return;
    let frame = 0;
    const handler = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; onScroll(); });
    };
    onScroll();
    scroller.addEventListener('scroll', handler, { passive: true });
    window.addEventListener('resize', handler);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', handler);
      window.removeEventListener('resize', handler);
    };
  }, [onScroll]);

  return (
    <div className="am-root" ref={rootRef}>
      <style>{CSS}</style>
      {/* The same questions and answers the page shows, marked up for search and AI assistants. */}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
        }}
      />

      {/* ── NAV ─────────────────────────────────────────────────────────── */}
      <nav className="am-nav">
        <div className="am-brand">
          <Link href="/" className="am-wordmark" aria-label="AngleMotion home">
            <img src="/brand/mark-color.svg" alt="" width={30} height={30} />
            <span>AngleMotion</span>
          </Link>
        </div>
        <div className="am-nav-links">
          <a href="#season" className="am-navlink">How it works</a>
          <a href="/academy" className="am-navlink am-navlink-keep">Academy</a>
          <a href="#pricing" className="am-navlink am-navlink-pricing">Pricing</a>
          <Link href="/login" className="am-navlink am-navlink-strong">Sign in</Link>
          <Link href="/login" className="am-btn am-btn-sm am-nav-cta">Start free</Link>
        </div>
      </nav>

      {/* ── HERO ────────────────────────────────────────────────────────── */}
      <header className="am-hero">
        <span className="am-swing" aria-hidden="true" />
        <div className="am-hero-in">
        <h1 className="am-display am-display-hero">
          <span className="am-eyebrow">Tennis video analysis app for coaches and players</span>
          Analyze every angle <span className="am-hi">of your game.</span>
        </h1>
        <p className="am-lede">
          AngleMotion is a tennis video analysis app in your browser. It turns the footage you already have into a permanent
          record of a player’s development — measured, corrected by you, and kept for as
          long as they play.
        </p>
        <div className="am-cta-row">
          <Link href={DEMO.url} className="am-btn am-btn-lg">
            {DEMO.label} <ArrowRight size={18} />
          </Link>
          <a href="#season" className="am-ghost">Follow one player’s season</a>
        </div>
        <p className="am-note">{DEMO.note}</p>
        <figure className="am-hero-shot">
          <Image
            src={HERO_SHOT.src}
            width={HERO_SHOT.width}
            height={HERO_SHOT.height}
            alt={HERO_SHOT.alt}
            priority
            sizes="(max-width: 1180px) 100vw, 1180px"
          />
        </figure>
        <ul className="am-facts">
          <li>Runs in your browser — nothing to install</li>
          <li>Your videos stay local — no cloud lock-in</li>
          <li>Works with Google Drive, YouTube and SwingVision</li>
        </ul>
        </div>
      </header>

      {/* ── THE SEASON (the spine) ──────────────────────────────────────── */}
      <section id="season" className="am-season" ref={spineRef}>
        <div className="am-season-head">
          <h2 className="am-h2">One player. One season. One file that keeps growing.</h2>
          <p className="am-sub">
            Every tool below exists because something in this timeline needed it. Scroll the season.
          </p>
          <p className="am-synthetic">
            An illustrative timeline. The dates and readings are examples, not a real client’s record.
          </p>
        </div>

        <div className="am-rail" aria-hidden="true">
          <span className="am-rail-band" />
        </div>

        <ol className="am-entries">
          {ENTRIES.map(({ date, title, body, micro, shots, clip, animated }) => (
            <li key={date} className="am-entry">
              <div className="am-entry-date am-tabular">{date}</div>
              <div className="am-entry-body">
                <h3 className="am-h3">{title}</h3>
                <p className="am-p">{body}</p>
                {micro && <p className="am-micro">{micro}</p>}
              </div>
              <div className={clip ? 'am-entry-figure am-entry-figure-clip' : 'am-entry-figure'}>
                {clip && <MotionLayerClip />}
                {animated && (
                  <figure className="am-shot">
                    <ScreenCaptureClip clip={animated} />
                  </figure>
                )}
                {shots?.map((shot) => (
                  <figure key={shot.src} className="am-shot">
                    <Image
                      src={shot.src}
                      width={shot.width}
                      height={shot.height}
                      alt={shot.alt}
                      sizes="(max-width: 900px) 100vw, 560px"
                    />
                    {shot.caption && <figcaption className="am-shot-caption">{shot.caption}</figcaption>}
                  </figure>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ── TUTORIAL ────────────────────────────────────────────────────
          The six steps, each beside the screen it happens on. ──────────── */}
      <section id="how" className="am-section am-tutorial">
        <h2 className="am-h2">From footage to a finished report, in six steps.</h2>
        <p className="am-sub">The whole loop, start to finish. No step needs a second app.</p>
        <ol className="am-steps">
          {TUTORIAL_STEPS.map((s, i) => (
            <li key={s.t} className="am-step">
              <span className="am-step-n am-tabular">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3 className="am-step-t">{s.t}</h3>
                <p className="am-p">{s.b}</p>
              </div>
              <figure className="am-shot am-step-shot">
                <Image
                  src={s.shot.src}
                  width={s.shot.width}
                  height={s.shot.height}
                  alt={s.shot.alt}
                  sizes="(max-width: 900px) 100vw, 520px"
                />
              </figure>
            </li>
          ))}
        </ol>
      </section>

      {/* ── ACADEMY ─────────────────────────────────────────────────────── */}
      <section id="academy" className="am-section am-academy">
        <div>
          <h2 className="am-h2">Learn what to film, and what to look for.</h2>
          <p className="am-p am-p-wide">
            AngleMotion Academy is a growing library of eBooks, guides and drill breakdowns that
            teach the craft behind the tool — how to set up a shot, which phase of a stroke actually
            explains a fault, and how to turn a reading into something a player can act on. Coaches
            use it to sharpen their eye. Players and parents use it to analyse themselves properly
            instead of guessing.
          </p>
          {/* Every paid tier: the Academy is a Light feature (lib/plans.ts,
              lib/entitlements.ts). */}
          <p className="am-note">Articles are free to read. The resource library and Q&amp;A come with every plan.</p>
          <p className="am-p"><a href="/academy">Read the free articles</a></p>
          {posts.length > 0 && (
            <ul className="am-p">
              {posts.map((p) => (
                <li key={p.slug}><a href={`/academy/${p.slug}`}>{p.title}</a></li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ── FOUNDER ─────────────────────────────────────────────────────
          Real reviews of Vin's coaching analysis, framed as exactly that. No
          aggregate rating — see the note at the top of this file.
          ─────────────────────────────────────────────────────────────────── */}
      <section id="founder" className="am-section">
        <h2 className="am-h2">About Vin Baccelli, founder &amp; coach.</h2>
        <p className="am-sub">
          AngleMotion was built by a working tennis coach to do the job he was already doing by hand.
          The reviews below are of Vin’s own coaching analysis — the practice the tool came out of.
        </p>

        <ul className="am-reviews">
          {FOUNDER_REVIEWS.map((r) => (
            <li key={r.name} className="am-review">
              <blockquote className="am-quote">{r.quote}</blockquote>
              <footer className="am-review-by">
                <cite className="am-review-name">{r.name}{r.where ? `, ${r.where}` : ''}</cite>
                <span className="am-review-src">{r.source}</span>
              </footer>
            </li>
          ))}
        </ul>

        <div className="am-review-cta">
          <a href={TRUSTPILOT_URL} target="_blank" rel="noopener noreferrer" className="am-btn am-btn-quiet">
            Read all reviews on Trustpilot <ArrowUpRight size={16} aria-hidden="true" />
          </a>
          <p className="am-note">
            All reviews on Trustpilot are 5 stars — for the app and Vin’s coaching analysis
          </p>
        </div>
      </section>

      {/* ── PRICING ─────────────────────────────────────────────────────── */}
      <section id="pricing" className="am-section">
        <h2 className="am-h2">Pricing that fits how you coach.</h2>
        <div className="am-toggle" role="group" aria-label="Billing period">
          <button type="button" onClick={() => setAnnual(false)} className={`am-toggle-b ${!annual ? 'is-on' : ''}`} aria-pressed={!annual}>Monthly</button>
          <button type="button" onClick={() => setAnnual(true)} className={`am-toggle-b ${annual ? 'is-on' : ''}`} aria-pressed={annual}>Yearly{maxSaving !== null ? ` · save up to ${maxSaving}%` : ''}</button>
        </div>

        <div className="am-plans">
          {PLANS.map((plan) => (
            <div key={plan.id} className={`am-plan ${plan.featured ? 'is-featured' : ''}`}>
              <h3 className="am-plan-name">{plan.name}</h3>
              <p className="am-plan-tag">{plan.tagline}</p>
              <p className="am-plan-price am-tabular">
                {formatMaybePrice(annual ? yearlyPerMonth(prices, plan.id) : planPrice(prices, plan.id, 'monthly'))}
                <span className="am-plan-per">/mo</span>
              </p>
              <p className="am-plan-billed am-tabular">
                {annual
                  ? [`${formatMaybePrice(planPrice(prices, plan.id, 'yearly'))} billed yearly`, yearlySavingsLabel(prices, plan.id)].filter(Boolean).join(' · ')
                  : 'billed monthly'}
                {plan.seats > 1 ? ` · up to ${plan.seats} coaches` : ''}
              </p>
              <ul className="am-plan-features">
                {plan.features.map((f) => (
                  <li key={f}><Check size={15} aria-hidden="true" /> <span>{f}</span></li>
                ))}
              </ul>
              {planBonusLines(plan, annual).map((line) => (
                <p key={line} className="am-plan-bonus" data-plan-bonus>{line}</p>
              ))}
              <Link href="/pricing" className={`am-btn ${plan.featured ? '' : 'am-btn-quiet'} am-btn-block`}>
                Choose {plan.name}
              </Link>
            </div>
          ))}
        </div>

        <p className="am-note am-center">
          Pro and Academy billed yearly include the {EBOOK_TITLE} ebook. {PRICE_TAX_NOTE}
        </p>
      </section>

      {/* ── FAQ ─────────────────────────────────────────────────────────── */}
      <section className="am-section am-faq-section">
        <h2 className="am-h2">Questions, answered.</h2>
        <div className="am-faqs">
          {FAQS.map((f, i) => {
            const open = openFaq === i;
            return (
              <div key={f.q} className="am-faq">
                <button
                  type="button"
                  className="am-faq-q"
                  aria-expanded={open}
                  onClick={() => setOpenFaq(open ? null : i)}
                >
                  <span>{f.q}</span>
                  <ChevronDown size={18} className={`am-chev ${open ? 'is-open' : ''}`} aria-hidden="true" />
                </button>
                {/* Always in the HTML so search engines can read every answer. */}
                <p className="am-faq-a" hidden={!open}>{f.a}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── CLOSE ───────────────────────────────────────────────────────── */}
      <section className="am-close">
        <div className="am-close-panel">
        <img src="/brand/mark-on-dark.svg" alt="" width={72} height={72} />
        <p className="am-slogan">Your game, from every angle.</p>
        <h2 className="am-display am-display-sm">Start your first file today.</h2>
        <p className="am-lede am-center">
          One hour of every tool, free. Bring a video you already have (or use our demo video) and
          see what comes out the other side.
        </p>
        <div className="am-cta-row am-center-row">
          <Link href={DEMO.url} className="am-btn am-btn-lg">{DEMO.label} <ArrowRight size={18} /></Link>
        </div>
        </div>

        {/* An invitation to review, beside the app CTAs: Trustpilot's Review
            Collector widget on the same single profile as the founder section.
            It replaced the "Review AngleMotion on Trustpilot" text link
            (2026-10-12); states no rating of its own. */}
        <div className="am-app-review">
          <p className="am-note am-center">Used AngleMotion? Tell us what you think.</p>
          <TrustpilotReviewCollector />
        </div>
      </section>

      <footer className="am-footer">
        <Link href="/" className="am-wordmark" aria-label="AngleMotion home">
          <img src="/brand/mark-on-dark.svg" alt="" width={34} height={34} />
          <span>AngleMotion</span>
        </Link>
        <nav className="am-footer-links">
          <a href="#season">How it works</a>
          <a href="/academy">Academy</a>
          <a href="#founder">The founder</a>
          <a href="/pricing">Pricing</a>
          <Link href="/coaches">Coaches</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/login">Sign in <ArrowUpRight size={13} aria-hidden="true" /></Link>
        </nav>
        <p className="am-footer-note am-footer-yt">
          Uses YouTube API Services · <Link href="/privacy">Privacy Policy</Link> ·{' '}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms of Service</a> ·{' '}
          <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>
        </p>
        <p className="am-footer-note">© {new Date().getFullYear()} AngleMotion · Coaching intelligence platform</p>
      </footer>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   Styles. Scoped under .am-root so nothing here reaches the app chrome.
   ──────────────────────────────────────────────────────────────────────────── */

const CSS = `
@font-face { font-family: 'AM Inter'; src: url('/fonts/inter-latin-wght-normal.woff2') format('woff2'); font-weight: 100 900; font-display: swap; unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193; }
@font-face { font-family: 'AM Inter'; src: url('/fonts/inter-latin-ext-wght-normal.woff2') format('woff2'); font-weight: 100 900; font-display: swap; unicode-range: U+0100-024F, U+1E00-1EFF; }
@font-face { font-family: 'AM Fraunces'; src: url('/fonts/fraunces-latin-wght-normal.woff2') format('woff2'); font-weight: 100 900; font-display: swap; }
.am-root {
  --am-ink: #101114;
  --am-mist: #f3f4f6;
  --am-blue-on-ink: #3b9bff;
  --am-soft-on-ink: #b9bec7;
  --am-line-on-ink: rgba(255,255,255,0.14);
  --am-gutter: clamp(20px, 5vw, 72px);
  --am-max: 1240px;
  --am-rail-x: clamp(20px, 5vw, 72px);
  height: 100dvh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  background: var(--cl-bg-panel);
  color: var(--am-ink);
  font-family: 'AM Inter', var(--cl-font);
  -webkit-font-smoothing: antialiased;
  scroll-behavior: smooth;
}
@media (prefers-reduced-motion: reduce) { .am-root { scroll-behavior: auto; } }

/* Browser surfaces belong to the design system too. */
.am-root ::selection { background: var(--cl-accent); color: var(--cl-text-on-fill); }
.am-root :focus-visible { outline: 2px solid var(--cl-accent); outline-offset: 3px; border-radius: 8px; }
.am-root a:not([class]) { color: inherit; }
.am-tabular { font-variant-numeric: tabular-nums; letter-spacing: 0.02em; }
.am-visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}

/* NAV */
.am-nav {
  position: sticky; top: 0; z-index: 50;
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; padding: calc(14px + env(safe-area-inset-top, 0px)) var(--am-gutter) 14px;
  background: rgba(255,255,255,0.94);
  backdrop-filter: saturate(1.6) blur(14px);
  border-bottom: 1px solid var(--cl-border-subtle);
}
.am-wordmark {
  display: inline-flex; align-items: center; gap: 9px;
  font-size: 17px; font-weight: 800; letter-spacing: -0.03em; text-decoration: none;
}
.am-wordmark img { display: block; }
.am-brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.am-nav-links { display: flex; align-items: center; gap: 22px; }
.am-navlink {
  font-size: 15px; font-weight: 500; color: var(--cl-text-secondary);
  text-decoration: none; transition: color .18s cubic-bezier(.16,1,.3,1);
}
.am-navlink:hover { color: var(--cl-text-primary); }
.am-navlink-strong { font-weight: 600; color: var(--cl-text-primary); }
@media (max-width: 860px) {
  .am-nav-links .am-navlink:not(.am-navlink-strong):not(.am-navlink-keep):not(.am-navlink-pricing) { display: none; }
}
@media (max-width: 480px) {
  .am-nav { gap: 8px; }
  .am-nav-links { gap: 12px; }
  .am-nav-links .am-navlink { white-space: nowrap; }
  /* No room for it beside Academy; the hero's trial button is on the first screen. */
  .am-nav-links .am-nav-cta { display: none; }
}
/* Very narrow phones have no room for a third link beside the logo. */
@media (max-width: 359px) { .am-nav-links .am-navlink-pricing { display: none; } }

/* BUTTONS */
.am-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 44px; padding: 0 22px; border-radius: 999px;
  background: var(--cl-accent); color: var(--cl-text-on-fill);
  font-size: 15px; font-weight: 600; text-decoration: none; border: none; cursor: pointer;
  transition: transform .2s cubic-bezier(.16,1,.3,1), box-shadow .2s cubic-bezier(.16,1,.3,1);
  box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 8px 22px rgba(0,122,255,.18);
}
.am-btn:hover { transform: translateY(-1px); box-shadow: 0 2px 4px rgba(0,0,0,.07), 0 14px 30px rgba(0,122,255,.24); }
.am-btn-sm { min-height: 38px; padding: 0 16px; font-size: 15px; }
.am-btn-lg { min-height: 52px; padding: 0 28px; font-size: 17px; }
.am-btn-block { display: flex; width: 100%; }
.am-btn-quiet {
  background: var(--cl-bg-panel); color: var(--cl-text-primary);
  border: 1px solid var(--cl-border); box-shadow: none;
}
.am-btn-quiet:hover { box-shadow: 0 6px 18px rgba(0,0,0,.06); }
.am-ghost {
  display: inline-flex; align-items: center; min-height: 44px;
  font-size: 15px; font-weight: 600; color: var(--cl-accent); text-decoration: none;
}
.am-ghost:hover { text-decoration: underline; text-underline-offset: 4px; }

/* TYPE */
.am-display {
  margin: 0 0 22px;
  font-size: clamp(46px, 10.5vw, 116px);
  line-height: 0.98;
  letter-spacing: -0.038em;
  font-weight: 800;
  text-wrap: balance;
}
.am-display-sm { font-size: clamp(34px, 6.4vw, 68px); }
/* The hero headline stops short of the full display size so it sets in two
   lines on a desktop and the product shot below it breaks the fold. */
.am-display-hero { font-size: clamp(42px, 6.8vw, 88px); max-width: 17ch; line-height: 0.98; letter-spacing: -0.038em; text-wrap: balance; }
.am-h2 {
  margin: 0 0 14px;
  font-size: clamp(32px, 4.8vw, 60px);
  line-height: 1.04; letter-spacing: -0.033em; font-weight: 750;
  text-wrap: balance; max-width: 18ch;
}
.am-h3 {
  margin: 0 0 12px;
  font-size: clamp(22px, 2.8vw, 34px);
  line-height: 1.1; letter-spacing: -0.03em; font-weight: 700; text-wrap: balance;
}
.am-lede {
  margin: 0 0 30px; max-width: 62ch;
  font-size: clamp(17px, 2vw, 21px); line-height: 1.5; color: var(--cl-text-secondary);
}
.am-p { margin: 0; max-width: 68ch; font-size: 17px; line-height: 1.62; color: var(--cl-text-secondary); }
.am-p-wide { max-width: 72ch; font-size: 17px; }
.am-sub { margin: 0 0 34px; max-width: 60ch; font-size: 17px; line-height: 1.55; color: var(--cl-text-secondary); }
.am-micro { margin: 14px 0 0; font-size: 15px; font-weight: 600; color: var(--cl-text-primary); }
.am-note { margin: 16px 0 0; font-size: 13px; line-height: 1.5; color: var(--cl-text-secondary); }
.am-synthetic {
  margin: 18px 0 0; padding-left: 12px; border-left: 1px solid var(--cl-border);
  font-size: 13px; line-height: 1.5; color: var(--cl-text-secondary); max-width: 52ch;
}
.am-center { text-align: center; margin-left: auto; margin-right: auto; }
.am-center-row { justify-content: center; }

/* HERO — the dark court: the mark's blue swing line crosses it once. */
.am-eyebrow { display: block; margin-bottom: 16px; font-size: 17px; line-height: 1.3; letter-spacing: -0.005em; font-weight: 600; color: var(--am-soft-on-ink); }
.am-hero { position: relative; overflow: hidden; background: var(--am-ink); color: #fff; }
.am-hero-in { position: relative; max-width: var(--am-max); margin: 0 auto; padding: clamp(40px, 4.4vw, 64px) var(--am-gutter) clamp(36px, 5vw, 60px); }
.am-hero .am-lede { color: var(--am-soft-on-ink); }
.am-hero .am-note { color: var(--am-soft-on-ink); }
.am-hero .am-ghost { color: #fff; }
.am-hi { color: var(--am-blue-on-ink); }
.am-swing {
  position: absolute; top: -8%; right: 13%; width: clamp(10px, 1.4vw, 20px); height: 46%;
  background: var(--cl-accent); transform: rotate(-41deg); transform-origin: center;
  clip-path: polygon(0 0, 35% 0, 100% 100%, 0 96%);
  animation: am-swing 1.1s cubic-bezier(.16,1,.3,1) .15s both;
}
@keyframes am-swing { from { clip-path: polygon(0 0, 35% 0, 35% 0, 0 0); } to { clip-path: polygon(0 0, 35% 0, 100% 100%, 0 96%); } }
@media (prefers-reduced-motion: reduce) { .am-swing { animation: none; } }
@media (max-width: 900px) { .am-swing { opacity: .35; right: -4%; height: 46%; } }
.am-cta-row { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
.am-facts {
  display: flex; flex-wrap: wrap; gap: 10px 32px;
  margin: 36px 0 0; padding: 0; list-style: none;
  font-size: 15px; color: var(--am-soft-on-ink);
}
.am-hero-shot {
  position: relative;
  margin: clamp(32px, 3.4vw, 48px) 0 0;
  border: 1px solid var(--am-line-on-ink); border-radius: 16px; overflow: hidden;
  background: #fff;
}
.am-hero-shot img { display: block; width: 100%; height: auto; }

/* SCREENSHOTS — framed like the hero, one step quieter. */
.am-shot {
  margin: 0; border: 1px solid var(--cl-border); border-radius: 12px; overflow: hidden;
  background: #fff;
}
.am-shot img, .am-shot video { display: block; width: 100%; height: auto; }
.am-shot-caption {
  padding: 10px 14px; border-top: 1px solid var(--cl-border-subtle);
  font-size: 13px; line-height: 1.45; color: var(--cl-text-secondary);
}

/* THE SPINE */
.am-season { position: relative; background: var(--am-mist); padding: clamp(64px, 9vw, 120px) 0 clamp(56px, 9vw, 110px); }
.am-season-head { max-width: var(--am-max); margin: 0 auto clamp(40px, 6vw, 76px); padding: 0 var(--am-gutter); }
.am-rail {
  position: absolute; top: 0; bottom: 0; left: var(--am-rail-x); width: 1px;
  background: var(--cl-border); pointer-events: none;
}
.am-rail-band {
  position: absolute; left: -1px; top: 0; width: 3px;
  height: calc(var(--am-progress, 0) * 100%);
  background: var(--cl-accent); border-radius: 999px;
}
.am-entries { list-style: none; margin: 0; padding: 0; max-width: var(--am-max); margin-inline: auto; }
.am-entry {
  position: relative;
  display: grid;
  grid-template-columns: 88px minmax(0, 0.85fr) minmax(0, 1.3fr);
  gap: clamp(20px, 4vw, 56px);
  align-items: start;
  padding: clamp(34px, 5vw, 62px) var(--am-gutter);
}
.am-entry + .am-entry { border-top: 1px solid #e2e4e8; }
.am-entry-figure .am-shot { border-color: transparent; box-shadow: 0 24px 48px -28px rgba(16,17,20,.35); }
.am-entry-date {
  font-size: 13px; font-weight: 700; letter-spacing: 0.11em;
  color: var(--cl-text-secondary); padding-top: 6px; white-space: nowrap;
}
.am-entry-figure { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
/* The Motion Layer clip is portrait: centre it and cap its height rather than
   letting a 9:16 frame run the full column width. */
.am-entry-figure-clip { align-items: center; }
.am-clip {
  display: block; width: 100%; max-width: 300px; height: auto; aspect-ratio: 464 / 832;
  border: 1px solid var(--cl-border); border-radius: 12px; background: #0b0b0c;
}
@media (max-width: 900px) {
  .am-entry { grid-template-columns: 1fr; gap: 18px; padding-left: calc(var(--am-rail-x) + 22px); }
  .am-entry-date { padding-top: 0; }
  .am-entry-figure-clip { align-items: flex-start; }
  .am-clip { max-width: 240px; }
}

/* Anchor targets must clear the sticky nav, or every in-page link lands with
   its heading tucked under the bar. */
.am-root [id] { scroll-margin-top: 76px; }

/* SECTIONS */
.am-section { max-width: var(--am-max); margin: 0 auto; padding: clamp(64px, 9vw, 128px) var(--am-gutter); }
.am-section + .am-section { border-top: 1px solid var(--cl-border-subtle); }

/* TUTORIAL */
.am-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.am-step {
  display: grid; grid-template-columns: 64px minmax(0, 1fr) minmax(0, 1.1fr); gap: 20px clamp(20px, 3vw, 40px); align-items: start;
  padding: 26px 0; border-top: 1px solid var(--cl-border-subtle);
}
@media (max-width: 900px) {
  .am-step { grid-template-columns: 44px minmax(0, 1fr); }
  /* The season above already shows these screens: on a phone the six steps stay a short list. */
  .am-step-shot { display: none; }
  .am-step { padding: 16px 0; }
}
.am-step:first-child { border-top: none; }
.am-step-n { font-family: 'AM Fraunces', Georgia, serif; font-size: 32px; font-weight: 500; line-height: 1; color: var(--cl-accent); }
.am-step-t { margin: 0 0 8px; font-size: 21px; font-weight: 650; letter-spacing: -0.02em; }

/* ACADEMY */
.am-academy { max-width: none; background: var(--am-mist); }
.am-section.am-academy + .am-section { border-top: none; }
.am-academy > div { max-width: calc(var(--am-max) - 2 * var(--am-gutter)); margin: 0 auto; }
.am-academy a { color: #0062cc; text-decoration: underline; text-underline-offset: 3px; }
.am-academy ul { list-style: none; margin: 28px 0 0; padding: 0; }
.am-academy li { border-top: 1px solid #dcdfe4; }
.am-academy li a { display: block; padding: 16px 0; font-weight: 600; color: var(--am-ink); text-decoration: none; }
.am-academy li a:hover { color: #0062cc; }

/* FOUNDER REVIEWS
   Ruled cells rather than floating cards: the spine's own language, and it
   keeps a long quote and a two-word quote sitting on the same baseline grid. */
.am-reviews { list-style: none; margin: 0 0 40px; padding: 0; columns: 3 290px; column-gap: clamp(24px, 4vw, 52px); }
.am-review {
  break-inside: avoid; display: flex; flex-direction: column; gap: 16px;
  padding: 26px 0; border-top: 1px solid var(--cl-border);
}
.am-quote {
  margin: 0; font-family: 'AM Fraunces', Georgia, serif; font-size: 21px; line-height: 1.45;
  letter-spacing: -0.005em; color: var(--am-ink); text-wrap: pretty;
}
.am-quote::before { content: '“'; }
.am-quote::after { content: '”'; }
.am-review-by { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.am-review-name { font-size: 15px; font-weight: 600; font-style: normal; color: var(--cl-text-primary); }
.am-review-src {
  font-size: 13px; font-weight: 500; letter-spacing: 0.06em;
  text-transform: uppercase; color: var(--cl-text-secondary);
}
.am-review-cta { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.am-review-cta .am-note { margin-top: 12px; }

/* Phone: the reviews are swiped sideways and the season's pictures are smaller, so prices come sooner. */
@media (max-width: 700px) {
  .am-reviews { columns: auto; display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 16px; margin-bottom: 24px; }
  .am-review { flex: 0 0 84%; scroll-snap-align: start; }
  .am-entry { padding-top: 28px; padding-bottom: 28px; }
  .am-entry-figure:not(.am-entry-figure-clip) { flex-direction: row; overflow-x: auto; scroll-snap-type: x mandatory; }
  .am-entry-figure:not(.am-entry-figure-clip) .am-shot { flex: 0 0 100%; align-self: flex-start; scroll-snap-align: start; }
  .am-entry-figure:not(.am-entry-figure-clip) .am-shot:not(:only-child) { flex-basis: 88%; }
  .am-clip { max-width: 200px; }
}

/* PRICING */
.am-toggle {
  display: inline-flex; gap: 4px; padding: 4px; margin-bottom: 34px;
  background: var(--cl-bg-secondary); border-radius: 999px;
}
.am-toggle-b {
  min-height: 40px; padding: 0 18px; border: none; border-radius: 999px; cursor: pointer;
  background: transparent; color: var(--cl-text-secondary);
  font-family: inherit; font-size: 15px; font-weight: 600;
  transition: background .2s cubic-bezier(.16,1,.3,1), color .2s cubic-bezier(.16,1,.3,1);
}
.am-toggle-b.is-on { background: var(--cl-bg-panel); color: var(--cl-text-primary); box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.am-plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(258px, 1fr)); gap: 18px; }
.am-plan {
  display: flex; flex-direction: column; gap: 6px;
  padding: 34px 28px; border-radius: 16px;
  border: 1px solid var(--cl-border);
}
.am-plan.is-featured { background: var(--am-ink); border-color: var(--am-ink); color: #fff; }
.am-plan.is-featured :is(.am-plan-tag, .am-plan-per, .am-plan-billed, .am-plan-features li) { color: var(--am-soft-on-ink); }
.am-plan.is-featured .am-plan-features svg { color: var(--am-blue-on-ink); }
.am-plan.is-featured .am-plan-bonus { background: rgba(255,255,255,.1); color: #fff; }
.am-plan-name { margin: 0; font-size: 21px; font-weight: 700; letter-spacing: -0.02em; }
.am-plan-tag { margin: 0 0 12px; font-size: 15px; color: var(--cl-text-secondary); }
.am-plan-price { margin: 0; font-size: 42px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
.am-plan-per { font-size: 15px; font-weight: 600; color: var(--cl-text-secondary); letter-spacing: 0; }
.am-plan-billed { margin: 8px 0 18px; font-size: 13px; color: var(--cl-text-secondary); }
.am-plan-bonus { margin: 0 0 16px; padding: 10px 12px; border-radius: 10px; background: var(--cl-accent-soft); font-size: 13px; font-weight: 600; line-height: 1.45; color: var(--cl-text-primary); }
.am-plan-features { list-style: none; margin: 0 0 24px; padding: 0; display: grid; gap: 10px; flex: 1; }
.am-plan-features li { display: grid; grid-template-columns: 18px 1fr; gap: 9px; font-size: 15px; line-height: 1.45; color: var(--cl-text-secondary); }
.am-plan-features svg { color: var(--cl-accent); margin-top: 3px; }


/* FAQ */
.am-faqs { display: grid; gap: 0; max-width: 820px; }
.am-faq { border-top: 1px solid var(--cl-border-subtle); }
.am-faq:last-child { border-bottom: 1px solid var(--cl-border-subtle); }
.am-faq-q {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  width: 100%; min-height: 62px; padding: 16px 0; background: none; border: none; cursor: pointer;
  font-family: inherit; font-size: 17px; font-weight: 600; letter-spacing: -0.015em;
  color: var(--cl-text-primary); text-align: left;
}
.am-chev { color: var(--cl-text-secondary); flex: none; transition: transform .24s cubic-bezier(.16,1,.3,1); }
.am-chev.is-open { transform: rotate(180deg); color: var(--cl-accent); }
.am-faq-a { margin: 0 0 22px; max-width: 68ch; font-size: 15px; line-height: 1.62; color: var(--cl-text-secondary); }

/* CLOSE + FOOTER */
/* Review Collector: the widget's 52px is reserved by the component itself. */
.am-app-review { max-width: 46ch; margin: 0 auto; }
.am-app-review .trustpilot-widget { margin-top: 10px; }
.am-app-review .trustpilot-widget > a { color: var(--cl-accent); font-weight: 600; }

.am-close { max-width: var(--am-max); margin: 0 auto; text-align: center; padding: clamp(24px, 4vw, 48px) var(--am-gutter) clamp(56px, 8vw, 96px); }
.am-close-panel { background: var(--am-ink); color: #fff; border-radius: 16px; padding: clamp(56px, 9vw, 112px) 24px; margin-bottom: 36px; }
.am-close-panel img { display: block; margin: 0 auto 18px; }
.am-slogan { margin: 0 0 30px; font-family: 'AM Fraunces', Georgia, serif; font-size: 21px; color: var(--am-blue-on-ink); }
.am-close-panel .am-h2, .am-close-panel .am-display { margin-left: auto; margin-right: auto; }
.am-close-panel .am-lede { color: var(--am-soft-on-ink); }
.am-footer {
  display: flex; flex-wrap: wrap; align-items: center; gap: 18px 28px;
  padding: 48px max(var(--am-gutter), calc((100% - var(--am-max)) / 2 + var(--am-gutter))) 56px;
  background: var(--am-ink); color: #fff;
}
.am-footer .am-wordmark { color: #fff; }
.am-footer-links { display: flex; flex-wrap: wrap; gap: 8px 22px; flex: 1; }
.am-footer-links a {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 15px; color: var(--cl-text-secondary); text-decoration: none;
}
.am-footer-links a:hover { color: #fff; }
.am-footer-note { width: 100%; margin: 0; font-size: 13px; color: var(--cl-text-secondary); }
.am-footer-yt a { color: inherit; text-decoration: underline; }
.am-footer-yt a:hover { color: #fff; }
.am-footer .am-footer-links a, .am-footer .am-footer-note { color: var(--am-soft-on-ink); }
.am-footer .am-footer-links a:hover { color: #fff; }
`;
