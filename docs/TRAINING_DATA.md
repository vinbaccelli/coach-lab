# Which videos train our models, and which only test them

Videos from 26 December 2026, sent by the owner, who states they have permission to use them, training included. The permission itself is kept by the owner.
Videos and pictures from them are never committed. `id` = the start of the upload's file name. To take one out: remove its labels and train the affected models again.

| id | What | Use | Models that may use it |
|---|---|---|---|
| a2868318 | Roland Garros practice, clay, court level | training | ball: 394 ball places, 13 wrong spots |
| 0d4cd138 | US Open 2013 rally, hard court | training | ball: 333 ball places, 9 wrong spots |
| cc0189d1 | Federer practice, side view | training | skeleton, racket (not labelled yet) |
| 024509ee | Hamburg 2011 rally, clay | **test only** | none |
| 143a6a18 | SwingVision promotion, blue court | **test only** | none |
| a4f62fe2 | ATP Finals 2018 indoor | **test only** | none |

The older videos (the owner's own recordings) are listed with each model's own notes (`BALL_MODEL_OWNERSHIP.md`, `OWN_SKELETON.md`, `ml/racket/README.md`).
SwingVision's earlier films (green court, clay) were used to compare and to choose, never to train.

How the 26 December ball labels were made: the app's ball network proposed the places (>= 0.5), the tracker kept those on a moving path, every fourth picture was checked once by eye on a single crop. Some may be wrong, and balls the network never saw are not in them.

## Videos of 28 December 2026 (owner's sessions, sent by the owner for training)

Ball places marked, **not yet used by any training recipe**. Some players look young: a parent's agreement is wanted before they are used.

| Name | What | Use | Ball places / wrong spots |
|---|---|---|---|
| grass-ballmachine-1 | indoor grass, ball machine | training | 402 / 1 |
| clay-ballmachine-2players | indoor clay, two players | training | 367 / 3 |
| clay-match-1 | indoor clay, match | training | 402 / 6 |
| clay-serves | indoor clay, serves | training | 379 / 2 |
| grass-feeding-1by1 | indoor grass, basket feeding | training | 379 / 3 |
| clay-match-2 | indoor clay, match | **test only** | none |
| clay-feeding-2players | indoor clay, basket feeding | **test only** | none |

How they were marked: the app's ball network proposed places (>= 0.5) in four 30 s windows of each video, the tracker kept those on a moving path,
and each kept place was looked at once by eye on a single crop (64 px). Unclear ones were left out. Balls the network did not see are not in them.
Frame numbers are the file's pictures, every one counted once.
