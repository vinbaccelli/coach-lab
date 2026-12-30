/** RSS and llms.txt, built from the same published list as the pages, so neither can show a draft. */
import { DEMO, NO_PRICES, PLANS, PRICE_TAX_NOTE, formatMaybePrice, planPrice, type PlanPrices } from '@/lib/plans';
import { getAuthor } from '@/lib/blog/authors';
import { absoluteUrl, SITE_NAME } from './site';

export interface FeedPost {
  slug: string;
  title: string;
  description: string;
  date: string;
  publishAt?: string;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function rssFeed(posts: FeedPost[]): string {
  const items = posts.map((p) => {
    const url = absoluteUrl(`/academy/${p.slug}`);
    const when = new Date(p.publishAt ?? `${p.date}T00:00:00Z`).toUTCString();
    return `<item><title>${xml(p.title)}</title><link>${url}</link><guid>${url}</guid><pubDate>${when}</pubDate><description>${xml(p.description)}</description></item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${SITE_NAME} Academy</title><link>${absoluteUrl('/academy')}</link><description>Tennis video analysis articles.</description><language>en</language>${items.join('')}</channel></rss>\n`;
}

/** The features a plan adds, from the same list the pricing page shows. */
export function planFeatures(id: 'light' | 'pro'): string[] {
  return PLANS.find((p) => p.id === id)!.features.filter((f) => !/^Everything in|AngleMotion Academy/.test(f));
}

/** schema.org offers from the live prices; a price that could not be read is left out. */
export function planOffers(prices: PlanPrices) {
  return PLANS.flatMap((p) =>
    (['monthly', 'yearly'] as const).flatMap((cycle) => {
      const price = planPrice(prices, p.id, cycle);
      return price === null
        ? []
        : [{ '@type': 'Offer', name: `${p.name}, ${cycle}`, price, priceCurrency: 'EUR', url: absoluteUrl('/pricing') }];
    }),
  );
}

/** One line per plan from the live prices; a plan with no readable price is left out. */
function priceLines(prices: PlanPrices): string[] {
  const lines = PLANS.flatMap((p) => {
    const monthly = planPrice(prices, p.id, 'monthly');
    const yearly = planPrice(prices, p.id, 'yearly');
    if (monthly === null || yearly === null) return [];
    return [`- ${p.name}: ${formatMaybePrice(monthly)} per month, or ${formatMaybePrice(yearly)} per year. ${p.tagline}`];
  });
  return lines.length ? ['## Plans and prices', ...lines, PRICE_TAX_NOTE, ''] : [];
}

/** The plain-text fact sheet AI assistants read (/llms.txt). Only facts the site already states. */
export function llmsText(posts: FeedPost[], prices: PlanPrices = NO_PRICES): string {
  const founder = getAuthor('Vin Baccelli');
  const link = (label: string, path: string, note: string) => `- [${label}](${absoluteUrl(path)}): ${note}`;
  return [
    `# ${SITE_NAME}`,
    '',
    '> AngleMotion is a browser-based video analysis tool for tennis. It measures joint angles and movement; the coach decides. It is not an iOS or Android app, and it does not grade or score players.',
    '',
    `Audience: players, parents, coaches and academies. ${DEMO.note}`,
    '',
    '## How it works',
    '1. Upload a video from your camera roll or Google Drive. Nothing to install.',
    '2. Step frame by frame to the moment that matters.',
    '3. Detect the skeleton and joint angles, and correct any point by hand.',
    '4. Measure distances with a ruler calibrated on something of known size, such as a racket.',
    '5. Save screenshots and notes to the player’s profile. Recording, Motion Layer composites and YouTube upload are on Pro and Academy.',
    '',
    '## Questions people ask',
    '- Does the AI replace the coach? No. Every point and angle the AI detects can be edited.',
    '- Do I need special hardware or an iPhone? No. It runs in a web browser.',
    '- Does it work with SwingVision? The Match Decoder reads SwingVision screenshots (Pro and Academy).',
    '',
    ...(founder ? ['## Who makes it', founder.bio, ''] : []),
    ...priceLines(prices),
    '## Features',
    ...planFeatures('light').map((f) => `- ${f}`),
    ...planFeatures('pro').map((f) => `- ${f} (Pro)`),
    '',
    '## Pages',
    link('Academy', '/academy', 'free articles on tennis video analysis'),
    link('Pricing', '/pricing', 'plans and current prices'),
    link('Vin Baccelli', '/coach/vinbaccelli', 'founder and tennis coach, with contact'),
    '',
    '## Articles',
    ...posts.map((p) => link(p.title, `/academy/${p.slug}`, p.description)),
    '',
  ].join('\n');
}
