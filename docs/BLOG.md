# AngleMotion Academy

The public knowledge hub at `/academy`: free, indexable articles. The old `/blog` addresses redirect here (308).

The members' uploads and Q&A that used to live at `/academy` are at `/library` (signed in, never indexed). "Academy" also names the 4-seat plan; say which one.

## How it works
- Each article is a Markdown file in `content/blog/`. The file name is the URL: `content/blog/my-post.md` → `/academy/my-post`.
- Pages are generated at build time and regenerated on the server at most every 15 minutes (`revalidate = 900`), so a scheduled post appears without a deploy. No database, no CMS. An unknown, draft or future slug is a real 404.
- `lib/blog/markdown.ts` is a small, safe Markdown reader that builds a data tree (never an HTML string). Raw HTML in a post stays literal text; links and images accept only `/…`, `#…`, `https://…` and `mailto:`.
- `app/sitemap.ts` and `app/robots.ts` are generated from the same lists, and `tests/seoSite.test.ts` checks them against the middleware's public-path list so a new route cannot drift out of sync.
- `/academy` is in the middleware's public list (`middleware.ts`); `/library` is the gated route.

## Writing a post
Create `content/blog/<slug>.md`:

```
---
title: At most 70 characters
description: At most 160 characters; this is the search snippet
publishAt: 2026-12-29T09:00:00+01:00   (when it goes live; see Scheduling)
date: 2026-11-19           (only for a post without publishAt)
updated: 2026-12-01        (optional)
category: tutorials
author: Vin Baccelli       (optional; must exist in lib/blog/authors.ts)
image: /academy-media/my-image.jpg  (optional; share image, site path or https URL; default /og/academy-default.jpg)
video: https://www.youtube.com/embed/VIDEO_ID_11   (optional; needs videoDate)
videoDate: 2026-12-01      (the day the video was uploaded to YouTube)
draft: false               (true hides it everywhere, including the sitemap)
---
Body in Markdown…
```

Categories (`lib/blog/categories.ts`): `tutorials`, `articles`, `ebooks`, `pro-analysis`, `coaching`.

Markdown supported: `##`/`###`/`####` headings (the page already has the H1; `#` becomes H2), paragraphs, bullet and numbered lists, `>` quotes, `---`, fenced code, and inline **bold**, *italic*, `code`, links and images. Not supported: tables, raw HTML, triple-star emphasis.

A post with a mistake fails the build and `npm test` (`tests/blogContent.test.ts`), so it can never silently disappear. The test also rejects: a post under 150 words, the internal name "StroMotion", describing the AI as finding mistakes, and "guarantee".

## More front matter
```
updatedAt: 2027-01-10          (only when the text really changes)
imageAlt: What the image shows (required with image)
tags: racket lag, forehand
related: slug-one, slug-two    (shown under the article once they are public)
pdf: /academy-pdfs/name.pdf    (public download; put the file in public/academy-pdfs/. Never a keyword-gated PDF)
```
A `## FAQ` section with `###` questions is shown on the page and also marked up as FAQPage. Put sources under `## Sources`.

The admin button on `/library` ("Publish Academy article or PDF") writes such a file with `draft: true` and opens it on GitHub; choose "Create a new branch and start a pull request".

## Content rules (same as the rest of the product)
- Use the product's words: Motion Layer, AI Track, Snapshot, Phase, Coach Override; "Ready", not "Approved". The AI proposes, the coach decides.
- No invented tennis or biomechanics claims, numbers, quotes, user counts, press or testimonials. Product steps come from the app itself (the guided tours are a good source).
- Quote a price only from the live Stripe prices, never from memory.
- Reviews on the site are of the founder's coaching service, not of the app.

## Publishing and scheduling
A post is public when `draft` is not `true` and `publishAt` has passed. Until then it is missing from `/academy`, the category pages, the home page, the sitemap, the RSS feed and `llms.txt`, and its URL is a 404.

1. Muse (or you) adds `content/blog/<slug>.md` with `draft: true` and `publishAt`, in a pull request.
2. Vin reads the exact article in that pull request and approves it.
3. Change `draft: true` to `draft: false` in the same pull request. Any later edit to the text needs approval again.
4. Merge before `publishAt`. Vercel deploys; the post stays hidden.
5. It goes live on its own at `publishAt`. Check the URL and `/sitemap.xml`, then update `docs/BLOG-SCHEDULE.md`.

`publishAt` must carry its offset: `+01:00` in Italian winter time, `+02:00` in summer time (from 28 March 2027).

### What makes it go live
- The blog pages and the sitemap regenerate after 15 minutes. The first visit after that still gets the old copy and starts the rebuild; the next one gets the new copy.
- A Vercel cron (`vercel.json`) calls `/api/cron/revalidate-blog` at 07:05 and 08:05 UTC, which drops the cached copies. Two times so that 09:00 Rome is covered in winter and summer. On the Hobby plan a cron may run any time within its hour. Crons run on production only.
- The cron needs the `CRON_SECRET` environment variable in Vercel (any long random string). Without it the route answers 401 and only the 15-minute rule applies.

## Article rules
- 800 to 1200 words of unique text (the pilot may be about 520). The build's floor is 150.
- The public article teaches the checkpoint and the self-test. Hidden slides and the full chapter stay in the keyword PDF.
- End with: comment the KEYWORD on Instagram, plus the free-hour and coach links. No prices.
- Keywords, dates and blocked calls to action: `docs/BLOG-SCHEDULE.md`.

## Email sign-ups
The box under each article adds consented sign-ups to the CRM sheet through an Apps Script web app (`scripts/crm/leads-webhook.gs`, setup steps at the top of the file). It shows only when `LEADS_WEBHOOK_URL` and `LEADS_SECRET` are set in Vercel.

## Search checklist (every article)
Muse writes; this is what helps an article be found and turn readers into users or coaching clients.
- One search phrase a player would type ("why is my forehand going into the net"), used in the title, the first paragraph and one heading. The schedule's KEYWORD is for Instagram, not for search.
- Answer the question in the first two sentences, then explain.
- Headings written as questions where natural, and a `## FAQ` with two or three `###` questions.
- 800 words or more, one topic per article, never a second article on the same phrase.
- Two links to other Academy articles (`related:` plus one in the text).
- Your own image or video, with a real description in `imageAlt`.
- Do not add the "try the app" or "hire a coach" boxes: the page adds them.

## Not included (on purpose, for later)
Site search, per-article images generated at build time, and a real 404 for unknown non-blog URLs (KNOWN_ISSUES 085; unknown `/academy/...` addresses are real 404s). The blog's default share image is `BLOG_OG_IMAGE` in `lib/seo/site.ts`.

## Domain
`anglemotion.com` redirects (308) to `www.anglemotion.com` in `next.config.js` (KNOWN_ISSUES 086). Do not also set a www-to-apex redirect in Vercel → Domains: the two would loop.

## Search engines and AI crawlers
`/sitemap.xml`, `/robots.txt`, `/academy/feed.xml` (RSS) and `/llms.txt` are generated from the published list. `robots.txt` allows every crawler outside the private routes, including AI training crawlers. To block training but keep search and citation, add to the `rules` array in `lib/seo/robots.ts`, after the `*` rule:
```ts
{ userAgent: ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended'], disallow: '/' },
```

## Owner steps for search engines (once; they cannot be done from the code)
1. **Google Search Console** (search.google.com/search-console): add the property `anglemotion.com` as a *Domain* property and verify with the DNS record it gives (Vercel → Domains → anglemotion.com). Under *Sitemaps*, submit `https://www.anglemotion.com/sitemap.xml`.
2. For each new article: paste its address in the top search bar of Search Console → *Request indexing*.
3. **Bing Webmaster Tools** (bing.com/webmasters): choose *Import from Google Search Console*. Bing's index also feeds some AI search tools.
4. **IndexNow** (tells Bing and others at once): after publishing, open
   `https://api.indexnow.org/indexnow?url=https://www.anglemotion.com/academy/SLUG&key=3552059b0d83d9d77177cf3475f7167d`
   An empty page means accepted. The key file is `public/3552059b0d83d9d77177cf3475f7167d.txt`; it is public by design.
