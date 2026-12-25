# Our own cut-out network (player and racket), Motion Layer

Off by default. Try it: `/analysis?try=cut`, Motion Layer, Auto-detect with a racket.

- **Network:** `CutNet3`, our own design (`net3.py`), about 195,000 numbers, started from random values. Runtime in `lib/stroMotionDraft/cutNet.ts`, weights in `cutNetWeights.ts`.
- **Training pictures:** our own clips IMG_6664, IMG_6705 and IMG_6768. The outlines come from subtracting the empty court of the same clip (`masks.py`, `masks2.py`), checked by eye and cleaned by our own network. No outside pictures, weights or labels.
- **Never trained on:** IMG_3904 (opened once, at the end) and both clay clips.
- **Results:** `before_after.md`. On IMG_3904: racket overlap .77 (today's phone route .60), a part missing in 0 of 10 pictures (5 of 10), never lost (2 of 10). Only 10 pictures of one clip.
- **Cost, desktop browser without graphics chip:** 0.7 s to load, 1.06 s per picture, 153 MB. Not measured on a phone.
- **Not solved:** by eye only 3 of those 10 pictures needed no fixing at all; the others keep a wedge of court between arm and racket, or a bit of shadow. Clay is weaker (racket overlap .65 to .78).

The scripts are kept as a record of how it was made. They expect the training folder, which is private and not in this repository.
