# Our own skeleton: training round 7 (started 1 Jan 2027)

Goes on from our own round-6 weights (`public/models/own-skeleton/skel_r6`, in the git history since round 8 replaced it). Same network, same size. No outside pictures, labels, weights or code.
The clips are not in this repository; the scripts expect them in a private working folder, so they are a record of how it was done.

- `labels/labels_2027-01-01.json`: 132 pictures marked by eye (96 for training, 36 for the exam). Places in pixels of the clip; third number: 1 sure,
  .8 blurred, .4 hidden. L and R are the player's own left and right.
- `skel.py` the network, read from and written to the app's weight files; `track.mts` follows a player with the app's own code;
  `cut.py`, `sel.py`, `front.py`, `mk2cut.py`, `sheet.py` make training pictures; `train.py`, `exam.py`.
- Most training pictures take their points from our own round-6 skeleton after joining over time, only on stretches checked by eye.

**Exam clips, never trained on:** IMG_3904, IMG_6490, clay match 2, clay feeding (far coach). Single pictures, no joining over time; a joint counts when it is
within 10% of the player's height.

| round 6 | within 5% | within 10% | left and right swapped |
|---|---|---|---|
| IMG_3904 (from behind) | 95% | 100% | 0% |
| IMG_6490 (from the side) | 55% | 73% | 20% |
| clay match 2 (dark shirt) | 67% | 74% | 27% |
| far coach, facing the camera, hips and arms only | 4% | 7% | 70% |
| all 336 joints | 64% | 75% | 21% |

So the main fault is left and right when the player is seen from the side or from the front. Round 6 had hardly seen that. Round 7 adds it, and serves.

**Round 7 result (1 Jan 2027, 4,500 steps). NOT for the app.**

| within 10% / swapped | round 6 | round 7 |
|---|---|---|
| IMG_3904 | 100% / 0% | 100% / 0% |
| IMG_6490 | 73% / 20% | 73% / 28% |
| clay match 2 | 74% / 27% | 74% / 29% |
| far coach, facing | 7% / 70% | 74% / 11% |
| all 336 joints | 75% / 21% | 80% / 20% |

Serves: on the clay serves clip all 6 serves of three stretches are recognised (round 6: none); two of the stretches were trained on, the third was not.
**Fault the picture exam cannot show:** followed through whole clips, it sometimes takes a net post or a bright curtain for the player (clay match 1 and 2), because it was
only ever shown pictures with a player. The exam starts on the player, so always follow whole clips as well (`track.mts`, then `cmp.py` and `who.py`).

**Round 8 (1 Jan 2027, 1,400 steps). Offered to the owner, not in the app.** Goes on from round 7 with one picture in five without a player (`neg.py`, `train8.py`): there every place must be
equally likely, which the app reads as "not sure".

| | round 6 | round 8 |
|---|---|---|
| all 336 exam joints, single pictures, within 10% / swapped | 75% / 21% | 80% / 20% |
| post, curtain or lamp followed (13 stretches) | 1 (a lamp, 2.7 s) | none |
| clay serves 90-100 s (not trained on) | follows the man standing by | follows the server |
| serves recognised, clay serves / CLAY_back / clay match 1 | 0 of 6 / 1 of 1 / 1 of 1 | 6 of 6 / 1 of 1 / 0 of 1 |
| side view (6490) | sometimes half the body | whole body |

With the sound: 4 of 4 serves in the joined stretch get their exact moment; one false confirmed shot stays (26.03 s).

**Why left and right are swapped (found 1 Jan 2027).** `joined.py` checks the exam as the app shows it (joined over time): almost every swap is in the six pictures where the player faces the camera
(6490: 110, 180, 190; clay match 2: 62, 209, 225); from behind there is hardly one. The training has 1,499 pictures from behind and 476 facing. Round 9: as many facing as from behind.

## Round 9 (1 January 2027): front views shown more often. No gain, round 8 stays

`train9.py`: 35% of the training pictures show the player facing the camera, and four new stretches were added (418 pictures). Exam: within 5% 69.0 (round 8 68.8), within 10% 80.4 (79.8),
swapped 20.2 (19.9). Serves found 7 of 8, as round 8; the same one missed. After following the clips, the swaps are in the same six pictures as before.
The skeleton does not jump between sides there: when the player turns to face the camera it reads him as turning back again, so smoothing over time cannot repair it.
266 pictures from 17 stretches of the two clay sessions were looked through (one every 1.1 to 1.25 s): almost none shows the player from the front. New film is needed, not more training on this.
