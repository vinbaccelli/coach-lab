# Model goals (owner's list, reviewed and confirmed 31 December 2026)

**Read this before starting any training or model work. Keep it up to date; do not drop a line until it is finished or the owner drops it.**
Rule for all of them: our own design and weights, trained from zero on footage we may use (`TRAINING_DATA.md`, `BALL_MODEL_OWNERSHIP.md`). New weights ship only with the owner's approval.

| # | Goal | What it unlocks | State (31 Dec 2026) | Left to do |
|---|---|---|---|---|
| 1 | Ball tracking | Net clearance, ball map, contact map | live | round 6 training (`ml/ball/pc_round6.py`), then compare on the five test videos |
| 2 | Racket detection (the main one) | Auto swing path, better Motion Layer | built, off (`?try=racket`) | mark new videos (clay first; 28 pictures of the side-view practice clip and 13 of a clay practice clip marked 31 Dec, `ml/racket/labels/labels_2026-12-31.json`), train after round 6, fewer wrong tips, iPhone memory, switch on. **Round 2 running in the cloud since 1 Jan 10:20 UTC with 1,039 marked pictures; 21 pictures of three serves (the first serves here) marked 1 Jan, used from its second network on; the PC also has a round queued with the older 945 (`ml/racket/README.md`)** |
| 2b | Racket cut-out | Motion Layer removing the background | built, off (`?try=cut`) | 3 of 10 pictures clean without touch-up. Its training (9 rounds, 23-24 Dec) levelled off on the clips we had: more blue-court film did not help, other surfaces are what is missing. Training code and log found again 1 Jan in the owner's private store; 1 Jan, looked at on new clay and grass clips: body and racket mostly clean already; left are torn shoes on clay and a bright window between arm and head. A short training on exactly that (`ml/cutout/app_finetune`) gave fuller bodies and shoes but lost some rackets, so a second one with the rackets pointed out by our racket model is running; move to a worker (later, needs approval) |
| 3 | Speeds, SwingVision as the reference (owner: fine for now) | Ball speed on screen | off by default; **owner saw speeds far too high** | cause found 1 Jan (KNOWN_ISSUES 156: serves whose landing is not seen), fixed the same day (serves tied to the service box; 195 becomes 129 km/h); check on other serves; a radar check later |
| 4 | Our own skeleton, better than the current one | All models our own | experimental, off (`?try=skeleton`) | less shaking, shoulder swaps. The 1,096 labelled pictures it was trained on have not been found again (not in the repository, not in the private store). Found 1 Jan in the store: 294 pictures with shoulders, elbows, wrists and racket marked by eye (6664, 6768, 6705, CLAY_back) and the arm-only training script of 23 Dec. **Round 7 running in the cloud since 1 Jan 11:33 UTC:** the measured fault is left and right swapped when the player is seen from the side or the front (from behind 100% of joints right, from the side 73%, facing 7%), and serves. 132 new pictures marked (`ml/skeleton/README.md`). **Round 7 finished 1 Jan: joints right 75% -> 80%, serves recognised, but it sometimes follows a net post or a curtain instead of the player, so it is not offered; round 8 (pictures without a player added) follows at once** |

Smaller, still open: forehand/backhand (racket hand can be guessed wrong, KNOWN_ISSUES 148; a "swap all" button since 1 Jan, the racket model should decide it later); contact moment: our own sound model is built and trained, off (`?try=sound`, `docs/SOUND_HITS_2026-12-24.md`); on two new clips it had never heard (1 Jan: clay serves, grass ball machine) 14 of 15 hits timed by eye were heard within 0.02 s, the last 0.10 s off; racket head speed: built with the racket model, off with it (`?try=racket`, tick "Racket head speed"); since 1 Jan in km/h without a marked court too (the racket is the ruler).

## Next after the training plan: quick "Analyze swing" (owner's idea, 1 January 2027; not started)

A small panel: upload a video, choose the stroke (forehand, backhand, serve, volley, smash). The app breaks the stroke into its steps, checks each step against the fundamentals list the player database already uses
(`lib/players/blueprint.ts`) and gives feedback per step. It builds on tools that run one after the other with the memory cleaned in between (`IPHONE_MEMORY.md`, `lib/analytics/checkpoints.ts`).
The book's list has groundstrokes, serve and volley; whether it has a smash must be checked. First finish the training plan, then think through how to make it work.

## Future: the AI coach (owner's list, 1 January 2027; not started, researched in `FUTURE_AI_COACH.md`)

1. **Match recording**: record in the app with a dark screen, or upload; pauses cut out; guided camera set-up (lined up with the net, from high up), then automatic points corrected with one tap.
2. **AI Analytics on a whole match** without crashing the phone: point by point with the memory cleaned in between; a server only if needed.
3. **Shot analysis**: each shot of a short series split into its steps and checked against the fundamentals (the "Analyze swing" idea above is its first form).
4. **Blueprint character**: a small drawn character per step and style with adjustable angles (no 3D model yet); then ten shots compared with the blueprint, with advice for each.
