# Our own skeleton: training round 7 (started 1 Jan 2027)

Goes on from our own round-6 weights (`public/models/own-skeleton/skel_r6`). Same network, same size. No outside pictures, labels, weights or code.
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

**Round 8 (running):** goes on from round 7 with one picture in five without a player (`neg.py`, `train8.py`): there every place must be equally likely, which the app reads as "not sure".
