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
