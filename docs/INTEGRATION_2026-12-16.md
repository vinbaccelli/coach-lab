# Combined build, 2026-12-16 (branch `claude/integration-all-prs`)

Main (80177655) + PR 284 (AI Analytics, which already contains main) + the PRs below. Built to be checked once, instead of PR by PR. Nothing here is merged into main.

## In (merged into this branch)
| PR | What | How it merged |
|---|---|---|
| 284 | AI Analytics, one-click follow, angle / measuring tool / cursor fixes | base |
| 272 | Data column × button | clean |
| 273 | Skeleton: drop frames where the detector hops to the other player (supersedes 242) | docs conflict only |
| 275 | Live skeleton: locked player gate | docs conflict only |
| 121 | Safety batch (YouTube message, private Google Docs, sign-in keeps the query) | docs conflict only |
| 120 | Stripe webhook safety | docs conflict only |
| 126 | CI smoke test | package.json scripts: both sides kept |
| 133 | Delete a snapshot or AI angle, with Undo | Canvas: main's column row-tap code plus PR 133's selection hook; page.tsx imports and button size; `ColumnRow.value` may be null; snapshot column through `persistableRows` |
| 125 | Security dependency updates (next 15.5.28, fabric 7.4.0, ...) | package.json: main's new packages plus the upgrades; lockfile regenerated |
| 218 | Public blog and SEO | imports: both sets kept; `/lab` added to the robots disallow list (found by the PR's own completeness test) |

## Out, and why
| PR | Why it is not here |
|---|---|
| 123 | Drive folder speed. Its tests fail against main: `tests/driveFolderSpeed.test.ts` pins the old 403 reply text (main now adds `code: 'google_not_connected'`) and `tests/standaloneDocPrivate.test.ts` expects the public-read rule inside the upload route (PR 123 moved it into `lib/google/drive.ts`, behaviour kept). Rule 8: no test was edited. Needs the architect's decision. |
| 139 | Tour card placement. Main rewrote the same function (`placeCard`, shorter card beside action steps) differently. A product choice. |
| 127 | Profile layout. Built for the old technical-sheet defaults; main replaced them with the tracking rows. Needs a redesign. |
| 117, 105, 108 | AI Track slow seeks. Main changed `seekTo` to return whether the frame was presented; the PRs change the same function. Needs re-implementing on top of main. |
| 122 | Privacy wording: 8 items waiting on the architect's confirmation. |
| 194, 195 | Player database G and H: 194 waits on a Rule 8 decision, 195 has a failing CI run. |
| 152 to 158, 151 | Skeleton experiments and RTMPose. RTMPose weights and detector have unresolved licensing (docs/RTMPOSE_LICENCE.md); the rest are phone-test experiments. |
| 242 | Superseded by 273. |
| docs-only PRs | No code to combine. |

## Checks on this branch
- `tsc` 0 errors; `npm test` all pass; `npm run build` OK (with the smoke-test Supabase placeholders).
- Emulator suite (Chromium desktop and iPhone 13 profile with multi-touch): 15 of 15.
- AI Analytics one click + Undo: passes.
- Not covered by any emulator: iPhone Safari memory, the H.264 decoder, heat; real sign-in and billing.
