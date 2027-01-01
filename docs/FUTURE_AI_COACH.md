# The AI coach: four future features (owner's request and first research, 1 January 2027; nothing started)

**Owner's decisions (1 January 2027, same day):**
- Blueprint: a small drawn character that shows the chosen position of each step. Not the real player, and no 3D modelling yet.
- Whole match without a server: **one point at a time**.
- Score: SwingVision's automatic points worked well for the owner. They credit its strict set-up before recording: the camera high up, lined up with the net, so the court is known
  (that also helps the speeds). So we build a guided camera set-up first and aim for automatic points on top of it, corrected with one tap.
- A grey screen while recording is enough.

Order on the list: after the training plan in `ML_GOALS.md`. "Checked" = read in our code or a linked source. "Estimate" = our own sum, to be measured.

## 1. Record a match in the app, cut the pauses, keep the score
**Owner's wish:** record like SwingVision, screen dark to save battery, pauses cut out; or upload a match and get the same; a score in both cases.

| Part | Today (checked) | Can it be done? |
|---|---|---|
| Cut the pauses | `/match?try=match` finds points from the racket sound (`lib/match/findPoints.ts`). Made-up matches: 93% of points found, 1 false per 100; with a neighbouring court 8 dB softer 78% and 23 false (`MATCH_PAGE.md`). A 90 min file is read in about 30 s on a computer | Yes. Never tried on a real uncut match: none here. Missing: saving the cut video (`mediabunny` is already in the app and can copy the pieces) |
| Score | Full tennis scoring with undo (`lib/match/score.ts`); one tap says who won each point | Yes with one tap per point. Fully automatic: no. Who won could be judged in 1 of 9 clips, but those were cut before the end of the rally and filmed without a set-up, so that says little about a well set-up match. Aim: the app proposes the winner from the last bounce (in, out, net, second bounce), one tap corrects |
| Upload | The match page opens a file from the device, nothing is sent | Yes, as it is |
| Camera set-up | The court is found after filming, from the lines (`?try=court`) | New: lines to match on the live picture (net and court), green when it fits, a warning when the camera moved. The court is then known for the score, the landings and the speeds |
| Record | No match recorder. Our screen recorders keep the recording in memory (`MATCH_KEEP.md`) | In Safari: to be tested. In an iPhone app of our own: yes |

**Dark screen.** iOS lets no app use the camera in the background or with the phone locked ([Apple forum](https://developer.apple.com/forums/thread/61406)), SwingVision included:
its screen only turns grey. We can do the same with a black page and the screen kept awake. A web page cannot lower the brightness itself, an app can.
**Risk in Safari.** Developers report pages reloading on recordings above a minute ([Apple forum](https://developer.apple.com/forums/thread/694867)). The recording must go to the
phone's storage in pieces of a second or more, never stay in memory. Safari allows a site up to about 60% of the disk since iOS 17 ([WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/)).
**First step:** a bare test page that records two hours on the owner's iPhone 14 Pro (battery, heat, a call coming in). It decides between the website and an iPhone app.
An iPhone app around the website must pass Apple's review (rule 4.2, minimum functionality), and its subscriptions may fall under Apple's payment rules: check before deciding.

## 2. AI Analytics on a whole match without a crash
- The ball is in play about a fifth of a match ([review](https://keele-repository.worktribe.com/output/425749)): 90 minutes leave about 18. So cut the pauses first.
- The owner's idea (a minute, clean the memory, the next minute, join) fits what is built: each model has its own worker that is ended after its step, results are saved
  every few seconds, and an interrupted analysis carries on (`IPHONE_MEMORY.md`). Better unit than a minute: **one point**, because nothing has to be joined in the middle of a rally.
- Not built: a queue over many points, and player and court kept from point to point.
- The limit is then time and heat, not memory. Estimate: 18 minutes at 0.5x is 36 minutes for the skeleton and about as long for the ball, with the page open. At 0.1x, 3 hours each.
- **Without a server:** the quick reading (three pictures per heard hit: 12 points in 42 s on a computer, `MATCH_PAGE.md`) for the whole match, the full analysis for the points the user picks.
- **With a server:** graphics machines are paid by the second, about $0.55 to $0.80 an hour for the small ones ([Modal prices](https://www.spheron.network/blog/modal-gpu-pricing-2026-per-second-billing/)).
  Estimate: well under $1 a match, if it reads at about the video's own speed; not measured. It also means uploading the video, storage and privacy terms. Later, as a paid extra.

## 3. Shot analysis: the eight steps and the fundamentals of each
**Owner's wish:** one shot, or a short series (ball machine, rally); each shot split into the steps and checked like the player profile's Fundamentals Check.

- Ready: the steps (`lib/biomechanics/strokePhases.ts`), the book's checks and variants (`lib/players/blueprint.ts`), shots and contact, skeleton.
- Not good enough: today's step finder sets contact at the fastest wrist and places the other steps by fixed shares of the clip (`lib/biomechanics/phaseDetection.ts`). It needs real rules per step.
- It depends on goals 2 and 4 of `ML_GOALS.md` (racket, and a skeleton that does not swap left and right).

What one phone can judge of the groundstroke list:

| Good chance | Only from the right side, or roughly | Not from a video: the coach fills it in |
|---|---|---|
| other arm in the unit turn; time of the power position against the bounce; follow-through; recovery | shoulder turn; racket behind the ball; hips before shoulders; lag angle; contact 30-40 cm ahead (side view); split step (needs the opponent's contact) | grip, trigger finger, grip size, relaxed wrist, drop by gravity |

The app must say "not seen" where it cannot tell. Before it is shown to users: compare with a coach's own marks on the same shots.

## 4. The blueprint character
**First version (owner's decision): a small drawn character per step in the chosen style; no 3D model.** Drawn from joint angles in our own code, so a slider can turn a joint and the same
angles can later be compared with a video. The notes below are for a later 3D version.

**Owner's wish:** a 3D player that shows each step in the chosen style, with angles the coach can set; then ten forehands are compared with it and the app says what to change in each.

- The 3D player: yes, in the browser (three.js, MIT licence, not in the app yet). Figure: our own or a public-domain one ([Quaternius, CC0](https://quaternius.com/packs/universalbasecharacters.html)).
  **Not** SMPL, the usual research body: its licence forbids commercial use, training included ([licence](https://smpl.is.tue.mpg.de/license.html)).
- The eight poses with sliders per joint, and a smooth movement between them: our own work, no AI needed. A starting pose per variant must be set and approved by the owner.
- The hard part is comparing. Full 3D from one phone is rough: ready-made models were 16 to 26 degrees off at the elbow in one clinical test ([study](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12589393/)).
  **Way round it:** turn the 3D blueprint to the camera's view and compare flat picture with flat picture, each angle with an allowed range. Small differences must not be called faults.
- Ten shots help: what repeats in eight of ten is a habit, a single one may be a reading error.

## Proposed order
1. Upload, cut the pauses, score with one tap, save the cut video (most of it exists). Needs one real, uncut match.
2. The two-hour recording test on the iPhone (small, and it decides website or app), with the grey screen.
3. The guided camera set-up, then the automatic points on top of it.
4. Blueprint character (independent of the trainings, can be built any time).
5. Shot analysis, once racket and skeleton are good enough; then the comparison of ten shots with the blueprint.
6. Point-by-point analysis of a match.
7. A server only if the phone proves too slow for users.
