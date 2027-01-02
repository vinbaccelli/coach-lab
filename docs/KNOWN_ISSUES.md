# Known issues

Defects found while working on something else. Recorded whether or not they were
fixed, and whether or not they are pre-existing — undocumented ≠ doesn't exist.

Format: symptom → verified root cause → fault assessment → proposed fix → severity.

Entry numbers are stable IDs (code and commits cite them), so they are never
reused or shifted. 019 and 020 were numbered 013 and 014 until 2026-10-01, when
two merges had each added their own 013/014; their "Found" dates are older
than their numbers.

---

## 001 — `--cl-accent` fails WCAG AA when used as text

**Found:** 2026-09-05, during the coach-profile refinement.

**Symptom.** System Blue text on a white or near-white surface does not reach the
4.5:1 contrast floor for normal-size text.

**Verified root cause.** Measured in a real browser against composited
backgrounds: `#007AFF` on `#FFFFFF` is **3.96–4.02:1**; on the soft accent wash
(`rgba(0,122,255,0.12)` over white) it is **3.69:1**. The 4.5:1 floor applies to
everything under 18.66px/700 or 24px. Large text (≥24px) is fine at the 3:1
floor.

**Fault assessment.** System-wide, not local to any one surface. DESIGN.md
already documents this exact failure mode and its remedy for the other semantic
hues — "The Text-Weight Variant Rule" gives `--cl-destructive-text`,
`--cl-warning-text` and `--cl-success-text` darker siblings precisely because the
fill colours fail as text. The accent simply never got the same treatment, so
every `color: var(--cl-accent)` on small text in the codebase inherits the
defect. It is a gap in the token set, not a misuse by any component.

**Proposed fix.** Add an `--cl-accent-text` sibling (a blue that clears 4.5:1 on
white — roughly `#0058CC` or darker) and use it wherever the accent carries TEXT,
keeping `--cl-accent` for fills, borders, icons and selected states. This touches
`styles/tokens.css` and DESIGN.md, so it needs a deliberate design-system pass
rather than a drive-by edit.

**Not fixed here.** Tokens were explicitly out of scope. Three links on
`components/coach/CoachPublicProfile.tsx` still carry the accent as text ("See
how it works", "Read on Trustpilot", "Read on Google"), and `app/pricing/page.tsx`
has three more instances of the *fill* half of the same problem — white text on a
System Blue fill is also 4.02:1 (the active billing toggle, its "2 months free"
label, and the "Choose Pro" button). Those three are DESIGN.md's own documented
`button-primary` (System Blue fill, Panel white text), so they are the system's
specification rather than local drift, and they clear the moment the token does.
The remaining accent uses on that page were changed to ink, left
consistent with the rest of the app rather than fragmented with a one-off colour.
The brand wordmark's blue "Motion" also measures 3.96:1, but a logotype is
exempt under WCAG 1.4.3.

**Severity:** medium — accessibility conformance, affects many surfaces.

---

## 002 — `--cl-text-muted` fails WCAG AA at body and label sizes

**Found:** 2026-09-05, same pass.

**Symptom.** The tertiary text token is unreadable at the contrast floor.

**Verified root cause.** `#8E8E93` measures **2.99:1** on the page ground
(`#F5F5F7`) and **3.26:1** on a white card. Both are well under 4.5:1, and the
token is used at 11–13px where the large-text exemption does not apply.

**Fault assessment.** The value is Apple's systemGray, which Apple itself uses
for non-essential text on larger surfaces. As DESIGN.md's "Tertiary Label" it is
applied to timestamps, counts and captions — supporting text that still has to be
readable.

**Proposed fix.** Either darken the token (`#6E6E73`, the existing secondary
value, passes) or restrict it to genuinely decorative, non-informational use and
document that boundary in DESIGN.md.

**Partially fixed.** `components/coach/CoachPublicProfile.tsx` no longer uses it —
all eleven references moved to `--cl-text-secondary`. Other surfaces still do.

**Severity:** medium — accessibility conformance.

---

## 003 — The production `vinbaccelli` profile row holds a pasted HTML document

**Found:** 2026-09-05, querying production Supabase to settle a precedence question.

**Symptom.** Before this change, `/coach/vinbaccelli` rendered a wall of CSS and
HTML source as the coach's bio, with no services and no links.

**Verified root cause.** The `coach_profiles` row for slug `vinbaccelli`
(`0bb0d24b-4662-4d0a-93a4-1277713b2479`) carries `tagline: "Tennis coach"` and a
`bio` containing a complete standalone `<!DOCTYPE html>` document — an entire
website mockup pasted into a textarea. `lib/coach/richText.tsx` renders it as
escaped text, which is safe (structurally XSS-immune, by design) but reads as
source code.

**Fault assessment.** Not data entry alone — **the editor invited it.** The field
was labelled **"Bio (HTML supported)"**, which was simply false:
`lib/coach/richText.tsx` renders a small markdown subset and deliberately never
renders HTML. A coach told the field accepts HTML will paste HTML. The renderer
behaved correctly throughout; the label was the defect, and there was no
validation on bio length or shape in `app/api/coach-profile/route.ts`.

**Fixed.** The mislabelled textarea is gone. `CoachProfileEditor.tsx` now edits
the bio as a list of short lines (add / edit / remove / reorder), capped at 12
lines of 160 characters, saved through the existing mechanism. When a stored bio
does not parse as bio lines, the editor shows an inline warning naming the
character count and stating that saving will replace it — so the old value is
never discarded silently.

**Still outstanding.** The bad row is still in the database. It is no longer
rendered (curated content takes precedence, and `parseBioLines` rejects it
anyway), and it will be overwritten the first time Vin saves his profile.

**Severity:** low now (not rendered, and the cause is removed); was high.

---

## 004 — `coach_services` and `coach_links` did not exist in production — RESOLVED

**Found:** 2026-09-05. **Resolved:** 2026-09-09, verified live.

**Was.** PostgREST returned `PGRST205 — Could not find the table
'public.coach_services' in the schema cache` for both tables, so every
database-driven profile rendered with no services and no links, silently.

**Now.** Both tables exist, RLS is enabled on both, and each carries a public
SELECT plus an owner-scoped `FOR ALL` policy with the ownership expression
`profile_id IN (SELECT id FROM coach_profiles WHERE user_id = auth.uid())` on
both USING and WITH CHECK. Verified against the live database on 2026-09-09:

```
information_schema.tables → coach_links, coach_services
pg_class.relrowsecurity   → true, true
pg_policies               → "Public can view services" (SELECT),
                            "Coaches manage own services" (ALL)
                            "Public can view links"    (SELECT),
                            "Coaches manage own links" (ALL)
```

The applied migration used different policy NAMES than the draft in
`lib/supabase/schema.sql` ("Public can view services" vs "Services are public")
and a single `FOR ALL` policy instead of split INSERT/UPDATE/DELETE. Both are
functionally equivalent and correctly scoped — no action needed.

**Also fixed along the way (2026-09-06).** The `PUT` handler no longer swallows
the delete errors, and validates name, slug, tagline, bio and avatar URL lengths
up front.

**Superseded by 009.** The tables exist, but `coach_services` was created with
different COLUMN names than the code reads and writes. See below.

**Severity:** resolved as written; the remaining problem is tracked as 009.

---

## 005 — The static `PROFILES` map shipped fabricated Stripe URLs — RESOLVED

**Found and fixed:** 2026-09-05.

**Symptom.** `components/coach/CoachPublicProfile.tsx` contained a hard-coded
`vinbaccelli` entry whose three services pointed at
`https://buy.stripe.com/video-analysis`, `/online-coaching` and `/match-report` —
placeholder URLs that are not real Stripe payment links — alongside invented
prices ($79 / $249 / $39) and an invented tagline.

**Verified root cause.** Launch-example scaffolding that was never removed.

**Fault assessment.** Dead in practice (the database row took precedence), but it
was one deleted row away from sending a real buyer to a broken checkout.

**Fixed.** The map is now empty; Vin's real content lives in
`lib/coach/curated/vinbaccelli.ts` with the real Stripe links.

**Severity:** was medium, now resolved.

---

## 006 — Coach profile photo upload fails silently — RESOLVED

**Found and fixed (client side):** 2026-09-06, reported by Vin: "can't upload my
profile picture".

**Symptom.** Choosing a photo in the profile editor appears to do nothing. The
button flickers to "Uploading…" and back to "Upload photo"; no photo appears and
no error is shown anywhere in the UI.

**Verified root cause — two independent faults, both required to reproduce.**

*1. No storage policy for the bucket (server side).* `storage.objects` has RLS
enabled and, verified against production, carries exactly four policies — two
for `frame-metrics-captures` and two for `analysis-screenshots`. **None mentions
`coach-avatars`.** With RLS on and no matching policy, every insert is denied.
Reproduced directly against the production endpoint:

```
POST /storage/v1/object/coach-avatars/... →
{"statusCode":"403","error":"Unauthorized",
 "message":"new row violates row-level security policy"}
```

The bucket itself is fine — it exists and is public. Only the write policy is
missing, so this failed for every coach, every time, since the feature shipped.

*2. Both upload paths were unsatisfiable anyway (client side).* The uploader
wrote to `avatars/<timestamp>.<ext>`, then on failure retried against the
`analysis-screenshots` bucket at `coach-avatars/avatars/<timestamp>.<ext>`. Every
storage policy in this project requires the object's **first path segment to be
the uploader's user id** (`(storage.foldername(name))[1] = auth.uid()::text`).
Neither path starts with a user id, so even once a `coach-avatars` policy exists
the original code would still have been rejected — and the fallback could never
have succeeded under any policy.

*Why it was silent.* The only report of failure was
`console.error('Avatar upload failed:', upErr2)` followed by a bare `return`. No
state, no message, nothing rendered. A user watching the screen sees a no-op.

**Not a curated-profile regression.** Checked explicitly, since curated content
takes precedence for `vinbaccelli`. The avatar exception is intact and working:
`app/coach/[slug]/page.tsx` maps `avatar_url` → `avatarUrl`, and
`CoachPublicProfile` passes `dbProfile?.avatarUrl ?? curated.avatarUrl`, so a
database photo still wins for a curated coach. Curated precedence never touched
the upload path and is not implicated — the upload has been broken since before
that system existed.

**Fixed (client).** Uploads now go to `<user-id>/<timestamp>.jpg`, matching the
project's storage convention. The unsatisfiable fallback is deleted. Every
failure now renders an inline error naming the cause, and an RLS rejection says
so explicitly and points here.

A mandatory crop step (`components/coach/AvatarCropModal.tsx`, built on
`react-easy-crop`) now sits in front of every avatar upload for every coach, so
a raw file never reaches storage: whatever is chosen leaves as a 512×512 JPEG.
That also removes file size as a variable — the upload is well under 200 kB
regardless of the source photo. Non-images and files over 15 MB are refused at
the picker with a plain-language message rather than failing later.

**RESOLVED 2026-09-09 — storage policies are applied.** Verified live against
`pg_policies` for `storage.objects`, filtered to the bucket. All four exist and
match the specification exactly:

```
INSERT  "Coaches upload own avatar"   {authenticated}
        WITH CHECK bucket_id='coach-avatars' AND foldername(name)[1]=auth.uid()
UPDATE  "Coaches replace own avatar"  {authenticated}   (USING + WITH CHECK)
DELETE  "Coaches delete own avatar"   {authenticated}
SELECT  "Public can read avatars"     {public}  USING bucket_id='coach-avatars'
```

Both halves of this issue are now closed: the client writes to
`<user-id>/<timestamp>.jpg` (matching the policy's folder rule) and the policies
exist to permit it. Vin should confirm one real upload end-to-end through
`/profile`, which is the only part that cannot be verified from here.

**Severity:** resolved.

---

## 007 — Light advertises $10 but Stripe charges $5 — SUPERSEDED (launch pricing)

**Update 2026-10-03.** The USD prices are retired with EUR launch pricing
(`claude/pricing-launch`). Nothing can drift silently any more: the checkout
route now retrieves the configured Stripe price and refuses to start (503)
unless its currency, amount and interval equal what `lib/plans.ts` displays,
and there is no fallback price ID. Closes once the EUR env vars are live.


**Found:** 2026-09-08, building the founding-pricing page. **BLOCKS DEPLOY.**

**Symptom (if shipped as-is).** `/pricing` advertises Light at $10/month and
$100/year. Checkout would charge $5/month or $50/year.

**Verified root cause.** The advertised price moved to founding pricing in
`lib/plans.ts`; the Stripe prices behind it did not. Read live from the Stripe
API on 2026-09-08 using the configured env vars:

```
STRIPE_PRICE_LIGHT_MONTHLY    → $5.00/month    active=true  livemode=true
STRIPE_PRICE_LIGHT_YEARLY     → $50.00/year    active=true  livemode=true
STRIPE_PRICE_MONTHLY   (Pro)  → $20.00/month   ✓ matches
STRIPE_PRICE_YEARLY    (Pro)  → $200.00/year   ✓ matches
STRIPE_PRICE_ACADEMY_MONTHLY  → $40.00/month   ✓ matches
STRIPE_PRICE_ACADEMY_YEARLY   → $400.00/year   ✓ matches
```

`priceIdFor()` resolves the tier to whatever ID the env var holds and never
compares it to the advertised number, so the mismatch is silent — the checkout
route's only guard is "is a price ID configured at all".

**Fault assessment.** Configuration, not code. Four of six prices are already
correct; only Light moved. There is no automated guard against advertised-price
drift, which is why this could only be caught by querying Stripe.

**Fix — Vin's action, not applicable from code.** Create two new LIVE recurring
prices in Stripe ($10/month and $100/year, USD), then repoint
`STRIPE_PRICE_LIGHT_MONTHLY` and `STRIPE_PRICE_LIGHT_YEARLY` at the new IDs.
Leave the old $5/$50 prices active so existing Light subscribers keep their
grandfathered rate — which is exactly what the founding-pricing promise says.

**Severity:** high until the env vars are repointed — advertised price would not
match the amount charged.

---

## 008 — Light's feature list promised the Academy while middleware blocked it — RESOLVED

**Found:** 2026-09-08, same pass.

**Symptom.** The Light tier now lists `AngleMotion Academy` as an included
feature. A Light subscriber who clicks through to `/academy` is redirected to
`/pricing?required=1`.

**Verified root cause.** `middleware.ts:86`:

```js
// Only 'light' is blocked from the academy; unknown/missing tier is
// treated as allowed (fail open) so a missing column never locks anyone out.
const academyOk = sub?.tier !== 'light';
```

The gate predates the founding-pricing feature list, where the Academy moved
from Pro-only down to Light.

**Fault assessment.** An entitlement decision, not a bug in the gate's
implementation — the gate does exactly what it says. Which of the two is wrong
is a pricing decision only Vin can make.

**RESOLVED 2026-09-09 — entitlement widened, option (a), on Vin's decision.**
The `academyOk` term is gone from `middleware.ts`; `/academy` now requires only
an active subscription, the same condition as `/analysis`.

Verified before changing that this was the ONLY Light exclusion: all four
`/api/academy/*` routes carry no tier logic at all, `app/academy/page.tsx` does
no gating, and `lib/stripe.ts:34` is the price→tier reverse map rather than a
gate. `middleware.ts:86` was the single carve-out.

Also caught in the same pass: `components/LandingPage.tsx` still read "Included
with the Pro plan." under the Academy section, which the change made false. Now
"Included with every plan."

**Related, still true:** the Academy contains **zero** resources in production
(`academy_resources` = 0 rows, verified 2026-09-08), so no tier receives content
today. That is a content gap, not an entitlement bug, and it constrains how the
Academy should be marketed.

**Severity:** resolved.

---

## 009 — `coach_services` column names do not match the code

**Found:** 2026-09-09, re-verifying 004 against the live database.

**Symptom.** Saving a profile that has any services returns an error, and any
service row that did exist would render with a blank title and a `#` link.
`coach_links` is unaffected — its columns match the code exactly.

**Verified root cause.** The applied migration created `coach_services` with a
different column vocabulary than the application reads and writes. Live
`information_schema.columns` vs. the code:

| live column     | code expects | used at |
|-----------------|--------------|---------|
| `name`          | `title`      | route.ts:158, page.tsx:68, editor |
| `price_label`   | `price`      | route.ts:161 |
| `stripe_url`    | `cta_url`    | route.ts:162 |
| *(absent)*      | `cta_label`  | route.ts:160 |

Reproduced through PostgREST with the anon key:

```
GET /rest/v1/coach_services?select=title,price,cta_label,cta_url
→ {"code":"42703","message":"column coach_services.title does not exist"}

GET /rest/v1/coach_services?select=name,price_label,stripe_url
→ []   (succeeds)
```

**Fault assessment.** Schema drift, not a code bug. `lib/supabase/schema.sql`
defines `title` / `price` / `cta_label` / `cta_url`, and all three consumers
(`app/api/coach-profile/route.ts`, `app/coach/[slug]/page.tsx`,
`components/coach/CoachProfileEditor.tsx`) agree with it — so the file and the
application are consistent with each other and only production differs.

`cta_url` is also the more accurate name: that column holds WhatsApp and
coachlife.com destinations as well as Stripe links, so `stripe_url` would be
wrong even if the code were changed to match it.

**Proposed fix — align production to the schema file. Both tables are EMPTY
(0 rows, verified), so the rename is data-safe:**

```sql
alter table coach_services rename column name        to title;
alter table coach_services rename column price_label to price;
alter table coach_services rename column stripe_url  to cta_url;
alter table coach_services add column if not exists cta_label text default 'Book Now';
```

**Not applied.** Schema changes to production are Vin's to run, consistent with
every other migration this session.

**Severity:** high — the coach services feature cannot work until the names
agree, and the failure is a 500 on save.

---

## 010 — Annotation coordinates live in canvas pixels, not video space

**Found:** 2026-09-26, while root-causing the compact↔expanded toolbar desync.

**Symptom.** Every drawing and manual measurement slides relative to the video
frame whenever the analysis panel changes size — expanding or collapsing the
toolbar, resizing the window, rotating a phone, adding the B panel, switching
reels ↔ 16:9. The marks stay where they are on the canvas while the video
re-fits underneath them.

**Verified root cause.** Strokes and angle measurements store ABSOLUTE
logical-canvas coordinates (`StrokeLine { p1: Pt; p2: Pt }`, `AngleMeas
{ v; p1; p2 }`, components/Canvas.tsx:169-212). The canvas backing store is
resized from the panel size (components/Canvas.tsx:4562) and the video's
letterbox rect is recomputed from that size every frame
(components/Canvas.tsx:4840-4846), so the frame moves and the coordinates do
not. Measured at toolbar 240px → 60px: a line held identical canvas
coordinates (558,328)-(761,401) while the video rect went 1260 → 1440 wide,
drifting the mark from u0 0.4429 to u0 0.3875 — about 5.5% of frame width.

The AI measurement overlays are NOT affected: their adjustments are stored
video-normalized (components/Canvas.tsx:7468-7476), and the data column's
position is normalized 0-1 (components/Canvas.tsx:388). That asymmetry is the
confirmation — what is stored in video space survives a resize, what is stored
in canvas space does not.

**Fault assessment.** Design-level, pre-existing, not a regression. The canvas
coordinate model was never given a video-relative anchor; the webcam PiP is the
only thing that was ever taught to rescale on container resize
(components/Canvas.tsx:2817-2837).

**Partially fixed.** The live symptom is fixed: annotations are now
re-projected old-rect → new-rect in the canvas-size effect
(components/Canvas.tsx:4652+), covering `strokesRef`, `angleMeasRef` and the
undo/redo history.

**Still open — the structural fix.** Store annotation coordinates
video-normalized (0..1 of the video rect) and convert at draw and hit-test
time. That is the only thing that fixes the remaining case: `exportStrokes` /
`importStrokes` (app/analysis/page.tsx:1016, :1043) persist the same canvas
pixels, so a snapshot saved at one panel width still restores misaligned at
another, and markup is not portable between a phone and a desktop. It also
removes the small float drift the re-projection accumulates over many resizes.
Needs a migration for snapshots already saved.

Not attempted here: the ruler (components/ruler/RulerOverlay.tsx) renders its
own SVG and was not audited for the same class of bug.

**Severity:** medium for the live symptom (now fixed); medium-high for the
persisted case, because it silently corrupts saved work rather than merely
looking wrong.

**Export only (2026-10-19, snapshot holds).** Each snapshot now stores
`drawingsBox`, the video box when its drawings were saved (`lib/snapshots.ts`),
and the Metrics export maps its strokes from that box, so a snapshot exported
after a resize lines up (measured: drawn at 1200 px, resized while active,
exported at 860 and 940 px: strokes within 0.5 px of where they were drawn). The
SCREEN is unchanged: re-entering a snapshot after a resize still restores its
strokes misaligned. Snapshots saved before this change have no box and use
today's box.

---

## 011 — A single joint-chain node can never be selected with the Select tool — FIXED (awaiting device test)

**Found:** 2026-09-28, browser-verifying the text-selection fix on `claude/text-tool-fix`.

**Symptom.** With the Select tool, pressing on a node of a joint chain and dragging
moves the WHOLE chain, never that one node. Measured in Chromium on this branch
and on `snapshot-v1` alike: pressing node 1 of a three-node chain and dragging
(+42, +18) moved all three nodes by exactly (+42, +18), and `selectionRef` held
`{kind: 'stroke'}`, never `{kind: 'jointNode'}`.

**Verified root cause.** The Select pointer-down runs a node pass and then a stroke
pass over the same marks. The node pass records `'jointNode'` with
`bestDist = d`, the distance to the node centre. The stroke pass then scores the
same chain with `hitTestStroke`, whose node term is `d - JOINT_NODE_RADIUS`
(`JOINT_NODE_RADIUS = 8`), which is always strictly smaller than `d`. So the
stroke pass always wins and overwrites the node selection, anywhere on or near a
node. The `'jointNode'` branch of the pointer-up finalize, and the node-drag code
behind it, are unreachable.

**Fault assessment.** Pre-existing: identical on `snapshot-v1 @ 1748ae8e`. The
stroke pass took its current back-to-front, strict-`<` form in `c596f706`
(Style mode, 2026-08-10); whether node selection ever worked before that has
not been checked.

**Proposed fix.** Give the node pass priority rather than competing on distance:
if it found a node, skip the stroke pass for that chain (or skip the stroke pass
entirely when a node hit exists). Needs its own browser check that dragging a
chain by its segments still moves the whole chain.

**Severity:** medium — per-node editing of a joint chain is impossible, but the
chain is still movable and redrawable.

**FIXED** (2026-09-30, uncommitted pending Vin's device test). The Select
pointer-down now skips the stroke and angle passes whenever the node pass found a
node: a node is a handle, like a text resize corner, and takes priority instead of
competing on distance. Browser-verified in Chromium on `cfbd0d0` + the fix, with a
three-node chain: pressing node 3 and dragging (+42, +60) moves node 3 only (the
other two stay, gold ring on the moved node); pressing mid-segment and dragging
still moves the whole chain; Undo after the segment drag reverts it. Reproduced
before the fix on unmodified `cfbd0d0` (a node press moved all three nodes). Undo
after a single-node drag needs two presses — see 016, a separate pre-existing
defect this fix makes reachable for nodes.

---

## 012 — A text label left selected keeps the canvas redrawing every frame — FIXED (awaiting device test)

**Found:** 2026-09-28, measuring the text-selection fix on `claude/text-tool-fix`
before and after, per CLAUDE.md §7.

**Symptom.** While a text label is selected and nothing else is happening, the
overlay canvas repaints at the display rate instead of idling. Measured in
Chromium, video paused, production build (`next start`):

| state (at rest, 3 s window) | redraws/s | main-thread ms/s |
|---|---|---|
| nothing selected | 0 | ~20 |
| a text label selected | 60 | ~126 |

About 106 ms of main-thread work per second, for as long as the label stays
selected. Returns to 0 redraws/s as soon as it is deselected (empty-canvas click,
switching tool, undo/redo, Clear all).

**Verified root cause.** The render loop treats any non-null `selectionRef` as an
active interaction (`hasActiveInteraction` includes `!!selectionRef.current`) and
repaints every frame while one exists. That was harmless while a text selection
could only exist mid-drag; the fix that keeps a clicked label selected (so its
resize handles are reachable) makes it a resting state. Joint-node selections had
the same property already, but were unreachable — see 011.

**Fault assessment.** A deliberate trade accepted with the fix, not an accident:
the render-loop gating is a protected behaviour (CLAUDE.md §6) and was not
changed without approval.

**Proposed fix.** Count a selection as an active interaction only while it is
being dragged (`isDraggingRef.current && !!selectionRef.current`), and set
`renderDirtyRef` wherever a selection is created, changed or dropped, so a resting
selection draws once and then idles. Needs approval before touching the render
loop, and a before/after measurement.

**Severity:** low-medium — no functional impact; continuous CPU and battery use
while a label is selected, most noticeable on phones.

**FIXED** (2026-10-01, approved). In the render loop, a selection counts as an
active interaction only while it is being dragged
(`isDraggingRef.current && !!selectionRef.current`), and the Style-mode target
(`contextualTargetRef`, the same static-box pattern) no longer counts at all.
Instead of a dirty flag at each of the 13 `selectionRef` and 4
`contextualTargetRef` write sites, the loop compares both refs' identity with
the last rendered values (the same pattern it already uses for zoom/pan): every
write replaces the object, so any create/change/drop repaints once. Edits that
mutate the selected mark already set `renderDirtyRef` (Style changes, the
pulse toggle, text-edit commit via `pushHistory`, eraser hover).

Measured in Chromium, production build (`next start`), 1400×900, video paused,
mouse parked off the canvas, 3 s windows, two runs each:

| state (at rest) | redraws/s before | after | main-thread ms/s before | after |
|---|---|---|---|---|
| nothing selected | 0 | 0 | 23–28 | 23–24 |
| text label selected | 60 | 0 | 224–237 | 23–26 |
| joint node selected | 60 | 0 | 234–236 | 22–23 |
| Style box selected | 60 | 0 | 213–233 | 22–25 |

Behaviour verified unchanged in the browser: each selection's box / handles /
node ring / Style box appears on select, persists at rest, and disappears on an
empty-canvas click; a dragged label follows the pointer before release; text
resize by corner handle works; the Style-mode eraser cursor follows the pointer;
picking a tool ends Style mode and removes its box; the full Undo/Redo suite
from 016 still passes.

---

## 013 — The foot-line notice blames the device for a model-load failure

**Found:** 2026-09-26, while fixing the false "can't run foot lines smoothly"
banner (lessons-learned 006, symptom 1).

**Symptom.** The banner always reads *"This device can't run foot lines smoothly
live — the live skeleton has switched back to the fast model."*

**Verified root cause.** `revertMediaPipeLive` takes a reason —
`'cpu-delegate' | 'too-slow' | 'init-failed'` (`components/Canvas.tsx`) — and
`handleFootLineLiveUnsupported` stores it in `footLineUnsupported`
(`app/analysis/page.tsx`), but the rendered notice never reads it. Two of the
three reasons are about the device; `'init-failed'` means the MediaPipe
landmarker could not be created at all, which on a capable machine usually means
the model or the WASM fileset did not load — a network or hosting problem, not
hardware.

**Fault assessment.** Pre-existing, cosmetic but misleading: it sends a coach
looking at their hardware when the fix may be a failed asset load. The reason is
already plumbed to the component, so nothing structural is missing — the copy
just ignores it.

**Proposed fix.** Branch the notice body on the stored reason: keep the current
wording for `'cpu-delegate'`/`'too-slow'`, and for `'init-failed'` say the
precision model could not be loaded and to retry or check the connection.

**Not fixed here.** The approved change list covered the false *trigger*, not the
copy; changing user-facing wording is a product decision. Severity: low.

---

## 014 — `@ffmpeg/core` is loaded from a third-party CDN at runtime

**Found:** 2026-09-26, while root-causing the unplayable Generate export
(lessons-learned 006, symptom 3).

> **CORRECTED 2026-09-30.** This entry originally called the CDN fetch "the
> realistic failure" for MP4 conversion. It was not. The conversion was failing on
> every webpack build for an unrelated reason — the bundler rewriting the worker's
> dynamic import (lessons-learned 007) — and that reproduced with the core served
> **same-origin at 200 OK**, so the CDN never entered into it. The reasoning below
> is still valid as a *robustness* concern and the proposed fix still stands; it is
> a latent risk, not a diagnosis of anything observed.

**Symptom.** Every MP4 conversion in the app — Metrics/Generate, tab capture,
screen recording, crop export — fails whenever `cdn.jsdelivr.net` is unreachable.
Reproduced here: `toBlobURL` throws `TypeError: Failed to fetch`, `getFFmpeg()`
rejects, and the conversion returns `ok: false`.

**Verified root cause.** `lib/ffmpegWebmToMp4.ts` pins
`CORE_BASE = https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm` and
fetches `ffmpeg-core.js` + `ffmpeg-core.wasm` from it at call time.
`package.json` depends on `@ffmpeg/ffmpeg` and `@ffmpeg/util` but **not** on
`@ffmpeg/core`, so the WASM binary has no local copy to fall back to. An
ad-blocker, a corporate proxy, an offline session or a jsdelivr outage takes out
every video export.

**Fault assessment.** Pre-existing, and the same class of dependency the project
already eliminated elsewhere: `lib/poseWorker.ts` self-hosts the MoveNet weights
precisely so that *"no third-party CDN a blocker or network policy could kill"*
is in the loop, and `scripts/copy-ort-wasm.mjs` stages the ONNX runtime into
`public/ort/` for the same reason. ffmpeg is the one runtime binary that never
got the treatment. Measured: with the core reachable, the primary libx264 pass
succeeds at 640×360 and 1280×720/≈20 s with and without the retime filter — so
this load step, not the encoder, is the realistic failure.

**Proposed fix.** Add `@ffmpeg/core` as a dependency and stage
`ffmpeg-core.js` / `ffmpeg-core.wasm` into `public/ffmpeg/` from a postinstall
script, exactly as `copy-ort-wasm.mjs` does for ONNX; point `CORE_BASE` at the
local path. ~31 MB of WASM, so it wants a deliberate look at what that does to
the deploy (and `next.config.js` already fights the 250 MB function limit) rather
than a drive-by edit.

**Not fixed here.** Out of the approved change list, and it touches the install
and deploy footprint. The conversion failure is now at least honest and visible
(the file keeps its real `.webm` extension and the UI reports the error), which
is what made this diagnosable. Severity: medium — degrades every export path, but
no longer silently.

---

## 015 — MP4 conversion was broken in EVERY caller, not only Generate

**Found:** 2026-09-30, fixing the Generate export failure (lessons-learned 007).

**Symptom.** `Cannot find module 'blob:http://localhost:3001/…'` from any code
path that converts a recording to MP4.

**Verified root cause.** All converters share one loader, `getFFmpeg()` in
`lib/ffmpegWebmToMp4.ts`, and the failure was inside it — so it took out every
caller equally, not just Metrics/Generate:

- `convertWebmBlobToMp4` → Metrics/Generate export, embed/tab-capture download
  (`app/analysis/page.tsx`)
- `convertWebmToMp4ForScreenRecord` → `components/ScreenRecorder.tsx`,
  `contexts/RecordingContext.tsx`, `lib/cropExport.ts`

**Fault assessment.** Pre-existing and wide. The Generate path was simply where
Vin happened to look, and the earlier session's claim that the H.264 combination
"works elsewhere" was never verified against the running app — the screen-record
path shares the same broken loader and will have been failing the same way. It
degrades visibly there (ScreenRecorder refuses to deliver and shows "Could not
convert recording to MP4"), which is probably why it read as an occasional
annoyance rather than a total outage.

**Fixed here** by the `classWorkerURL` change in `getFFmpeg()`, which is shared,
so all five call sites are fixed at once. Verified only through
`convertWebmBlobToMp4` (the reported path).

**Verified for Generate, in the real app.** `/analysis` is reachable on a local
dev server (middleware fails open with no Supabase env vars — see CLAUDE.md), so
the whole flow was driven in Chromium: upload → two snapshots → Generate → Record
video. With the core reachable it logs
`[ffmpegWebmToMp4] converted with libx264+faststart (379410 bytes)`, the workspace
says "Replay video ready" and the download button reads MP4. With the core
blocked it reports the failure in the workspace and the button reads WEBM.

**Still owed:** the same pass over the screen-record, crop-export and tab-capture
downloads. They share the fixed loader and the same encoder ladder, so the fix
should carry — but "should carry" is not "verified", and this repo has been burned
by exactly that gap. Now that runtime checking is possible, this is a doable task
rather than a standing unknown. Severity: medium — the defect is fixed for every
caller; the confirmation covers one.

---

## 016 — Undo after dragging a text label or a joint node needs two presses — FIXED (awaiting device test)

**Found:** 2026-09-30, browser-verifying the fix for 011.

**Symptom.** Drag a text label (or, since 011 was fixed, a single joint-chain
node) with the Select tool, then click Undo: nothing changes. A second Undo
reverts the drag. Measured in Chromium: after a node drag, Undo ×1 left the node
moved and Undo ×2 restored it; after a text-label drag of 120 px on unmodified
`cfbd0d0`, Undo ×1 left the label where it was dropped and Undo ×2 restored it.

**Verified root cause.** The canvas wires `onPointerLeave={onPointerUp}`
(`components/Canvas.tsx`, the `<canvas>` element's props). The Select finalize in
`onPointerUp` runs whenever `selectionRef.current` is set and always calls
`pushHistory()`. Every other stroke kind clears `selectionRef` on release, so a
later pointer-leave finds nothing to finalize. A text label (kept selected since
the text-tool fix, so its resize handles are reachable) and a joint node (kept
selected by its own finalize branch) are still selected at rest, so moving the
mouse off the canvas — which reaching the Undo button always does — runs the
finalize again and pushes a byte-identical second entry. The first Undo steps
onto that duplicate.

**Fault assessment.** Pre-existing for text labels since the kept-selection
change; newly reachable for joint nodes with the 011 fix. Same class as the
duplicate-history entry already fixed for Style mode (a push on a path that did
not change anything).

**Proposed fix.** Only finalize a Select drag while one is actually in progress:
in the finalize branch, return early when `!isDraggingRef.current` (a kept
selection at rest is not an edit). Separately, `dropKeptStrokeSelection` clears
`stroke`/`textResize` on undo/redo/tool switch but not `jointNode`, so a stale gold
node ring can survive an Undo — add `'jointNode'` to its kinds. Both need
approval; neither touches the render loop.

**Severity:** medium — Undo looks broken after the most common Select edit, but
nothing is lost (the second press works).

**FIXED** (2026-10-01). The Select finalize returns early unless a drag is in
progress (`isDraggingRef`), so a pointer-leave over a kept selection no longer
pushes; and `dropKeptStrokeSelection` now also drops a `jointNode` selection, so
Undo/Redo/tool switch clear the gold ring and its stale index. Browser-verified
in Chromium: text label dragged 150 px → Undo ×1 reverts, Redo re-applies; joint
node dragged → Undo ×1 reverts with no gold ring left, Redo re-applies; chain
segment drag + Undo, and line draw → drag → Undo ×2 → Redo ×2, all unchanged.
Not covered: a press-and-release with NO movement still pushes a no-op entry —
see 018.

---

## 017 — The video-slot pills cover the ruler panel's header and close button

**Found:** 2026-09-30, spot-checking the ruler panel drag after the PR #58 merge.

**Symptom.** With Video A loaded and the Ruler tool open on desktop (1400×900),
the "Remove A / + Add B" pills sit on top of the ruler panel's header. Measured
with `elementFromPoint` every 20 px along the header: the left 80 px is the
header, everything from x≈1193 to the right edge is the slot-pill group,
including the panel's close button (its centre hit-tests to the pill). A press on
the covered part of the header lands on Remove A / Add B instead of starting a
drag; the close button cannot be clicked until the panel is dragged clear.

**Verified root cause.** Both are anchored to the same corner of the same
panel: the slot pills at `top: 8, right: 8, zIndex: 110`
(`renderVideoSlotPills`, `app/analysis/page.tsx`) and the ruler panel at
`top: 12, right: 12` until its first drag (`components/ruler/RulerOverlay.tsx`,
the control panel's style). The pills win the stacking order.

**Fault assessment.** Pre-existing: the pills date from `5cef44a` (2026-08-11)
and the ruler anchor predates `e7376cc` (which made the panel draggable and kept
the anchor byte-for-byte). Not a regression from today's merges. Dragging the
panel by the uncovered left part of its header works (verified: exactly
−300/+150, and it stays put).

**Proposed fix.** Either open the ruler panel below the pill row (e.g. `top`
offset by the row's height when Video A is loaded), or hide the slot pills while
the ruler panel is open. Relevant to the recording-control redesign, which would
put more controls in that same row. Needs a decision.

**Severity:** low-medium — the panel is still movable and closable via the tool
rail, but the obvious close button is unreachable.

---

## 018 — Clicking a mark with the Select tool (no drag) adds a no-op Undo step — RESOLVED

**Found:** 2026-10-01, browser-verifying the fix for 016.

**Symptom.** Click a text label (or any mark) with the Select tool without
moving it, then press Undo: nothing visibly changes. The next Undo works. Measured
in Chromium after the 016 fix: plain click on a label, Undo ×1 left the label in
place; Undo ×2 removed it (undid its creation).

**Verified root cause.** The Select pointer-down sets `isDraggingRef = true` on
any hit, and the finalize on release calls `pushHistory()` unconditionally, so a
press-and-release that moved nothing pushes a byte-identical entry.

**Fault assessment.** Pre-existing for every mark kind (it is the same finalize
path); more noticeable now that a clicked text label stays selected, since
clicking a label to reach its resize handles is a normal step.

**Proposed fix.** Push only when the drag changed something: compare the mark
at `finSel.idx` against `finSel.orig` (identity is enough — every move replaces
the object) and skip `pushHistory()` when unchanged. Careful with the outline
eraser branch, which edits the stroke at pointer-down and stores the edited
object as `orig`; it must still push. Needs approval.

**Severity:** low-medium — one extra Undo press, nothing lost.

**RESOLVED** (2026-10-07, branch `claude/canvas-recording-polish`). The Select
finalize in `onPointerUp` (`components/Canvas.tsx`) now pushes only when
`liveStateDiffersFromHistoryTop()`: the live strokes or angles are no longer
the exact objects of the current history entry. Every move and resize
replaces the changed mark's object, so a click that moved nothing finds them
identical and pushes nothing; any real change (including the outline eraser,
which replaces the stroke at pointer-down) still pushes. Browser-verified in
Chromium at 1440 px and at 390 px with touch: line + circle drawn, plain
Select click on the line, Undo ×1 removes the circle (before the fix it did
nothing); click + drag the line, Undo ×1 restores it, Redo re-applies; plain
click on a text label, Undo ×1 undoes the label's creation; label drag, Undo
×1, Redo (016) unchanged; joint-node drag and chain drag each undo in one
press.

---

## 019 — Recorded PiP position is proportional, not pixel-exact, in tab/window share

**Found:** 2026-09-26, while fixing background removal during recording (items D/E).

**Symptom.** In a tab or window screen share, the webcam PiP in the recorded file
sits at roughly — not exactly — the spot the coach dragged it to on the canvas.
Size and shape are correct; the corner offset can be off by the height of the
app's own chrome.

**Verified root cause.** The composite stamps the PiP using a rect normalized
against the *drawing canvas* (`getNormalizedRect`, `lib/webcamPipPresentation.ts`),
then scales it onto the whole captured frame. The canvas is only part of that
frame (toolbar rail, header), and the browser exposes the shared surface's *type*
(`displaySurface`) but never its identity or the app's offset inside it, so the
true mapping is not computable. Aspect is preserved via `getAspect`, so the shape
is right; only the origin is approximate.

**Fault assessment.** Inherent to compositing a webcam into a screen grab whose
geometry the page cannot know. Not a regression — the previous behavior was a
hard-coded bottom-right box, which was further off. Whole-screen ('monitor')
share is exact, because there the coach's own canvas PiP is what gets recorded.

**Proposed fix.** None worth making. If pixel-exactness is ever wanted for tab
share, it needs the canvas's rect within the captured surface, which would mean
measuring the canvas against the viewport and assuming the shared surface *is*
this tab — an assumption the browser will not confirm.

**Severity:** low — cosmetic, sub-chrome offset; shape, size and opacity are correct.

**No longer reachable while `FLOATING_CAMERA_WINDOW` is off** (2026-10-07,
`contexts/RecordingContext.tsx`). The engine no longer stamps the webcam in any
share mode; the canvas PiP itself is what gets recorded whenever the shared
surface includes the AngleMotion page, so its position is exact in tab and
window share too. Applies again only if the constant is turned back on.

---

## 020 — Closing the floating window still turns the webcam off in a whole-screen recording — RESOLVED

**Found:** 2026-09-26, while implementing E2(a) (monitor-share PiP handling).

**Symptom.** During a whole-screen recording the floating window is deliberately
controls-only (Pause/Stop/timer, no camera). Closing it nevertheless turns the
webcam off, which now also removes the coach's PiP from the canvas — and so from
the recording.

**Verified root cause.** The `pagehide` handler in `contexts/RecordingContext.tsx`
implements the documented CORE RULE "closing the PiP window turns the webcam
region off (but never stops the recording)": it nulls the Source B element and
fires `onWebcamClosedByPip`, which the analysis page wires to `stopWebcam`. That
contract was written when the window always showed the camera, so closing it read
as "turn my camera off". With a controls-only window the gesture no longer
carries that meaning.

**Fault assessment.** Pre-existing contract, newly visible in monitor share.

**Severity:** low-moderate — recoverable (re-toggle the webcam), but it silently
dropped the coach from the rest of the recording.

**RESOLVED** (2026-09-27). The `pagehide` handler now branches on share mode.
Tab/window share is unchanged — the window IS the camera view there, so closing
it still reads as "turn my camera off". In monitor share the window is
controls-only, so closing it is treated as "hide these controls": the Source B
element is left alone and `onWebcamClosedByPip` is not fired, so the webcam —
and with it the canvas PiP that a whole-screen recording actually captures —
survives.

The open question this depended on ("how does the coach stop the recording once
the window is gone?") is answered by in-page recording controls (originally
`components/RecordingControlBar.tsx`, a full-width bar in the page's top chrome;
since 2026-10-01 `components/RecordingControls.tsx`, compact, in panel A's
top-right video-slot row). Pause / Resume / Stop live in the analysis page for the
duration of any recording, reachable from every tool and panel, so closing the
floating window never removes the only way to stop.

**Superseded for launch** (2026-10-07). With `FLOATING_CAMERA_WINDOW` off the
floating window never shows the camera in any mode; where it is still opened
(entire-screen and window share, as the keep-alive — see 022) it is
controls-only, so closing it never turns the webcam off.

---

## 022 — The recording painter runs in the AngleMotion page, so a hidden tab freezes the recording without the floating window

**Found:** 2026-10-07, while removing the floating camera window for launch.
(Numbered 022: 021 was held for the guided-tours branch, whose entry landed as 035.)

**Symptom (measured, not yet seen by a coach).** Without a floating Document PiP
window, a recording whose AngleMotion tab goes into the background drops to
about 1 frame a second until the tab comes back.

**Verified root cause.** The recorded video is `recCanvas.captureStream()`, and
the painter that copies the screen grab into `recCanvas` (`paintOnce` in
`contexts/RecordingContext.tsx`) is driven by a timer in the AngleMotion page
(or by the floating window's animation frames when one is open). Chrome
throttles a hidden page to one timer tick a second and stops its animation
frames. Measured in Chromium (real windowed browser under Xvfb, Playwright's
throttling opt-outs removed, entire-screen capture running): AngleMotion tab
sent behind another tab → timers 30 → 1 Hz, animation frames 60 → 0, painter
30 → 1 fps, canvas-recorded video 38 → 2 KB/s, while a MediaRecorder on the RAW
display track kept ~44 KB/s. With a Document PiP window open, the hidden page
kept 30 timer ticks and 60 frames a second and the painter ran at full rate.
The canvas render loop and the webcam background removal
(`lib/webcamSegmentation.ts`) are also animation-frame driven and stop the same
way, which only matters when the AngleMotion page itself is in the shared
surface.

**Fault assessment.** Architectural, pre-existing: it is why the floating window
existed. Not introduced by removing the camera window, because the window is
kept (controls-only) as the keep-alive for entire-screen and window share
(`KEEPALIVE_WINDOW_SURFACES`). Tab share closes it: it normally captures the
AngleMotion tab itself, which Chrome is expected to keep rendering while
captured; that could not be measured here (real tab capture does not start in
the test container) and is on Vin's real-Chrome test list.

**Proposed fix (needs approval — changes the painter/captureStream topology,
CLAUDE.md §6).** Record the display track directly instead of a canvas copy of
it: no page timer in the path, so no throttling in any mode and no keep-alive
window. Costs: the burned-in watermark (drawn by the painter today) would have to
move to post-processing (the WebM → MP4 ffmpeg pass already runs), the 1280 px
downscale would come from getDisplayMedia constraints instead, and it only works
while the engine stamps nothing into the frame (true with the camera window
off).

**Severity:** medium — silent quality loss in a recording, but avoided today by
the keep-alive window in the two modes where it is likely.

---

## 023 — A publishable/anon key in the service-role slot makes server writes fail on RLS (YouTube Connect broke in production)

**Found:** 2026-10-07, production report: Connect YouTube → "Could not save the
connection". Vercel log: `[youtube/connection] store failed: new row violates
row-level security policy for table "youtube_connections"`.

**Verified root cause (code side).** `public.youtube_connections` has RLS on and
deliberately ZERO policies (`supabase/migrations/20260728120000_youtube_connections.sql`);
the only writer is the service-role client (`lib/supabase/service.ts`), which
bypasses RLS. An RLS refusal therefore means the client was built from a key
whose role is NOT service_role. The helper read only `SUPABASE_SERVICE_ROLE_KEY`
and accepted any non-empty value, so a publishable (`sb_publishable_…`) or anon
key in that variable produced a client that looked configured and ran as anon:
writes refused by RLS, reads silently empty. No code on main changed between the
late-September key migration and the report, so the value in Vercel Production is
the remaining suspect; env changes apply only to deployments made after them.

**Fix (code).** `createSupabaseServiceClient` classifies the key by format
(`sb_secret_…` / service_role JWT accepted; publishable / anon JWT refused),
also accepts `SUPABASE_SECRET_KEY`, and logs one specific error naming the
variables and their kinds instead of building an anon client. `/api/health`
reports the key KIND (never the value). The production value itself must be
corrected in Vercel (see the PR).

**Same exposure elsewhere.** Only two server writers use this client on main:
the YouTube connection store and the Stripe webhook (`app/api/stripe/webhook/route.ts`).
The webhook on main IGNORES the write result (supabase-js returns `{ error }`, it
does not throw) and always answers 200, so a refused subscription write is lost
and Stripe never retries. PR #64 (`claude/billing-r0`) fixes that; #65 adds two
more service-client writers (`app/api/academy-members`, `app/api/ebook`).

**Severity:** high — YouTube Connect is unusable in production; paid checkouts
would not record a subscription while the key is wrong.

---

## 024 — YouTube upload blocked by CORS ("Failed to fetch") — resumable session created without an Origin

**Found:** 2026-10-07, production: Upload to YouTube on the Recording complete
screen failed with "Failed to fetch"; console: `Access to fetch at
'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable…&upload_id=…'
from origin 'https://www.anglemotion.com' has been blocked by CORS policy`.
(Numbered 024: 023 is on `claude/youtube-connect-fix`; the tours branch's entry landed as 035.)

**Verified root cause.** Since 2026-09-14 (`91dc569d`, PR #47) the server only
creates the resumable session (`app/api/youtube/upload-session/route.ts`) and the
browser PUTs the bytes to the session URL (`lib/export/youtubeResumableUpload.ts`).
That PUT is cross-origin, and Google's upload server answers it with
`Access-Control-Allow-Origin` only for the origin given when the session was
created. The session was created with Node's fetch, which sends no `Origin`
(measured locally), so no browser origin was ever allowed. Google's upload host
returns `access-control-allow-origin` only when the request carries an Origin
(measured against `www.googleapis.com/upload/youtube/v3/videos`).

**Fix.** The route reads the request's `Origin`, accepts only
`https://anglemotion.com`, `https://www.anglemotion.com` (and localhost in
development), and creates the session with it; a missing or other origin gets
no session. A failure before Google confirms any bytes now shows "YouTube upload
could not start. Try again, or download the file instead."

**Severity:** high — no browser upload to YouTube could succeed.

---

## 025 — Customer portal could open by email match, not by the linked Stripe Customer — RESOLVED

**Found:** 2026-10-07, while mapping the Stripe integration for the invoicing work.

**Symptom.** None reported. `docs/STRIPE_LAUNCH_SETUP.md` §6 said the portal
always opens "with the coach's stored Customer", and that was not what the code
did.

**Verified root cause.** `app/api/stripe/portal/route.ts` fell back to
`stripe.customers.list({ email })` when the coach's `subscriptions` row had no
`stripe_customer_id`. It opened the portal for the first Stripe Customer with
that email. That customer could be an old one-off buyer (ebook, analyses), or
an empty email if the session had none. An email match is not proof of
ownership.

**Fault assessment.** Pre-existing (before R0). Low exposure: sign-in is Google
with a verified email, so in practice the match was the same person. But it
contradicted the documented contract and could surface unrelated purchase
history.

**Fix.** The portal opens only for the Customer the webhook linked to the
account. No row means 404 ("subscribe first"). Read errors answer 503, and
Stripe errors are caught.

**Severity:** low.

---

## 026 — Two live webhook endpoints for one app, so one always failed its signature check — RESOLVED (dashboard)

**Found:** 2026-10-07, during the live Stripe setup.

**Symptom.** Live mode had two endpoints:
- `https://anglemotion.com/api/stripe/webhook`, created 2026-06-25;
- `https://www.anglemotion.com/api/stripe/webhook`, created 2026-07-04.

Each had the same three events.

**Verified root cause.** Each endpoint has its own signing secret. Vercel holds
one `STRIPE_WEBHOOK_SECRET`, so every delivery to the other endpoint failed
signature verification (400). The site is served at `www.anglemotion.com`
(`app/privacy/page.tsx:12`).

**Fault assessment.** Configuration only. No subscriptions existed, so nothing
was lost.

**Fix.** One new live endpoint on `www.anglemotion.com` with the launch events.
Its secret is the one in Vercel. Both old endpoints are **disabled**: the Stripe
connector can't delete endpoints, so delete them in the dashboard whenever
convenient.

**Severity:** medium while subscriptions exist (half the deliveries lost and
retried); none now.

---

## 027 — Subscription sales were recorded without their PaymentIntent, so a refund could not be matched — RESOLVED

**Found:** 2026-10-10, while adding refund tracking to invoicing.

**Symptom.** None yet (no live subscription sale so far). A subscription
record's `stripe_payment_intent_id` would have been empty.

**Verified root cause.** `fiscalDraftFromInvoice` (`lib/billing/invoicing/draft.ts`)
reads the PaymentIntent from `invoice.payments`, which Stripe does not include
in the `invoice.paid` webhook payload (it is an includable field). The value
was always null on the webhook path.

**Fault assessment.** Introduced with the invoicing work (P1); caught before
any live subscription sale.

**Fix.** When the payload lacks it, the webhook looks it up with
`stripe.invoicePayments.list({ invoice })` (`lib/billing/webhookSync.ts`,
`paymentIntentForInvoice`); the historical import does the same.
`charge.refunded` then matches the sale by PaymentIntent.

**Class of mistake.** Reading an expandable/includable field from a webhook
payload as if it were always present.

**Severity:** low (refunds of subscriptions are rare; nothing was lost).

---

## 028 — The forfettario wording contains a character SdI rejects (’ U+2019) — OPEN (needs Vin's decision)

**Found:** 2026-10-10, validating generated XML against the FatturaPA 1.2.1 XSD.

**Symptom.** An invoice whose Causale holds the wording exactly as on Vin's
existing invoices fails XSD validation: `Element 'Causale': [facet 'pattern']
… is not accepted by the pattern '[\p{IsBasicLatin}\p{IsLatin-1Supplement}]{1,200}'`.

**Verified root cause.** The text uses the typographic apostrophe ’
("dell’articolo", "d’acconto"), outside Latin-1. SdI accepts only Basic Latin
and Latin-1 Supplement.

**Fault assessment.** Not a code defect: the wording is preserved exactly, as
required. The app flags it in Invoice settings and blocks issuing; it never
rewrites it.

**Proposed fix.** Vin presses "Replace ’ with '" (and Save) in Invoice settings,
or edits the text directly.

**Severity:** blocking for issuing until decided; no data risk.

---

## 029 — The Eraser's size could not be changed on phones (or with the toolbar collapsed) — RESOLVED

**Found:** 2026-10-12, while adding size presets to the Eraser.

**Symptom.** With the Eraser picked, the Draw list showed an "Eraser size"
slider on a desktop-width toolbar, but nothing on a phone or with the toolbar
collapsed: those coaches were stuck at the 15 px default.

**Verified root cause.** `components/ToolPalette.tsx` rendered the slider only
when `!io` (not icon-only), and the toolbar is icon-only on phones, on mobile
chrome and when collapsed.

**Fault assessment.** Our defect (layout condition copied from the label-only
rows); no data risk.

**Fix.** The size control (Small / Medium / Large presets + slider) now shows in
every layout; in the icon-only column the presets stack and the slider is
vertical, like the Style panel's thickness bar. Verified at 1400 px and 390 px
(touch) in Chromium.

**Severity:** low (feature unreachable on phones; erasing itself worked).

---

## 030 — The skeleton-lock click point was never cleared — RESOLVED (cleared on a new video)

**Found:** 2026-10-12, while making AI Track use the locked player.

**Symptom.** None visible on its own; a latent wrong value. The point a coach
clicked to lock the skeleton (`pendingFocusRef` in `components/Canvas.tsx`) was
kept for the rest of the session — across unlocks and across loading a
different video — and is the fallback crop centre whenever auto-focus loses the
player.

**Verified root cause.** It was assigned in exactly one place (the click) and
never reset anywhere.

**Fault assessment.** Our defect; low impact (auto-focus usually overrides it),
but a point on one clip is meaningless on another.

**Fix.** Cleared together with the AI Track lock target when a NEW video loads
(the video-source lifecycle effect). Deliberately NOT cleared on unlock (owner's
decision, 2026-10-12).

**Severity:** low.

---

## 031 — The live MediaPipe skeleton ignores the player lock — OPEN

**Found:** 2026-10-12, same investigation.

**Symptom.** With foot lines on (live MediaPipe), the live skeleton can sit on a
different person from the one the coach locked.

**Verified root cause.** `detectPoseLive` (`lib/mediapipePose.ts`) runs the
VIDEO-mode landmarker on the full frame with `numPoses: 1`; the lock's click
point / crop is only sent to the MoveNet worker (`poseWorkerBridge.setFocusPoint`).

**Fault assessment.** Our gap; the lock was built for the MoveNet live path.

**Proposed fix.** Feed the live landmarker a crop around the locked player, or
run it multi-person and pick with `lib/aiTrackLock.ts` (as AI Track now does).
Needs a latency measurement first — the live budget is tight.

**Severity:** medium (wrong-player skeleton on two-player footage with foot lines on).

**Not changed** in the AI Track change (owner's decision, 2026-10-12).

---

## 032 — Timeline selection (Motion Layer / Metrics section) stuck or ran away after + / − — RESOLVED

**Found:** 2026-10-12, reported by Vin; reproduced in Chromium on a 9 s clip.

**Symptom.** After using the timeline's + / − zoom, the selection handles
could not be dragged, or a small drag threw the selection somewhere else.
Measured on main: (1) zoom in ×4 around a playhead outside the selection →
both handles disappeared; (2) Motion Layer: dragging the end handle to 30 %
collapsed the selection to 0.008–0.253 s; (3) zoomed in, dragging the end
handle +40 px reset the zoom mid-drag and moved the end to a different place
(2.64 → 6.67 s on the Metrics section instead of +0.14 s).

**Verified root cause** (`components/PreciseTimeline.tsx`).
- The handles rendered only while part of the selection was in view
  (`trimWidthPct > 0`), so zooming elsewhere removed them.
- The view effect was keyed on the `trimRange` OBJECT: with fitting off it set
  the view to "All" on every selection change (every drag frame); with fitting
  on (Motion Layer) it re-fitted mid-drag once the span changed by > 50 %.
  Either way the pixels under the finger meant a new time on the next move.
- Handle drags mapped the pointer to an ABSOLUTE time, ignoring the 10 px
  track inset, and had no pointercancel / lostpointercapture handling.

**Fix.** View and selection are independent (`lib/timelineView.ts`): zoom only
writes the view; the auto-fit reacts to the selection's values, never during a
handle drag; handle drags move by the pointer's movement converted with the
current zoom (so a handle pinned at the edge still moves); handles always
render; drags end on up, cancel or lost capture. Tests: `tests/timelineView.test.ts`.

**Severity:** high for the Motion Layer workflow (selection unusable after zooming).

## 033 — Third-party iframes are blocked by the site-wide COEP header — MITIGATED for the Trustpilot widget

**Found:** 2026-10-12, while adding the Trustpilot Review Collector to the landing.

**Symptom.** In Chromium, a cross-origin iframe on any page of this site
renders as an empty grey error box (`chrome-error://chromewebdata/`) unless
the framed page sends its own `Cross-Origin-Embedder-Policy` header. Measured
with a stub TrustBox served without that header; with the header it loads.

**Verified root cause.** `next.config.js` sends `Cross-Origin-Embedder-Policy:
credentialless` (with `Cross-Origin-Opener-Policy: same-origin`) on every
non-API route. COEP applies to nested documents, and `credentialless` only
relaxes subresources, not iframes.

**Fault.** Not a bug in the header (it gives the app cross-origin isolation);
a constraint any new embed must meet.

**Fix (Trustpilot).** `components/TrustpilotReviewCollector.tsx` marks the
widget's iframe with the `credentialless` attribute as the bootstrap inserts
it and restarts its load once (`markCredentialless`, `lib/trustpilot.ts`);
one request per load, measured. Chrome/Edge 110+ honour the attribute (the
iframe then runs without Trustpilot cookies, in ephemeral storage). Not
verified against the real widget.trustpilot.com (unreachable from the dev
sandbox), nor in Firefox or Safari. If a browser enforces COEP but lacks the
attribute and Trustpilot sends no COEP header, the widget shows the grey box.

**Any other new embed** needs the same treatment or its own COEP header.
Headers are unchanged.

**Severity:** medium (a broken box on the public landing in the worst case).

## 034 — Landing header wraps "Sign in" and "Start free" onto two lines at 390 px — OPEN (pre-existing)

**Found:** 2026-10-12, in the 390 px screenshots for the Trustpilot widget.

**Symptom.** On a 390 px-wide phone the sticky landing header has the
wordmark, "Sign in" and "Start free"; both buttons wrap onto two lines.

**Root cause.** Not investigated (header CSS in `components/LandingPage.tsx`,
untouched by the Trustpilot change). Proposed fix: `white-space: nowrap` on
the header buttons and a smaller gap below ~400 px.

**Severity:** low (cosmetic).

## 035 — Save Report has no button: the session save modal is unreachable

**Symptom.** The player profile tells coaches "Start from the player, use tools
in Video Analysis, then Save Report" and, with no Doc yet, "No Google Doc yet —
use Save Report to create one." There is no Save Report control anywhere in
Video analysis, so a session started with **New Analysis Session** cannot be
saved back to the player.

**Verified root cause.** `app/analysis/page.tsx` passes
`onSaveReport: () => setSessionSaveModalOpen(true)` (and `saveReportEnabled`)
into the toolbar props, and `components/ToolPalette.tsx` destructures
`onSaveReport` — but never renders anything that calls it. `SaveSessionModal`
("Save Report", with Source video → YouTube link) opens only from that state, so
no path reaches it. Present on `main` as well.

**Fault assessment.** Pre-existing (found while mapping the Player database tour,
2026-10-05). The other ways work reaches a player still work: Screenshot → Save
Screenshot → player; capture → Upload to YouTube (Unlisted) → Save to player
folder; Metrics → Generate → Attach to player; match report and match decoder.

**Proposed fix (needs approval — ToolPalette is a hot file).** Render a
"Save Report" row (disabled until `saveReportEnabled`) next to Screenshot in the
toolbar footer, calling `onSaveReport`; or remove the dead prop and change the
profile copy. The Player database tour deliberately does not send coaches down
the New Analysis Session → Save Report path until this is decided.

**Severity:** moderate — a documented, user-visible flow dead-ends.

## 036 — Tour steps that wait on slow work show no progress — PARTLY RESOLVED (Getting started step 7)

**Found:** 2026-10-13, reported by Vin on Getting started step 7 ("Check it
found your player"): while the skeleton loaded, the card said "give it a
moment" with no sign of progress.

**Root cause.** The tour card only knew a step's instructions and "Your turn…";
it had no view of an app task still running.

**Fix (step 7 only).** `lib/tourSignals.ts` keeps a tour STATE the app reports
where it already detects it (`components/Canvas.tsx`: 'loading' where it draws
"Preparing the skeleton…", 'ready' where it says "Skeleton ready", 'failed' on
the pose engine's "Skeleton load failed"); the "Is the skeleton over the
player?" prompt carries `data-tour-id="skeleton-confirm"`. A step with `wait`
shows a spinner and a loading line instead of its instructions, adds a
fallback line after 15 s or on failure, and switches to the instructions when
ready (`lib/tourWait.ts`). It never advances by itself. Tests:
`tests/tourWait.test.ts`.

**Same problem, not changed yet** (the card keeps the "press …" text and
"Your turn…" while the app works):
- Getting started 1, Draw and angles 1, Ruler 1 — "Load a clip": after Demo
  (Tutorial) the demo video downloads before the video slot appears; on a slow
  phone connection that is seconds with no sign in the card.
- Getting started 9 — "AI Detect Angles": waits on the detection; if it finds
  nothing, the app's status line says so but the card keeps waiting.
- Match decoder 2 — "Read screenshots": OCR of up to 25 screenshots can take
  tens of seconds; the highlighted button shows "(n/total)" but the card does
  not.
- Player database 1 — "Add a player": waits on the API call; an error shows on
  the page, the card keeps waiting (normally fast).

No tour has a step on AI Track or Motion Layer.

**Severity:** low–moderate (confusing, never a dead end: Skip step and Back
always work).

## 037 — Timeline tick marks ignored the zoom (and grew with the clip) — RESOLVED (timeline V1 stage 1)

**Symptom.** Zoomed in, the tick marks under the timeline no longer matched
the track: they were laid out over the whole clip whatever the view, with no
labels except on hover. On a 2-hour clip they were 240 elements re-rendered on
every time update (274 nodes in the timeline, measured).

**Verified root cause.** `TimelineMarkers` in `components/PreciseTimeline.tsx`
placed ticks at `time / duration` with an interval chosen from the duration
alone (1–30 s), ignoring the view and the 10 px track inset.

**Fix.** A time ruler drawn from the VIEW (`rulerTicks` in
`lib/timelineView.ts`): the smallest step from single frames to hours whose
labels are ≥ 64 px apart, minor ticks as one repeating pattern, memoised so
playback updates never re-render it (52 timeline nodes at any clip length),
plus an overview bar of the whole clip. Zoom (pinch, Ctrl/⌘-wheel), scroll
(trackpad, ruler drag, overview) and follow-the-playhead came with it.
Tests: `tests/timelineRuler.test.ts`.

**Not verified:** YouTube sources (unreachable from the dev sandbox) and real
phones (Chromium touch emulation only).

**Severity:** moderate (misleading ruler on any zoomed timeline).

## 038 — Motion Layer: dragging the playhead ball moved a frame stop instead — RESOLVED

**Symptom (owner, real phone, testing PR #86).** In the Motion Layer, dragging
the big playhead ball to a new time and letting go did not leave it there; the
time position could not be changed.

**Verified root cause (main and PR #86 alike — not a timeline V1 regression).**
The playhead ball in `components/PreciseTimeline.tsx` takes no pointer events,
and the Motion Layer frame-stop balls (14 px, z-index 9) are drawn on top of
it. Whenever the playhead rests on a frame stop — a freshly opened Motion Layer
(playhead at 0 on Frame stop 1, which is the selection start) or right after
tapping a frame stop — a press on the ball grabbed the FRAME STOP. The drag
then moved the frame stop (`onSampleMarkerChange`: clamped to the selection,
neighbours pushed by `enforceMonotonicSampleTimes`) and the video only
followed it. Reproduced in Chromium on both builds, mouse 1440 px and touch
390 px: with the selection ending at 40 %, the ball stopped at the selection
end instead of where it was dropped, and a plain ball drag from 0 to 70 %
piled Frame stops 1–4 onto 0:06. Stack traces of every `currentTime` write
showed the seeks coming from the frame-stop handlers, not the scrub.

**Not reproduced:** the exact "lands at 0 on release" seen on the phone. No
code path writes 0 on release on either build. The likeliest reading is the
fresh-Motion-Layer case above (the grabbed stop is Frame stop 1, at the
selection start = 0), but the release-at-0 itself was not seen in emulation.

**Fix.** A press on the ball over a frame stop is undecided until it moves or
is held (`lib/timelinePress.ts`): moving past 6 px first hands the pointer to
the playhead scrub (the ball follows the pointer and stays where it is
dropped, at any zoom; view and selection untouched); holding still for 400 ms
first grabs the frame stop (shown enlarged) for the old drag-to-adjust; a tap
still selects it. Frame stops not under the ball drag at once, as before.
Tests: `tests/timelinePress.test.ts`.

**Severity:** high (the Motion Layer's main control did not work on a phone).

## 039 — Dragging one frame stop shoves or crosses its neighbours — OPEN (pre-existing)

**Symptom.** Dragging a frame stop right past the next one pushes every later
stop along with it (they pile up at the drop time); dragging it left past the
previous one leaves the stops out of order (seen: "1 @0:00 | 2 @0:02 |
3 @0:00").

**Root cause.** `onSampleMarkerChange` in `app/analysis/page.tsx` runs the
override through `enforceMonotonicSampleTimes` (forward-only push) but also
writes the raw time into the draft frame (`updateStroFrameTime`) and seeks
to the raw time, so the two disagree when a stop crosses a neighbour.

**Proposed fix.** Clamp a dragged stop between its neighbours (previous +
gap, next − gap) before writing either place. Needs owner approval (changes
how stops can be re-ordered).

**Severity:** moderate (silently rearranges the coach's frame stops).

## 040 — Racket detector preload: unhandled "Failed to fetch" when the model cannot download — OPEN (pre-existing)

**Symptom.** `TypeError: Failed to fetch` as an uncaught page error a few
seconds after loading a clip (main and PR #86 alike), whenever the COCO-SSD
model host is unreachable (the dev sandbox's proxy; an offline phone).

**Root cause.** `preloadRacketDetector` in `lib/racketCocoDetect.ts` calls
`void getRacketDetectorModel()` with no `catch`, and the rejected promise stays
cached in `modelPromise`, so racket detection fails for the rest of the
session even after the network returns.

**Proposed fix.** Catch in the preload, and clear `modelPromise` on failure so
the next detection retries.

**Severity:** low (log noise; racket detection unavailable until reload when
the first download fails).

## 041 — Admin pages: dark text on dark cards in the light theme — OPEN (pre-existing)

**Symptom.** In the light theme, `/admin/invoices` (and `/admin/affiliates`,
which copies its styles on purpose) shows near-black text on dark-grey cards:
readable, but low contrast. Seen in Chromium on a local dev server, 2026-10-17.

**Root cause.** The cards use a fixed dark background
(`rgba(15, 15, 18, 0.65)`) while the text colour follows the theme
(`app/admin/invoices/page.tsx`, the `card` style at the end of the file).

**Proposed fix.** Use the theme's panel token for the card background (or a
fixed light text colour) on both admin pages. Admin-only, so low priority.

**Severity:** low (admin-only, still readable).

## 042 — Metrics export: real file is ~35–40% smaller than the size estimate in Chromium — OPEN (found with the export panel)

**Symptom.** Metrics → Generate shows "≈ X MB (approximate)"; in the test
Chromium the exported file came out at 0.59–0.66× of it, on every preset and
on a high-detail clip too (2026-10-17, production build, `next start`):

| Clip / range | Preset | Estimate | Real |
|---|---|---|---|
| 1080p tennis, 18 s | 1080p (8 Mbps) | 18.3 MB | 10.8 MB |
| 1080p tennis, 18 s | 720p (4 Mbps) | 9.3 MB | 6.0 MB |
| 1080p tennis, 18 s | Original (8 Mbps) | 18.3 MB | 10.9 MB |
| 1080p tennis, 4–13 s | 1080p | 9.1 MB | 5.4 MB |
| 1080p high-detail (mandelbrot), 12 s | 1080p | 12.2 MB | 8.0 MB |

**Root cause.** The estimate is the recorder's TARGET bitrate × duration
(`lib/exportEstimate.ts`). This Chromium has no H.264 encoder; MediaRecorder
writes VP9 (in MP4) with a software encoder that undershoots the requested
`videoBitsPerSecond` (a bare canvas recording at 8 Mbps gave 4.3 Mbps;
`videoBitrateMode: 'constant'` made no difference). The files are complete
(540 frames / 18.0 s for an 18 s range), so it is the encoder, not lost frames.
Real Chrome (H.264) and Safari (hardware H.264) were not measured.

**Fault assessment.** The estimate formula is as specified; the 25 % accuracy
target is not met in the test browser.

**Proposed fix.** Measure the same clip on an iPhone (Safari) and desktop
Chrome; if they also undershoot, scale the estimate per encoder (or show it as
"up to ≈ X MB"). Needs owner approval (changes the number coaches see).

**Severity:** low (the estimate is high, never low: files are smaller than
announced).

**Holds (2026-10-19).** The estimate counts hold seconds at the full bitrate. A
held frame does not change, so it costs far less: on a 9 s real clip with three
5 s holds the file was 4.29 MB vs 2.71 MB without (the 15 s of holds added
1.57 MB, ≈ 0.84 Mbps against ≈ 2.4 Mbps while playing), estimate 12.4 MB. Same
direction as above (high, never low).

## 043 — Crop/trim export: `webmFixDuration` parses MP4 output on the main thread — OPEN (pre-existing)

**Symptom.** At the end of every `exportEditedVideo` render (Recording Hub
crop/trim and the Metrics export) there is one main-thread long task of
60–800 ms (Chromium, 4.8–10 MB outputs; intermittent size).

**Root cause.** `lib/cropExport.ts` always runs `webmFixDuration` on the
recorded blob, also when the recorder wrote MP4. A CPU profile attributes the
task to the library's `setSource/updateBySource` (EBML parser) plus GC.

**Proposed fix.** Skip `webmFixDuration` when the recorder's MIME type is MP4.
Touches the Recording Hub path, so it needs approval.

**Severity:** low (one hitch when the export finishes; nothing is moving).

## 044 — Stale copy after Generate became the export panel — OPEN

**Symptom.** Two texts still describe the old Generate:
`components/ToolPalette.tsx` (the Generate row's tooltip: "Capture every phase
and replay the stroke in slow motion") and `components/tours/playersTour.ts`
("Metrics → Generate builds a report"). The report is now one tap further:
Generate → Snapshot images & report (renamed from "Snapshot report" with the
snapshot holds).

**Root cause.** Out of the file list allowed for the export-panel change.

**Proposed fix.** Tooltip: "Export the video or a section"; tour step:
"Metrics → Generate → Snapshot images & report builds a report".

**Severity:** low (wording).

## 045 — Metrics section default covers only the first snapshot — OPEN (pre-existing)

**Symptom.** Create snapshots at 3 s and then 8 s: the Metrics section (the
timeline handles, and the export panel's *Use section*) is 2.7–3.3 s, not the
2.7–8.3 s "snapshot span" the code comment promises. Seen in Chromium on the
export-panel branch, 2026-10-17; the code is unchanged from main.

**Root cause.** `app/analysis/page.tsx` (the effect after
`handleReplaySnapshots`, "Default the metrics section to the snapshot span")
only fills the section while it is null (`prev == null ? … : prev`), so the
first snapshot fixes it and later snapshots never widen it.

**Proposed fix.** Widen the default with each new snapshot until the coach
drags a handle (`metricsTrimUserAdjusted`). Changes what Replay/Record video
cover by default, so it needs approval.

**Severity:** low (the coach can drag the handles; *Whole video* is the
export default).

## 046 — Metrics export has no AngleMotion watermark — FIXED (export-panel fixes)

**Symptom.** Files exported from Metrics → Generate (the export panel, PR #92)
have no watermark; the analysis canvas shows it bottom-left of the video.
Seen comparing the screen and exported frames in Chromium, 2026-10-17.

**Root cause.** `lib/videoWatermark.ts` states the watermark "has to appear on
the live analysis canvas AND inside every recorded/exported video". The old
Generate recording captured the canvas, which draws it (`Canvas.tsx` render
loop, `drawVideoWatermark`). The export panel renders the video itself
(`lib/cropExport.ts`) and never calls `drawVideoWatermark`.

**Fault assessment.** Gap introduced by PR #92 (the export panel); the overlay
PR did not change it (out of its allowed scope).

**Proposed fix.** In the panel's export, always pass a `drawOverlay` that ends
with `drawVideoWatermark(ctx, ow, oh)` (no area: bottom-left of the frame, the
recording-canvas case the function documents). Needs approval (changes every
Metrics export).

**Severity:** moderate (branding contract; no functional loss).

**Fixed.** `MetricsExportPanel.tsx` now always passes `drawOverlay` and ends it
with `drawVideoWatermark(ctx, w, h)` (no area: bottom-left of the frame), after
the skeleton/drawings and after the render check's frame sample. The logo is
warmed when the panel opens. Measured (Chromium, production build), skeleton
and drawings both off: the mark is in the first and last frame at 720p, 1080p
and Original, landscape (1280×720, 1920×1080, 960×540) and portrait (720×1280,
1080×1920), inside the box the function computes, and nothing else in the
frame changed. Cost: 0.02–0.1 ms per frame (1280×720 … 3840×2160). The
Recording Hub path (`cropExport` without `drawOverlay`) is untouched: same
MP4/VP9 1280×720 + Opus, 3.11 s.

## 047 — Exporting right after turning the Skeleton on drops ~45% of frames (test browser) — OPEN (pre-existing)

**Symptom.** Metrics export of an 18 s 1080p clip, started within seconds of
turning the Skeleton on: 277–316 frames instead of ~540 — on main and on the
overlay branch alike. Skeleton off: 516–540. Skeleton on, export started after
waiting 60 s: 539.

**Root cause (partial).** Start-up work that turning the Skeleton on triggers in
the background competes with the export on this 4-core, GPU-less browser. The
main thread is not the cause (a CPU profile shows only the export's own
`drawImage`; the analysis canvas does not repaint during the export). Not
measured on a real phone or desktop browser.

**Proposed fix.** Measure on real devices first. If it reproduces, wait for the
pose model to be ready (or show "Preparing…") before an export starts.

**Severity:** low–moderate (choppier file, only right after enabling Skeleton).

## 048 — 4K Original export runs at ~6 fps in the test browser — OPEN (pre-existing, environment)

**Symptom.** A 6 s 3840×2160 clip exported at Original gives 35–39 frames on
main and 36–37 on the overlay branch (36 with skeleton + drawings on).

**Root cause.** Software 4K decode + `drawImage` in a GPU-less headless
Chromium; the overlay adds nothing measurable. Real phones decode 4K in
hardware — not measured here.

**Proposed fix.** None until measured on a real iPhone/Android. If real devices
also drop, cap Original at 1080p on phones.

**Severity:** unknown (environment-specific until measured).

## 049 — AI measurement overlays do not follow the player during tracked playback — OPEN (pre-existing, by code)

**Symptom (expected from the code, not seen at runtime).** With an AI Track and
measurement overlays on, the shoulder/hip/racket/foot arrows stay where the
last live pose put them while the video plays.

**Root cause.** The overlays draw from `latestKeypointsRef` (`Canvas.tsx`,
"Live measurement overlays"), but once any track exists the live pose loop
stops sending frames ("tracks own the display"), so that ref is not updated.
The skeleton itself uses the track (`lookupBakedPose`).

**Proposed fix.** Draw the overlays from the same pose the skeleton uses (the
baked pose when there is one). Touches skeleton/measurement display: needs
approval and a runtime repro first. This is why the export leaves them out.

**Severity:** moderate if confirmed.

## 050 — The export's skeleton analysis (AI Track pass) freezes the UI in bursts — OPEN (pre-existing pass)

**Symptom.** While the Metrics export analyzes the skeleton (the existing AI
Track pass), the page stutters: in the test browser (4 cores, no GPU) 57–75 long
tasks per analysis, the longest 1.4–1.5 s, and one ~6 s gap at the start (model
load). Rendering afterwards is smooth (0–1 long tasks). Cancel still answered
in 66 ms (it is checked between frames).

**Root cause.** `runPrecisionPass` (`app/analysis/page.tsx`) runs MediaPipe
(`lib/mediapipePose.ts detectPosePrecise`) on the MAIN thread, one frame at a
time; the same happens when AI Track is started from the toolbar. Its
internals are frozen, so the export reuses it as is.

**Proposed fix.** Run the precision detection off the main thread (a worker
for the precise pass), or yield to the UI between frames. Both change
`runPrecisionPass` internals or the pose-worker architecture: needs approval.
Measure on a real iPhone first (GPU delegate) — the bursts may be much shorter.

**Severity:** moderate (UI stutters during the analysis step only).

## 051 — Phone: "the app zoomed in after drawing and would not come back" — NOT REPRODUCED

**Reported.** Vin, real device, while testing PR #93: after drawing on the
canvas the app was zoomed in and did not return, so the export could not be
reached.

**What was checked (Chromium, 375 px touch, main and PR #93 alike).** Line,
angle (3 quick taps), text, pen and a double-tap on the canvas: no zoom
(`visualViewport.scale` 1, video transform unchanged). A two-finger pinch on the
canvas zooms the canvas — a 96 px finger spread jumps straight to the 500%
maximum — and the ⌂ button (title "Reset zoom & pan") brings it back on both.

**Candidates (not confirmed).** (1) A second finger or palm during a draw
stroke triggers the canvas pinch zoom (`Canvas.tsx` touch pinch →
`applyZoomAtRef`); the way back is ⌂, at the right edge of the video, which is
easy to miss. (2) iOS Safari's PAGE zoom (focus on a text field under 16 px —
the Text tool's box uses the chosen text size; default 24 px — or a
double-tap on an element without `touch-action: manipulation`): the canvas
swallows pinch gestures (`touch-action: none`), so there is no way to pinch the
page back out. Playwright cannot emulate iOS page zoom.

**Needed to decide.** Device + browser, and whether the whole page (toolbar too)
was zoomed or only the video with a "%" label in its corner. Fixes would be in
Canvas zoom code or `app/layout.tsx` viewport — outside PR #93's files.

**Severity:** high if (2) on iPhone (blocks the export).

## 052 — Phone: exported skeleton frozen when the export analyzed it (no prior AI Track) — FIXED (PR #93, confirmed on Vin's iPhone)

**Reported.** Vin, real device, PR #93: Metrics export, Include skeleton on, no
prior AI Track. The panel analyzed the range ("Analyze skeleton + export") and
the video had a skeleton that stayed in one position. The same clip exported
correctly after AI Track from the toolbar.

**What was measured (Chromium, 4 cores, no GPU, dev build; same 2 s clip).**
Every pass sample was tapped (`addBakeSample(t, kps)`) and the stored track
read back with `getBakedPoseAt`:

| Path | Poses | Spacing | Distinct poses | Joint shift from first pose, over 2 s | Time |
|---|---|---|---|---|---|
| Panel, on-screen skeleton never on | 58 (0.05–1.95 s) | 1/30 s | 58 | 0 → 19.9 px | 89 s pass |
| Panel, on-screen skeleton on | 58 | 1/30 s | 58 | 0 → 19.9 px | 87 s |
| Toolbar 0.5× (fast) | 61 (0–2 s) | 1/30 s | 41 | 0 → 20.3 px | 104 s |
| Toolbar 0.25× (balanced, the dialog default) | 91 (0–2 s) | 1/45 s | 60 | 0 → 21.6 px | 339 s |

All four used MediaPipe (`engine=mediapipe-full` in the pass log), the time
base is the analysis video's `currentTime` (absolute media time) in every case,
and the export reads it live per frame (`drawExportOverlay` → `lookupBakedPose(
video.currentTime)` of the hidden export video; only the video box, strokes and
angles are captured once, after the analysis). The exported files' joint dots
matched the stored track within 0.6–2.2 px and moved with it. So in this
browser the panel's track is not frozen, and the panel and the toolbar store the
same kind of track; only the tier differs ('fast' = FULL model at 30 fps,
balanced = HEAVY at 45 fps, about 3.3× slower here).

**What a frozen track would be, by code.** `detectPosePrecise` runs MediaPipe
on the analysis `<video>` after each seek. If the picture it reads never
changes (a frame the browser does not repaint after a seek), every sample gets
the same pose: a stored track with motion 0 — exactly the symptom. A pass that
finds the player on very few frames gives a few samples spread over the range,
and `lookupBakedPose` snaps to the nearest one across gaps over 0.5 s: a skeleton
that stands still and jumps now and then.

**Device-only candidates (not confirmed).** (1) During the panel's analysis the
analysis video sits under the panel (fixed, 85% black) while it is seeked;
WebKit may not hand a repainted frame to WebGL for a seeked paused video in
that state (the page already notes that hidden videos can block Safari frame
delivery, `app/analysis/page.tsx hiddenDecoderVideoStyle`). (2) The tier: the
panel uses 'fast' (the FULL landmarker, shared with other live features),
the toolbar's default is balanced (HEAVY).

**Device result (Vin).** AI Track from the toolbar at 0.5× — the same 'fast'
tier the panel uses — tracks the same clip correctly; the panel's analysis
still exports a frozen skeleton. So the tier is not the cause; how the pass
runs is. The only differences in page state (checked in code: both call
`runPrecisionPass` on the same `videoRef`, paused, same lock and mode; the
pass reads no skeleton display flag) are the panel itself — a fixed,
full-screen dialog (85% black) covering the video being seeked — and its
unloaded preview `<video>`. iOS Safari is known here to stop delivering frames
of a video it does not show (`app/analysis/page.tsx hiddenDecoderVideoStyle`).

**Fix (PR #93, third round).** While the skeleton is analyzed the panel is a
compact bar docked outside the video's picture (`dockAnalysisBar`); the video
is fully on screen and uncovered, as with the toolbar's AI Track. Measured in
the test browser: 0 of 49 points of the picture covered, opacity 1, nothing
hidden in the video's parents, at 375×812 and 1440×900, landscape and portrait
clips (a portrait clip on the phone needs the compact bar, without its note).

**Why the first guard (c8c72033) let a frozen skeleton through.** It refused
only a pose that never moved at all (≥ 0.1% of body size from the first pose)
or too few poses. Reproduced holes (tests in `tests/exportOverlay.test.ts`):
(1) a fresh picture only now and then — the pose repeats exactly between
jumps (motion 155%, passed); (2) a stale picture with detector noise — a pose
that jitters ~0.5% and never follows the player (passed). Whether Vin's
preview already had c8c72033 (Vercel preview ready at 11:44 UTC, 18 Oct) is not
known here; either way these holes are closed now:
- before rendering, `checkAnalyzedTrack` also refuses a pose repeated exactly
  from frame to frame on more than 60% of the range (simulated: refused,
  "repeated 86%");
- while rendering, `skeletonFollowsVideo` compares the picture around the
  skeleton with the skeleton's own move every 0.25 s and stops the export when
  the picture moves and the skeleton does not (simulated stale picture + noise:
  stopped 1.5 s into the render, "video moved 6×, skeleton still 6×").
The failure line carries the numbers (poses, poses/s, motion, repeated share,
video-moved / skeleton-still counts) so a phone screenshot says which case it was.

**Confirmed on the device.** Vin, iPhone, preview of ac8f6aed: the export with
no prior AI Track now exports a skeleton that follows the player.

**Left over → partly fixed.** When the panel's own analysis fails a check, finds
no player, or is cancelled, and there was NO track before it started, the panel
now clears every track (`clearBakedTrack`, the only Canvas call available) and
the toolbar returns to idle; the Skeleton switch is usable again. With an
earlier AI Track nothing is removed (Canvas can only clear all tracks) and the
error line says so. Removing just the failed part still needs a Canvas method:
needs approval.

**Severity:** high on the affected device (a wrong skeleton in a shared video);
now blocked by the self-check instead of exported.

## 053 — AI Track samples land on the previous frame about a third of the time (test browser) — OPEN (pre-existing pass)

**Symptom.** Found while dumping tracks for 052. Toolbar AI Track stores the
same pose for two consecutive sample times on 20 of 61 samples (0.5×, 2 s clip)
and 90 of 271 (0.5×, 9 s clip); 31 of 91 at 0.25×, where 45 samples a second on
a 30 fps clip repeat frames by design. The export's analysis of the same clips,
whose sample times start 0.05 s in, stores 0 repeats (58 of 58, 268 of 268).

**Likely cause (not proven).** The toolbar pass seeks to
exact frame boundaries (`start + k / 30` with start 0) and the browser can
show the previous frame for a time that sits on a boundary; the sample is
stamped with `video.currentTime` (the requested time), so the pose is one frame early. Mid-frame times
do not hit it.

**Proposed fix.** Seek to the middle of each frame (`+ 0.5 / fps`) in
`runPrecisionPass`, whose internals are frozen: needs approval. Check on
Safari and Chrome on devices first.

**Severity:** low (a one-frame lag on a third of samples, smoothed).

## 054 — For 1–2 s after Cancel during the export's analysis, the Skeleton switch reads "AI Track is running" — FIXED (export-panel fixes)

**Symptom.** Cancel returns the panel to idle at once (137 ms, production
build), but the pass stops only after the frame it is detecting (~1.4 s in the
test browser). Until then the page's AI Track state is still "running", so the
Skeleton switch shows "AI Track is running. Wait for it to finish, then
export." and is off; Export in that moment would save the video without the
skeleton.

**Root cause.** `skeletonExportStatus` treats any running pass as someone
else's once the panel is no longer analyzing; the cancelled pass is the
panel's own, winding down (`runPrecisionPass` checks the abort flag between
frames).

**Proposed fix (panel only).** Remember that the running pass is the panel's own
until `analyzeRange` settles, and show "Stopping the analysis…" with Export
disabled meanwhile.

**Severity:** low (a short, self-clearing state).

**Fixed.** Cancel during the panel's own analysis sets a "stopping" flag until
`analyzeRange` settles: the switch reads "Stopping the analysis…" and Export is
disabled (`skeletonExportStatus(…, stopping)`). Measured at 375 px: "Stopping
the analysis…" 6 ms after Cancel, back to normal at 1.4 s, "AI Track is
running" never shown.

## 055 — Uploaded video black until Play (iPhone) — FIX IN PR #94, to confirm on the device

**Symptom.** After uploading a video in /analysis the video area stays black
until Play.

**Root cause (code + platform behaviour; not reproducible in the test
browser).** The only thing that asks for a first frame is a tiny seek
(`currentTime = 0.001`) in the `loadeddata` handler, gated on
`readyState >= 2` (`app/analysis/page.tsx`, the `videoSrc` effect). Desktop
Chromium decodes the first frame on its own (`preload="auto"`), fires
`loadeddata`, and shows the picture — measured: brightness 128–132 of 255 in
the picture at 0.4 s after upload, 1280 px and 375 px. iOS Safari does not
decode a frame of a paused, never-played video: it stops at HAVE_METADATA, so
`loadeddata` never fires, the seek never runs and nothing is painted. With the
page's `loadeddata` listeners suppressed in the test browser (that iOS
condition), the seek indeed never ran (time stayed 0.000).

**Fix.** The same tiny seek also runs on `loadedmetadata` (only while paused at
0), for slot A and slot B. Every way a file enters /analysis (upload, drop,
Recording Hub / capture result, stream URL) goes through these effects; YouTube
and embeds do not. Measured after the fix: the seek runs at `loadedmetadata`
with or without `loadeddata`; one seek only; play, pause, seek and frame-step
unchanged; re-upload shows the new first frame; the skeleton overlay draws.

**Severity:** high on iPhone (the coach sees nothing after upload).

**Round 2 (PR #94: the seek alone did not fix Vin's iPhone).** The first-frame
code is now `lib/firstFrame.ts ensureFirstFrame`, layered, each step checked
with readyState ≥ 2 and a drawImage that paints pixels, stopping at the first
that works: S2 media fragment `blob:…#t=0.001` on the element's src (state,
revoke and the export keep the raw URL); S3 preload="auto" (already set on
both analysis videos, so no extra `load()`); S1 the seek to 0.001 on
loadedmetadata; S4 "prime": muted play() → pause() → seek back to 0.001, with
the play/pause/playing/timeupdate/volumechange events of that play swallowed in
the window's capture phase so no app listener runs (pose loop, playback UI,
A/B sync, return-to-live), muted restored; S5 the first tap on the video panel
retries S1 + S4 inside the gesture. `webkit-playsinline` added next to
`playsInline`. The paint switch, Canvas and the pose worker are untouched.
`/analysis?vdebug=1` shows a read-only box with the video's events, state and
which strategy ran and how it ended; nothing renders without the flag.

**Measured (Chromium, production build).** Plain: stops at S1 as before.
Simulated iOS (readyState held at 1 until the video really played, page never
sees loadeddata/canplay): S1 fails, S4 decodes the frame. With play() also
rejected without a gesture: S1 and S4 fail, the box says it waits for a tap,
the tap decodes it (S5). In both, the prime's play/pause reached the window
(positive control) but no listener on the element; the Play/Pause button kept
one look (a real play adds the second); muted restored; video B not started.
Play/pause/seek/frame-step, re-upload and the skeleton overlay unchanged.

**Round 3 — regression: "Could not load this video file" (Vin's iPhone, Chrome
for iOS / WebKit, PR #94 preview).** Uploading from the camera roll failed.

*Root cause (by code + simulation; WebKit not available here).* Round 2 put a
media fragment on the upload's blob URL (`src="blob:…#t=0.001"`, S2). It was the
only change to how the file LOADS; everything else ran after metadata. When a
blob URL with a fragment is refused, the element fails with MediaError 4 at
readyState 0, and the page's `error` handler shows exactly that message
(`app/analysis/page.tsx`, slot A effect). Reproduced in Chromium by making any
fragment-carrying blob src fail: same message, same state (rs 0, ns 3, code 4).
The other strategies were checked: S3 called `load()` only if `preload` was not
"auto" (never on this path); S1/S4/S5 run only after metadata and never touch
the src; nothing else assigns the src (React sets it once).

*Fix.* The src is the raw URL again, set once, as on main (fragment helper
removed). S3 removed: nothing writes `preload` or calls `load()`. Kept: S1 seek,
S4 muted prime, S5 tap retry, only on an element with metadata and no error,
each wrapped in try/catch. Safety net: an `error` after one of these touched a
video that HAD reached readyState ≥ 1 is ignored (logged under ?vdebug=1); any
other error is shown exactly as on main. The ?vdebug=1 box sits below the iPhone
status bar (`safe-area-inset-top`; the page draws under it with
viewport-fit=cover, which likely hid the box at `top: 4px`) and is also shown
inside the "Could not load" panel, with MediaError code + message,
readyState, networkState, src type (blob/stream, "#frag" if a fragment), how
many times the src was set, and the last strategy.

*Measured (Chromium, production build).* With fragment blob URLs forced to
fail: the upload now loads (rs 4, src set once, no fragment), first frame by S1.
A synthetic `error` after S1 ran: ignored, no message. A corrupt file: the same
message as main (rs 0, code 4), with the diagnostic in the panel. iOS
simulations as in round 2: S1 / S4 / tap still give the frame; muted restored,
pose worker not started (0 messages), video B not started. Upload, re-upload,
play/pause/seek/frame-step and the skeleton behave as on main.

## 056 — Arrow keys on the export trim bar also frame-step the analysis video — FIXED (PR #97 round 2)

**Found:** 2026-10-19, testing snapshot holds (Chromium, production build).

**Symptom.** With a trim handle focused in Metrics → Generate, each ArrowLeft /
ArrowRight moves the handle AND steps the analysis video behind the panel one
frame (10 presses: 5.5 s → 5.83 s). In SNAPSHOT mode that takes the playhead off
the snapshot, so the page leaves the snapshot (its edits are saved first, so
nothing is lost) and the Drawings switch changes from the snapshot line to "No
drawings on the video" while the panel is open.

**Root cause.** `components/TrimRangeBar.tsx` `onKey` calls `preventDefault()`
but not `stopPropagation()`. The frame-step shortcuts listen on `window`
(`components/PlaybackControls.tsx:100-114`, `components/PreciseTimeline.tsx:868-874`)
and only skip INPUT/TEXTAREA targets, not a `role="slider"` div or an open modal.

**Fault assessment.** Pre-existing since the trim bar (PR #92); not caused by
the holds. Pointer/touch trimming is not affected (phones are unaffected).

**Proposed fix.** In `TrimRangeBar` `onKey`, call `e.stopPropagation()` when a
key is handled (one line; the shortcuts are bubble-phase `window` listeners).
Needs approval (outside this task).

**Severity:** low (keyboard only; desktop).

**Fixed (PR #97 round 2).** The export dialog stops every key except Escape from
propagating (`onKeyDown` on the dialog root), so neither the trim arrows nor
Space on a focused button reach the page's window shortcuts. Measured: 10 arrow
presses on the trim start, main video stayed at 2.500 s, SNAPSHOT mode kept.

## 057 — Snapshot holds on iPhone: "Export produced an empty file", media t stuck at 0.000, drift — FIX IN PR #97 round 3, to confirm on the device

**What.** A hold pauses the detached, hidden export `<video>` and seeks it to
the snapshot's time (`lib/cropExport.ts startHold`). On Vin's iPhone (vdebug
log), the media time read 0.000 during the hold, the audio drifted −1.21 s,
and one export ended with "Export produced an empty file".

**Root cause (code read + Chromium mock; the iPhone itself not measured).**
Three gaps in the pre-fix code:
- the hold was painted only from the paused video (`paint` needs
  `readyState ≥ 2`), so a video that drops its frame paints nothing for the
  whole hold;
- `play()` after the hold was called once and never checked, so a rejected or
  ignored `play()` left the video paused for the rest of the render, with
  audio running on (the drift);
- only a 0-byte file was refused, so a render that painted nothing could
  "succeed".

`holds.mjs IOS=seek` makes the hidden video in Chromium ignore seeks while
paused, read t=0.000 with no decodable frame while paused, and reject the
first `play()` after each pause. On the pre-fix build the file has 1.55 s of
video (48 frames, stopping just before hold 1) under 18 s of audio, with no
holds. `IOS=dead` (never a decodable frame) gave a 124 KB "successful" file
with 0 painted frames.

**Fix.**
- The hold paints a copy of the frame taken when it starts, or the last frame
  drawn. It is replaced by the exact frame only if the seek lands
  (`holdSeekLanded`), and the seek is never retried.
- After the hold, a video that lost its place goes back to the hold's time
  (`holdResumeSeek`). `play()` is retried every 0.5 s until media time moves
  (`resumeAction`), and after 4 s the export stops with a clear message.
- The Metrics export refuses a render with no painted frame (after 4 s, or at
  the end) with "Export failed: no video frames were recorded…"
  (`emptyExportError`).
- Progress uses the hold's time while the video's clock is not trusted.

Measured on the fixed build: see the PR #97 round 3 report.

**Check on a phone.** Export with two snapshots and ?vdebug=1:
- each hold shows the snapshot's frame (or one frame from it) with its
  drawings and pose;
- the video continues after each hold;
- the log shows "seeked" or "holding the last drawn frame", then "playing
  again";
- no empty file.

**Severity:** medium until checked on an iPhone.

## 058 — iPhone: "the app zoomed in and became unusable" — FIX IN PR #97 round 2, to confirm on the device

**Found:** 2026-10-20, Vin, PR #97 preview, Chrome for iOS, after drawing on a snapshot.

**Causes found in code (which one Vin hit is unknown until the ?vdebug=1 box is read):**
1. *Browser pinch on the video.* Only the precision tool blocked WebKit's page
   pinch on the canvas (`gesture*` / two-finger `touchmove`, components/Canvas.tsx
   precision effect); with any other tool a two-finger touch on the video zoomed
   the canvas AND could zoom the whole page. The viewport had no maximum-scale.
2. *Text tool focus zoom.* The label textareas used the label's own font size
   (often < 16 px at phone scale); iOS zooms the page on focusing such a field
   and does not zoom back.
3. *Canvas zoom jump.* The canvas pinch multiplies by finger distance ratio; two
   fingers landing 10 px apart (a drawing finger plus an accidental touch)
   reached the 500% cap with a small spread (measured 10→110 px: 500%).
4. *No reachable way back.* At 375 px with the iOS "Add to Home Screen" banner
   showing, the bottom-right − and ⌂ were under the banner (measured: tap on ⌂
   did nothing).

**Fixed.** (1) every tool: two-finger `touchmove` on the canvas and `gesture*`
started on the canvas are prevented (non-passive), /analysis gets
`maximum-scale=1, user-scalable=no` (other pages unchanged) and
`touch-action: manipulation` (no double-tap zoom); (2) the textareas render with
a ≥ 16 px font scaled down to the same size; (3) pinch distances below 60 px count
as 60 px (10→110 px now gives 183%; normal pinches unchanged); (4) while the
canvas is zoomed a "⌂ Reset zoom" pill shows top-left under the top bar (one
tap, measured on top and working at 375 px). The ?vdebug=1 box now shows the page
zoom (visualViewport.scale, innerWidth / vv.width), the canvas zoom %, touch /
gesture counts and the last pointerdown target.

**Not verifiable here:** a real WebKit page pinch (Chromium's emulated pinch did
not zoom the page on either build). **Severity:** high on iPhone.

## 059 — Metrics export: the Drawings switch was dead in SNAPSHOT mode — FIXED (PR #97 round 2)

**Symptom (Vin, iPhone).** With a snapshot selected and drawn on, only Skeleton
could be switched on; Drawings did nothing.

**Root cause.** By design in round 1: in SNAPSHOT mode the switch was disabled
("The drawings on screen belong to a snapshot…"), and its 28 px switch was the
only touch target.

**Fix.** Rule: Drawings = the drawings on screen (live, or the selected
snapshot's), on every frame outside holds; Snapshots = each snapshot's own
drawings + pose in its hold. Usable whenever there are drawings; disabled only
with none, saying so; the line states what is exported. Default on in LIVE, off
in SNAPSHOT. The whole row (≥ 44 px) toggles. Measured at 375 px: SNAPSHOT +
Drawings on → the snapshot's line in 100% of frames outside and inside the hold.

## 060 — Snapshot drawings in export holds misplaced on iPhone (drawingsBox from getVideoBounds) — FIXED (PR #97 round 2)

**Found while testing 059** at 375 px, device pixel ratio 2.

**Root cause.** PR #97 stored `drawingsBox` from Canvas `getVideoBounds()`, which
is BACKING-STORE px (× devicePixelRatio) with the canvas zoom/pan applied — it
exists for `captureFrame`'s crop. Strokes live in logical, unzoomed px
(videoBoundsRef). On a 1× desktop with no zoom the two agree, which is all round
1 measured. On an iPhone (2×/3×) the box was 2–3× too big: measured at 375 px,
dpr 2: getVideoBounds (0, 634.8, 630×354.4) vs the picture (0, 317.4, 315×177.2).

**Fix.** The page takes the box from `drawExportOverlay`'s capture (the box the
canvas and the export use; `strokesBoxOf`). Measured at 375 px, dpr 2, snapshot
line drawn at video px 300–500 / y 300: old build — not in the hold frame at all;
new — x 292–507, y 292–307.

**Class of mistake:** see LESSONS_LEARNED 019. **Severity:** high (every iPhone).

## 061 — Frozen skeleton in the export (Vin, iPhone) — OPEN: panel analysis DISABLED for the release (workaround: AI Track from the toolbar)

See the PR #97 round 2 report for measurements. Code read: outside holds the
skeleton is always the baked track by media time (`lookupBakedPose`, mode-free);
only the AI Track pass writes tracks and it detects from video frames. Chromium,
snapshot selected: the exported skeleton follows the stored track (with and
without a prior AI Track). Most likely iPhone path: the page zoom of 058 hid or
covered the analysis video while it was analyzed (the 052 mechanism: iOS hands
the detector a stale frame). Now: the analysis is not started on a zoomed page
(message), 058 prevents the zoom, and ?vdebug=1 logs, during the export, each
hold's seek and `play()` result, the media time once a second, and which pose
each second draws.

**Round 3 (Vin, iPhone, plain LIVE mode, Snapshots and Drawings off).** The
guard stopped the panel's analysis with "129 poses in 4.4 s · motion 0.0% ·
repeated 100%", while the toolbar AI Track at 0.5× (the same `'fast'` pass) on
the same video and phone worked. So the snapshot and zoom paths above were not
the cause.

*Round 3 hypothesis — DISPROVED on the device.* It was that the panel lacked
the toolbar's second reader of each seeked frame (the Skeleton pose loop's
`createImageBitmap`). Round 3 turned that pose loop on for the panel's
analysis, with a 15 s model wait. On Vin's iPhone (commit 0c937011) the panel
still gave "91 poses in 3.1 s · motion 0.0% · repeated 100%". It finished
faster than real time, and the export got slower. The Chromium mock had
"reproduced" the phone's numbers only because it was built from that same
hypothesis (LESSONS_LEARNED 020), so it proved nothing about WebKit. Round 3's
override and wait are removed.

*Round 4 (this change).*
- **Same handler.** The panel's analysis calls the toolbar AI Track's own
  handler: `runAiTrackRange`, which `handlePrecisionTrack` now calls with its
  own range. It runs `'fast'` (the toolbar's 0.5×) on each untracked part of
  the trim range. Toolbar behaviour and AI Track scope are unchanged.
- **Real Skeleton switch.** If Skeleton is off, it is turned on the way the
  toolbar's Skeleton button does (`setSkeletonOverlayPaused(false)` +
  `setSkeletonOn(true)`) and left on. The analysis starts once the page has
  rendered with it on; there is no model wait.
  (`lib/exportOverlay.ts analyzeForExport`, unit-tested.)
- Progress, Cancel and the frozen-track guard are unchanged.
- **On-device log (?vdebug=1, "analysis" lines, `lib/analysisFrameLog.ts`),**
  written by the panel's call from outside the pass. Every 10th seek it logs
  the video's currentTime, the mediaTime of the next frame the browser
  presents (requestVideoFrameCallback), and the wall time. It ends with
  "analysis end: N seeks in M ms". The log keeps up to 60 of these lines
  apart from its 80 others: with ?vdebug=1, the per-seek 'seeked' event lines
  of the first-frame diagnostics would otherwise push them out.
  - currentTime advancing while mediaTime stays put: the browser is not
    presenting the seeked frames.
  - Steps much shorter than a frame decode: the seek did not wait for a frame.

*Chromium (a functional check only, not evidence about WebKit):* see the PR
#97 round 4 report.

**Needs the iPhone.** Whether the panel's export now has a moving skeleton.
If not, the "analysis" vdebug lines from that run.

**Round 4 on the iPhone — still frozen; panel analysis disabled for the release.**
With the panel calling the toolbar's own handler and Skeleton on, the panel's
analysis took ~118 s on the phone and then failed the guard: "64 poses in 2.1 s
· motion 0.0% · repeated 100%". The vdebug line read "analysis end: 0 seeks in
118357 ms": the 'seeked' event the log listens to never fired on the phone,
while the toolbar AI Track on the same phone and video works. The cause is
unknown (the log shows only that the panel's pass saw no 'seeked' on that
element).

*Workaround (release).* `PANEL_SKELETON_ANALYSIS = false`
(`lib/exportOverlay.ts`; comment "V2/Saturday: panel analysis frozen on
iPhone"). The panel never starts its own analysis:
- a baked track covers the whole export range: "Include skeleton" is available
  and on by default, and the export uses the track (unchanged);
- otherwise (none, or only part of the range): the switch is off and disabled
  with "Run AI Track from the toolbar first, then the skeleton can be
  included.", and Export is plain "Export", producing a video without skeleton.

The analysis code (`analyzeRange` wiring, `runAiTrackRange`, the frozen-track
guard, the vdebug "analysis" lines) is kept, behind the constant, for V2.

## 062 — Status messages stayed over the video for good (PC and iPhone) — FIXED (status toast lifetimes)

**What.** The top status toast (`processingStatus` in `app/analysis/page.tsx`,
about 90 `setProcessingStatus` sites) only ever cleared "Skeleton ready…".
"AI Track ready…", "Loading precision tracking model…", "AI Track found no
skeleton…", "Skeleton analysis cancelled" and the rest stayed until another
message replaced them, taking space over the video.

**Fix (`lib/statusToast.ts`, one effect, no change to what the messages say).**
- info / success (ready, cancelled, cleared, plain guidance): gone after 4 s;
- errors (failed, could not, found no skeleton, stopped…): a ✕ close button,
  and gone after 10 s;
- progress ("…", "42%"): stays while an AI Track or a recording task runs;
  with none running it goes after 8 s;
- a 0.4 s fade before removal.
The kind is read from the message text (`statusKind`), so a new message needs
no change; a message that matches neither the finished nor the progress
patterns is treated as an error (close button, 10 s), so it cannot vanish
unread.

**Not changed (own lifetime, task-bound with their own Cancel/OK):** StroMotion
processing and region-select toast, the angle-differential prompt, the
recording pill and "Processing your video" banner, the embed-capture error
(`captureError`, with Retry), the foot-line "OK" notice, the on-video
"Preparing the skeleton…" hint (disappears when the model is ready), and the
export panel's own messages.

## 063 — Slow-motion export: not checked on an iPhone — OPEN (risk)

The Speed row (METRICS_EXPORT.md, "Speed and sound") records the hidden export
video at playbackRate 0.5 / 0.25 / 0.1. Unit-tested (speed snapping, output
length, estimate, progress, sound rule, fallback order, probe rule); not run in
a browser and never on iOS. Unknown on iOS Safari: whether a detached hidden
video honors rates below 0.5 (the probe is meant to catch a clamped or ignored
rate), whether the rate survives pause/seek around holds (every `play()` sets
it again), and whether the 1.2 s probe is long enough to tell. A wrong guess
costs a fallback to a faster speed with a note, not an empty file. Also not
measured: render time at 0.1× (real time: a 10 s range takes about 100 s) and
the phone's memory for a long slow export.

## 064 — Toolbar AI Track analyzed the whole video even with a section selected — FIXED (AI Track section choice)

**What.** `handleOpenPrecisionTrack` offered the timeline section only when
`metricsTrimUserAdjusted` was set (a handle drag). A section that came from
the snapshots' default span, or any case where that flag was not set, ran on the
whole video, which is slow, while the export needs only the section.

**Fix (`lib/aiTrackScope.ts`, `components/PrecisionTrackDialog.tsx`, the page's
open/confirm handlers).** The section is the timeline's `metricsSectionStart/End`
(the same range the Metrics export panel's "Use section" and its Skeleton
coverage check use, tolerance 0.05 s). When it is shorter than the video the
AI Track dialog shows "Selected section (0:SS)" (default) and "Whole video";
with no section, or one that spans the clip, it shows "Tracking the whole video"
as before. The choice is not remembered between runs. `handlePrecisionTrack`,
`runAiTrackRange` and `runPrecisionPass` are unchanged.

**Needs the iPhone.** Dragging the handles, running AI Track on the section,
then opening Generate: the Skeleton row should read "Skeleton ready." for the
panel's "Use section" range.


## 065 — After AI Track on a section, the export panel's "Include skeleton" could not be turned on — FIXED (PR #100 follow-up)

**What (Vin, preview of PR #100).** The panel started on the whole video. A
track made for the timeline section does not cover the whole video, so with the
panel analysis switched off (KNOWN_ISSUES 061) the Skeleton row was disabled
("Run AI Track from the toolbar first…") although AI Track had just been run.
The coach had to know to press "Use section". Reproduced in Chromium: after a
section track (2.59–6.02 s of a 9 s clip) the panel read 0:00–0:09, Skeleton off
and disabled; after "Use section" it read 0:02.6–0:06.0, "Skeleton ready."

**Fix.** The panel starts on the section when AI Track covered it and not the
whole video (`defaultExportRange`, `lib/aiTrackScope.ts`); otherwise it starts
on the whole video as before. And when a track covers only part of the range,
the row says so ("AI Track covers 40% of this range. Choose “Use section” if
you tracked a section, or run AI Track on this range…") instead of asking for a
track that is already there.

**Second report, same test: "AI Track went over the beginning of the video up
to the end of the selected area".** Not reproduced with both handles moved: the
pass visited only the section. See the PR comment for the case with only the
end handle moved.

**Round 2 (Vin, PR #100 previews, iPhone): "AI Track started from the beginning
again", the live skeleton "going crazy" during the pass, and on the second
preview "the page reloaded when I tried to generate".** Not reproduced.
Chromium at 375×812 with real touch events: both trim tabs drag, the dialog
offers "Selected section (0:02)" and "Whole video", and (desktop size) the pass
visits only the section. So the section reaches the dialog and the pass; what
differs on the phone is unknown. Added for the next phone run (`?vdebug=1`,
"analysis" lines): the range the run was asked for and the timeline section the
page held ("AI Track asked: section 2.587–6.021 s (balanced; timeline section
…)"), then every 10th seek of the pass (video time, presented frame time, wall
time). The live skeleton during a pass is the live pose detector reading each
stepped frame (not changed by these PRs); the reload is unexplained (iOS reloads
a tab that runs out of memory; the Generate render itself was not changed by
PR #100).


## 068 — Generate needed an AI Track, which cannot run on clips whose paused seeks are dead (iPhone)

**Symptom.** 720×1280 clip (first-frame strategy S4): paused seeks never fire
'seeked' (5 s, before and after the prime), so AI Track and the panel analysis
cannot work; live playback does, and the export itself plays the hidden video
in real time and draws frames. Generate still required an AI Track for the
skeleton.

**Change.** `lib/exportPose.ts`: while the export plays, the frame just painted
is copied to a scratch canvas (long side ≤ 512 px) and `detectFullPoseOnBitmap`
(stateless MediaPipe full, feet included — the AI Track bake's model) runs on
it. Detection is synchronous on the main thread, so: one at a time, the next
no sooner than 3× the median detection time (≥ 30 ms), the latest pose drawn
in between (moved on by its own velocity ≤ 80 ms, dropped after 0.6 s of media
time). Smoothing is causal (One Euro), so numbers are close to, not identical
with, an AI Track's centred smoothing. Hybrid: a covering AI Track is used as is
(`Canvas.drawExportOverlay` `opts.livePose` only fills where the baked track has
nothing). Snapshot holds are unchanged (their stored pose). The model is loaded
before the render starts (20 s limit, clear message); no pose in ~4 s of
rendering stops the export with a closable message. The paint loop passes the
export video as an optional 6th argument to `drawOverlay` (`runOverlay`);
exports without an overlay (Recording Hub) call nothing, as before.
`PANEL_SKELETON_ANALYSIS` stays false, the baked-track path and the panel
analysis code are untouched.

**Not measured (iPhone only).** Detection time and main-thread duty on the
device, the output frame rate with the skeleton on, how the live pose looks at
1×/0.5×/0.25×/0.1×, MediaPipe on a canvas copy from this export, memory with the
live landmarker also loaded. At 1× the pose lags by up to the detection time
(about 2 frames); the vdebug `export pose:` lines give detections, median ms,
frames that reused the last pose and the speed. Angle numbers and the data
column are still never exported.

## 069 — In-render skeleton detection froze the exported video and lagged (iPhone) — replaced by analysis by playing

**Symptom (PR #107 first version, 720×1280 S4 clip).** At 1× the skeleton did not follow the player; at 0.1× it followed but the exported video froze and stopped very often.

**Cause (from the design, not yet measured on the phone).** MediaPipe's `detect` is synchronous on the main thread; the export paints and records on the same thread, so every detection stalled the picture, and at 1× the pose was a detection late and sparse (068).

**Change.** The in-render detection (`LIVE_EXPORT_POSE`, `lib/exportPose.ts`, `Canvas` `opts.livePose`) is kept but OFF. Where no AI Track covers the range, `EXPORT_ANALYZE_BY_PLAYBACK`: a first pass (`lib/playbackAnalysis.ts`) plays the clip muted in a hidden element at 0.25× (stepping down to 0.15×/0.1× when more than a quarter of the frames find the detector busy), detects every presented frame (stateless MediaPipe full on a ≤1024 px copy) at the frame's own media time (requestVideoFrameCallback), and stores the poses through the existing bake storage (`finishBakeCapture`: centred, zero-lag smoothing, like an AI Track). The existing self-check (`checkAnalyzedTrack`) runs on it. The export then renders as it always did, with no detection in the render. No seeks except one to the start, so it does not depend on paused seeks. The result is an AI Track section: later exports and the on-screen skeleton use it. After the analysis the panel shows "Skeleton analyzed: N poses over X s in Y s (played at R×)" and vdebug has `export pose:` lines.

**Costs and limits.** Adds about 4× the range's length (plus start-up) to Generate. The playback analysis needs the tab visible (it pauses when hidden). Cancel keeps parts already analyzed. Not measured on a phone: detection time per frame, whether 0.25× holds, quality against AI Track.

**Open (069 follow-up): the exported skeleton was FROZEN on the iPhone (S4 clip).** Measured on the mp4: the torso centre stayed at one point (±0.3 px) over 8.5 s. Candidates (read from the code, not yet decided): (1) the detector was fed the same picture each time (slow-rate playback of a hidden element presenting no new frames; the export probes its rate, the analysis does not), (2) wrong timestamps in the stored track, (3) the export's own `video.currentTime` stuck during the render. Note: the self-check `checkAnalyzedTrack` runs on the analysis path and would fail a frozen stored track as 'static'; it did not stop this export, so either it did not run or the stored track moves and the freeze is in the render.

**Diagnostic added (no fix).** Log slot `trace` (own quota of 100 lines in the vdebug box): the rate set/read and rVFC support; per analyzed sample (first 5, every 15th, last 3) index, `meta.mediaTime`, `video.currentTime`, `presentedFrames`, a hash of the 32×32 grey scratch canvas the detector gets, a hash of a direct read of the video, a hash of six landmarks, the observed playback rate; a summary (samples, first/last time, distinct times/pixel/keypoint hashes); the stored track (samples, start–end); whether the frozen-track guard ran and what it returned (ok, reason, posesPerSec, motion, repeatShare); the stored lookup of the left wrist at 5 times; in the render, once a second the export `video.currentTime`, the lookup time and the left wrist from `lookupBakedPose`; and the render-time guard's steps/verdict. The panel shows one line after the export: "trace: pixel hashes N, keypoint hashes M, stored samples K, render clock moved yes/no". How to read it: pixel hashes ≈ 1 with distinct times → frozen input (1); pixel hashes vary but keypoint hashes ≈ 1 → detector/canvas upload; both vary but the stored lookups are constant → storage/timestamps (2); render clock "no" → (3).

**069 follow-up — iOS play() permission (iPhone, PR #107 with trace).** Analysis by slow playback WORKS on the S4 clip (101 poses, 101 distinct pixel and keypoint hashes; the frozen skeleton of the earlier run was not reproduced with the trace build). The failures were iOS refusing play() outside a tap: run 1 the analysis' play() threw NotAllowedError (0 samples); run 2 the analysis ran but the export started ~15 s later without a tap (export video paused, "no frame painted in 4000 ms"); run 3 (track already stored, export started straight from the tap) worked (clock moved, 233 frames, guard ok).

**Fix.** (1) When the skeleton must be analyzed, the analysis player is created and `play()` is called as the first thing in the Export tap, before anything is awaited (`openAnalysisSession`, `lib/playbackAnalysis.ts`; it uses the page's own video URL, so no fetch comes first, and it loops until the analysis takes over, so waiting for the model does not run it to the end). It is not paused between ranges. If play() is refused (`NotAllowedError`) the button reads "Tap to start the analysis" and the next tap starts it again (no failure message). (2) After the analysis the track is stored and the panel says "Skeleton ready - tap Export."; the render starts from the next tap (the first tap only analyzes; its button reads "Analyze skeleton"). (3) If the render's play() is refused (no frame painted in 4 s), the panel shows "Tap to retry the export" and the next tap renders again instead of a failure message. Detection, smoothing, the frozen-track guard, the trace lines, runPrecisionPass, drawSkeletonOverlay, the foot line, StroMotion and the Recording Hub are unchanged.

**Not measured.** Whether iOS keeps allowing the analysis player (started inside the tap) to keep playing for the whole analysis, and whether a refused play() always shows as NotAllowedError.

---

## 070 — In-app Reports (`REPORTS_IN_APP`): how it works and what is not covered yet

**Found:** 2026-10-27, while building the in-app Reports pages. Recorded as a feature note, not a defect.

**The switch.** `REPORTS_IN_APP` in `lib/featureFlags.ts` (currently `true`). On: saving a report writes only to the app, the Google Docs write is skipped, labels say "Save to report", the player profile opens `/players/[id]/reports` and hides the two Google Doc buttons. Off: every save writes the Google Doc exactly as before, with the old labels and tour texts. Nothing of the Docs flow was deleted: `app/api/players/[id]/google-doc`, `app/api/google/report`, `create-document`, `upload-image`, `ensurePlayerDoc` / `insertSessionAtTop` in `app/api/players/[id]/entries/route.ts`, and `lib/export/exportService.ts` all remain. The Generate and Motion Layer "Export Google Docs report" buttons are not behind the switch and still write Docs.

**Where things are stored.**
- Report text and structure: Supabase `player_entries` (`category` `technique` or `match`, `body_text`, `youtube_url`, `screenshots`, `metadata`). Decoder `sections` are stored in `metadata.sections`; a manual match in `metadata.manualMatch` (every logged point, board, notes); measurements in `metadata.measurements`. The entries route stores `sections` always, whatever the switch (`lib/reports/entrySections.ts`).
- Screenshots: the coach's own Google Drive (`/api/google/upload-image`, anyone-with-link). If the Drive upload fails for any reason the image goes to the public Supabase bucket `player-assets` (`<uid>/screenshots/…`) and the save message says why. Images are never copied between the two.
- Videos: the coach's YouTube channel; the report embeds them and always shows a "Watch on YouTube" link.
- The report pages (`lib/reports/deriveBlocks.ts`) are built at read time: all `technique` entries of one player on one local day form one "Technical analysis" report, screenshots in the order taken; each `match` entry is its own report. No new table, no migration.
- Report images load from Drive, then Drive's image host, then the entry's Supabase copy, then an "Image unavailable" tile with an open link.

**Not covered yet.**
- Share links (a report can only be read by the signed-in coach; players and parents cannot open it).
- Editing blocks (reports are read-only; notes cannot be added or changed in the page).
- Report types beyond Technical and Match, and coach-created types.
- The full profile layout (age, height, UTR, diet, exercise plan).
- Comments and a Docs-free export (the PDF download exists only for manual matches).
- Entries saved before this change have no `metadata.sections` and no `metadata.decoderReport`; a decoder entry from then shows its plain-text summary only.
- Decoder reports saved with the switch on store the full structured report (`metadata.decoderReport`: the chosen sides' `SideReport[]` including the SVG charts, plus the consistency warnings) and render through the same component as a manual match. The chart PNG upload to Drive is skipped in that mode (only the Google Doc needed it).
- The "Analysis Sessions" block is hidden on the player profile while the switch is on (code, `player_sessions` and the session routes/pages are kept).
- Not measured on real devices: Drive image loading from the report page, the YouTube embed under the app's `Cross-Origin-Embedder-Policy: credentialless` header, and real Supabase/Drive saves (the save flows are unit-tested against a mocked fetch, Drive and Supabase in `tests/saveScreenshot.test.ts`).
- The static tour screenshots (`public/tours/*`) still show the old Google Doc buttons; only the tour text follows the switch.

**Severity.** None (scope note).

---

## 071 — The first screenshot save for a brand-new player is slow

**Found:** 2026-10-28, reported by a coach (closed the page, retried; the second try worked).

**Symptom.** Saving a screenshot to a player with no Drive folders yet took far longer than later saves, with no feedback beyond a spinner.

**Verified root cause (read from the code; timings not measured).** `POST /api/google/upload-image` (`app/api/google/upload-image/route.ts`) resolves the destination on EVERY call, one Drive request after another: a `players` lookup, then `playerFolderChain` (`lib/google/drive.ts`: AngleMotion → Players → <Name>) and `Screenshots`, each a `files.list` search plus, when missing, a `files.create`. For a new player that is four searches and four folder creations, then `files.create` (the image), `permissions.create`, and a `players` update; on a cold serverless start the `googleapis` import adds to it. For an existing player the folders are found, so there are no creations. The client waits on that one request with no timeout or stage text. After an abandoned first try the folders already exist (the server finishes the request), which is why the retry was fast.

**What the abandoned attempt can leave.** The entry is created only after the upload response arrives in the same page, so closing the tab during the upload leaves an orphan image in Drive (and the folders), not a duplicate entry. A duplicate entry needs two saves to run: now blocked in the analysis app by a busy guard (`screenshotSaveBusyRef`). Folder duplicates are possible in theory: Drive's search can lag a fresh folder (`findOrCreateFolder` is check-then-create).

**Fix applied (client only).** A visible "Saving…" state with the current step (uploading, adding to the report), and after 20 s "Still saving, please keep this page open" plus a browser confirm before the tab is closed (`components/reports/SavingNotice.tsx`), in the analysis picker and the two report save modals. The analysis app ignores a second save while one is running.

**Not fixed (outside the allowed files).** The upload route should read `players.google_folder_id` (the route already stores it) instead of re-resolving the chain, and create the Screenshots folder once. Severity: medium (looks broken on a coach's first save).


---

## 072 — Screenshot saved to a brand-new player: no link, no report (phone test, PR #111)

**Found:** 2026-10-28, phone test. A coach created a player from the analysis app's picker and saved a screenshot; no "Saved to report" link appeared and the player's page listed no reports.

**What was checked (code + tests with a mocked fetch).** The id of the new player flows correctly: `handleScreenshotCreateAndSave` → `POST /api/players` → `{ player }` → `handleScreenshotSaveToPlayer(player.id, …)` → upload-image `playerId` and `/api/players/<id>/entries` use that id (`tests/saveScreenshot.test.ts`, "new player" cases). The plan gate is the same for creating and saving (`players` and `saveToPlayer` are both Pro, server-enforced). A logic error in that path was NOT found.

**What was found instead (silent endings, any player).** (1) Before saving, the handler called `supabase.auth.getUser()` (a network request); if that came back without a user (weak connection, expired token) the code fell back to DOWNLOADING the image and closing the picker: nothing saved, no message — and for "Create new player" the player had already been created. (2) Every other failure was reported only by a transient status toast. (3) A plan block (`canUseFeature`) only opened the upgrade sheet. (4) The picker card could not scroll, so on a short (landscape) phone screen the confirmation could sit outside the visible area. (5) The reports list treated the service worker's `{"error":"Offline"}` reply (HTTP 200) as "no reports". Which of these happened on the coach's phone is NOT proven.

**Fix (with `REPORTS_IN_APP` on; off keeps the old behaviour).** No network sign-in check before saving (the routes check it and a real error is shown); every failure and the "Not confirmed" case (2xx without a saved entry) is shown in a red message INSIDE the picker; a plan block is checked before a player is created; the new player is added to the picker list so a retry picks them instead of creating a duplicate; the picker scrolls; the reports list and profile read `no-store` and show an offline/error state instead of "no reports". The back bar is now `position: fixed` under the header (measured), not `position: sticky`.

**Severity.** High (a save that looks like nothing happened).

---

## 073 — Delete player: what it removes and what it cannot guarantee

**Added:** 2026-10-29 (PR #111). Feature note. `DELETE /api/players/[id]` + "Danger zone" on the profile (only with `REPORTS_IN_APP`). Not plan-gated. The coach types the player's name (checked again on the server); order: lookup through the session (RLS) → name check → read Drive ids and Storage paths → delete rows (`player_entries`, `player_sessions` cascade; stop on failure) → Drive trash (never permanent) → Storage removal → one result.

**Not guaranteed.** (1) Drive: the folder in `players.google_folder_id` and the two Docs are moved to the trash individually, but a folder created under an OLD player name (after a rename), screenshots uploaded to the shared `AngleMotion/Screenshots` or the Drive root (when the player folder could not be made), and anything the `drive.file` scope cannot see are not covered; a refusal is reported with the folder path to delete by hand. (2) Storage: only objects found through the player's sessions and entry image URLs, inside the coach's own folder and not used by another player's entry. (3) The live database was not inspected: other tables referencing `players` that are not in `supabase/migrations` would be missed. (4) Never run against a real Drive or database in tests; everything is mocked.

---

## 074 — Main video stuck: "playing" with t=0.000, seeks end at 0.000, no replay after the end (iPhone, ~1 load in 10)

**Found:** 2026-10-30, iPhone, Chrome on iOS 18.5 (WebKit), 1080×1080 local file. About 1 load in 10: steps/scrubs do not move the picture, Play resumes from the old spot, and after the clip ends it cannot be played again; refresh + upload again always cures it. `?vdebug=1`: `rs=4 ns=1 t=0.000 playing muted=false`, strategy `frame decoded (S4)`, repeated `event seeked | rs=4 ns=1 t=0.000 paused src=blob`.

**What the trace proves.** "playing" is `video.paused === false` read straight off the element (`videoStateText`, lib/firstFrame.ts), not the app's own flag; `t` is `video.currentTime`. So the ELEMENT reports playing with full data while its clock does not move and every seek ends at 0. No app code writes slot A's `currentTime` on `seeked`/`timeupdate`/`ended` (only the coach's seeks, AI Track's seek loop, snapshots, StroMotion and the replay, each on request); the A→B sync writes only slot B. That points to the element being wedged.

**Root cause: NOT proven** (no device here). Ranked: (1) a WebKit pipeline wedge after the S4 first-frame prime (muted play → pause within ≤ 890 ms → seek, on a never-played element) — this load ran S4; (2) overlapping seeks at load: the page's `paintFirstFrame` seek to 0.001 and the S1/S4 `nudge` seeks to 0.001, whose 700 ms timeout lets S4's `play()` start while a seek may still be pending; (3) an empty `seekable` range or unknown duration while WebKit still indexes the blob (seeks clamp to 0). The stuck trace line now records `seeking`, `dur`, `seekable`, `buffered`, `rate`, `ended` and the strategy, which separates (1)/(2) from (3).

**Change (detection + recovery, lib/seekWait.ts).** A `stuck: playing but t not advancing` line (playing, data available, rate > 0, page visible, time frozen for 1 s) and a `stuck: seek ended at the wrong time` line (a coach seek that did not move although another time was asked, or ended > 0.25 s from it, still wrong 300 ms later). Then, unless recording, AI Track, StroMotion processing, the Generate recording/replay or the export panel is running: pause, `load()` the same blob, restore the asked time and rate, toast "Video reset. Ready to play.". More than 2 resets in 60 s → "The video is stuck and could not be reset. Load the clip again to continue." Play on an ended video (or one parked within 0.05 s of the end) seeks to 0 first. Healthy playback never meets either condition.

**Not verified.** That a reload cures the wedge on the iPhone (it is what the refresh does); whether iOS shows a frame after the reload before Play (a 0.001 seek is used, as S1).

**Severity.** High (the coach has to refresh the page).

---

## 075 — Arrow line showed through/past the head; swing path stayed on for the whole video

**Found:** 2026-10-30 (coach report). Numbered 075 because 074 is used by PR #113.

**Arrows (fixed).** Arrows are drawn by `drawStroke` in `components/Canvas.tsx`, on the screen and in the generated video (`drawExportOverlay` calls the same `drawStroke`). The line ran to the tip with a round cap, so it showed past the tip (half the line width) and through a translucent head. The head was 14 px whatever the width, so at 12 px it was barely wider than the line. Now the line stops at the head's base, the head's area is clipped out of the line, and the head is `max(14, 2 × width)` long (the 14 px head is unchanged up to 7 px). The swing path's "arrow at end" uses the same geometry with its own size, `max(12, 3 × width)`, which is unchanged (`lib/drawingTools.ts` `arrowHeadGeometry`). The skeleton's own arrows (shoulder/hip/head/foot/racket) are a different function and were not changed.

**Swing path timing (fixed for V1).** Before this change no drawing had a time: strokes were `{tool, pts, color, …}` with screen points only, and the only time link was a snapshot owning its own strokes. Each swing-path click now records the main video's `currentTime` (`times`, parallel to `pts`). A finished path is drawn only between its earliest and latest click time, inclusive, with 1 ms tolerance (`swingPathVisibleAt`). This applies on screen, in the generated video (export media time; a snapshot hold uses the hold's own time, `h.at`), and when tapping to select. A path being drawn is always shown.

**Not covered.** Paths drawn before this change, and paths drawn on a YouTube/embed source (no video clock), have no times and are always shown, as before. The AI "draw swing from detection" path (`drawSwingFromSegment`) is unchanged: it has no click times.

**Severity.** Medium (visual).

---

## 076 — At the START of an AI Track section the skeleton moves before the player, then the player catches up and they move together; deferred until after V1

**Found:** 2026-11-09, iPhone (coach report, PR #158 preview). Clarified by the coach: it is a start-of-section problem of AI Track, the skeleton moves first, then the player reaches the skeleton and the two move together; the same was seen in generated video before. Seen in very short clips. Present before RTMPose and before the Foot Lines change.

**What that implies.** It lives in the baked track's first samples (it shows in playback and in Generate, which read the same track), not in the live display.

**Candidate tested, NOT reproduced on desktop.** At pass start `runPrecisionPass` takes a probe sample after `seekVideoTo(start)` (`app/analysis/page.tsx:1326`), which waits for `seeked` or 1.5 s but not for the painted frame, then tags the pose with `start`. If the old frame were still on screen the first sample would be the wrong pose. Measured in the real app (headless Chromium, desktop, VP9 640×360 `demo6.webm`, software GL, unlocked whole-video pass): playhead parked at 3.0 s (its pose differs 13.5 % of body height from the t=0 pose) before starting AI Track; the first baked sample matched sample 1 (0.0 %), sample 2 (0.2 %) and sample 3 (0.3 %), i.e. it was the correct t=0 pose, with no stale-frame sample. Caveat: the player is almost still at the start of that clip (steps 0.0–0.2 % per sample), so a small tag error would not show; and iOS WebKit paints seeked frames later than desktop Chromium (the iPhone panel shows `seek: frame not ready (rs=4, not painted), retrying`), so this says nothing yet about the phone.

**Still open (none verified):** a presented-frame vs requested-time offset on iOS at the first seeks; edge behaviour of the centred smoothing in `smoothBakedTrack` at the start of a track; the time tag of the first samples of a short section.

**How to capture it on the phone:** `…/analysis?debug=1&vdebug=1`, a short serve clip, run AI Track from the start; copy the panel lines `AI Track asked …` and the every-10th-seek lines (video time, presented frame time) plus COPY TRACE.

**Decision (architect):** after V1.

**Update 2026-11-15 — reported again (coach, iPhone screenshot of a generated video: "the skeleton always slowly joins the player"). Two code findings and one change.**

1. *Sample time tag ≠ frame time (measured, desktop).* The AI Track pass tagged every baked sample with the time it ASKED for (`video.currentTime` after the seek), not with the time of the frame the browser actually presented. `?vdebug=1` frame log, Chromium, VP9 clip, 30 fps sampling: presented `mediaTime` − asked time = −33 … +33 ms, mean about +14 ms (the presented frame is usually LATER), so the skeleton shows the pose of a slightly later frame: it leads the player, which is the symptom in this entry. Playback (`lookupBakedPose(video.currentTime)`) and Generate (`lookupBakedPose(mediaTime)`) read the track by time, so the tag is the only thing that sets the alignment.
2. *The first sample skipped the paint wait.* Every other sample waits for the painted frame (`seekTo`: `seeked` + one `requestVideoFrameCallback`; the iPhone panel shows `seek: frame not ready (rs=4, not painted)`), but the first one (the probe, which also seeds the crop tracker) waited only for `seeked`, after the longest seek of the pass.

**Change (`app/analysis/page.tsx`, `lib/analysisFrameLog.ts`, `lib/skeletonSwitches.ts`).** The first seek now has the same paint wait; samples are still tagged with the asked time by default; the new link switch `?tag=presented` tags them with the presented frame's own time (`mediaTime`, asked time where the browser gives none) for a phone experiment. `?legacy=1` keeps the old first-seek wait. Debug only (`?debug=1` panel): `AI Track first sample: asked … · video at … · readyState …` and `AI Track timing: presented frame vs asked time · mean … ms · max … ms over N samples`; the `?vdebug=1` log of the AI Track pass now also records its first 6 seeks (new optional parameter, the default keeps "every 10th").

**Not proven.** The measured offset is small on desktop (a fraction of a frame; and the browser gave a presented-frame time for only 35 of 181 samples, the rest hit the existing 300 ms fallback); whether it is the whole "slowly joins" effect on the iPhone is unknown. The `AI Track timing` line on the phone answers it: if mean/max there are tens of ms (and most samples have a frame time), run the same clip with `?tag=presented` and compare; if they are ~0, tagging was not the cause and the next suspect is the one still open (edge behaviour of the centred smoothing at the start of a track, and the crop tracker's first box). A/B on the phone: the same clip with `&legacy=1` and without (legacy also turns off the other skeleton changes).

**Severity.** Medium (visual accuracy at the start of a track).

---

## 077 — Page restarted on the FIRST AI Track run after loading (iPhone); second run fine

**Found:** 2026-11-09, iPhone, PR #158 preview: the first AI Track run reloaded the page (the coach loses everything and starts again); the second run completed. Same class as the Motion Layer refresh problem (Stage 2, M4).

**Not proven.** The restart reason is unknown: the next load should have shown the restart breadcrumb ("The page restarted. Reason: killed by the phone / a script error / a reload", `lib/restartBreadcrumb.ts`), but its text has not been captured.

**Measured on desktop, not a phone (headless Chromium, software GL, demo clip 640×360, sum of all browser-process RSS, one run each):**

| | live skeleton running | AI Track peak | after AI Track |
|---|---|---|---|
| default (RTMPose-t live) | 1302 MB | 2175 MB | 2097 MB |
| `?live=off` (MoveNet only) | 1111 MB | 2012 MB | 1987 MB |

So RTMPose adds about 160–190 MB resident here. It is never released while AI Track runs: `rtmLiveRef.current.eng` in `components/Canvas.tsx` is created once and no code disposes it (the bake only stops calling it, `useRtmposeLive` is false while baking). That is a hypothesis for the first-run kill (cold start loads MediaPipe heavy on top of the live engines), not a finding.

**Tried, no memory effect (2026-11-09):** branch `fix/rtmpose-release-on-aitrack` (`fda4ab24`, NO PR) disposes the RTMPose sessions when the bake starts and re-creates the engine afterwards (verified: after clearing the track the live panel shows `rtmpose ready in 395 ms` and det/s again). Measured on desktop, one run each, same script: AI Track peak 2247 MB / after 2158 MB with the release vs 2175 / 2097 without it (`?live=off`: 2012 / 1987), i.e. no reduction, within run-to-run noise. Likely reason, unverified: ORT's WebAssembly memory is never returned to the OS, so freeing sessions inside it does not lower the process size; only terminating the worker that owns it would. That needs RTMPose in a worker we create ourselves (a larger change), so the branch is parked, not proposed.

**Next step (needs the coach):** on the iPhone, first AI Track run after a fresh load with `?live=off` as the control (does it still restart?), and the restart breadcrumb text after a reload. Without that we do not know that RTMPose is involved at all.

**Severity.** High (work lost; first impression).

## 078 — Player pictures are public URLs (profile photos, timeline pictures, meal photos)

**Found:** 2026-11-14, while adding meal photos (player database PR E).

**Symptom.** A picture of a player can be opened by anyone who has its URL, without a login.

**Verified root cause.** The `player-assets` bucket is created public (`supabase/migrations/20260615140000_player_sessions.sql`, `public = true`) and every route stores `getPublicUrl(...)` (`app/api/players/[id]/photo/route.ts`, `app/api/share/[token]/route.ts`, `lib/players/mealPhotos.ts`). Paths contain three random UUIDs, so URLs cannot be guessed and the bucket cannot be listed without the coach's login (storage policies check the first folder = the coach).

**Fault assessment.** Pre-existing design, kept for meal photos so all player pictures behave the same. Acceptable while URLs stay private between coach and player, but a forwarded URL keeps working, and deleting the player's link does not revoke it.

**Proposed fix.** Make the bucket private and serve pictures through short-lived signed URLs, created by the server when it returns a profile, a timeline or a meal (coach routes with the coach's session, share routes with the service role scoped to the link's player). Touches every route that returns a picture and the existing stored URLs (store the path instead of the URL, or derive it), so it is a separate PR with its own migration and tests.

**Severity.** Medium (privacy; no listing possible, no guessing possible).

## 079 — Tracker entries could be filed under another player than their tracker's (RLS)

**Found:** 2026-11-14, by a new database test for the workouts migration (same pattern), then confirmed on the trackers migration with `tests-db/policy-scoping.rls.test.ts` (fails before the fix, passes after).

**Symptom.** A signed-in coach could insert or move a tracker entry with `tracker_id` of one of their trackers and `player_id` of another player (their own or another coach's).

**Verified root cause.** `20261114090000_player_trackers.sql`, policies `tracker_entries_insert_own` / `tracker_entries_update_own`: `exists (select 1 from public.player_trackers t where t.id = tracker_id and t.player_id = player_id …)`. Inside the subquery the unqualified `player_id` resolves to `t.player_id` (the subquery's table comes first), so the condition compared the tracker with itself and never checked the entry's player.

**Fault assessment.** Mine (player database PR C). Impact was limited: the row stays the inserting coach's (`coach_id` is checked), other coaches never see it (select policy), and every reader goes through the entry's own tracker (share routes and the timeline filter by the player's tracker ids), so nothing leaked or showed in the wrong place. Integrity hole, not a disclosure.

**Fix.** `20261114113000_fix_tracker_entry_policies.sql` re-creates both policies with the row's columns written with the table name (`player_tracker_entries.player_id`); the original trackers file carries the same corrected text so re-running it cannot bring the bug back. Every other player-database policy was checked for the pattern: the `players p where p.id = player_id` subqueries are correct (`players` has no `player_id` column); the new workouts migration had the same mistake in its log policies and was fixed before it shipped.

**Severity.** Medium (RLS integrity), fixed.

## 080 — Timeline videos showed as empty grey boxes on phones (coach profile and share link)

**Found:** 2026-11-14, reported from a phone (Samsung Internet) on a player's share link; the player saw the same.

**Symptom.** Every YouTube video in the player timeline rendered as a blank light-grey box. No player, no error, no way to open the video.

**Verified root cause.** The site sends `Cross-Origin-Embedder-Policy: credentialless` on every page (`next.config.js`, needed for the analysis engine). Under it, Chromium-based browsers refuse to render a cross-origin frame unless the framed page sends its own COEP header (YouTube's embed does not) or the frame carries the `credentialless` attribute. The timeline frame (`components/players/history/HistoryFeed.tsx`, and before it the share-link timeline since #177 and `PlayerTimeline.tsx`) had neither. Reproduced in Chromium with two local origins: the plain frame stays empty, the `credentialless` one loads. The report pages already handled this (`components/reports/VideoBlock.tsx`, `lib/trustpilot.ts` documents the same mechanism). Uploads are `unlisted`, so privacy was not the cause.

**Fault assessment.** Mine (share-link timeline #177, carried into the universal timeline #192). The fix pattern already existed in the repo and was not reused.

**Fix.** The timeline renders videos with `VideoBlock` (frame marked `credentialless`, plus an always-visible "Watch on YouTube" link for browsers that still block it). Regression check: `scripts/local-stack/e2e/video-embed.e2e.mjs` (stubs the YouTube embed with a page that, like YouTube, sends no COEP header; fails before, passes after).

**Same pattern elsewhere (not changed).** `app/analysis/page.tsx` generic URL embeds (`genericEmbedSrcA/B` frames) have no `credentialless` attribute either. They live in the protected analysis surface, so they were left alone; check whether they show the same blank frame for non-YouTube links before deciding.

**Severity.** High (user-visible, every timeline video), fixed.

## 081 — AI Track skeleton showed limbs crossed in an X (each knee/elbow joined to the opposite ankle/wrist)

**Found:** 2026-11-14, iPhone screenshot of a generated AI Track video (player seen from behind, wide stance): the two shin lines cross between knee and ankle, about twice the length of the thighs. Reported as "humanly impossible".

**Verified root cause (code + synthetic measurement; NOT yet confirmed on the real clip).** `lib/skeletonValidate.ts` repaired left/right swaps only against the PREVIOUS frame (step 1). A swap that is present from the first frame, or lasts the whole clip, never "jumps", so it was kept; the local bone-length check (step 4) compares each bone with its neighbours, which carry the same swap. This is the limitation already written in `docs/SKELETON_VALIDATION.md` ("first-frame L/R swap can't be detected"). Measured on synthetic tracks with ground truth: a whole-clip wrist/elbow swap stayed 90 → 90 swapped frames before the fix.

**Fix.** New step 0 in `validateTrack`: inside each frame, a knee, ankle, elbow or wrist whose bone to its own hip/knee/shoulder/elbow is physically impossible (ankle/wrist: longer than 1.4 × the thigh/upper arm of the same frame; knee/elbow: longer than 1.35 × a rolling median of the clip's best-assignment length) and clearly shorter the other way round (< 0.7, saving ≥ 0.08 body heights) is swapped back. Needs no history. Measured: wrists/elbows/arms 90 → 0 swapped frames in every kind and frame rate; the reported wide-stance case is repaired exactly (labels only, nothing moved); genuine crossover steps and folded arms are untouched (0 repairs, the same as before). First version of the step used a clip-wide reference and wrongly "repaired" genuine crossings (90 and 40 frames); found by `tests/skeletonLimbs.test.ts` before anything shipped, and replaced by the same-frame ruler.

**Limits (honest).** (1) Legs together or parallel and mirror-symmetric: a knee/ankle swap changes no bone length and no line crossing, so it is geometrically a valid skeleton and cannot be told apart without history; not repaired (and not visible as an X). (2) A crossed pose whose bone lengths stay plausible is indistinguishable from a genuine crossover step; left alone on purpose. (3) Real footage and the iPhone: not measured here. After the next AI Track with `?debug=1`, the panel line `bake: … swaps fixed N` should now be above 0 on the affected clip; `?legacy=1` runs the old path for comparison.

**Fault assessment.** Mine to fix (skeleton validation, Stage 2a); the limitation was documented, not scheduled.

**Severity.** High (visible and implausible skeleton on a common view: player seen from behind).

**Follow-up (2026-11-19, architect's export of an ATP serve).** The X came back at the serve's kick-back: the clip had normal frames first, then the pose jumped. Step 0 swapped the ankles inside the frame, then step 1 (left/right swap against the previous frame, one joint pair at a time) swapped the knees back to match the previous frame but not the ankles, leaving each knee joined to the other leg's ankle. Fix: the in-frame limb check (`fixLimbAssignment`, `lib/skeletonValidate.ts`) now runs a second time after step 1. Regression: `tests/skeletonKickX.test.ts` (fails before, passes after). Reproduced from joint positions read off the export, not from the original video; the original clip was not available.

## 082 — Drawing tools on a phone: precision blocked selecting, data column hard to move, text box vanished

**Found:** 2026-11-01 (coach report).

**Precision blocked selecting (fixed).** With precision on, `onPointerDown` (components/Canvas.tsx, "rule 3: precision anchor acquisition") took EVERY single-finger touch as the precision anchor for any tool except Zoom and Object Multiplier, and returned before the Select tool's hit-testing ran, so nothing could be tapped, selected or moved, and the data column could not be dragged either. Now the Select tool is exempt (it does not draw), and the data column's header/corner are checked before the anchor. Drawing tools still use precision exactly as before; desktop is unaffected (precision is touch-only).

**Data column on a phone (fixed).** Header band and resize corner were 26 px and ~28 px. On a finger the header band is at least 44 px and the corner a 44 px square (`dataColumnHit`, lib/drawingTools.ts). Pressing the header selects the column: only then the drag dots and a round resize knob show, and only then the corner resizes; any other press deselects. A drag keeps the column inside the video picture (`clampColumnPos`); the size limits (0.6×–2.5×) are unchanged. The column's press returns before any drawing or pan, as before. Not changed: the column's first position (it can start in the letterbox until it is dragged) and the zoom ≠ 1 hit-test mismatch noted in Canvas.

**Text box vanished on a finger (fixed).** Reproduced in Chromium with a 180 ms touch (CDP): pointerdown → the new text box takes focus → pointerup → the browser's compatibility mousedown on the canvas → the box blurs, commits empty and unmounts. The draft's focus guard only covered the first animation frame, and a real finger lifts later. A finger/pen pointerdown with the Text tool is now cancelled (`preventDefault`), which suppresses those compatibility mouse events. A quick synthetic tap (the earlier test) never showed it. Toolbar: Text is now right after Style in the Draw list, and Text size is the first option in Style when Text is active (still hidden in the icon-only rail, as before).

**Follow-up (2026-11-18, architect's phone test).** The column could not be moved out of the video picture (it was clamped to it), so the empty bars above/below a small video were unusable. `clampColumnPos` now clamps to the whole canvas; the generated video still keeps the column inside the video frame (`drawColumn` in `components/Canvas.tsx`).

**Severity.** High (core drawing on the phone).

## 083 — Phone: right selection tab hard to grab; expanded toolbar broken

**Found:** 2026-11-01 (coach report).

**Selection tabs (fixed).** Measured in Chromium (390×844 and 844×390, touch emulation): the tabs are the top element at every probed point, before and after moving the playhead; nothing covers them. Each tab is 46×34 px and sits 2 px ABOVE the track. A finger aimed at a tab, especially with the ball right under it, lands a few px lower, on the track, and that press scrubs (moves the ball) instead of grabbing the tab. On a phone each tab's grab area now continues 12 px down into the track's top band (`TAB_TRACK_GRAB_PX`, lib/timelinePress.ts), which lies above the ball (centred, 15 px below the track top), so a press there grabs the tab: 48 px tall in total. Scrubbing, the ball and pinch are unchanged elsewhere. Not reproduced: why the RIGHT tab specifically; iOS edge-swipe navigation near the right screen edge is a candidate that cannot be tested here.

**Expanded toolbar (fixed).** Portrait: expanding PUSHED the layout (rail 60 → 196 px), halving the video and cutting the play-controls row off. Landscape: the actions footer (Screenshot … Control Panel, ~330 px) was pinned and the tool list got zero height, so the tools and the close button were squeezed out (no navigation, no close). Now on a phone the rail keeps its 60 px place and the labelled toolbar OVERLAYS the video, ending above the timeline (measured, `overlayBottomInset`, lib/timelineView.ts); tools and footer form one scrolling column; the close button stays pinned at the top and closes it with one tap. Desktop is unchanged.

**Severity.** Medium.

## 084 — The player timeline's add controls looked removed (Timeline was the 7th tab, off-screen on a phone)

**Found:** 2026-11-16, coach report: the timeline where comments, pictures, YouTube videos and links are added was "not on the player database anymore".

**Verified root cause.** Nothing was deleted. When the profile became tabs (player database PR C) the Timeline, with its four add controls, became the 7th tab. At 390 px the tab row shows four tabs; the Timeline tab sits off-screen until the row is swiped (reproduced in the real app at phone size on `main`: the default Overview has none of the four controls, the Timeline tab has all four).

**Fix.** The Timeline tab was made the second tab, and on 2026-11-17 (architect's request, PR #209) the FIRST tab, which the profile opens on (`components/players/ProfileTabs.tsx`), visible without swiping; guarded by `tests/profileTabs.test.ts`. The coach chose this over repeating the timeline on the Overview.

**Fault assessment.** Mine (PR C layout): a daily action was put behind a tab that a phone hides.

**Severity.** High (a daily action looked gone), fixed.

## 085 — AI Track skeleton: both knees detected off the body for about a second after a serve landing (bones crossing the thighs, wrong knee angles)

**Symptom.** User export (AI Track, 0.1x, serve landing at ~2.5 s): both ankles correct, both knees ~90 px to the right of the body (on the umpire's chair); the knee→ankle bones cross the thighs and the data column shows wrong knee angles (L 154°, R 155°).

**Root cause (from the exported frames; the pose data itself was not available).** Not a left/right swap (step 0 / KNOWN_ISSUES 081 only relabels). The wrong knees are sustained, so their neighbours are wrong too: the temporal outlier (step 3) and local bone-median (step 4) checks accept them, and the thigh/shin lengths (~93 / ~118 px against ~58 / ~60 standing) were inside the step 0 tolerance.

**Fix.** `validateTrack` step 3b: a knee is dropped (score capped, like every other invalid joint: no overlay, angle "–") when thigh + shin is longer than 1.4 × the clip's median leg AND longer than 3 × the same frame's trunk, while hip→ankle is still a normal leg length. Two independent rulers must both agree, so a zoom (raises only the first) or a bent-over trunk (raises only the second) cannot trigger it alone. `tests/skeletonKneeOffBody.test.ts`: fails before, passes after; deep-bend and zoom controls are untouched.

**Limits.** The reference is the clip's median leg, so it needs the wrong run to be under half of the clip. Not measured on the real pose data or on a phone. The same pattern could exist for elbow/wrist; not seen, not changed.

**Fault assessment.** Detector error on motion blur plus a validator gap (no sustained-error check). **Severity.** Medium (wrong joint shown and wrong angles), fixed pending device test.

## 088 — "Upload to YouTube" says YouTube is not connected and offers no way to connect (revoked grant)

**Symptom.** After the YouTube grant was removed at myaccount.google.com, (a) the player timeline's "Upload video to YouTube" and (b) the recording crop modal's "Upload to YouTube" fail with "YouTube not connected" and show no Connect button; the video picked for (a) is lost.

**Root cause.** `/api/youtube/status` only checks that a `youtube_connections` row exists (`lib/youtube/connection.ts` `getYouTubeConnectionInfo`; documented in `app/api/youtube/status/route.ts`), so a revoked grant keeps saying `connected: true`. The upload route answers `403 needsConnect` (`app/api/youtube/upload-session/route.ts`), and every caller handled that by re-reading the status ("refresh"), which still said connected, so no Connect button ever appeared (crop modal, `YouTubeUploadOption`, the analysis capture button). Separately, the background queue (`lib/uploads/backgroundUploads.ts`) turned `needsConnect` into a text error and deleted the queued file, the tray had no button, and `PlayerTimeline.tsx` has no connection hook. The popup must open inside a user click, which a background queue cannot do by itself.

**Fix.** (1) `lib/youtube/grantState.ts`: a client-side "grant is dead" flag, set by `uploadVideoToYouTube` on `needsConnect`, cleared by a successful connect; `useYouTubeConnection` reports `connected = server says connected && !stale`, so every existing Connect button works for a revoked grant, with no server change and no extra Google call. (2) Queue: new `needs_connect` status keeps the file; `retryAllNeedingConnect()` runs it again; dismiss frees the file; the tab-close warning covers it. (3) `UploadTray.tsx`: a "Connect YouTube" button on that row (the click opens the popup, then the job runs again with the same file). (4) `PostRecordingCropModal.tsx`: after Connect succeeds, the upload resumes with the recording already in the modal. (5) `lib/youtube/connectPopup.ts`: the popup code, now shared by the hook and the tray. Tests: `tests/youtubeNeedsConnect.test.ts` (fail before: the old queue gave `error` and deleted the file).

**Found while testing at runtime.** The app's cross-origin isolation headers (COOP same-origin) can cut the popup loose from the page, and the browser then reports it as closed at once while the coach is still on Google's screen. The old code read the status right then. The popup helper now watches the server for a newer grant for up to two minutes in that case (and a plain close is still one look). A first-time connect and a re-connect behave as before.

**Limits.** Not tested against a real Google consent screen or a real revoked grant (a revoked grant was simulated by faking `needsConnect` in a headless browser). The player share-link upload uses the coach's grant; a revoked coach grant still shows the player a plain error (not changed). The server-side status endpoint still does not ask Google (deliberate, not changed).

**Fault assessment.** Mine/earlier design: a status that can lie, plus an error path that assumed refresh() fixes it. **Severity.** High (uploads dead-end, the file is lost), fixed pending review.

## 083b — iPad portrait: expanded toolbar did not open; player profile slow to load
**Symptom.** On an iPad (portrait, up to 1024 px wide) tapping "Expand toolbar labels" flipped the button but the rail stayed 60 px wide with the labels cut off. Separately, the player profile took very long to show.

**Root cause (toolbar).** `railOverlay` in `app/analysis/page.tsx` was `phoneGate && compactToolbarRail`; `phoneGate` is phone-memory only, while the narrow phone-style rail (`phoneToolbarLayout`) also applies to touch tablets. Now `(phoneGate || phoneToolbarLayout) && compactToolbarRail`. Checked in Chromium emulation at 810×1080, 834×1194, 1024×1366: overlay 196 px; landscape sizes unchanged (not real iPad Safari).

**Root cause (profile, from the code; the real database was not reachable).** `getRouteSession()` made a Google token call with no timeout on every API route; the profile loaded player then sessions one after the other. Now: the refreshed token is cached ~50 min and capped at 3 s; the two requests run together and the profile shows when the player arrives; the two server reads run in parallel. Not timed against the real backend.

**Severity.** Medium.

## 089 — AI Analytics: speeds wrong on slow-motion clips (N× too fast side-on, N× too slow from behind, arcs refused)
**Symptom.** On a clip played N times slower than real life, the side-view speed read about N× too fast (or was refused as "not curving downward"), and the contact-to-bounce speed read N× too slow. The slow-motion factor box existed but no speed used it.

**Root cause (from the code, confirmed by a new unit test).** `lib/analytics/speed.ts` measured the ball's fall and speed per VIDEO second. In video time the fall is slow² weaker and the speed slow× lower, so `speed × (g / fall)` is slow× too high, and the "arc must curve down by > 50 px/s²" gate rejected every slow-motion flight. `hitToBounceSpeed` divided by video seconds.

**Fix.** Both take the slow-motion factor (default 1, so normal clips are unchanged); the arc gate is read per real second²; the tier uses the camera's frame rate (video fps × factor). Test: `tests/rallyInsights.test.ts` ("speed: a slow-motion clip …"): fails before, passes after.

**Class of mistake.** A physical quantity computed in the wrong time base. Any new measurement must say which clock it uses.

**Severity.** Medium (wrong numbers shown to coaches on slow-motion clips). Fault: mine (the factor box was added without wiring it into the speeds).

## 090 — AI Analytics: the skeleton is drawn past the bottom of the picture when the player's legs leave the frame
**Symptom.** On a close clip where the player's feet are below the frame edge, the AI Analytics skeleton's legs are drawn over the timeline area. Seen 2026-12-11 in a browser run on the fh clip.

**Root cause (from the code).** `lib/analytics/overlay.ts` hands the skeleton to the app's AI Track skeleton drawer (`map.skeleton`, Canvas `drawSkeletonOverlay`), which draws in the canvas's own space before the overlay's clip to the video rectangle. The AI Analytics effects themselves are now clipped to the picture (same date); the skeleton drawer was not changed because pose display is a protected area.

**Proposed fix.** Clip the canvas to the video rectangle around the `map.skeleton` call in the overlay (AI Analytics only, no change to AI Track's own drawing). Needs approval (pose display). **Severity.** Low (cosmetic).

**Update 2026-12-13.** Fixed inside AI Analytics only: the overlay clips the skeleton drawer's output to the picture (`lib/analytics/overlay.ts`). AI Track's own drawing is untouched. Awaiting a phone check.

## 091 — Player timeline: a fundamentals-check save said "Blueprint updated" and showed only a count, not the checks or comments
**Symptom.** After marking fundamentals checks and writing comments, the timeline showed only "Blueprint updated: Forehand: 3 checks marked or changed". Reported 2026-12-12.

**Root cause (from the code).** The fundamentals checks live inside the Blueprint (`lib/players/blueprint.ts`), and each mark already stored its answer, note and date. `summarizeBlueprintChange` (`lib/players/changes.ts`) counted the changed checks and hardcoded the title "Blueprint updated" for every change.

**Fix.** One line per changed check: stroke · check name: answer (was …) — “comment”; a check-only save is titled "Fundamentals check updated", a choice-only save stays "Blueprint updated", both = "Blueprint and fundamentals check updated". The coach can now add checks of their own per stroke (stored in the Blueprint as `custom`, up to 20 per stroke), answered like the book's checks and shown on the timeline the same way. Tests: `tests/playerTimelineChecks.test.ts`.

**Note.** Each tap on the sheet saves at once (there is no Save button), so each answer or comment edit is its own timeline entry.

**Class of mistake.** A summary that reduced information to a count when the data to show it was already there. **Severity.** Medium. Fault: earlier design (mine).

## 092 — AI Analytics: the user's clicks were lost when the same video was loaded again
**Symptom.** After "Fix the ball" clicks and a generated video, loading the same file again (a reload, or opening it a second time) started from scratch: the user's path, contact, bounce and net marks were gone and the next video looked like a regression (reported 2026-12-14).

**Root cause (from the code).** `bindAiAnalyticsVideo(src)` in `lib/analytics/store.ts` treats a different blob address as a different video and clears everything; the blob address of a loaded file is new at every load, and the state was kept in memory only.

**Fix.** The user's work (clicks, bounces, contacts, added shots) and the court and net marks are saved in the browser under a fingerprint of the video file (`lib/analytics/persist.ts`: size + hash of the first and last 64 KB) and put back when the same file is loaded again. The analysis itself is not saved. **Severity.** High (lost user work). Fault: earlier design. **Class of mistake.** Keying saved work on an address that changes, instead of on the file.

## 093 — AI Analytics: a small WHITE ball in a slow-motion clip is not found by the ball finders (open)
**Symptom.** On the 960 fps Sinner clip (shown at 60 fps) the ball is clearly visible to a person but the analysis finds "0 shots · 24 ball flights" in its first 15 s, and the track covers only about half of the flight (reported 2026-12-14).

**Root cause (measured, one verified frame).** At t = 5.5 s the ball is at (243, 374) in the 640-wide analysis frame: pure white (255, 255, 255), about 6 px across, on a dark net. (a) `ballColourScore` (`lib/analytics/ball/motionDetect.ts`) scores yellow-green and gives 0 for a white ball. (b) The two motion finders found no candidate within 14 px of it in the 7 frames around that time, at frame gaps of 3, 8 and 16 frames (`detectMovingBalls` and `BackgroundBallFinder`): in slow motion the ball moves about 1.5 px per frame. (c) A plain "compact bright blob with a dark surround" detector finds about 60 blobs per frame there (sky, signs, lines), so it needs static-clutter suppression (a blob that stays within 3 px for more than 1 s is clutter; the ball moves about 90 px in that time).

**Fix (2026-12-14, approved).** A bright-ball finder (`lib/analytics/ball/brightBlob.ts`) adds candidates to the same tracker, up to 8 per frame, weight 1.2 (`lib/analytics/runAnalysis.ts`): bright blobs of ball size, roughly round or a lit crescent, with a clearly darker surround; a blob that stays in place for 10 frames is dropped as clutter. Measured on the Sinner clip: the verified ball path (167 frames, 4.23-7.49 s) was covered 0% by today's finders and 94% with the new one (longest piece 3.25 s; weight 0.7 gave 0%, 1.0 gave 81%, so the weight matters); the 12-22 s part went from "0 shots, 0 bounces" to "1 shot, 1 bounce"; analysis time 148 s both; the fh clip keeps its 3 shots and 4 bounces (37 -> 41 ball pieces) at 156 -> 157 s. Not solved: the number of ball pieces grows (63 -> 178 on the 12-22 s part): more of them are false pieces, which the user's clicks and the tracker's fit still have to sort out. Thresholds were tuned on this one clip. **Severity.** High for slow-motion footage. Fault: earlier design (the finders were tuned on yellow balls at normal speed). **Class of mistake.** Assuming the ball's colour and its speed.

## 094 — Bug list 2026-12-14 (phone test): trail cut at contact, memory kill at the end of Generate, and smaller items
**A5 / A4: the AI Analytics trail stopped before contact and flashed on and off.** Root cause (measured): the racket filter added in `98d53149` (`lib/analytics/effects.ts` `racketLike`) also removed the real ball arriving at the racket, which is near the wrist too. On sinner12 the trail was drawn in 188 of 373 frames with 14 jumps; on fh 3 of 4 shots lost the trail before contact and shot 2 lost all of it. **Fix:** pieces overlapping a shot's contact window (0.5 s before to 0.3 s after, × slow motion) are never filtered (`drawableSegments`). After: sinner12 362 of 373 frames, 4 jumps; all fh shots keep the trail; 12 of 41 fh pieces far from contacts are still dropped. Fault: mine (regression). Severity: high.

**A1: the phone killed the page at the end of Generate** ("killed by the phone … usually its memory", `lib/restartBreadcrumb.ts`). Generate recorded at 1080p and then held the result video. **Fix:** on a phone (coarse pointer) Generate records at 720p. Not measured on a phone here; to be confirmed by the user. Severity: high.

**A6: Net clearance did not open the marking screen.** The net taps are saved with the video (092), so the row only switched the effect on. **Fix:** with saved net taps (and no full court), tapping Net clearance opens the marking screen with the taps to check; both rows say the net taps are saved.

**A3: Undo was lost.** The undo history lived in `FixBallControls`, which unmounts when Fix the ball / Contact and bounce are off. **Fix:** the history is kept by the panel (reset when the video changes).

**A2: the video could not be dragged in Fix the ball / Contact and bounce.** The picker took every touch (`components/Canvas.tsx` onPointerDown). **Fix:** a drag of 12 px or more pans the video; a tap still picks.

**S1: the manual swing path ended by itself.** A "double click" was quick OR near (8 logical px, large on screen when zoomed). **Fix:** quick AND near, measured in screen px (as the joint chain).

**1a: "Application error: a client-side exception" after an export.** The cause is still unknown: the error happened outside the analysis error page and Next.js hides the message. **Fix (diagnostic):** `app/global-error.tsx` shows the message and stack, and the analysis error page shows the message in production too. Open until the message is seen.

**1c / 2b / 3b / 4a:** the size estimate says a phone can make the file up to 2× larger; the Motion Layer mismatch says which clip lengths differ in words; the raw "Photo URL" field is commented out (V2); the "Following locked player" tag hides 3 s after a locked track comes into view.

**Still open:** 2a (restore banner clipped on the left, needs a phone width), 2c (frames counter), 3a (profile loading time, to be measured), 4b (skeleton option labels), 4c.

## 095 — AI Analytics: Fix the ball followed the ball for only 14-17 frames per click, and could not see a white ball
**Symptom.** After a click on the ball the app followed it for a short stretch and stopped (14 and 17 frames measured); the user had to click again and again. Reported 2026-12-14 ("if I tell the app where the ball is it should do most of it by itself").
**Root cause (from the code).** The follow read the video frame by frame with the colour-only finder (`lib/analytics/ball/motionDetect.ts:149` drops anything not yellow-green, so a white ball was invisible), visited at most 90 frames (`components/aiAnalytics/useFollowBall.ts:15`), gave up after 0.25 s without a find (`:17`), and ignored the tracker's own pieces around the click.
**Fix (2026-12-14/15, approved).** F1 `lib/analytics/ball/chain.ts`: the click chains the tracker's pieces, instant, no video read. F2 the video follow uses the same three finders as the analysis (white ball included). F3 a hit or a bounce: when nothing is on the straight line, the area around the last position is searched. F4 the ball may be hidden for 0.5 s real time and is picked up again. F5 it runs until the ball is lost, Stop, or the user's next click (was 90 frames), forward and backward. F6 the app's points are `auto`; a later click replaces the auto points around it, never another click, and a new click stops a running follow.
**Class of mistake.** Recomputing from the video what the analysis had already found.

## 096 — Angle tool drew the long way round; measuring tool lines vanished and its panel could not be folded; shapes had no crosshair on a computer
**Symptom (reported 2026-12-15).** A small angle printed "much bigger lines" than drawn. After the ruler was closed its lines were gone. The ruler panel covered a third of the picture while measuring. The toolbar Precision button did nothing in the ruler. Several tools showed the default arrow on a computer.
**Root cause (from the code, reproduced in the browser).** (1) `drawAngleMeas` / `drawLiveAnglePrev` (components/Canvas.tsx) always drew the arc clockwise from arm 1 to arm 2 with `ctx.arc(..., false)`: a second arm on the other side drew the long way round (a 37 degree angle as a 323 degree wedge), the label sat at the mean of the two `atan2` values (the wrong side), and the arc radius (30 px) and label distance (46 px) were fixed whatever the arm length. (2) The ruler's measurements lived only in RulerOverlay's local state, and the page renders it only while the ruler is the active tool, so closing it unmounted it. (3) The ruler had its own precision switch, separate from the toolbar button. (4) `cursorFor` had no entry for circle, rect, triangle, arrow, arrowAngle, bodyCircle.
**Fix.** (1) `angleArcGeometry` in lib/drawingTools.ts: the short arc, radius at most 0.6 of the shortest arm (capped at 30), label just outside (tests/angleArc.test.ts). (2) The overlay stays mounted, display only, while it has lines; each line is also stored in the canvas's drawing space and drawn through the canvas's current zoom and pan (`getView` on the Canvas handle), so it follows the picture. (3) A fold arrow in the panel header; (4) the toolbar Precision button drives the ruler's two-finger precision on a touch device; (5) the crosshair cursor for every drawing tool.
**Angle live preview with the precision crosshair (reported 2026-12-15: "after the second click it should display the angle where I am hovering before the final click").** Root cause: on a phone with Precision on, moving the anchor finger returned early in `onPointerMove` (components/Canvas.tsx, "Precision anchor move") after updating only drag-based shapes, so the angle's live preview (`liveAngleRef`) never followed the crosshair. Reproduced on an iPhone 13 profile with real multi-touch: stuck at "0°" with one arm. Fix: that branch now also updates the angle's first arm (after the vertex) and its live cursor (after the second click) from the crosshair; after the fix the same gesture shows 42° and the second arm following. The mouse path was already correct.

**Not done.** The ruler's saved lines are not part of "Clear all" or Undo yet (they clear from the ruler panel); the saved lines do not follow the video's frame (they are measurements, not marks tied to a time). Precision on the ruler was not exercised on a touch device.
**Class of mistake.** State owned by a conditionally rendered component; an arc direction taken from raw angles instead of the signed difference.
## 086 — Skeleton: on a two-player clip the detector hopped to the other person for 2-4 frames and the frames were kept

**Symptom.** Measured on a real two-player serve clip (heavy model, 1280x720): at t=3.6, 3.633 and 3.8 s the shoulders jump ~330 px to another person. The hopped frames agree with each other, so every per-joint check treated them as valid neighbours.

**Fix.** `validateTrack` step -1: a frame whose whole torso is more than 0.8 body heights from the median torso position within +-0.4 s is dropped (all joints invalid, like a missed detection). Tests: the real-pose fixture (fails before, passes after) plus a constant-speed sprint (kept) and a steady clip with 3 hopped frames (dropped). The swing half of old PR #242 landed earlier as #261.

**Limits.** The 0.8 threshold comes from one real clip plus synthetic cases; a second real two-player clip has not been run. Not tested on a phone. A player who genuinely teleports (a camera cut inside the window) would lose those frames. Locking the track to one tracked identity (the other half of the idea) is not done.

**Severity.** Medium (a skeleton briefly on the wrong player), fixed pending device test.
## 087 — Live skeleton jumped to the coach at the net when the locked player walked out of the picture

**Symptom.** User clip (12 s forehand drill, 1080p): after tapping "Yes" on "Is the skeleton over the player?", the skeleton followed the player, then moved to the small person at the net as soon as the player left the frame; the data column then showed that person's angles.

**Root cause (reproduced in headless Chromium on the clip, VP9 copy).** The live engine returns ONE person per frame (the most salient). The lock only existed for the AI Track pass (`lib/aiTrackLock.ts`); the live path had none, so when the player left, the person still visible was returned and drawn. Screenshot at ~11.7 s before the fix: skeleton on the coach.

**Fix.** `lib/liveLockGate.ts`: with a lock on, a live pose is drawn only if it continues the last accepted one (same size within 1.45x, inside the growing search area; the same rule as the AI Track follower). Otherwise it is not drawn. Weak poses (too few joints to outline a body) and the first pose after locking pass untouched; after 4 s without an accepted pose the gate starts over; a seek or re-lock resets it. Wired in `components/Canvas.tsx` onResult. `tests/liveLockGate.test.ts`. After the fix, the same run shows the skeleton on the player and none on the coach.

**Follow-up (user test of the first version).** The first version forgot the player on any seek, so a jump to the end of the clip (player out of the picture) made it adopt the first body it saw, the coach. The gate now keeps a slow average of the player's body height and, when it starts over (a seek, or 4 s without a match), only takes a body within 0.35x to 3x of that height. A seek no longer resets it; a new video does. Checked in headless Chromium by seeking to 12.3 s, 11.4 s and 0.2 s after locking: skeleton on the player each time, never on the coach.

**Limits.** Only while a player is locked (the "Yes" or a click). The gate hides the skeleton rather than showing a guess. A player who returns at a very different size within 4 s is not re-accepted until the gate resets. The headless run lags (software GL), so a stale overlay can show for a moment; not measured on a phone. AI Track (baked) was not changed and not re-measured here.

**Severity.** Medium, fixed pending device test.
## 079 — YouTube upload: a daily-quota error was shown as "reconnect YouTube"

**Found:** 2026-11-01. Numbered 079 because 076–078 are used by PRs #118–#120.

**Symptom.** `app/api/youtube/upload-session/route.ts` treated every 401/403 from YouTube as a dead grant ("YouTube authorization was rejected — reconnect YouTube and try again", `needsConnect: true`). When AngleMotion's daily YouTube API quota is spent YouTube also answers 403, so coaches were sent to reconnect, which cannot fix it. The browser upload step (`lib/export/youtubeResumableUpload.ts`) showed the raw body for any 4xx.

**Fix.** `isYouTubeQuotaError` reads `error.errors[].reason` of the response body. `quotaExceeded` and `dailyLimitExceeded` give the message "YouTube's daily upload limit for AngleMotion has been reached. Try again tomorrow, or download the video and upload it to YouTube yourself." (HTTP 429, `needsConnect: false`, `quotaExceeded: true`) in both places. Every other 401/403 keeps the reconnect prompt. Deliberately not treated as the daily quota: `rateLimitExceeded`/`userRateLimitExceeded` (short bursts) and `uploadLimitExceeded` (the channel's own cap).

**Not verified.** The reason names come from Google's documented error reasons, not from a live response (the docs host is not reachable from the build environment and the quota cannot be exhausted on purpose). If YouTube sends the quota error with a different `reason`, it still shows the old reconnect prompt. Check the server log line `[youtube/upload-session] init failed 403: …` the first time it happens in production.

**Severity.** Low (wrong message), but it sends coaches in a loop.

## 080 — Standalone Google Docs were editable by anyone with the link

**Found:** 2026-11-01.

**Symptom.** `app/api/google/create-document/route.ts` created a Google Doc in the coach's account and then gave it `role: writer, type: anyone` (errors ignored). Anyone who got the URL could read and edit the match report, which can name players.

**Fix.** The sharing step and the unused Drive client are removed; the doc stays private to the coach's own Google account. Its only caller is the match decoder's "Export to Google Doc" button (`components/decoder/AiMatchDecoderClient.tsx`), which opens the returned URL in the coach's browser; no server code reads these docs. The player docs (`lib/google/playerDocs.ts`) and `/api/google/report` never made a public grant and are unchanged. `upload-image` still makes report images public-read on purpose (Docs fetches them by URL) and is untouched.

**Not changed: docs that already exist.** Every standalone doc created before this change is still shared "anyone with the link can edit". This commit does not touch them. To close them, the coach (or Vin, for test accounts) has to set each one to Restricted in Google Drive, or delete it.

**Not verified.** That the doc opens for the owner in a real browser: it opens when the browser is signed into the same Google account the app used; with a different account Google asks for access, which is the intended behaviour. Not run against the real Google API.

**Severity.** Medium (privacy of match reports).

## 081 — Sign-in dropped the query string; `safeRedirectPath` let `/.//host` through

**Found:** 2026-11-01.

**Symptom 1.** A logged-out visit to `/analysis?vdebug=1` came back from sign-in as `/analysis`. `middleware.ts` put only `pathname` into `/login?redirect=`. (The login page, `LoginClient` and `/auth/callback` already carried a full path with its query, as the pricing flow shows.) Fix: the middleware now stores `pathname + search` and clears the stray query from the `/login` URL.

**Symptom 2 (open redirect, found while testing symptom 1).** `safeRedirectPath` (`lib/billing/checkoutIntent.ts`) rejected `//host`, `/\host` and absolute URLs, but returned the *normalised* path. The URL parser removes dot segments, so `/.//evil.com`, `/a/..//evil.com` and `/..//evil.com` came out as `//evil.com`, and `/auth/callback` did `new URL('//evil.com', origin)`, which is `https://evil.com/`. Anyone who could get a coach to open `/login?redirect=/.//evil.com` could send them to another site right after Google sign-in. Fix: a normalised path that starts with `//` is rejected. Nothing else in the function changed.

**Checked.** At runtime against a dev server with dummy Supabase settings (logged-out path, no network): `/analysis?vdebug=1` → `/login?redirect=%2Fanalysis%3Fvdebug%3D1`; `/players?tab=a&b=2` keeps both parameters; `/auth/callback?redirect=` with `/.//evil.com`, `//evil.com` and `https://evil.com` all land on `/`, and `/analysis?vdebug=1` lands on `/analysis?vdebug=1`.

**Not verified.** The complete Google sign-in round trip (needs real Google and Supabase). Whether Supabase's redirect-URL allow-list accepts the callback URL with an encoded query: the pricing flow already uses the same shape (`?redirect=%2Fpricing%3Fplan%3Dpro…`), so it should.

**Severity.** Symptom 1 low. Symptom 2 medium (phishing-grade open redirect after sign-in).
## 078 — Stripe webhook: failures not reported to Sentry; unknown price fallbacks were silent

**Found:** 2026-11-01 (safety review of the webhook against `docs/PRICING_PLANS_PROPOSAL.md` B3). Numbered 078 because 076 and 077 are used by PRs #118 and #119.

**Already correct on main (verified, unchanged).** Every database write in `app/api/stripe/webhook/route.ts` checks `{ error }` and throws `RetryableError`, and the catch answers 500 so Stripe retries. Status is copied from the subscription re-read from Stripe (`subscriptionFields`, `status: sub.status`). There is no Pro default: a live subscription on an unmapped price throws, so nothing is written and the coach keeps the stored plan. An event id is recorded in `stripe_webhook_events` only after the work succeeds, so a delivery seen twice is acknowledged as `duplicate`. Two concurrent deliveries of the same event can both run, but every write is an upsert keyed by user, invoice or session, so the result is the same.

**Fixed.**
- The three 500 answers (no service client, live/test key mismatch, sync failure) were logged to the console and to `billing_event_errors`, but never reached Sentry. They are now reported with `Sentry.captureMessage`, tagged with the event type, the Stripe event id, livemode and the stage. The message is scrubbed of user ids (UUIDs), Stripe customer ids, emails and Postgres `Key (…)=(…)` values (`lib/billing/webhookReport.ts`). Reporting is best effort and bounded at 2 s, and it never changes the answer.
- When the price is not in the plan table and the checkout metadata names a valid plan, that plan is still used, but it is now logged. The same goes for an ended subscription on an unknown price, where the status is written and the stored plan is left alone.

**Price → plan mapping.** `lib/stripe.ts` `tierForPriceId` and `PRICE_ENV` are unchanged. The six launch prices map to the same plan and seats as before (pinned in `tests/webhookSync.test.ts`).

**Not covered.** A route-level test with real HTTP and a database (the route was exercised locally with a locally signed fake event: 500 + report path, 200 for an ignored type, 400 unsigned). Sentry delivery itself, which needs the production EU DSN.

**Severity.** Medium (billing observability).
## 085 — Unknown URLs return the login page with HTTP 200 (soft 404)

**Found:** 2026-11-18, SEO audit of the live site (found while working on something else).

**Symptom.** `GET /nonexistent-page-xyz` on anglemotion.com answers `200` with the sign-in page (after a redirect to `/login?redirect=%2Fnonexistent-page-xyz`). A crawler is told every possible URL exists.

**Verified root cause.** `middleware.ts` lets only the public-path list through (lines 14–39) and redirects every other path to `/login` for a signed-out visitor (lines 65–69). A path that matches no route is "not public", so it never reaches Next's 404.

**Fault assessment.** Design side effect, not a bug in one change. Impact on search is limited since 2026-11-19: `/login` is `noindex` (`app/login/page.tsx`), so these URLs are not indexed, but they still waste crawl budget and return the wrong status.

**Proposed fix (NOT done, needs approval).** Return a real 404 for paths that are not a known app route. That means an allow-list of protected prefixes in the middleware, and a mistake there would make a protected route PUBLIC (fail open). Needs a security review and a test that every `app/*` directory is classified. `tests/seoSite.test.ts` already checks that each gated top-level route is in `lib/seo/robots.ts`, which is a start.

**Severity.** Low to medium (SEO hygiene; no data exposure).

## 086 — anglemotion.com and www.anglemotion.com serve identical pages (no redirect between them)

**Found:** 2026-11-18, SEO audit of the live site.

**Symptom.** Both hosts return `200` with the same 70,261-byte home page. Search engines can treat them as duplicate sites.

**Verified root cause.** Both domains are attached to the same Vercel project without a redirect; the code cannot fix this (a `www` redirect belongs in Vercel → Domains).

**Mitigation in code (2026-11-19).** Every page now declares a canonical URL on `https://www.anglemotion.com` (`lib/seo/site.ts`, `app/layout.tsx`).

**Proposed fix (NOT done, a production setting for the owner).** Vercel → Project → Settings → Domains: set `anglemotion.com` to redirect (308) to `www.anglemotion.com`. If the apex should be canonical instead, change `SITE_URL` in `lib/seo/site.ts` and redirect the other way.

**Severity.** Medium (SEO), mitigated by canonicals.

**Update 2026-12-26.** (The Academy move adds host-matched `/blog` rules ahead of the catch-all so the apex redirects in one hop.) Fixed in code, not yet checked in production: a host-matched 308 in `next.config.js` `redirects()` sends every apex path to `www` (the statement above that code cannot do this was wrong). Vercel → Domains must not redirect `www` to the apex.

## 087 — The coach profile offers a €10 credit for 5-star reviews

**Found:** 2026-11-18, SEO audit (the offer is in `lib/coach/curated/vinbaccelli.ts`, block `review-bonus`, and in the profile menu).

**Symptom.** The public profile says: "Leave a 5-star review on Trustpilot and Google, send me a screenshot, and I will credit €10 toward any service."

**Verified root cause.** Business copy, not code. Trustpilot's legal pages state that incentivised reviews are not allowed, including discounts or credits, and that businesses must not choose to invite only people likely to be positive (https://legal.trustpilot.com/for-reviewers/guidelines-for-reviewers). Google's policy was NOT checked.

**Fault assessment.** A content decision for the owner. It puts the Trustpilot profile, and the "All reviews on Trustpilot are 5 stars" line on the landing page (`components/LandingPage.tsx`), at risk of review removal or a flag.

**Proposed fix (NOT done, owner's decision).** Remove or reword the offer (for example, thank reviewers without tying a credit to a rating) and ask for reviews from all customers, whatever the rating.

**Severity.** Medium (reputation/compliance).

## 097 — AI Analytics Fix the ball: Undo was greyed out while following, and a wrong click could not be removed
**Symptom (reported 2026-12-16).** After a click made while skipping frames, Undo did nothing and clicking the ball again at the right place on other frames did not fix it.
**Root cause (from the code, reproduced in the browser).** (1) The Undo button was disabled for as long as the app was following (`FixBallControls.tsx`, `disabled={… || !!follower.busy}`); the follow now runs the whole flight (40 s for one wrong click on the Sinner clip, 164 points). (2) A click of the user's is never overwritten by the app's points, and a follow stops at it (`userBounds`), so a wrong click stayed even after a right click at another frame (measured: wrong click at (378, 507) kept while the ball was at (277, 440)). (3) Undo only unwinds in order.
**Fix.** Undo is always available: it abandons a running follow first (its late points would otherwise come back). New "Delete my click here" removes the user's click nearest to the frame on screen (within a second) and the auto points between its neighbours, then follows again across the gap from those neighbours (`deleteClick`, `nearestUserClick` in lib/analytics/manualBall.ts). A click within 3 frames of an older click of the user's moves it (`dropClicksNear`). Tests: tests/manualDeleteClick.test.ts.
**Class of mistake.** A control disabled "while busy" on an operation that grew from seconds to minutes; "never overwrite the user" without a way for the user to remove their own mistake.

## 098 — AI Analytics Fix the ball: circles and lines all over the picture, Undo that did not undo, no way to say "yes/no" to a guess
**Symptom (reported 2026-12-16, combined build).** Many random circles and lines while fixing the ball; the app said "two spots" without showing where; Undo did not undo; the lines it made could not be removed.
**Root cause (from the code, reproduced in the browser).** (1) `lib/analytics/drawFix.ts` drew EVERY tracker piece alive at the moment, each with a line and a ring: 12 at one frame of the Sinner clip (146 pieces in the analysis): the racket, a shoe, the other player, the net. They are the analysis's own guesses, so no click-Undo could remove them, and there was no way to say a guess is wrong. (2) The "N to look at" count gave no places. (3) `commit` read the undo snapshot inside the `setPast` updater, which React may run after the new state is saved, so the snapshot sometimes already held the change: one Undo then looked like it did nothing (measured: after one Undo the click stayed and only the followed path went). (4) The toolbar's big Undo only knows drawings (`handleMarkupUndo`), not AI Analytics' own history.
**Fix.** The editor shows the user's own path and, where there is none, ONE guess: the most trustworthy piece (`bestPieceAt`, the same rule as the generated trail). New buttons: ✓ That's the ball (the guess becomes the user's click and the app follows), ✗ Not the ball (`rejectPiece`: hidden everywhere), Start over (`startOver`: the app's guesses are ignored, only the user's path counts; contacts and bounces stay). All are Undo steps. The undo snapshot is read before the change. The toolbar Undo runs AI Analytics' Undo first while its controls are open (`registerAiUndo` / `runAiUndo` in lib/analytics/store.ts). "Check here:" lists the places (time and why) as buttons. Tests: tests/manualReject.test.ts. Measured in the browser: one guess on screen instead of 12; Not the ball, Start over and the toolbar Undo behave as above; one Undo removes a click and what it followed.
**Not done.** "Check here" still counts a gap only where NO piece exists (junk pieces can hide a real miss); a timeline marker for each spot; Redo for these steps.
**Class of mistake.** Showing every candidate instead of a decision; reading state inside a deferred updater; two Undo buttons with different memories.

## 099 — AI Analytics: old fixes came back by themselves, Fix screen too complicated, Spotlight invisible, no max height, ball track mostly wrong on the Sinner slow-motion clip
**Symptom (reported 2026-12-16 with a screen recording, phone).** Opening the same video again brought back the fixes of an earlier session (they looked like better tracking); the ring went up onto the far player and could not be corrected; the −5/−1/+1/+5, ◀ ! / ! ▶, "Check here", ✓/✗, Start over and Delete buttons were confusing and there was no "the ball is wrong here" button; Spotlight drew no visible circle; no max height.
**Root causes (from the code and measured).**
1. `AiAnalyticsPanel` restored the user's clicks saved in localStorage under a fingerprint of the video file (`lib/analytics/persist.ts`), with nothing on screen saying so.
2. Every tap on the picture in Fix the ball was a ball click, so taps while stepping through frames placed wrong clicks; the follow from a click on the far player's racket kept following the racket.
3. Spotlight was a soft white glow at 45 % opacity fading to 0 (`drawEffects.ts`): invisible on a light court.
4. Max height needs a detected hit and the first bounce after it (`rally.ts`). On the 58.5 s Sinner clip (960 fps slow motion played at 60 fps) the analysis of 2026-12-14 found **1 hit** although Sinner hits several times: the swing detector reads the slow swing as too slow (its own slow-motion guess is capped at 10×, the clip is ~16×), and the flight time is read 16× too long unless Slow motion is set.
5. The ball tracker itself: sampled every 1.2 s over the Sinner clip (48 frames, saved analysis of 2026-12-14, judged by eye on 200 px crops around the app's best guess): **on the ball in 15–17 of 48 frames (31–35 %)**. Wrong guesses sit on Sinner's white socks and shoes, his wristband and hand, the racket strings and his cap: bright things on the filmed player.
**Fixes (2026-12-16).** (1) Nothing is restored; old saved work is removed (`forgetAllWork`; the save/restore code is commented out with a V2 note). (2) Fix the ball has four buttons: **Ball is wrong here** (then tap the real ball; the app follows from there up to your next fix), **No ball in this frame**, **Undo**, **Clear track** (asks first). Taps without pressing the button only show a hint. Frame steps are the bottom bar's arrows. The old buttons are commented out (V2). (3) Spotlight is a white ring with a dark edge and a light fill. (4) Max height row says what is missing (no hit, no bounce, slow motion not set). (5) New row **Player to follow**: tap the player who is hitting (default: nearest the camera); after a loss the follow only takes someone near where the player was (`pickPlayer` seed, tests/aiPlayerTap.test.ts). Found while checking it in the browser: a tap on the picture before the first analysis was dropped, because `Canvas` set the picker's picture rect only while an AI overlay was drawn; it is now set whenever a video is shown.
**Checked (2026-12-16, Chromium, sinner15).** Old saved work removed; player tap taken before Analyze; Fix screen shows only the four buttons; a tap without the button places nothing; Ball is wrong here + one tap followed 340 frames; toolbar Undo, No ball in this frame, Clear track (with its question) and Undo behave; the white Spotlight ring is visible. tsc 0 errors, `npm test` 1026 pass / 0 fail. Not checked on a phone.
**Not fixed (next).** The tracker's 31–35 % on this clip; hits missed in strong slow motion; slow motion is not detected by itself. Proposed: drop pieces that stay on the filmed player's body (socks, shoes, wristband, cap) outside a contact window, auto-detect slow motion, and longer term a trained ball model (licensing: our own data).
**Class of mistake.** A convenience (restore saved work) with no visible sign, that made an improvement look real; claiming better tracking without a measured hit rate on a fixed clip.

## 100 — AI Analytics on the phone: the Fix buttons could not be reached, "Fix the ball" looked on while off, purple circle, trail on socks and racket
**Symptom (reported 2026-12-16 with a screen recording, iPhone).** "I could not even click with fix the ball"; the circle under the player was purple; the ring sat on the racket, the shoes and the far player.
**Root causes (from the recording and the code).** (1) The four Fix buttons were rendered under the "Contact and bounce" row, below the visible part of the phone's side panel; the user never saw them. (2) `AaRow` filled a switch row blue as a hint (`accent`, "the ball was lost somewhere"), the same look as ON, so "Fix the ball" looked on while off. (3) Only Spotlight had been made white; the default style was the purple Halo. (4) Measured on the Sinner clip (48 sampled frames, the app's best guess judged by eye): with no filter 13/48 on the ball; the trail's racket filter (`racketLike`, KNOWN_ISSUES 094) 5/48: its reach (1.6 torso lengths) covers half the picture when the player is near the camera, so it dropped real ball pieces.
**Fixes.** (1) Fix the ball puts its buttons on a bar over the picture (Ball is wrong here, No ball here, Undo, Clear track, ↑/↓ to move the bar, Done) and folds the side panel on a phone (`onCollapsePanel`). (2) A switch row is filled only when ON; every switch row shows an ON/OFF tag; a hint is an orange dot. (3) Every player circle style is white; Spotlight is the default. (4) New `lib/analytics/bodyFilter.ts`: a tracker piece that stays at the same joint (sock/ankle, wristband/wrist, knee…) with a steady offset is part of the player and left out, except around a contact. Used for the trail (instead of the racket filter, which is no longer called; kept with its tests) and for the Fix view's guess and the one-click follow. Measured: **20/48** on the ball (was 13/48 with no filter, 5/48 on the old trail); on the fh clip (24 samples) it changed nothing. Tests: tests/bodyFilter.test.ts.
**Checked (2026-12-16, Chromium).** iPhone 13 profile, panel expanded and folded: Fix row white with OFF; Fix the ball folds the panel and shows the bar at the bottom (the ball at 5.2 s not covered); a tap without the button places nothing; Ball is wrong here + tap followed 340 frames; Undo on the bar; Done removes the bar; circle white (Spotlight). Desktop: the same, bar over the picture. tsc 0 errors, `npm test` all pass. Not checked on a real phone.
**Not fixed.** 20/48 is still far from good: the remaining wrong guesses sit on the racket strings, the cap, the advertising sign, the net post and the shoes at the bottom edge. Hits in strong slow motion are still missed (the Sinner clip: 1 hit found): the slow-motion pass needs the ball to change direction at the racket, which the weak track rarely shows; no quick fix found. Pre-existing, seen while testing: folding the side panel logs a React development warning about mixing `overflow` and `overflowX/overflowY` in one style (development only).

## 101 — AI Analytics: the generated video's ball trail and skeleton were out of step with the picture; a backhand counted as a forehand; the next stroke was joined to the last one; the Fix bar could not be moved
**Symptom (reported 2026-12-16, iPhone, generated video attached).** In the generated video the trail and the skeleton sat beside the ball and the body; the stats said two forehands for a forehand and a backhand; fixing the next stroke connected it to the past stroke; the Fix bar could end up where the user needs to tap.
**Root causes.** (1) `lib/cropExport.ts` paints on requestAnimationFrame and gave the overlay `video.currentTime`, while drawImage paints whichever frame the browser presents; on an iPhone the two are apart. The analysis's times are the frames' own timestamps (requestVideoFrameCallback), so the overlay was shifted (seen in the user's file; not reproducible in desktop Chromium). (2) The second stroke was a shot the user added; `addShot` reads the stroke from the skeleton and takes forehand when it cannot tell. (3) The user's clicks are joined into one flight up to 6 s of video apart (`JOIN_MIN_VIDEO_S`), and the analysis did not record where the video changes take: the Sinner clip has a cross-fade at 30 s that changes each frame by at most 1.8 of 255. (4) The bar had only a top/bottom toggle.
**Fixes.** (1) New opt-in `frameClock` in `exportEditedVideo`: each frame is painted in requestVideoFrameCallback and the overlay gets that frame's own `mediaTime`; used by AI Analytics Generate only (the Metrics export is unchanged). (2) Contact and bounce: "Shot #n: Forehand / Backhand" for the shot at the frame on screen (`setStroke`, `ManualBall.strokes`, wins over the skeleton). (3) `lib/analytics/cuts.ts`: a change of take is found by comparing each analysed picture with the one 0.5 s earlier (coarse grey blocks; above 8 of 255 and 4× the take's median); stored as `AnalyticsResult.cuts`. The user's clicks are split at a cut and at "No ball here", and the follow and the one-click chain stop at a cut. Measured: the Sinner clip gives one cut at 30.03 s (the cross-fade), sinner12, sinner15, fh and night none; about 1 ms per analysed frame. (4) The Fix bar has a grip (⋮⋮): drag it anywhere with a finger or the mouse, also with Precision on; its place is kept in this browser.
**Checked (2026-12-16, Chromium).** Generate on sinner15: 15.0 s as selected, skeleton on the body, ball mark on the ball. iPhone 13 profile: grip drag moved the bar (10, −300) and, with Precision on, (0, 150); the place was kept; Contact and bounce shows the Forehand/Backhand row. tsc 0 errors, `npm test` all pass. Not checked on a real iPhone: the generated-video drift only happens there.
**Data column with Precision (user report).** Not reproduced: on the iPhone 13 profile with Precision on, a finger drag moved the column (−40, 60). Exact steps needed. Seen while testing: on a phone the column's default place is under the trash and +B buttons at the top right.
**Not changed (needs a decision).** Joining clicks up to 6 s of video apart is pinned by tests/manualBall.gaps.test.ts ("clicks seconds apart are one flight…"); shortening it, so a ball that disappears for a while always starts a new piece, needs the architect's approval of that test change (Rule 8).

## 102 — AI Analytics: clicking on every frame did not fix a glitch; the track jumped sideways and back; balls joined across a gap
**Symptom (reported 2026-12-16, generated video).** The ball went to the side and back many times, with gaps where it turned off; one glitch stayed although the user clicked on every frame; one ball's line was joined to the next ball.
**Root causes (reproduced with the functions the Fix bar calls: clicking 61 frames in one second kept 1 click and left 12 of 16 drawn points more than 20 px off the ball).** (1) KNOWN_ISSUES 097's rule "a click within 3 frames of an older click moves it" deleted each previous click when the user clicked frame after frame. (2) The app's own followed points between two of the user's clicks were only replaced when a new follow reached them; with clicks on almost every frame there is no room to follow, so old wrong points stayed and the line jumped between them. (3) The user's clicks (and followed points) up to 6 s of video apart were one line (`JOIN_MIN_VIDEO_S`), so one ball joined the next.
**Fixes (2026-12-16).** (1) The rule is removed from the Fix bar (`dropClicksNear` kept, V2); a click replaces only a click on the same frame. (2) `clearAutoAround`: a click first removes the app's own points between the user's neighbouring answers, then the app follows afresh from the click; the user's clicks and "No ball here" marks are never touched. (3) A piece of the user's track ends where the points are more than 1 s (real time × slow motion) apart, at a shot, at a change of take (KNOWN_ISSUES 101) and at "No ball here"; a new piece starts only where the app finds the ball again or the user taps it. I proposed 0.5 s; 1 s keeps `tests/manualBall.gaps.test.ts` "two clicks are connected" (clicks 1 s apart) unchanged, so only the test the user approved had to change. Tests: tests/aiClickEveryFrame.test.ts.
**Checked (2026-12-16, Chromium, sinner15).** One click followed 339 points; a wrong click 80 px beside the ball at 6.0 s, then correct clicks on 4 consecutive frames: all 5 clicks kept, and every point between 5.9 and 6.6 s within 1.5 px of the hand-verified ball path (0 off by more than 12 px). tsc 0 errors. Not checked on a phone.
**Not fixed.** The tracker still starts on wrong things (KNOWN_ISSUES 099, 100): the ball track you did not click is only as good as the finder.

## 103 — AI Analytics: a glitch next to the user's click came back after Undo and re-click (not reproduced)
**Symptom (reported 2026-12-17, iPhone, Precision on, screen recording).** Tapping exactly on the ball made the ball jump to the left; Undo and the same tap gave the same result every time. In the recording a stray ring sits at the picture's far left edge at net height, joined to the crosshair (which is on the ball) by a line.
**Findings.** The follow (`chainFromClick`, `useFollowBall`) is deterministic: the same click on the same analysis rebuilds the same points, and Undo removes only the click, so a wrong followed point next to the click returns. The Sinner clip's own analysis (desktop) has a junk piece along the net tape from the left edge at 48.8–49.1 s (track 295), where the glitch happened. Clicks on the true ball (found by colour every 0.1 s) at 48.0–49.0 s on that analysis gave 0 points off the ball (worst 9 px), so the cause is in the phone's analysis, which differs (fewer frames sampled); it was not reproduced. The iPhone-emulator run could not switch Precision on, so the two-finger tap was not checked either.
**Changes (2026-12-17, the Auto-follow switch below was removed the same day, see 104).** (1) **Auto-follow ON/OFF** on the Fix bar. OFF: a tap places only the user's point, removes the app's own points within 4 frames of it (`clearAutoNear`), follows nothing and the bar stays armed (tap, step a frame, tap), so the app can never rebuild the glitch. (2) A tap outside the picture (the black bars) is ignored with a hint (`insidePicture`) instead of becoming a click at the picture's edge. Tests: tests/aiClickEveryFrame.test.ts.
**Checked (Chromium, sinner15).** ON: one click followed 339 points. OFF: a tap at 6.0 s kept the track, added only the user's click and stayed armed; the next frame's tap added a second click with no follow. Not checked on a phone.
**Open.** The real cause of the left jump (needs the phone's analysis: a way to export it from the phone, or the same analysis run on the user's device).

## 104 — AI Analytics Fix bar: "No ball here" did not clear the wrong track, taps were blocked while the app followed, an Auto-follow switch was needed
**Symptom (reported 2026-12-17).** With Auto-follow off the user had to press Done and reopen Fix the ball many times, because after one fix the next tap on another frame did nothing; "No ball here" often did not work and left the wrong ball tracking on the picture; the user wants: "No ball here" = the ball track ends at the last good frame and nothing is drawn after it until the app recognises a ball again or the user taps one.
**Root causes (code).** (1) The tap needed "Ball is wrong here" pressed first (armed), and that button, like "No ball here", was `disabled` while the app was following (`follower.busy`), up to many seconds. (2) `markAbsent` marked one frame only: it removed points within a millisecond of the frame and overruled the tracker for one frame either side (`OVERRULE_FRAMES_S`); the app's followed points and the tracker's pieces next to it stayed drawn. (3) A follow could still deliver points after "No ball here" (a stale run), and a lone click was held half a second into the cleared stretch.
**Fixes.** The Fix bar is now: tap the ball (no arm button), **No ball here**, Undo, Clear track, Done, grip. The Auto-follow switch and "Ball is wrong here" are gone (code comments say why). "No ball here" (`noBallFrom`, `markAbsent(m, t, from)`): `from` = the user's last click before the frame (with none: the app's connected track, at most 1.5 s back, never before an earlier "No ball here"); the span (from, frame] is cleared: followed points removed, tracker guesses overruled (`withManualBall`), no lone-click hold into it, and `applyAuto` never adds points inside it. The follow is stopped and a stale run is abandoned (token checks before the chain and before each video run). The button is never disabled. `AbsentAt.from` is saved. Tests: tests/aiNoBall.test.ts (and the Auto-follow test of 103 was removed with the switch).
**Checked (Chromium, sinner15).** One tap followed 339 points with no arming; a second tap on another frame at once; "No ball here" at 7.0 s after clicks at 5.2 and 6.4 s cleared exactly 6.4 to 7.0 s (0 points left in it, the track before and after stayed), the screenshot shows the track at 7.0 s gone; a tap at 7.2 s started a new track and the cleared stretch stayed empty; "No ball here" pressed while the app was following stopped the follow within 15 s and nothing entered the cleared stretch. tsc 0 errors, `npm test` all pass. Not checked on a phone.
**Not done.** Points the app followed AFTER the frame (up to the next answer) stay; press "No ball here" again on a later frame if they are wrong.

## 105 — Small yellow ball: the app's ball track was on the ball in only ~45% of the frames (IMG_3904)
**Symptom (reported 2026-12-17).** The user wants the ball tracked at least 95% of the time with the app's own model. On IMG_3904 (884x1280, 60 fps, blue court, optic-yellow ball 5-8 px wide, filmed from behind) the app's chosen track was on the ball in 45% of the 330 frames where the ball is visible by colour (measured offline, tolerance 14 px).
**Root causes (measured).** (1) The three finders (two motion, one white) offered the ball in only 56% of those frames: a small ball against a court barely moves between nearby frames and is not white. (2) Where the tracker had the ball among its pieces, the per-frame choice "confidence x points" picked a longer junk piece (static yellow objects) over the real flight.
**Fixes.** (1) `lib/analytics/ball/colorBlob.ts` `ColorBallFinder` finds the ball by its yellow-green colour (round, ball-sized, not static for 12+ frames) and joins the other finders in `runAnalysis.ts`: the finders now offer the ball in 98%. (2) `lib/analytics/ball/ballPieces.ts` chooses the ball's pieces as ONE object (weighted interval scheduling of quality x duration; quality = confidence x colour/score x moves x not-crawling); used by `bestPieceAt` (Fix bar guess), `ballTail` (generated trail) and the Fix drawing.
**Measured (offline harness, IMG_3904, not a phone).** Track on the ball: 45% -> 96.4% (318/330, wrong 1, none 11). **Caveat: tuned and measured on this ONE clip**; the other clips were not re-measured with the offline harness. Tests: tests/ballPieces.test.ts.
**Also (same day).** The ball's trail is now 1 s behind the ball only (`TAIL_MIN_SEC = TAIL_MAX_SEC = 1`, effects.ts). That makes tests/aiAnalyticsIntegrated.test.ts:207 fail (it pins the old long tail): reported to the architect under Rule 8, NOT edited.

## 106 — Net clearance marking: after the 6th mark the 7th could not be placed (the 6th followed the finger)
**Symptom (reported 2026-12-19, iPhone, Precision on).** After placing mark 6 (net, right post at the floor), every touch for mark 7 (far baseline, left corner) moved mark 6 to the crosshair instead.
**Root cause (code).** `CourtMarkDialog.tsx` onDown: while marks were still to be placed, a touch whose crosshair was within 16 px of the mark just placed grabbed it to drag. With Precision, a new one-finger touch starts the crosshair where the last one was, i.e. right on that mark.
**Fix.** `lib/analytics/calibration/markGrab.ts` `markToGrab`: with Precision on, a new touch never grabs a placed mark while marks are still to be placed (adjust via the list or Undo). Mouse / Precision off and the "all placed, drag to adjust" step are unchanged. Test: tests/courtMarkGrab.test.ts. Not tested on a phone yet.

## 107 — AI Analytics skeleton missing or squashed on wide shots (small player)
**Symptom (reported 2026-12-19, generated video of IMG_6664).** The skeleton was often absent, and when drawn the legs were squashed upward (ankles at the knees, player circle at chest height).
**Root cause (measured).** The skeleton model ran on the whole 1280x720 picture; a player about 300 px tall is small for it. Same model and settings in Chromium on 60 frames: player found in 36, several of those with every joint on the upper body; smoothing then blends those into neighbouring frames.
**Fix.** `lib/mediapipePose.ts` `detectLockedPoseInCrop` + `poseCropBox`: once the player is found, the model runs on a square crop around them (2.4x shoulder-to-ankle height, 512 px), falling back to the whole picture when the crop shows nobody; the box is dropped after 0.5 s without a good pose. Used by AI Analytics (`runAnalysis.ts`) only; AI Track / AI Detect / live skeleton unchanged.
**Measured.** Offline frames: found 36/60 -> 56/60 (the 4 misses before the first sighting), the squashed frames come out right. Whole app in headless Chromium, 10 s of IMG_6664: time with a skeleton 58% -> 87%; aligned at all 10 sampled times where drawn (before: 3 of 6 drawn were squashed); skeleton time per sample 521 -> 508 ms (no slowdown). Not tested on a phone yet.

## 108 — AI Analytics: skeleton disappearing / not following the player; data column could not be moved
**Symptom (reported 2026-12-19, iPhone, generated video of IMG_6664).** Even after 107 the skeleton kept disappearing and the Spotlight was not always on the player; the data column could not be moved or resized.
**Root causes.** (1) AI Analytics made its own quick skeleton while it played the video for the ball (0.25x, fewer pose samples than frames, and the generated video only drew a pose within 0.1 s of a sample), separate from AI Track, the frame-exact pass the coach knows works. (2) Running AI Track for AI Analytics on this clip first gave nothing: AI Track picks its engine from ONE probe on the first frame; the small far player was not found there, so the pass fell back to MoveNet, which only collects while the on-screen skeleton is on (kept 0 poses, measured). (3) Data column: in `Canvas.tsx` the Fix-the-ball picker took a tap before the data column's hit test (code order; not reproduced in a browser).
**Fixes.** (1) Analyze now runs AI Track over the section at the chosen speed (new Speed row: 0.1x = max, 0.25x = balanced, 0.5x = fast, like AI Track), then the ball pass reads AI Track's poses at every frame (`runAnalysis` `poseAt`; the ball pass reads at the chosen speed, slower only if the device lags: `analysisRates`). Skeleton, Spotlight, shot detection and the body filter all use them. (2) For AI Analytics only, the pass uses MediaPipe whenever its model loads (`precisionModelReady`, `engineByAvailability`); the toolbar's AI Track is unchanged. (3) The data column is hit-tested before the picker.
**Measured (headless Chromium, desktop CPU, 10 s of IMG_6664, Speed 0.5x).** AI Track 295 frame-exact poses (294 from a crop around the player); skeleton present at 101 of 101 time steps of 0.1 s (before: 58), aligned with the player at all 12 sampled times. Cost: the AI Track step took 197 s for 10 s of video on this CPU (0.1x = heavy model + flip test, several times slower). Not tested on a phone; the data column fix not tested in a browser.

## 109 — AI Analytics: tail too thick, no Undo for bounce/contact on the phone, height on few flights, no placement map
**Reported 2026-12-19 (iPhone, IMG_6664).** (1) The ball line was too thick and hid the ball, also while fixing it. (2) Bounce and Contact (and their Undo) were in the side panel, which folds away on a phone; no "No contact here", no forehand/backhand with a contact. (3) Max height showed on only 2 flights: it needs a hit AND the bounce after it, and only 5 hits were found in 45 s. (4) The placement map never showed: the 18 court marks were placed through Net clearance, which switched on only that effect.
**Fixes.** (1) `drawTail` thinner (comet 0.6-2.6 px, ring 10 px, dot 2.5 px, little glow); on the analysis screen (`makeAnalyticsOverlay` view 'screen') it is drawn at 40% with no dot, and the Fix overlay (`drawFix`) is thin at 55%; the generated video ('video') draws it normally. (2) One Fix bar on the picture: Ball / Bounce / Contact, one Undo, No ball / No bounce / No contact here (`markNoShot`, `ManualBall.noShots`), Forehand / Backhand going with each contact (and setting the shot at the frame). (3) `rallyInsights` `arcs`: the height of every flight with two known ends (bounce to bounce, bounce to hit, hit to hit) from its flight time (`apexBetween`). (4) Enough court marks switch the placement map on; the stats panel and placement map are drawn only in the generated video.
**Checked.** Chromium (desktop): the bar's three tools, a backhand contact added, removed with No contact here, brought back with Undo; a bounce added and undone; the analysis screen shows the faint tail and no panels. Tests: tests/fixBarArcs.test.ts. Not checked: a generated video with the new panels/map, any phone. Open: hits found automatically are few, and the backhand reading is often wrong (user, 2026-12-19).

## 110 — Data column could not be placed before Generate; far-court ball rarely found
**Data column (reported 2026-12-20).** "Include the data column" only added the column to the generated video, at its default place: unless the skeleton had been switched on in Metrics, there was no column on the picture to move. Dragging it was not the problem (moved fine in Chromium with mouse, touch, Precision on/off, Fix the ball open/closed, emulated iPhone 13). Fix: switching "Include the data column" on shows the column on the picture at once (and off hides it again if this switch opened it), so it can be moved and sized first; the video uses its place. Checked in Chromium: shown on switch, dragged, hidden on switch off.
**Far-court ball (measured 2026-12-20, IMG_6664, 16 far-court ball positions marked by hand).** The finders offered the ball in 5 of 16 (within 2 frames, 10 px) and the chosen track was on it in 4-5 of 16. Causes: the ball is 3-4 px and pale (e.g. RGB 196,208,149), so the colour finder rejects it, and at the 640-wide detection picture it is below every size minimum; reading at 1280 wide alone did not help (5 of 16). Experiment (not shipped, `lib/analytics/ball/smallBall.ts`, uncommitted): a full-resolution pale-and-moving blob finder offers it in 10 of 16, but adds 12-24 candidates per frame (mostly the near player's clothes): with the near half of the picture left out the track is on the far ball in 9 of 16, without it IMG_3904 drops 94.5% -> 92.1% and a no-ball clip draws a ball 57% -> 85% of the time. Next: leave out the followed player's body (from the skeleton) instead of a fixed line, label far-court candidates and retrain the verifier with them, then re-measure on all clips.

## 111 — AI Analytics: frozen skeleton on the phone
**Symptom (reported 2026-12-20, iPhone, two tries).** The skeleton and the player circle stayed in one pose and place, beside the player, while the video played (screen recording: the same pose at every second sampled).
**Root cause (code; why the phone's AI Track pass found the player so rarely is not yet known).** AI Analytics read AI Track's skeleton with `getBakedPoseAt`, which snaps to the nearest sample across any gap. When the pass kept only a few samples, that one pose was returned for every frame of the analysis.
**Fix.** `Canvas.getBakedPoseNear(t, 0.12)`: a pose only where the pass has a real sample within 0.12 s; elsewhere none (no frozen skeleton). The panel now says how much of the clip has a skeleton ("skeleton on N% of frames") and warns below 50%, so the next phone run tells us what the pass found. Also: the Fix bar no longer mentions the removed "Ball is wrong here" button. Checked in Chromium (10 s of IMG_6664, 0.5x): skeleton on 100% of frames, aligned. Not checked on a phone.

## 112 — AI Analytics: heights from one bounce to the next spanned hits nobody saw
**Symptom (the user, 2026-12-21).** The 2026-12-19 rule drew a height for every flight between two known ends, bounce to bounce included. A player can volley, and the other player's hit between two bounces is usually not seen from behind, so a "bounce to bounce" flight could contain a hit and its height was then wrong. The user asked instead for the highest point of each crossing, one height on every change of direction (near side to far side, far side to near side).
**Root cause (code).** `rallyInsights` `arcs` paired every two consecutive known events (hits and bounces) and treated the time between them as one gravity flight, whether or not a hit could have happened in between (`apexBetween((B.t - A.t) / k, ...)` on bounce -> bounce).
**Fix.** `lib/analytics/crossings.ts` `crossingHeights` (RallyStats `crossings` replaces `arcs`): a crossing runs from one change of direction to the next (the skeleton's shots, the contacts placed with the Fix bar for either player, tracker deflections of 60 degrees or more); hits alternate between the players, so two hits in a row by the followed player mean the other player's hit was not seen. A crossing's height is the highest of its flights with both ends known (hit -> first bounce, last bounce -> next hit, or hit -> hit for a volley of at most 0.9 s); never across an unseen hit. Around an unseen hit, a bounce goes to its crossing by its side of the net (court or net marked) or else by timing; one that fits neither is left out. A crossing whose start was not seen gets a height only with the court marked (3D fit of the ball seen in its last 0.6 s, `source: '3d'`). Whose hit a Fix-bar contact or a tracker deflection is: the followed player's when their skeleton swings then (racket wrist >= 3 torso lengths per real second within 0.3 s), else the players take turns. Not by place in the picture: in Chromium on IMG_6664 the near player's body box covered the far player, so a far contact was read as the near player's (first version, fixed the same day). When the ball was not tracked in a flight (a far ball, or a flight the user marked by hand) the height is still shown, labelled on the line between its two ends. After the last known hit, or around an unseen hit, a bounce of unknown side more than 1.8 s after the hit is not used (`FIRST_BOUNCE_MAX_S`). The video, the stats card (HIGHEST) and `topHeightM` read the crossings. Tests: `tests/crossingHeights.test.ts` (11).
**Cost (measured, this machine, 30 s rally, 20 hits, `rallyInsights` per call).** No marks: 0.4 -> 0.3 ms. Court marked and none of the other player's hits seen (the worst case, one 3D fit per crossing): about 2x, 73 -> 150 ms and 97 -> 190 ms in two runs. It runs once per analysis and per Fix-bar change (memoised in AiAnalyticsPanel), not per frame.
**Runtime check (Chromium, IMG_6664 16-26 s, no marks).** Analysis ran with no page errors. The tracker's only bounce was 0.03 s after a hit (the racket), so no crossing had a height on its own, as with the old rule. A far contact and its bounce placed with the Fix bar gave the crossing "↑ 1.2 m", drawn on the picture. Not checked on a phone.
**Left as it was (known, pre-existing).** A contact the user adds for the OTHER player (Fix bar, Contact) is numbered and counted as one of the followed player's strokes ("#2 FH" in the runtime check), so it also enters the FH/BH counts. Proposed fix: mark such contacts as the other player's (not numbered, not counted), using the same swing rule. Needs approval (it changes the stroke counts).
**Left as it was (known, low).** The per-shot "peak" in the panel (`ShotInsight.maxHeightM`) still uses the shot's flight to the first bounce before the next detected shot. When the far bounce and the other player's hit are both missed, that can use the bounce on the player's own side (a 2 s "flight") while the video shows no height for that crossing. Proposed fix: read the shot's peak from its crossing; it changes pinned per-shot tests, so it needs approval.
**Open test findings (Rule 8), not edited, waiting for the user's written approval of the new expectations.** (1) `tests/fixBarArcs.test.ts` "rally arcs: the flight from one bounce to the next gets its own height" fails (it asserts the removed bounce-to-bounce height; `arcs` no longer exists, so tsc reports TS2339 there too). (2) `tests/crossingHeights.test.ts` "the user marks the other player's hit with the Fix bar…", its second assertion "player, player, player…" expects 0 crossings and gets 2: it pinned the first version's rule (a contact on the followed player's body is theirs), replaced by the swing rule above after the Chromium check.
**Class of mistake.** Treating the time between two observed events as one free flight without checking that nothing (a hit) could have happened between them.

## 113 — Hits not counted from behind; backhands read as forehands (FIXED 2026-12-23, not checked on a phone)
**Measured 2026-12-21 (Chromium, AI Analytics at 0.5x, AI Track skeleton, own clips; every detected swing labelled by eye from crops).**
- Forehand/backhand: IMG_6705 5/5, IMG_6768 6/6, IMG_6664 16-26 s 2/2 forehands read correctly. All three clips are forehand-only, so the backhand misreads the user reported cannot be measured yet. Needs: a clip of the user's own play with backhands (and the Fix-bar FH/BH corrections as labels).
- Hits counted: IMG_6768 has 6 real forehands but only 1 was confirmed by the ball (5 stayed "swing?", n = 0); IMG_6705 5/5 confirmed. Offline the incoming ball reaches the racket in a short piece (e.g. 5.33-5.48 s ending 41 px from the wrist at the 5.50 s swing), and the verifier drops the earlier part of the incoming flight (found only with the verifier off). In the app run no piece was there. Not fixed: needs a measured change to the verifier or to ballConfirm, checked on all clips.
**2026-12-23, root cause and fix (part of the approved plan for 118).** The statement above that these clips are forehand-only was WRONG: looked at hit by hit, IMG_6768 has 5 forehands and 7 backhands, IMG_6705 has 6 forehands and 5 backhands.
- **Why hits were missed:** a stroke needed a fast racket wrist in the skeleton (6 torso lengths per second). Filmed from behind the body hides the wrist at most hits (score 0.01-0.5, or 3-5 torso lengths per second), so no swing was seen.
- **Fix** (`lib/analytics/shots.ts` `ballHits`): in real time, the ball turning at racket speed beside the player (`track.ts` `racket`), or a flight that starts there and leaves fast, is a stroke; a swing with the ball leaving right after it counts too. The side is where the ball was last seen coming in, against the body's middle and the HIPS' direction (the skeleton swapped the shoulders for 2.6 s on IMG_6768). The body's place is filled in across skeleton gaps up to 1.3 s.
- **Landing** (`rally.ts`): a bounce on the hitter's own side later than 1.2 s is the other player's ball, not this shot's landing; a ball up to 2.5 m long that the player got back was in (far depth is right to about 1 m); a wide ball stays out.
- **Speeds are off by default** (also on the stats card) until they are checked against a radar: more landings would have made them appear, one of them 6 km/h.
- **Measured (skeleton from the app in Chromium, ball offline, every hit looked at):** 

| Clip | Real strokes | Counted before -> now | Right side now | Counted twice / not a stroke |
|---|---|---|---|---|
| IMG_6768 (the rules were made on it) | 12 | 2 -> 12 | 12 of 12 | 0 |
| IMG_6705 | 11 | 2 -> 9 | 9 of 9 | 0 |
| IMG_6664 | 18 | 10 -> 15 | 14 of 15 | 0 |
| IMG_3904 (never looked at while making the rules) | 8 | 7 -> 8 | 8 of 8 | 0 (before: 1) |

IMG_6705 and IMG_6664 were looked at after the first version and led to four corrections (where the ball was last seen coming in, only pieces that are the ball, a reach of 2.5 torso lengths, 0.9 s between two strokes), so they are not untouched tests either. Missed: the ball not seen around the hit.  IMG_3904 is the one untouched test: only forehands, and the old rule already counted 7 of its 8; its one stroke counted twice (a bounce taken for the contact) was fixed after it.

## 114 — Few heights between the players' strokes (back view)
**Symptom (the user, 2026-12-22, generated IMG_6664 video).** Many crossings between the two players' strokes showed no height.
**Root cause (code).** A crossing's height from the flight time needs its hit AND the bounce after it (or the next hit for a volley). From behind, the far-court bounce is rarely detected (KNOWN_ISSUES 110, BALL_BASELINE E5), so the followed player's crossings had no height; the 3D fit was only used for crossings whose start (the other player's hit) was not seen.
**Fix.** `crossings.ts` `by3dAfter`: with the court marked, a known hit whose bounce was not seen gets its height from the 3D fit of the ball seen in the first 0.6 s (else 0.35 s) after it: one gravity arc, going away from the hitter, starting at racket height, top inside the seen part or up to 0.35 s after it. Without the court marked there is still no number (the panel now says "mark the court: a height on every crossing"). Test: `tests/crossingHeights.test.ts` (simulated back-view shot, 1x and 4x slow motion: within 5 cm).
**Cost.** `rallyInsights` worst case with the court marked (30 s rally, 20 hits, nothing else seen) 155 -> 184 ms on this machine; no marks unchanged (0.3 ms). Once per analysis / Fix change, not per frame. Not checked on a phone.

## 115 — The new ball detector marks wrong things as the ball on courts it has not learned (clay)
**Measured 2026-12-22 (offline, own clips).** IMG_1460 and IMG_6490 (clay, almost no ball in play): a version that had not seen the clip drew a ball at 57 of 158 and 134 of 315 moments (the older finders: 21 and 147). Mostly shirt logos, signs, small objects on the court. On blue hard courts (4 clips, each unseen) about 90% of the shown positions were right.
**Root cause.** Training footage is almost all blue hard court; the two clay clips teach what is not a ball there, but contain almost no ball in play.
**2026-12-23.** First labelled clay rallies: clearly better on the same court (E9: about 25% -> 37% of all moments right on the unseen half), no gain yet on a clay court it has not seen. Not in the app yet.
**Proposed fix.** Labelled rallies on clay, green and indoor courts (back view); and leaving out places on the followed player's torso (skeleton). Severity: medium (wrong balls drawn on such clips; the Fix bar can correct them).
**Not known:** speed on a phone (the app measures it and falls back; docs/BALL_BASELINE E8).

## 116 — AI Analytics on the iPhone: the skeleton is frozen for the whole clip, the map stays empty (FIXED, not checked on a phone)
**Symptom (the user, 2026-12-22, generated IMG_6768 video).** One pose for 31.7 s beside the moving player; the placement map had no dots. The ball track was right.
**Evidence.** Three joints measured every 0.2-2.4 s in the video stay within 1.5 px, but the angles in the data column change by 1 degree and the player circle (drawn only where a pose exists within 0.1 s) is there throughout. So the pass stored a pose at every moment, all from the same picture. It is not 111 (one pose held across a gap).
**Root cause.** AI Track's pass steps the page's video by seeking, and on this phone the picture it reads can stay the same while the time moves (known from 061 round 4 and 069; why WebKit does this is not known). The Metrics export refuses such a track (`checkAnalyzedTrack`, `lib/exportOverlay.ts`); AI Analytics (`AiAnalyticsPanel.tsx` `analyze`) uses it unchecked. The panel's "skeleton on N% of frames" counts poses, so it read high. The map draws only the landings of the followed player's shots, and shots need a moving skeleton: no shots, no dots.
**Fix (approved 2026-12-22).** `lib/analytics/frozenPicture.ts`: while AI Track runs, the panel looks at the page's video (64 px grey copy, every 0.12 s); 6 looks in a row at different times with the very same pixels = frozen: the pass is stopped. A stored skeleton that moves under 2% of its size over 3 s or more is refused too. Then the track is dropped (`Canvas.dropBakedRange`, so the video cannot fall back to it) and the ball pass detects the skeleton from its own playing video at the chosen quality; the panel says so. The map also shows bounces that belong to no shot of the player as small white dots (`RallyStats.otherBounces`). Tests: `tests/frozenPicture.test.ts`, `tests/rallyInsights.test.ts`.

## 117 — The court lines are off when the real (doubles) net posts are marked (FIXED)
**Symptom (the user, 2026-12-22).** The drawn lines lie beside the marked ones, about 20 px at the left.
**Root cause.** `NET_POST_OFFSET` = 0.914 m outside the SINGLES line (singles sticks), while the dialog asks for "Net, left post". The usual posts stand 0.914 m outside the DOUBLES line (2.286 m from the singles line).
**Evidence.** Real positions read from IMG_6768: with the outer posts the floor error is 26.0 px and the left sideline is drawn (182,559)-(406,350), as in the user's video; with the singles sticks of the same net 2.6 px and (198,562)-(422,351), on the real line. Bounce places, speeds, clearances and heights from such marks are wrong too.
**Fix (approved 2026-12-22).** `calibrateCamera` fits both kinds of post and keeps the one that agrees with the other marks (the singles sticks when the marks cannot tell, for example 4 floor marks of which 2 are posts). Test with the real places of IMG_6768: `tests/cameraCalibration.test.ts`.

## 118 — AI Analytics: the placement map stays nearly empty although the ball is tracked
**Reported 2026-12-23 (iPhone, generated IMG_6768 video).** "The ball placement map only showed a dot once or twice." In that video: 6 small white dots by the end, no coloured one (no shot of the player got a landing), 5 strokes counted, none after about 14 s although the rally goes on.
**Measured (offline, detector in the app + tracker; every turn checked by eye).** Near-side bounces the ball track runs through / reported as a bounce: IMG_6768 11 / 4, IMG_6664 5 / 3, IMG_6705 3 / 2, IMG_3904 6 / 5: 14 of 25. Two racket hits were called a bounce (IMG_6768 20.03 s, IMG_6664 29.51 s).
**Root causes (code).** (1) `lib/analytics/ball/track.ts` ignores a turn when the ball travels less than `minPieceTravel` (20 x noise, about 35 px) on either side; a ball hit soon after its bounce travels 15-34 px. The rule is there for slow motion (16 false hits in one stroke). (2) `eventBetween` calls every falling-then-rising turn a bounce and never compares the speeds. (3) The player's own landings are on the far side, where the bounce is a tiny kink inside one smooth piece: almost never found. (4) Strokes: see 113. (5) `drawPlacementMap` draws other bounces at 0.32 m, about 4 px in a 720p video.
**Fixed (approved 2026-12-23), strokes still open.** `track.ts`: (a) a short piece counts when the turn itself is fast (at least 0.2 picture diagonals per second), and two pieces may share a frame or two; (b) `eventBetween`: a ball that rises slower than it fell came off the ground, faster = off a racket; (c) `smallTurns`: on the far court the turn is read from the measured places, one curve before and one after, also across a break of up to 0.2 s; two bounces in a row at the same end = the ground, then the racket; (d) `ballPieces.ts` `ballTurnsOnly`: small turns count only on the piece that is the ball; (e) bigger dots with a dark edge.
**After (offline, same four clips, every bounce checked by eye).** Near side 29 of 29 real bounces the track runs through (17 before: four were missing from the first count), no racket hit called a bounce (3 before). Far side: 17 found, all 17 right by eye (about 1 before). IMG_6768: 20 bounces, all 20 on the court map (6 dots in the user's video). The tracker takes 0.4 s for 1712 pictures.
**Limits.** The rules were made on these clips; the clay clip from behind (mostly serves) has no near bounce to test them on, and a serve's hit is still called a bounce there (the map leaves out a bounce at a counted stroke). A far dot is right to about 1 m: 2 px in the picture are 0.6 m. A bounce with fewer than 5 sightings of the ball on one side stays missing.

## 119 — AI Analytics: the data column looks small on the phone and big in the generated video
**Reported 2026-12-23 (iPhone).** The user made the column smaller; the video showed it big (36% of the width, 48% of the height, under the placement map, which hides its numbers).
**Reproduced (Chromium, iPhone 13 profile).** The width is kept (30% of the picture on the screen and in the video). The height is not: on the screen the column is an empty one-line box (100 x 32), in the video it has four rows (100 x 79).
**Root causes (code).** The screen shows the live column, empty before Generate, while the video adds the four joint-angle rows (`liveColumnRows`). The smallest size is 0.6 x 150 px, 27% of a 330 px phone picture. The column and the map are both placed top right and nothing keeps them apart.
**Fixed (approved 2026-12-23).** While the column is included in AI Analytics, the screen shows the video's column: its rows, inside the picture, clear of the map and the stats card (`placeColumn`, one function for the screen and the video; Canvas prop `columnInVideo`, live mode only, display only). It starts on the left at about a quarter of the picture's width, keeps its own place and size apart from the Metrics column, and goes down to 0.4 x (18% of a phone's picture).
**Also found.** The + and - buttons right under the column took the touch meant for its resize corner; under a narrow column they now start 22 px lower. The user also found them huge (44 px squares beside a 79 px column): they are 20 px round buttons now, with an invisible 34 x 40 px touch area, on every phone column.
**Checked.** Chromium, iPhone 13 profile: shrink (24% to 21%), enlarge, move, Generate: 21% of the picture on the screen and in the video. Not checked on an iPhone.

## 120 — AI Analytics: bounces are missed when the camera is high or the video has 30 pictures a second (FIXED, not checked on a phone)

**What.** On a comparison video of another court (640x360, 30 pictures a second, camera high behind the baseline) the ball model saw the ball at 21 of 24 near-side landings, but only 7 became bounces, so the map stayed nearly empty.
**Why.** A ball coming towards a high camera goes on DOWN the picture after its bounce, only slower. `eventBetween` and `smallTurns` (lib/analytics/ball/track.ts) both waited for it to rise, so it was called a deflection or nothing. At 30 pictures a second the pieces around a bounce are also only 3 to 5 places long.
**Fix.** In free flight a falling ball never slows its way down the picture, and the near player's racket sends it up. So a fast fall that keeps at most 60% of its speed from one picture to the next is a bounce (`TOWARD`, `towardBounces`). It must be seen for 0.06 s on both sides, go on moving, and lie on the piece that is the ball.
**Measured.** That video: 16 of 24 near-side landings (was 7), median 0.35 m from the other app's dots, no more bounces without a dot than before (4). The four back-view clips: the 29 known near-side bounces still 29, two more real ones found (looked at by eye), none wrong, strokes unchanged. The rule was tuned on these same videos.
**Still open.** The far side of that court: the model sees the ball at 7 of 26 landings (training on other courts, docs/BALL_BASELINE_2026-12-17.md). Speeds from 30 pictures a second are not usable (0.5 to 3 times the other app's).

## 121 — AI Analytics: the ball trail is drawn where there is no ball (FIXED in part, not checked on a phone)

**What.** The trail also showed fans' balls, shoes, a coach's racket, and straight lines guessed across places where the ball was lost.
**Measured, judged by eye without knowing the source.** The wrong places were nearly all on pieces that were short or full of holes and led nowhere, or were filled in across a hole of more than 0.08 s (right 38 times, wrong 47).
**Fix.** The checker, `sureBall` (`lib/analytics/ball/ballPieces.ts`): of the pieces that may be the ball, one stays when a ball could have come from the piece before it and gone on to the next, or when it is long, well seen and moving. Places filled in across a long hole are left out and `ballTail` draws no line across them. A turn goes when nothing near it is left. What the user placed is never touched. Strokes are still read from everything the tracker found, so they do not change.
**Measured after** (right / wrong places shown): see docs/BALL_BASELINE_2026-12-17.md, "The checker". The 29 known near-side bounces of the four back-view clips are all kept.
**Still open.** 5 to 7 of 100 places shown are still wrong on blue courts, 10 of 100 on the green court. The trail has more gaps than before: on purpose.

## 122 — AI Track: pieces of the skeleton are missing, and shoulders and arms change sides after a hole (FIXED, not checked on a phone)

**What.** On a busy or slow device the skeleton had holes, and after a hole left and right shoulders and arms could stay swapped for seconds.
**Measured** against 164 pictures labelled by hand (share of joints within 10% of the player's height): in the app's run wrists 75%, elbows 81%, shoulders 88%, wrists swapped in 10 of 64. The same detector given every exact picture: 96%, 98%, 98%, none swapped. So most of the errors came from the app's run, not from the detector.
**Why.** (1) `seekTo` in the AI Track pass (`app/analysis/page.tsx`) stopped waiting after 300 ms. A seek took 130 to 1,127 ms here; detecting before the picture is there finds nobody, and the sample was lost. (2) Step 1 of `validateTrack` (`lib/skeletonValidate.ts`) compares left and right with the previous sample, also when that was seconds ago; a player who turned in between came back with swapped sides, and every later picture was compared with that one.
**Fix.** (1) It waits on while the video is still seeking, at most 3 s, and only the usual 300 ms once three pictures in a row never came (`lib/trackSeek.ts`); a picture that is there is taken as before. (2) No comparison across more than 0.12 s, the limit the other checks already use.
**Also.** The Analyze button said "0%" during the whole skeleton step; it shows the real percentage now.
**After**, the whole app run on IMG_6705 (Chromium, the machine just as busy), 80 labelled pictures: holes over 0.12 s 8 to 0 (2.7 s of 28.1 s lost to none); within 10% of the player's height: shoulders 82 to 98%, elbows 77 to 98%, wrists 83 to 98%, hips 97 to 99%; swapped wrists 6 of 38 to none, elbows 11 of 55 to none, shoulders 14 of 71 to 2 of 75. Strokes counted 3 to 9, all 9 real by eye and at the contact; at least two more look missed (about 10.2 s and 17.6 s, judged by the rhythm, not looked at). The ball rules changed too between the two runs, so the strokes are not the skeleton's doing alone. The pass takes longer where pictures come slowly: about 0.6 s a picture here.

## 123 — AI Analytics: bounces on the far side are missed when the ball is hidden as it lands (FIXED in part, not checked on a phone)

**What.** On the comparison video (another court, 640x360, 30 pictures a second) the best ball models see the ball at 17 of 26 far landings, but only 2 became bounces.
**Why.** The far ball disappears behind the net or against the white line as it lands, often for 0.2 to 0.3 s; the rule joined at most 0.2 s and wanted five places on each side, which is twice as long at 30 pictures a second as at 60.
**Fix (`lib/analytics/ball/track.ts`).** (1) `lostBounces`: it came down, was lost for up to 0.3 s, and goes up again; carried on, both paths lead to the same place at the same moment, in the same direction. The place comes from curves: straight lines put it about 10 px too high. (2) `smallTurns` counts time, not pictures: three places at 30 a second, if the ball is fast and was seen in a good part of the pictures (`dense`).
**Measured.** That video with the two models voting: 24 of 50 landings (19 before), far side 6 of 26 (2 before), each within 0.8 m, bounces without a dot 6 (5 before). Our four clips (live model): 11 more bounces (21 to 32 besides the 29 known ones), all 11 real by eye, typically 2 px from the lowest place seen; the 29 known near bounces, the racket hits and the strokes unchanged. No new bounce on CLAY_back.
**Still open.** A deep ball is hit at once by the far player, so there is no "down and up" to see.
**Tried and dropped.** Calculating the landing from the flight and the marked court: 7 m off in the middle case (gravity only), 8 m with air resistance and topspin, 6 m with the start fixed at the near baseline. One camera behind the court cannot tell lower and nearer from higher and farther well enough at this picture size.

## 124 — AI Analytics: a shirt badge, a white shoe or yellow shorts shown as the ball (FIXED, not checked on a phone)

**What.** On IMG_6490 most places shown while no ball was in play were the round badge on the player's sleeve; on IMG_6705 yellow shorts, on IMG_3904 a white shoe.
**Why.** To a detector that looks at 40 pixels these are small bright round things that move, and the tracker saw a smooth path: the player's.
**Fix (`lib/analytics/ball/ballPieces.ts`, `ridesOnBody`).** A piece that keeps its place next to one joint (within 5% of the player's height, at least 4 pictures with a skeleton) is not the ball. Hands and wrists are left out: a ball held or tossed is a ball.
**Measured.** Pieces on the body stay within 1 to 4% of the height; real balls on the four own clips never below 7%. IMG_6490 with the app's skeleton and the new network's places: 3 of 12 pieces are on the body, all three badges; the flights of real balls stay. Older ball finder: IMG_6705 loses two pieces, both shorts; IMG_3904 one, a shoe; IMG_6664 and IMG_6768 none.
**How it was tested.** The test browser here has no graphics chip, so inside the app it uses the older ball finder (the new network would need more than 250 ms per picture). The new network was run outside the browser and its places joined with the app's own skeleton, tracker and checker.

## 125 — Ball training: labels one picture off (FIXED for the new models; training at home runs on the old labels until it is restarted)

**What.** Many ball labels belonged to the picture before or after the one they were trained with: CLAY_side 70 of 81 (typically 21 px off), IMG_6664 45 of 212, part of IMG_6705 and IMG_6768.
**Why.** Labels carry a time; the picture number was worked out as `time x 60`, but iPhone clips have a slightly uneven frame rate.
**Fix.** Use the clip's real frame times. **The class of mistake:** never turn time into a picture number by multiplying.
**Measured.** The same network trained from zero on corrected labels beats every earlier one (BALL_BASELINE, round 7).

## 126 — AI Analytics: strokes are missed or timed up to 0.2 s off, and the other player's hits are not counted (FIXED behind a switch that is OFF)

**What.** Compared with 98 contacts read picture by picture on four clips: 38 of 50 strokes of the followed player within 0.1 s, 6 wrong; on IMG_6664 half of them more than 0.1 s from the real contact. No hit of the other player is reported, so a rally has no length.
**Why.** The moment comes from the end of a ball flight or from the wrist's top speed: both are uncertain when the ball is lost on the racket or the body hides the wrist. The sound track, which holds every hit, was not used.
**Fix.** `lib/analytics/sound/` (docs/SOUND_HITS_2026-12-24.md), switch `SOUND_HITS_ON`, off until checked on real devices; to try it: `/analysis?try=sound` (`lib/tryFeature.ts`, remembered until the tab is closed, `?try=none` forgets it).
**Measured.** 50 of 50 with none wrong, forehand / backhand 50 of 50, middle error 12 ms; the other player 46 of 48 with 3 wrong. The rules were written while looking at these four clips; on a clip never heard before, 9 of 9 on the first try with one wrong. CLAY_side 8 of 10 on the first try, 10 of 10 after two fixes. In the whole app in a browser on IMG_6705: 11 of 11 strokes, 10 hits of the other player, one rally of 21.
**Still open.** Serves: 5 of 7 on CLAY_back (0 before), tuned on that one clip (docs/SOUND_HITS_2026-12-24.md, part 2).

---

## 127 — AI Analytics: the skeleton follows a spectator in front of the camera instead of the server (NOT FIXED)

**Found:** 2026-12-24, on CLAY_back, while looking for serves.

**Symptom.** In 2 of 7 scenes the skeleton sits on a spectator's head at the bottom of the picture, also when the coach tapped the server. No serve can be read there.

**Likely root cause (measured on the output, not yet traced in the code).** The server is small (torso 45 px of 1280) and is lost for a moment; after a second
without them the follow takes the biggest person again (lib/analytics/followPlayer.ts), who is the spectator (torso 90 px).

**Proposed fix.** After a tap, never go to a person of a very different size or far from the last place; stay empty instead.

**Severity:** medium — wrong player followed on clips filmed from the stands.

## 128 — AI Analytics: marking the court by hand takes up to 18 taps (FIXED: the app finds the court, on since 2026-12-30)

**What.** The placement map and the net clearance need the court and net marked by hand, point by point.
**Fix.** `lib/analytics/calibration/findCourt.ts` proposes the marks, the coach checks them (docs/COURT_FINDER_2026-12-24.md). On for everyone (`ENABLE_COURT_FINDER`); tried by the owner on an iPhone 14 Pro.
**Measured.** 84 of 84 single pictures of the four clips it was made on, 0 wrong; the clip kept aside 0 of 21 sure on the blind try (right, but "not sure"), 18 of 21 after a rule for cropped clips.
Hand-held clips are followed since the second version, without net clearance.

## 129 — Court marking: on an upright phone a wide clip is shown stretched (FIXED, not checked on a real phone)

**What.** In `CourtMarkDialog.tsx` a 16:9 clip on a 390 px wide screen was drawn about 1.6 times too tall. Marks landed in the right place (both axes were scaled on their own), but the court looked wrong.
**Why.** The picture's box had `height: 100%` with `maxWidth: 100%`: when the width was cut, the aspect ratio was given up.
**Fix.** The box is sized from the room there is, by whichever side runs out first, and again when the screen turns.
**Measured** in Chromium at 375x812, 320x568 and 812x375, a wide and a tall clip, by touch and with Precision: shape right in all six, 36 of 36 marks placed, the farthest 0.03 screen px from where it was put. **Still small:** on a phone held sideways (812x375) the buttons leave the picture 135 px of height.
---

## 130 — AI Analytics: the sound of a long match is silently missing, and reading it copies the whole video into memory (FIXED behind the switch that is OFF, not checked on an iPhone)

**Found:** 2026-12-24, by the work on the match page.

**Root cause.** `readSound` used `fetch(blobUrl).blob()`, which copies the whole file; on a phone that fails for a file of a few GB, and every failure
was returned as `null` without a reason. Sections over 30 minutes were refused the same silent way.

**Fix.** Only the needed bytes are read, in pieces, with a reason when it cannot be done (docs/SOUND_HITS_2026-12-24.md, part 3; `lib/localFiles.ts`).

**The class of mistake:** a blob address is not a file handle. Keep the File and `slice` it. The same pattern is still in the export
(`lib/cropExport.ts`, the whole source is loaded to copy its sound; `AiAnalyticsPanel.tsx`, the source blob for the video with effects): not touched here.

---

## 131 — Live skeleton: late, frozen between results, worse again on every replay (FIXED behind a switch that is OFF, not checked on a phone)

**What.** With AI Track off the skeleton trails the player. In the real app at 1x it stayed unchanged on 55% of the new pictures (86% with a detector 250 ms slower).
**Why.** (1) A result is drawn when it arrives, by wall time, although it describes an older picture (`lib/liveDisplay.ts`). (2) An uploaded video lies under the canvas, so the canvas was redrawn only when a result arrived: the prediction between results was hardly ever drawn. (3) A replay started from nothing, although every picture had been measured the first time.
**Fix (`lib/liveTrack.ts`, `/analysis?try=live`, `?try=none` forgets it).** Results are kept by the media time of their picture; the skeleton is drawn for the picture on screen: exact when known, between two known ones, else a short damped prediction. Known pictures are not detected again. Joints fade, a lone wrong place is ignored, left and right keep their places, nothing is continued across a seek. AI Track is drawn by the time of the presented picture too. Skeleton off and on starts over.
**Measured** in the real app (Chromium, three own clips, mean distance of the drawn joints to the body in body heights, before -> after): 1x 0.040 -> 0.038, 0.5x 0.023 -> 0.015, 0.25x 0.013 -> 0.009, 0.1x 0.010 -> 0.007, 1x played again 0.027 -> 0.009. Detector 100 ms slower: 0.109 -> 0.103, 0.059 -> 0.046, 0.030 -> 0.020, 0.015 -> 0.011, again 0.076 -> 0.017. "The body" = the detector's own track, smoothed around each picture: the detector's own mistakes are not in these numbers.
**Limits.** Without the second video the FIRST play at 1x is smoother but hardly closer: over 100 ms and more a tennis stroke cannot be predicted (the best linear predictor fitted on our clips gains 10 to 30%).
**Second video running ahead (`?try=live,ahead`, 2026-12-25).** A hidden copy of the clip plays two round trips ahead; its results are known when the picture comes. First play, detector 100 ms slower: 1x 0.109 -> 0.031, 0.5x 0.059 -> 0.012, 0.25x 0.030 -> 0.009; fast detector 1x 0.040 -> 0.016; 250 ms slower 1x only 0.198 -> 0.138 (skeleton missing 3.7% of the time), 0.5x 0.109 -> 0.021. It is let go when the main video stalls or loses many pictures, and not started where the pictures are known. An earlier version stalled the main video on an iPhone (docs/SKELETON_LOOKAHEAD.md): this one has NOT been tried on a phone.
**Cost.** The skeleton is drawn for every picture; where the browser drops pictures, at most 30 times a second for 10 s (`DrawPace`). Dropped at 1x on a machine without a graphics chip, same session, 12 plays each: today 2.2%, `live` 1.5%, `live,ahead` 1.8% (0 to 21 a play, so no real difference).
**Who is followed.** With the switch the live detector starts with the tall person near the middle who is not cut off by the lower edge (`playerLike`), not the surest one: right on 441 of 441 pictures of four clips (before 426; the 15 are IMG_6705 and one of IMG_6768). First 6 s of IMG_6705 in the app: on the player 0 of 287 before, 285 of 285 after.
**Still open.** A second or so after pressing play the second video is not far enough ahead yet. The iPhone.

## 132 — AI Analytics: on a small video (640x360) many balls are missed (IMPROVED, not checked on a phone)

**What.** Clips shared in a chat are often 640x360. There a far ball is only 2-3 px wide, and our detector was trained on pictures 1280 px wide. The app gave it the small picture as it is.
**Also wrong in our own reports:** the exam on the green court always enlarged that 640x360 film twice, the app did not. The numbers given for it (62 right, 2 wrong, 26 of 50 landings) were therefore better than what the app did (50, 1, 19).
**Fix.** `heatScale` (`lib/analytics/ball/heatBall.ts`): when the longer side is under 960 the picture is enlarged for the detector, at most twice. Normal videos are read exactly as before.
**Measured** (150 moments and 50 landings of a court never trained on, shipped network, outside the browser): own size 50 right / 1 wrong, 19 landings; enlarged with bilinear smoothing 61 right / 3 wrong, 24 landings.
**Cost.** A small video now takes the detector as long as a 1280x720 one (four times the picture points).
**The class of mistake:** an exam that prepares its pictures differently from the app.
**Still open.** The network itself is being trained on such pictures; far landings stay the weak spot.
## 133 — AI Analytics: hits from the court next door are taken for ours (IMPROVED behind the switch that is OFF)

**Found:** 2026-12-24, in simulated matches.

**Root cause.** Every hit was judged alone: nothing compared it with the other hits of the same player.

**Fix.** `lib/analytics/sound/ours.ts` (docs/SOUND_HITS_2026-12-24.md, part 4). Tested on mixed sound only, never on a real second court.

**Still open.** A second court as loud as ours: with a skeleton 12.5 false hits per 100, by ear alone 33 and only 73% of ours kept. The rules run only where a second court is
proved (part 7), because on an unseen court without one they removed real hits.

---

## 134 — AI Analytics: the ball bounced before a serve counts as hits, so rallies are too long (FIXED behind the switch that is OFF, checked on the film where it was found; not on a phone)

**Found:** 2026-12-24, by eye on an unseen court: "longest rally 18 hits" where it had about 10; also one stroke counted twice (0.29 s apart).

**Root cause.** Bounces that sound like hits fitted the turn-taking of two players, and nothing said that a rally starts at the serve.

**Fix.** docs/SOUND_HITS_2026-12-24.md, part 6.

**Still open.** When the far player serves and the bounces sound like hits, most of them still count (105 of 129 in composed matches).


## 135 — AI Analytics: only one player has a skeleton, a place on the court and strokes with a side (IN PROGRESS behind a switch that is OFF: not good enough on an unseen court)

**What.** The other player was heard (126) but never seen: no skeleton, no forehand or backhand, no place.
**Why.** MediaPipe's person finder does not see a player of 55-60 px, however close the crop (15 of 48 hits). Its joint step does.
**Fix.** `lib/analytics/players/`: the engine is started on the near player, then shown the far one, so the finder is skipped. Who is who = the side of the net on the marked court. To try it: `/analysis?try=players`.
**Measured, and what is not reliable.** docs/BOTH_PLAYERS_2026-12-24.md.
**Blind test on an unseen court (24 December, 640x360, 21 s, by eye): not ready.** The far skeleton jumped to a line judge when the player hit beside him and stayed there for 2.8 s; nothing was drawn at 2 of 6 real far hits; 2 strokes right, 2 wrong, 4 unknown. Two of the "far hits" were ball bounces before a serve (since fixed, 134).
**Second version (25 December), tried on made-up scenes only; the blind film has to be repeated.** Root causes, each reproduced with a person put into the owner's clips: (1) the engine takes any body in its square, and the clothes were compared as one sum, so a body put together from two people passed; (2) one refused look at the hit lost the whole part, and feet one picture line too high were "off the court"; (3) a "swing" was the speed of a trembling wrist; (4) started on the near player's back, the engine gave the far one back to front all through a clip, so every side was wrong.
Now: whoever stands still is painted over before the engine looks, clothes count part by part, three sure pictures after a loss, a stroke needs a racket moving beside the body, else "the picture shows no swing". Lessons: a person finder needs to know who is NOT wanted; test false hits while the player RUNS, not only while they wait (26 of 44 slipped through the first rule); a canvas fed from a video keeps every whole picture in memory.

## 136 — TensorFlow.js's threaded processor backend does not start in a production build (AVOIDED in the racket model; elsewhere not checked)

**Found:** 2026-12-25, racket model behind `?try=racket`.

**Symptom.** On a cross-origin-isolated page, `tf.setBackend('wasm')` in a production build reports "Uncaught ReferenceError: a is not defined" from a `blob:` worker and does not come up. The development server is fine.

**Root cause (from the error; the library's code was not traced).** The library starts its helper threads from a piece of its own code turned into text; the build's minifier has renamed names in it.

**Fault assessment.** Build and library together. `lib/racket/source.ts` switches threads off (`WASM_HAS_MULTITHREAD_SUPPORT` = false). `lib/poseWorker.ts` `initWasm` uses the same backend without that; whether it is hit there was not checked (it gives up after a time limit, so it cannot hang).

**Proposed fix.** Check `poseWorker.ts` in a production build with the graphics chip off; if it fails, the same one line.

**Severity.** Low: only devices without a usable graphics chip.

---

## 137 — AI Analytics: the sound of a short section is refused as "not this video" when the skeleton missed most strokes (FIXED behind the switch that is OFF, to be checked on the film where it was found)

**Found:** 2026-12-25, on a 23 s section of an unseen court: no hits and no second player at all.

**Root cause.** The proof needed finished strokes near the sounds. Also, serves had already been moved onto their click and so agreed with any sound.

**Fix.** docs/SOUND_HITS_2026-12-24.md, part 8.

**Still open.** Sections of 10 s with a weak skeleton are mostly still refused.

---

## 138 — Motion Layer: rackets cut off or lost by Auto-detect (IMPROVED behind a switch that is OFF, not checked on a phone)

**Measured:** on 30 hand-traced pictures of three clips, today's route found nothing of the racket in 6 and lost more than a fifth of it in 15.

**Root cause.** It works on one picture at a time, and a fast racket is a blur in a single picture.

**Fix.** Our own network sees the pictures 1/12 s before and after too (`lib/stroMotionDraft/cutNet.ts`, `?try=cut`, `ml/cutout/README.md`). It replaces an outline only where both agree on the player.
On the clip it never saw: a part missing in 0 of 10 pictures (5 before), lost in 0 (2 before).

**Still open.** A wedge of court between arm and racket often stays in; clay is weaker; speed and memory on an iPhone are unknown.

---

## 139 — Our own skeleton lost the hitting arm in the fast part of a forehand (FIXED, switch still OFF, `?try=skeleton`)

**Found:** 2026-12-25 on IMG_3904, by eye, in the app and in Node on the original film.

**Root cause.** With the back turned the network names the arms the wrong way round for some pictures, and the joining followed shoulder, elbow and wrist one by one, so it changed sides in the middle of the swing.
The exam of the training side did not show it: hardly any label fell in the 10 pictures of a swing.

**Fix.** The joining follows whole arms and legs (`lib/ownSkeleton/join.ts`). See docs/OWN_SKELETON.md.

**Still open.** For a few pictures around the hit the hitting shoulder sits on the other shoulder. No iPhone was measured.

---

## 140 — AI Analytics from behind: ball speeds and net clearances wrong or impossible although every court mark fits (FIXED for analysed videos, checked against SwingVision's numbers, not against a radar)

**Found:** 2026-12-25, comparing with the speeds SwingVision shows on an unseen green court.

**Root cause.** The camera's height direction was worked out from the net marks alone. They lie in one plane, so the result could be a camera that cannot exist (there: inside the court, pixels three times wider than high).
Then a flight was fitted to pixels alone, which hardly tells distance: it could start 20 m outside the court. Where no flight fitted, "contact to bounce" sometimes took the other player's bounce: "7 km/h".

**Fix.** `realCamera.ts`: a real camera (square pixels, the middle of the picture, one focal length) from 4 or more floor marks; the net marks are no longer needed. `flightLanding.ts`: the flight is tied to its landing, or to the hit when no landing was seen, with air drag and spin;
flights that cannot be a rally shot show nothing.

**Measured.** Green court, 20 flights: before, the free fit gave 0.4 to 20 times SwingVision's speed; now correlation 0.85, median difference 12 km/h, median ratio 1.10 (the test guessed the moment of the hit). Two of the owner's videos of the same court give the same camera place to 0.1 m.
IMG_6664: 11 of 17 strokes get a speed (91 to 147 km/h) and a net clearance (0.3 to 1.4 m), before 0 believable ones.

**Still open.** Not checked against a radar. SwingVision's numbers are themselves estimates. A cropped video has its middle somewhere else: then no height is said at all. When many far balls are missed (IMG_6705) most strokes stay without a number.

---

## 141 — AI Analytics from behind: half of the landings are missing, mostly on the far court (IMPROVED, checked on one unseen court; not on a phone)

**Found:** 2026-12-24 on a green court with SwingVision's landings. 24 to 28 of 50 found, 8 to 10 of the 26 on the far side.

**Root cause.** Not mainly the ball finder: in most cases the ball was followed until just before the landing and again just after it. Where it lands it fades for a few pictures against a line or the net, and the rule for a bounce wants to see the turn.

**Fix.** `lib/analytics/bounceBetween.ts`: with a real camera (140) both pieces are flights of one ball that meet on the ground. Both sides must be seen; a ball sent back the way it came (a racket) or in free flight is refused. Thresholds of the ball finder were not lowered.

**Measured (50 landings, 134 s, one film).** With the network of 25 December (`mid3u`, 0.4): 27 to 37 of 50, far 10 to 18 of 26, typical distance 0.46 m. 14 were added: 10 within 2 m of a dot, 2 at the right landing but 2 to 2.5 m too deep or short, 1 is a landing missing in the dots, 1 or 2 are second bounces after the point. No racket hit was called a bounce.
The rule was made on this film. On a clay film of poor quality (24 pictures a second, repeated ones) 6 to 7 of 21 landings are found, 1 before.

**Still open.** Depth on the far court can be 2 m off, so in or out must not be said from such a bounce.

---

## 142 — Manual match recorder: a reload, a closed tab or a crash lost the whole match (FIXED behind a switch that is OFF, not checked in Safari on an iPhone)

**Found:** 2026-12-25, audit of what survives a reload.

**Root cause.** `ManualMatchRecorder.tsx` held the match in React state only; nothing was written before the final report. The match page (`/match`) already wrote every tap.

**Fix.** Every tap is written twice on the device (localStorage and IndexedDB, `lib/match/keep.ts`); after a reload the page asks "Continue the match from 15:20?". The score is counted again from the points, never taken on trust. To try it: `/match-report?try=match`. Details: `docs/MATCH_KEEP.md`.

**Checked.** Chromium at iPhone 13 size: six points, a finished game and the open note box came back the same after a reload and after the page was closed.

**Still open.** The app's screen recorder keeps its video in memory only: a crash loses that recording (found in the same audit, not changed). Safari may clear a site's storage after 7 days without a visit.

---

## 143 — AI Analytics: ball lost where the video has a missing picture (FIXED)

**Found:** 2026-12-25 on SwingVision's clay film: 24 pictures a second, and nearly half of them the same picture again.

**Root cause.** Repeated pictures are rightly skipped. Then `evenFrameTimes` spread the times of the pictures left as if they were all one interval apart. That is right for a 24 fps film shown at 60 Hz, wrong where a picture is missing: a ball that moved for two intervals seemed to have moved in one, and the piece of flight was thrown away. A slow device that skips pictures gives the same.

**Fix.** `frameSampling.ts` `someMissing`: mostly one interval apart, now and then exactly two or more = the times are left as they are.

**Measured (21 landings by time and side, network of 25 December at 0.5).** 5 before, 9 after. One film; a small number. Clips without missing pictures are read as before.

**Also learned.** The earlier clay exam counted the repeated pictures as new ones, which the app never does. It was unfair to every network; the numbers in 141 for clay are from that exam.

---

## 144 — AI Analytics: "Both players" stopped without a word a few seconds after an analysis (FIXED)

**Found:** 2026-12-25 in the rehearsal of the whole chain, before anybody else met it. Caused the same day by 141.

**Root cause.** The search for hidden bounces puts a new result object in the store a few seconds after the analysis. "Both players" took a new object for a new analysis: it aborted the reading, and a reading already finished was thrown away.

**Fix.** `sameAnalysis` (`lib/analytics/placeBounces.ts`): the pictures read (`frames`) say which analysis it is, not the object around them.

**Class of mistake.** Object identity used as "the same analysis". Anything new that replaces the stored result must be tried together with every step that runs after the analysis.

---

## 145 — AI Analytics from behind: a serve 40 km/h too slow or too fast although its landing was seen (FIXED, checked on made-up flights and two serves)

**Found:** 2026-12-25 in the rehearsal of the whole chain on the green court: 141 km/h for a serve SwingVision gives 183.

**Root cause.** The flight was tied to its landing only. From behind, the pixels hardly say how far away the ball is: a landing read half a metre or one picture off moved the start of the flight by metres, and with it the speed. Where the player stood was known and only used when no landing was seen.

**Fix.** `flightToLanding(..., hit)`: the player's feet and body are a soft anchor at the other end (0.6 m across, 0.7 m along, 0.3 m in height), as in `flightFromHit`.

**Measured.** 60 made-up shots with 1.5 px, 0.5 m and half a picture of error: middle speed error 11% before, 2% after; worst in ten 35% before, 6% after. That serve: 179 km/h.

**What the number is.** The speed off the racket, like a radar. SwingVision does not say publicly whether theirs is that or the average until the bounce (15 to 20% less); a second serve suggests the average. Not checked against a radar.

---

## 146 — AI Analytics from behind: far landings 2 to 3 m too deep or too short, "out" for a ball that was in, 214 km/h for a backhand (IMPROVED)

**Found:** 2026-12-25, whole-app run on IMG_6664, landings looked at picture by picture.

**Root cause.** At the far baseline one picture line is a third of a metre. Right there the white tape of the net hides the ball for a few pictures. The tracker puts the bounce where the path was last seen or next found (four to five lines off in the middle of nine cases read by eye); a wrong place also makes a wrong speed.

**Fix.** `placeBounces.ts`: the path before and after (141) now also gives its own place for a bounce that WAS seen; the two are mostly wrong in opposite directions, so the middle is taken (one to two lines off in the same nine cases). More than 1 m apart: in or out is only said when the ball was played back. A bounce more than 2.5 m behind the court that the path does not prove gets no in or out.

**Measured.** Green court against SwingVision, bounces found by both ways: near 0.25 -> 0.20 m (17), far 0.25 -> 0.27 m (9); with the older network near 0.25 -> 0.18 (16), far 0.26 -> 0.17 (7). IMG_6664 17.1 s: 214 -> 166 km/h. My reading of the nine cases also used the ball's places, so it is not fully independent.

**Cost.** The search after an analysis: 28 s clip 8.3 -> 6.1 s, 46 s clip 6.8 -> 12.3 s on a desktop, in steps of about 10 ms; places above 35 a second are no longer used.

---

## 147 — AI Analytics: hits missed on film with few pictures a second (IMPROVED)

**Found:** 2026-12-29 on three unseen films (24 to 30 pictures a second): 1 of 5, 1 of 3 and 2 of 4 strokes counted without the sound.

**Root cause.** After a hit the ball is seen again only when it is metres away from the player; `ballHits` looks beside the player.

**Fix.** `shots.ts` `hitsBetween`: incoming flight ends at the player, the next one leaves fast up the picture within 0.75 s on a line that leads back to the player. Tests: `tests/ballStrokesBetween.test.ts`. Measured: `BENCHMARKS_2026-12-26.md`, "The whole app on unseen film".

**Still open.** Hits where one of the two flights is not found (2 of 3 on the SwingVision film).

---

## 148 — AI Analytics: the racket hand can be guessed wrong, then forehand and backhand are swapped (OPEN, medium)

**Found:** 2026-12-29 on the Hamburg film: a right-handed player read as left-handed.

**Root cause.** `guessHand` takes the wrist that is faster over the whole clip. From behind, the body hides the racket wrist most of the time (seen in 66 pictures, the other in 84).

**Tried.** Only the moments around the hits: right there, but wrong on IMG_6705 (few pictures, hidden wrist), and it cost two strokes. Not used.

**Done 2027-01-01.** One button in the Fix list, "Wrong racket hand? Swap all forehands and backhands" (`swapStrokes`, saved and undone like every other fix). The guess itself is unchanged; the racket model can tell the hand once it is on.

**First proposal.** Let the user say right- or left-handed. Until then: the FH / BH buttons. Needs film of a left-handed player before any rule that prefers "right".

---

## 149 — Court finder: faint clay lines are found on some pictures only (OPEN, medium)

**Found:** 2026-12-29 on indoor clay film: sure on 3 to 4 of 15 single pictures (right each time), not on the middle picture of the clip.

**Work-around.** Pause at another moment and press "Find the court" again, or set the marks by hand.


---

## 150 — AI Analytics on a phone: skeleton on 0% of frames on a wide stadium shot (FIXED in a test browser, not yet on a phone)

**Symptom.** A 30 s practice clip filmed from behind: court and ball were found, "skeleton on 0% of frames", 0 shots.

**Cause.** Measured on the same film: the pose model finds nobody when it is given the whole picture (the player is about 220 px of 720). Analyze had no player lock, so the skeleton pass never got a place to zoom into.

**Fix.** Analyze now asks "Is the skeleton over the player?" first. When the whole picture shows nobody, parts of the court are looked at closer, and that skeleton is where the pass starts.

---

## 151 — AI Analytics: the phone closed the page near the end of Analyze or Generate (REBUILT, needs the phone to confirm)

**Symptom.** iPhone, 0.1× and 0.5×: after the long wait the page restarted ("killed by the phone").

**Cause.** Not established. AI Analytics recorded no step, so the restart message could not say where.

**Seen on the iPhone, 2026-12-30** (build 733b27f, full clip and a 6 s section): closed at "Skeleton (AI Track, 0.25×)… 100%" and at "Finding the ball and the skeleton (0.1× speed) 90%".

**Measured** (desktop test browser, software graphics, 4 s clip; not an iPhone): page + graphics memory 283 MB with the video loaded, 2527 MB in the skeleton step at 0.25× (heavy model), 2143 MB at 0.5× (full model), about 2200 MB in the ball step. Closing the skeleton models returned about 330 MB of page memory and none of the graphics memory, so that change is not enough.

**Resume (2026-12-30, the user chose to keep the heavy skeleton).** The skeleton is saved on the device as soon as its pass ends; Analyze of the same file, speed and selection then skips it, so the ball step runs in a page that never loaded the skeleton models. Removed once an analysis finishes. Measured on the same 4 s clip: page memory in the ball step 432 MB resumed against 1006 MB straight through (test browser). Releasing the models' WebGL contexts was tried and did not lower graphics memory. Next, not built: run the skeleton in a worker that is ended afterwards, which frees its memory without a restart.

**Changes.** The step is now recorded; the skeleton models are closed after the skeleton pass and the ball model before the sound step; Generate no longer copies the whole video into memory; the finished analysis is kept on the device and offered back ("Bring back your last analysis"). One analysis only, offered, never restored by itself.

**Rebuilt, 2026-12-30 (docs/IPHONE_MEMORY.md).** Each model runs in its own worker and hands its memory back before the next is loaded; every step saves as it goes; after a crash "Carry on" goes on with the first unfinished step. The second crash above was the frozen-picture route (116), which loaded the skeleton and ball models together: it is now two steps. Checked by killing the page in a test browser; not on an iPhone yet. Still in the page: both players, racket nets, Motion Layer cut-out models, live skeleton.

---

## 152 — AI Analytics: Analyze did not ask who the player is (FIXED)

AI Track asks, Analyze did not. It now does when the skeleton is on and the selection has no skeleton yet. A skeleton already made by AI Track on that selection is reused, at whatever speed it was made. Switching Skeleton on inside AI Analytics runs AI Track on the selection.

---

## 153 — AI Analytics on a phone: the included data column was in the video but not to be seen on the picture (FIXED)

**Symptom.** iPhone: "Include the data column" switched on, nothing to drag on the picture; the generated video had it. **Cause.** The column was drawn at the left of the picture, under the open menu (menu 195 px wide, column at 65 to 145 px). Also, its × hid it on the picture but not in the video. **Fix.** Switching it on folds the menu on a phone and says what to do; the × also switches it off in AI Analytics; a column that goes into the video is always shown. Checked in a phone-size test browser.

---

## 154 — Academy pages could not be scrolled (every phone and computer) — FIXED

**Symptom.** A published article on www.anglemotion.com could not be scrolled on an iPhone.

**Root cause (measured).** `app/globals.css` locks the page for the app (`body { overflow: hidden; height: 100dvh }`). `/privacy`, `/terms`, `/coaches` and the affiliate pages bring their own scrolling box; the Academy layout did not, so `/academy`, its categories and every article showed one screen only, at 390×664 and 1280×720 alike.

**Fix.** `app/academy/blog.css` releases the lock while an Academy page is shown (`body:has(.blog-shell)`), so the document scrolls. Covered by two tests in `smoke/smoke.spec.ts` that failed before the fix. Checked in Chromium at iPhone size only, not in Safari on a device.

**Also fixed in the same change.** On the home page, title, description and canonical were streamed into `<body>` for crawlers such as GPTBot, ClaudeBot and PerplexityBot (`htmlLimitedBots` in `next.config.js`).

## 155 — Phone: a finished analysis was lost when the page closed after saving the video (FIXED in a test browser, not yet on the iPhone)

**Symptom.** iPhone: generated and saved the video, the app crashed; the analysis was gone, so nothing could be drawn on it.
**Cause (from the code; the crash itself was not reproduced).** (a) "Carry on" appeared after a finished analysis only when the page had recorded in
the same tab that the phone killed it. (b) Drawings were saved only when the analysis started. (c) A video picked again was shrunk to a new copy the
app did not recognise.
**Fix.** Offer the kept work whenever it exists; save the page again after taps, when hidden and before Generate; reuse the kept copy when the same
original is picked. Checked in Chromium at phone size: reopen offers Carry on, the line drawn after Analyze comes back, re-picking shows "Bring back
your last analysis", Discard ends the offer.
**Still open.** Why saving the video closed the page is not known.

## 156 — Ball speed: serves filmed from behind read up to twice too fast when the landing was not seen (FIXED 2027-01-01, to be checked on other serves)

**Symptom.** The owner saw speeds far too high.

**Two causes.**
1. Until 25 December the speed came from a flight fitted to the picture alone (0.4 to 20 times SwingVision's, see 140). Replaced; the app cannot reach it any more (without a believable camera `calibrateCamera` gives no height map).
2. Still there: a serve whose landing was not seen (`flightFromHit`). From behind, flights landing 14 to 18 m away fit the ball's places about equally well (1 to 1.5 px), so the picture does not say how far the ball went. The fit then chose flights landing 21 to 25 m down the court, past the service line (18.3 m), and `flightBelievable` allows that.

**Measured (our live ball model offline at every picture, the app's court, tracker and speed code; feet and hit moments placed by hand, no skeleton; km/h).**
- Clay serves, SwingVision / app: 90/195, 99/183, 116/198, 115/197; three more got no number.
- The same seven made to land 16 m from the near baseline, in the service box: SwingVision 129, 90, 150, 99, 119, 116, 115, ours 145, 120, 157, 123, 112, 97, 126 (average ratio 1.08).
- The video of the first one: the ball lands 0.50 to 0.72 s after the hit, about 125 to 140 km/h off the racket. So SwingVision's 90 looks low too.
- Grass practice, 8 forehands without a seen landing: 101 on average against 95, single shots 0.77 to 1.37 times.
- Made-up shots: a hit moment 0.05 s early reads serves 1.20 times too fast, rally shots 1.07.
- Not the cause: the lens curve, the camera place, the contact height (2.3 to 2.9 m changes a few km/h).
- The side-view formula (no court marked) reads low, not high: 0.8 times from the true side, mostly hidden from behind.

**Fix.** `flightFromHit(..., serve)`: an overhead hit from the baseline whose landing was not seen is tied to the service box (4.1 m past the net, give or take 1 m), and `flightBelievable` shows nothing that lands more than 0.5 m past the service line. Rally shots and seen landings stay as they were. Speeds stay off by default.
The seven clay serves, SwingVision / before / now (km/h; brackets = worked out but not shown): 129/-/(167), 90/195/129, 150/(201)/151, 99/183/135, 119/-/(124), 116/198/142, 115/197/148. With the hit moment 0.03 s early or late the numbers move by 1 to 8 km/h, except 150, which becomes 126 and is not shown. 1.23 times SwingVision on average; the one serve timed on the video itself (90) is really 125 to 140.
Tests: `tests/realCamera.test.ts` (the old rule reads two of its three made-up serves 2.28 times too fast). Not checked: serves of another video, and a real phone.

**Class of mistake.** Showing one answer when the picture allows many, instead of adding what the rules of the game already say.

---

# Full test round, 1 and 2 January 2027

Everything below was reproduced on a local copy of the app (own database, made-up users, no real payments) before it was changed, unless it says otherwise. "FIXED" means fixed in the code and tested there; none of it was tested on a real iPhone.

## 157 — Share-link keys and sign-in details went to the statistics and error services (FIXED)
**Symptom.** The address of a page, with the secret part of a player's share link, was sent to the statistics company (HeyCatch) and to Sentry. Anyone with that address can open the player's page.
**Fix.** `lib/analyticsUrl.ts`, `lib/sentryConfig.ts`: only the kind of page is sent. **Owner:** make new share links for links already sent, and ask HeyCatch to delete the old addresses.

## 158 — Pictures stayed online after their player was deleted (FIXED for new deletions)
`lib/players/deletePlayer.ts` now lists and removes every stored picture of the player. Pictures of players deleted before this need one clean-up by the owner.

## 159 — YouTube connect page could run foreign script (FIXED, the most serious one)
The text of an error in the address was written into the page as HTML (`lib/youtube/oauth.ts`): a prepared link could act as the signed-in coach. Now it is written as data only.

## 160 — The video proxy could be pointed at other servers (FIXED)
`lib/security/videoUrlGuard.ts`: only public https addresses, checked again after each redirect, only video answers, with limits. Sign-in is required.

## 161 — Wrong input answered with "server error" (FIXED)
Broken JSON, wrong ids and too long texts gave 500 and sometimes showed database text. They now give 400/404 with a readable sentence (`lib/api/readJson.ts`, `lib/db/badValue.ts`, `lib/players/playerInput.ts`).

## 162 — The public coach page could lose its services and links (FIXED)
Saving deleted the old rows first and then wrote the new ones; a refused row left the page empty. Now the new rows are written first (`lib/coach/profileInput.ts`). A page that failed to load can no longer be saved over the real one; an unknown coach gives a real 404.

## 163 — Manual match scoring: 5 wrong rules (FIXED)
No-ad games ended at 40-40 before the last point; Pro set and deciding match tie-break did not do what their button said; the wrong server in half of the tie-break points; a rally of 5 counted as 5+. `tests/manualScoring.test.ts` plays all nine formats against the match page's scorer.

## 164 — A paying coach was thrown out to the prices page (FIXED)
A failed look at the subscription was read as "no plan". It now says "try again" (503) and keeps the page.

## 165 — The free hour started without anybody opening a tool (FIXED)
Links were loaded ahead by the browser, which started the hour. `prefetch={false}` on links into the tools. **Main has a newer ControlPanelHome: the same two links need it when the branches are merged.**

## 166 — A coach could buy a second subscription; "no plan" just after paying (FIXED)
Checkout answers 409 with the reason when a plan is running; after paying the page waits for the payment message. An old subscription that ends no longer closes a newer one.

## 167 — Rows could be attached to another coach's player (FIXED, needs the SQL file)
## 168 — Academy forum: e-mail addresses readable, votes and "coach answer" could be set by anyone (FIXED, needs the SQL file)
## 169 — Coach reviews could be published without approval (FIXED, needs the SQL file)
All three: `supabase/migrations/20270102100000_data_safety.sql`. **Run it only AFTER the new app version is live** (the old one reads forum columns that close). Tests: `tests-db/data-safety.rls.test.ts`.

## 170 — A film without pictures opened as a black stage; a damaged film just stood still (FIXED)
iPhone HEVC film on many computers has sound only there, and the browser reports no error. Both are now said on screen, also for film B (`lib/firstFrame.ts` `soundOnly`, `filmErrorText`).

## 171 — Player profile: notes could be lost (FIXED)
(a) a note that failed to save looked saved; (b) of two quick notes a slow first save put the older sheet back; (c) saving on one device erased what another had saved; (d) text typed while "Saving…" disappeared; (e) the nationality could not be emptied. `lib/players/profileSave.ts`: one save at a time, only changed fields, a fixed bar with "Try again", a question before leaving. Not covered: the browser's Back button, and two devices changing the SAME field (last one wins).

## 172 — Ruler: wrong length after zooming or resizing (FIXED)
Calibrated at 100%, a racket measured 1.37 m instead of 68.6 cm at 200%; 49.7 cm after making the window smaller. Points are now kept as parts of the picture (`lib/ruler/picture.ts`).

## 173 — Exported video: sound ahead of the picture (HALVED, not fully solved)
The picture track started with the recorder, the sound only when the film began to play. The sound now always goes through the real-time path that exports with pauses already used (`lib/cropExport.ts`). Measured in the test computer: 0.2 to 0.3 s before, 0.12 to 0.17 s after. The film itself and the captured sound agree within 0.04 s, so the rest arises while recording; whether a phone with a real video chip has it too is not known. Check: film a racket hit, export, look whether sound and hit agree.

## 174 — Live skeleton: every visit to the analysis page kept another 30 to 45 MB (FIXED)
71, 103, 148, 177 MB after four visits by link. The model is released when the page is left; the films' addresses too.

## 175 — Tracking went on over a newly opened film; a late demo replaced the coach's film (FIXED)
AI Track moved the new film's playhead and could not be cancelled. A change of film now ends the run. A demo or court that finishes downloading after another film was opened is dropped.

## 176 — A YouTube upload did not survive a short connection loss (FIXED against a stand-in, not real YouTube)
After a partly stored piece the wrong bytes were sent again, and the file was thrown away. `tests/youtubeResumable.test.ts`; the tray has "Try again".

## 177 — Smaller analysis faults (FIXED)
Angle and swing path: taps of an unfinished drawing were used for the next one. Shoulder-hip difference showed 354° instead of 6°. Clicking the open snapshot's marker lost new drawings. Ctrl+Z in a text box undid a drawing. Notes: "1,5" became 1. An invisible head line took drawings that began at the face. A tap left an invisible line. "Forward 1 frame" moved 2 to 8 pictures on 60 to 240 fps films: the rate is now read from the file. A serve past the service line was called "in". A new film kept the chosen part and zoom of the one before.

## 178 — Smaller page faults (FIXED)
E-mail-protected links never opened a match report; a short network error said "link not available"; "today" was the UTC day; the share card said reports are not shared; changing a tracker's unit renamed old values; Account & Billing was dark text on dark cards; fast day changes in Nutrition showed the wrong day; Overview was wider than the phone.

## 179 — Found and NOT changed (waiting for a decision or low)
- **"Undo last" in the data column removes every measurement** (P2). Fixing it changes a line that `tests/deleteSelected.test.ts` pins on purpose: needs the owner's yes.
- Snapshots and column rows stay when another film is opened or the session is cleared (P2). May be wanted (one report from several clips): owner decides.
- Export writes at most 30 pictures a second, a 60 fps film loses half at 1x (P2). More pictures also cost a phone more memory: measure on the phone first.
- Split screen: two films cannot be lined up on different moments; different lengths end wrongly; the screenshot is only film A (P2/P3).
- Screenshot while zoomed in: drawings cut off, zoom badge burned in (P2).
- After a pause the first step can show nothing new (P3).
- Invoices: numbers missing after undoing an issue, names outside Latin letters, partly refunded payments, some VAT prefixes (P2). Affiliates: the last link wins, a changed percentage counts at once (P2). Buying Light inside the free hour closes the Pro tools; Light's limit of one player is not said before buying (P3).
- A deleted Stripe customer makes checkout fail (P2).
- Players list has no search; error and "nothing yet" shown together; tracker menu does not close with Escape; some small buttons on a phone (P3).
- Possible, not reproduced: AI racket angle number and drawn line may come from two different sources.
- Nine browser test files in `scripts/local-stack/e2e` are older than the pages they test; the app is right, the tests need the owner's yes to be updated.

## 180 — "The page restarted. Reason: killed by the phone" after just leaving the analysis page and coming back (FIXED)
The card only knew two ends: the browser closing the page, or the phone ending it. Going to another page by a link is neither, so the next visit blamed the phone. **Some of the earlier "killed by the phone" cards may have been this.** `lib/restartBreadcrumb.ts` marks its note when the page is left; `tests/restartBreadcrumb.test.ts`.

## 181 — Phone: after Motion Layer, leaving and coming back, the skeleton takes about 40 s (OPEN, P2)
Measured 41 and 44 s on the test computer (8.7 s without Motion Layer). Motion Layer ends the main skeleton engine for good to free memory, and the next visit loads the second model (MoveNet), which needs most of that time here, without a graphics chip. Refusing the ended engine at once was tried and did not help (44 s), so it was taken out again. The loader is a frozen part (`lib/poseWorkerBridge.ts`): measure on the phone first. A reload of the page gives the normal skeleton back.

## 182 — Memory, found and NOT changed
- Computer: Motion Layer's models (about 860 MB) stay in memory for the whole visit, also on other pages (P2). Phones are fine. Frozen part: needs the owner's yes.
- Phone: leaving in the middle of auto-detect keeps one idle model worker, about 45 MB (P3).
- A model worker that the phone kills is only noticed after 2 minutes, and that one picture is not tried again (P2). Idea: a sign of life every 2 seconds. Frozen part.

## 183 — Phone: a film picked first could replace a film picked second (FIXED)
A big film is made smaller before it opens (about 20 s for 4K). Another film picked meanwhile opened at once, and was then replaced by the first one without a word. The newest pick now wins, the older work is stopped; also when the page is left or the session is cleared.
