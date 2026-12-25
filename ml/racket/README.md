# Our own racket model: handle end, throat, head centre, tip

Own design, weights from zero, trained only on the owner's clips with 904 pictures labelled by eye (`labels/labels.json`: places in pixels of the
original clip, picture number = position in the decoded file; no pictures are stored here). No third-party weights, data or code.

- `rnet.py` the network (about 295,000 numbers; five pictures in, 224x224, four 56x56 maps out). Two of them: `weights/wide.npz` looks at 2.2 player
  heights around the player, `weights/zoom.npz` at 1.25 around up to three places the first one proposes.
- `join.py` one racket over time from both; `pack.py` reads the weight files (`unpack`); `test3.py` the whole chain; `ev.py`, `table.py` the scores.
- `data.py`, `train.py` need the clips, which are not in this repository.

**Clips never trained on** (joined over time): racket direction within 15 degrees 95.6% on IMG_3904 (opened once, with exactly these weights), 94.7% IMG_6768,
92.8% IMG_6705, 83.9% IMG_6664, 80.8% CLAY_back (these four with one-clip-left-out weights; the joining settings were chosen on them). Tip found within
0.07 player heights: 95.6 / 98.4 / 96.5 / 88.4 / 89.4%. Details: `results.txt`.

**What fails.** On clay a shoe or the racket's shadow; a racket hidden behind the body is sometimes still shown; the free arm on IMG_6664; the handle end.
Show points from certainty 0.45; from 0.65 about half as many are wrong.

**In the app**: behind `/analysis?try=racket` (docs/AUTO_SWING_PATH.md). `export_web.py` writes the app's weight file.
In the app itself (2026-12-25) IMG_3904, never trained on, gives tip found 98.9%, direction within 15 degrees 98.9% (96 labels; second time this clip was opened; the model and its settings were not changed after it).
