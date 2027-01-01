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

## 29 December: calmer handle in, new clay weights not in
Every score on strokes the networks never trained on (three hard-court clips, 41 swings, 38 with a labelled contact), hiding at 0.4:

| | in the app | in the app + calmer handle | trained with 76 new clay labels + calmer handle |
|---|---|---|---|
| hard court: tip right at contact | 35/38 | **37/38** | 34/38 |
| swings without a wrong tip | 23/41 | **25/41** | 25/41 |
| tip right / wrong | 90.2 / 4.4% | **90.7 / 3.9%** | 88.8 / 4.2% |
| clay, 8 swings: tip right / wrong | 80.5 / 3.8% | 81.1 / 3.1% | **86.8 / 0.6%** |

**In the app:** the handle end is smoothed over a longer time than direction and length (`joinRacket(..., calm)`, tests/racketCalm.test.ts: same numbers as the measured one). Same weights.
**Not in the app:** the new weights. They win on clay (one video, one player) and lose at contact on hard court. The limit for hiding stays 0.2: at 0.4 an unseen racket is still drawn in 11 of 27 pictures, at 0.2 in 6 of 27, for 2 to 3% fewer visible tips.
Still wrong: 16 of 41 hard-court swings and all 8 clay swings have at least one wrong tip.

**Racket round 2 (1 January 2027, queued on the PC after ball round 6; no result yet).** `pc_racket.py` runs it: both networks go on from today's weights with 41 more marked pictures (28 side view, 13 clay, `labels/labels_2026-12-31.json`);
then the same recipe from zero without IMG_6664, to compare with `results.txt`. IMG_3904 stays out of training. The cut-outs the trainer needs were lost with an earlier machine and are made again: `players.mts` (where the player is, from our own
skeleton; `labels/players/`) and `prepare.py` (the squares, 3 player heights, 448 px). `feed.py`: helper processes for the practice pictures. `exam.py`: one exam.
Today's weights on the new cut-outs (handle/throat/centre/tip found; same tolerance as before): IMG_3904, 96 pictures 98.9/99.0/95.6/92.3 (on the old cut-outs 98.9/99.0/97.8/95.6); side-view clip, never seen, 28 pictures 52/68/75/62 (17 near contact 36/50/59/47);
clay-ballmachine, never seen, 13 pictures 46/69/77/77. After this round the last two are training clips and prove nothing: a fresh side-view clip has to be marked for the exam. Contact times of the two new clips are about, by eye.
The queue on the PC: `START ROUND 6.bat` calls `START RACKET.bat` when the ball training writes ALL DONE. All stages were tried there with 10 steps each. `labels/players/CLAY.json` is only on the PC; `players.mts` makes it again from the clip.

### Added on 1 January 2027, before the round was started

- **Practice:** `labels_grass.json` (49 pictures, feeding clip on grass, 30 a second, strong blur, a yellow and a dark racket) and `labels_clayside.json` (45 pictures, clay from the side, 60 a second).
- **Exams, never in training:** `exam_6490.json` (33 pictures, side view, clay) and `exam_grass.json` (30 pictures, three other strokes of the feeding clip; the same court and players as the practice strokes, so it measures blur, not a new place).
- **Today's app model on them, near contact (handle / throat / centre / tip found):** side view on clay seen for the first time 85 / 93 / 96 / 96 % (`CLAY_side`, before it became practice), 6490 88 / 95 / 95 / 80 %, the feeding clip 71 / 71 / 84 / 64 %. The weak spot is blur at 30 pictures a second, not the side view.
- The marks were made by eye on enlarged pictures and checked by drawing them back on the video.

### Result of round 2 (1 January 2027, trained in the cloud, 8,000 steps each network)

All three clips were never in training. Found within the tolerance, handle / throat / centre / tip in %, wrong ones per 100 in brackets; "new" is the small file exactly as the app would get it:

| Clip | Pictures | App today | Round 2 |
|---|---|---|---|
| IMG_3904, hard court | 96 | 98.9 / 99.0 / 95.6 / 92.3 | 98.9 / 99.0 / 97.8 / 94.5 (0 / 0 / 1 / 3) |
| 6490, side view, clay | 33 | 63.3 / 81.2 / 81.2 / 66.7 | 90.0 / 93.8 / 96.9 / 87.9 (0 / 6 / 3 / 3) |
| Grass feeding clip, other strokes | 30 | 89.7 / 83.3 / 90.0 / 80.0 (10 / 13 / 7 / 17) | 89.7 / 83.3 / 100 / 86.7 (10 / 17 / 0 / 13) |

Same size (641,052 bytes). In a trial copy of the app the racket tests passed (25 of 25) with the new file and its own comparison file (`tests/fixtures/racketParity.json`, which has to be made again with the weights).
Approved by the owner on 1 January 2027; the app file is now `racket-v2.bin` (model files are kept by the browser for a year, so new weights need a new name). Still behind `?try=racket`. Running since: the same recipe from zero without IMG_6664, only as a comparison.
