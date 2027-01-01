# Model goals (owner's list, reviewed and confirmed 31 December 2026)

**Read this before starting any training or model work. Keep it up to date; do not drop a line until it is finished or the owner drops it.**
Rule for all of them: our own design and weights, trained from zero on footage we may use (`TRAINING_DATA.md`, `BALL_MODEL_OWNERSHIP.md`). New weights ship only with the owner's approval.

| # | Goal | What it unlocks | State (31 Dec 2026) | Left to do |
|---|---|---|---|---|
| 1 | Ball tracking | Net clearance, ball map, contact map | live | round 6 training (`ml/ball/pc_round6.py`), then compare on the five test videos |
| 2 | Racket detection (the main one) | Auto swing path, better Motion Layer | built, off (`?try=racket`) | mark new videos (clay first; 28 pictures of the side-view practice clip and 13 of a clay practice clip marked 31 Dec, `ml/racket/labels/labels_2026-12-31.json`), train after round 6, fewer wrong tips, iPhone memory, switch on. **Round 2 queued 1 Jan on the PC, starts by itself after ball round 6 (`ml/racket/README.md`)** |
| 2b | Racket cut-out | Motion Layer removing the background | built, off (`?try=cut`) | 3 of 10 pictures clean without touch-up; move to a worker (later, needs approval) |
| 3 | Speeds, SwingVision as the reference (owner: fine for now) | Ball speed on screen | off by default; **owner saw speeds far too high** | find the cause (bug protocol), compare on more videos; a radar check later |
| 4 | Our own skeleton, better than the current one | All models our own | experimental, off (`?try=skeleton`) | less shaking, shoulder swaps |

Smaller, still open: forehand/backhand (racket hand can be guessed wrong, KNOWN_ISSUES 148); contact moment, possibly from sound; racket head speed (researched only).
