# Benchmarks, 26 December 2026 (branch `claude/ai-ball-model-2`)

Every number has its sample size. "Blind" = the clip was used neither for training nor for choosing or tuning anything of that system.
"Left out" = a separate network trained without that clip, but the clip helped to choose the recipe or a threshold.
**There is no clip that is blind for every system.** The green court film (SwingVision's own, 134 s, test only) was used to choose the ball network and to make the bounce and speed rules, so it is not blind for those.
All labels were made by us by eye (or with our own tools and then looked at). SwingVision's numbers are estimates too, not a radar.
**No iPhone was used for any number here.** The user's clips are not in this public repository, so the scripts need them to be run again.

## 1. Ball
**Network.** Own design, 23,209 numbers, trained from zero on our own clips. 1,578 million multiply-adds for a 1280x720 picture. Since 25 December it sees one picture before and one after.

**1a. Shown ball places on the green court** (never trained on; used to choose the network, so not blind). 150 fixed moments, 0.9 s apart, looked at by eye. In 74 of them somebody (any network, or the eye) found the ball; in the others nobody did, so the recall is an upper bound.
| | Right | Wrong | Cannot tell | Precision | Recall (at most) |
|---|---|---|---|---|---|
| before (24 December) | 61 | 4 | 4 | 94% | 82% |
| now | 63 | 3 | 6 | 95% | 85% |

**1b. Our own clips, each with a network that never saw that clip** (three clips; right / wrong places shown, one count for the same pictures). (By clip and side: still to come.)
| | Full size video | Small video (640 wide) |
|---|---|---|
| before | 611 / 38 | 396 / 7 |
| now, at its setting 0.5 | 633 / 45 | 498 / 21 |

**1c. Landings on the green court** against SwingVision's map, 50 landings, 26 of them on the far side:
| | Found | Far side | Distance to their dot (middle) |
|---|---|---|---|
| 24 December | 24 | 8 | 0.36 m |
| with the search between two flights, old network | 29 | 12 | |
| now | 32 | 13 | 0.47 m for the added ones |
6 of the added bounces have no dot near them. They were looked at one by one at the lower setting: second bounces after the point, a landing missing in the dots, or 2 to 2.5 m off in depth; none was a racket hit.

Bounces that were seen AND proven by the path are put in the middle of the two places since 25 December evening (KNOWN_ISSUES 146): distance to SwingVision's dot near 0.20 m (17), far 0.27 m (9).

**1d. Clay film** (SwingVision's, bad quality, lit at night; 21 landings, counted by time and side because their own map is 1 to 4 m off in depth): now 9 of 21, far side 7 of 11; 5 of 21 before the time fix (KNOWN_ISSUES 143). Missed: 7 fast balls near the near baseline that the network does not see in the last 0.2 s, 5 where the recording itself is uneven.

## 2. Skeleton (`?try=skeleton`, ours against today's detector)
| Clip | How seen | Pictures | Wrists within 10% of the height, ours / today | Swapped joints, ours / today |
|---|---|---|---|---|
| IMG_3904 | blind at the test (one time) | 83 | 99 / 88 | 1 / 19 of 484 |
| IMG_6768 | left out | 731 joints | 96 / 78 | 7 / 64 |
| IMG_6705 | left out | 746 joints | 94 / 81 | 14 / 63 |
| IMG_6664 | left out | 874 joints | 97 / 80 | 5 / 49 |
| CLAY_back (serves from the side) | left out | 931 joints | 52 / no skeleton | 99 / - |
Fast swings only, 68 pictures (17 per clip on average; three left-out clips and IMG_3904): within 10% 92/71, 80/65, 97/76, 100/93; swaps 2 / 35.

**Steadiness and whole swings** (nets that never saw the clip; the joining of 25 December evening, chosen on the first three clips and clay, not on IMG_3904). Shake = middle second difference between neighbouring pictures, % of the body height, wrist, calm / swing. A swing is right when the wrist is within 10% of the height in every labelled picture; a picture without a skeleton counts as wrong.
| Clip (pictures) | Full skeleton, ours / today | Wrist shake, ours | Wrist shake, today | Whole swings right, ours / today | Swapped joints, ours / today |
|---|---|---|---|---|---|
| IMG_6768 (1,925) | 100 / 69% | .18/.36 | .09/.11 | 9 / 0 of 14 | 19 / 97 of 967 |
| IMG_6705 (1,687) | 100 / 73% | .24/.47 | .10/.15 | 10 / 0 of 12 | 15 / 88 of 1,009 |
| IMG_6664 (2,779) | 100 / 62% | .17/.46 | .12/.16 | 12 / 1 of 18 | 20 / 66 of 1,109 |
| IMG_3904 (1,320) | 100 / 82% | .16/.31 | .10/.19 | 10 / 4 of 10 | 2 / 23 of 525 |
| CLAY_back (2,509) | 96% / not measured | .26/.66 | not measured | 0 of 10 | 111 of 1,124 |
Leaving out the pictures without a skeleton, today's detector gets 1 of 14, 2 of 12, 2 of 16, 5 of 9. **Ours is right more often but shakes 1.4 to 3 times as much, and on clay it is not usable.** That is why it stays behind its switch.

## 3. Racket (`?try=racket`, own network)
| Clip | How seen | Labelled pictures | Tip found | Direction within 15 degrees |
|---|---|---|---|---|
| IMG_3904, model alone | blind at the test | 96 | 95.6% | 95.6% |
| IMG_3904, in the app | second time the clip was opened, nothing changed after it | 96 | 98.9% | 98.9% of the shown |
| IMG_6768 | left out | 192 | 98.4% (wrong 0 in 100) | 94.7% |
| IMG_6705 | left out | 170 | 96.5% (wrong 2) | 92.8% |
| IMG_6664 | left out | 288 | 88.4% (wrong 9) | 83.9% |
| CLAY_back (clay) | left out | 158 | 89.4% (wrong 13) | 80.8% |
"Found" = within 0.07 of the player's height. Raw tables: `ml/racket/results.txt`.

**Whole swings** (0.6 s before to 0.4 s after the hit; weights that never saw the clip; a jump = more than half a body height between two pictures):
| Clip | Swings | Tip shown in 90% / 95% of the pictures | Longest hole, middle / worst | Jumps | Swings with no wrong tip (labelled pictures) | Tip right at the hit |
|---|---|---|---|---|---|---|
| IMG_3904 | 8 | 7 / 7 | 17 / 183 ms | 0 | 7 (90) | 6 of 6 |
| IMG_6768 | 12 | 12 / 12 | 17 / 50 ms | 0 | 12 (183) | 12 of 12 |
| IMG_6705 | 11 | 10 / 10 | 17 / 100 ms | 0 | 8 (158) | 11 of 11 |
| IMG_6664 | 18 | 10 / 4 | 50 / 133 ms | 0 | 2 (252) | 12 of 15 |
| CLAY_back (clay) | 8 | 7 / 3 | 33 / 50 ms | 3 | 1 (123) | 7 of 7 |
**It does not reliably hide a racket that is out of sight:** without a visible racket it still showed one in 3 of 3 pictures (hard court) and 9 of 15 (clay).

## 4. Racket cut-out for the Motion Layer (`?try=cut`)
IMG_3904, 10 pictures, blind. Overlap with the outline drawn by hand: 0.77 (before 0.60). More than a fifth of the racket missing: 0 of 10 (before 5). Racket lost: 0 of 10 (before 2). Clean without touching up: 3 of 10.

## 5. Hits by sound (`?try=sound`)
| Clip | How seen | Hits by eye | Found within 0.1 s | Wrong |
|---|---|---|---|---|
| four clips from behind, near / far | model left out, rules made on them | 50 / 48 | 50 / 46 | 2 (far) |
| clay from the side, one player | blind, first try | 9 | 9 | 1 |
| green court, first rally | seen once before | 10 | 10 | 0 of 5 bounces counted as hits |

## 6. Both players (`?try=players`)
Made-up scenes from real players over an empty court, truth known (`scripts/players-bench`). 14 scenes kept aside (2,127 pictures), version 3 against version 4:
| | Version 3 | Version 4 |
|---|---|---|
| right | 79.5% | 86.5% |
| on somebody else | 296 pictures | 22 |
| the two swapped | 11 | 0 |
| player there but not drawn | 139 | 266 |
| hits found | 37 of 46 | 43 of 46 |
| forehand / backhand right, wrong, not said, refused | 26, 5, 14, 1 | 38, 0, 7, 1 |
By kind (version 4, right): crossing 94%, side by side 64%, one hiding the other 87%, to the net 99%, back to the baseline 94%, gone half a second 98%, gone two seconds 90%. When it is not sure it shows nothing.
Forehand / backhand on real clips: near player 50 of 50, far player 34 right, 0 wrong, 3 not said. Place at the hit against feet read by eye: near (9) 6 cm in the middle, worst 33; far (12) 9 cm, worst 25 (set on two of the four clips).
Racket of the far player: not shown. The network is sure at 19 of 46 hits (all 19 right), but 0.1 s earlier at only 6, all 6 wrong.
**Not production-ready:** no real clip with two far players crossing, no phone.

## 7. Match mode (`/match?try=match`, `/match-report?try=match`)
Made-up matches: 93% of the points found, 1 false in 100; with a loud neighbour court 55 false in 100 (when it is 8 dB softer 23). Own clips joined to a 90 minute film: 12 of 12 points (not blind). Forehand or backhand 47 of 47, from behind only (8 of them blind). **No real match has been tried.** The score is only counted after a person confirms each point.
Saving: Chromium at iPhone 13 size, 6 points, a finished game and an open note box came back the same after a reload and after closing the page.

## 8. Speed and net clearance from behind
Green court, 20 flights against SwingVision (not blind): correlation 0.85 to 0.88, middle difference 12 to 14 km/h, middle ratio 1.07 to 1.11. The moment of the hit was guessed in that test. Since then the flight is tied to where the ball was struck too (KNOWN_ISSUES 145): on 60 made-up shots with realistic errors the middle speed error went from 11% to 2%. Two serves in the whole app: 179 against SwingVision's 183 km/h, 178 against 142.
How many strokes get a speed and a net clearance, whole app: IMG_6664 18 of 18 (before 11 of 17), IMG_6705 11 of 11 (before 1 of 8). The ball network has seen these two clips in training, so on a new video expect fewer. **No radar has been used.**

## 9. Court finder (`?try=court`)
Green court, blind at the test: 21 of 21 pictures sure, none wrong, landings with its marks 0.28 m from SwingVision's in the middle. Clips where the court is cut off: it says "not sure".

## 10. Time and memory (profiled, not on a phone)
**SIMULATED.** Chromium in the shape of an iPhone 13, processor slowed 4 times, no graphics chip, production build. This is not Safari and not a phone: it shows size, memory growth and blocking, not the speed of the networks. "Works on an iPhone" is NOT shown by it.
| | Measured |
|---|---|
| Analysis page: sent over the network | 1.2 MB (0.7 MB of it code) |
| Usable after | 1.9 to 2.1 s |
| Longest time the page did not answer while opening | 0.44 to 0.46 s |
| Memory of the page: open / with a 28 s video | 180 / 255 MB |
| Memory while AI Analytics works | rises to 910 MB in 100 s, then flat (900 to 913 MB for the next 60 s); the app's own data stays at 11 MB, the rest is the browser's picture cache and the skeleton engine |

| Network | Numbers | File | Multiply-adds per picture | Per picture without a graphics chip |
|---|---|---|---|---|
| Ball | 23,209 | 0.13 MB | 1,578 million | about 1 s |
| Skeleton | 854,905 | 0.89 MB | 303 million | about 1.2 s |
| Racket (two networks) | about 295,000 each | 0.64 MB | not measured | 0.28 s |
| Racket cut-out | about 195,000 | 0.5 MB | not measured | 1.06 s, 153 MB |
On a device the app times the ball network, the skeleton and the racket network first. Too slow (0.25 / 0.4 / 0.5 s per picture): the older way is used, or the user is asked.

## 11. The whole chain on one film
For the ball: see "Five unseen videos" (29 December) at the end. For the whole app on unseen film see "The whole app on unseen film" (29 December) at the end. Speeds on an unseen video: still not measured.

## Unseen videos: ball network in the app against the candidate mid3k (28 December)

Both at threshold 0.5, on three videos never used for training (Hamburg 2011 clay, a SwingVision blue-court film, ATP Finals 2018 indoor). Every 4th, 2nd and 1st picture. Where the two answered differently, 30 pictures per video were drawn at random and each named place was judged by eye, without knowing which network named it (one judge, no second opinion).

| | real ball in play | not a ball | unsure | real ball, not in play |
|---|---|---|---|---|
| in the app (mid3u) | **38** | 21 | 5 | 1 |
| mid3k | 16 | 22 | 3 | 1 |

By video, ball / not a ball, app against mid3k: clay 12/0 and 12/2; SwingVision 18/6 and 2/10; indoor 8/15 and 2/10. **Decision: the app keeps mid3u.** mid3k had done better on the training machine's three left-out clips (670/32 against 610/25), which did not carry over to these videos. Weak point of both: false places on dark backgrounds of indoor and picture-in-picture film.

These are the places of disagreement only, not a hit rate. The second training machine's `labdistp` network was not compared here: it needs a different input, which the app does not build.

## Five unseen videos: movement check and weaker places (29 December)

Never used for training: Hamburg 2011 clay, a SwingVision blue-court film, ATP Finals 2018 indoor, a clay match and a clay lesson with two players. 377 moments at fixed distances; 717 places judged by eye without knowing which network or setting named them: 279 balls. One judge.

**The networks are about equal; what is around them is not.** Single pictures at threshold 0.5, balls found / wrong places among the first 261 known balls: in the app 211/78, home-computer round 5 215/73, `mid3k` 216/95, second machine 210/57. More training of the same kind did not move this.

**Movement check** (`onlyMoving`): a ball changes the picture at its place from before and to after. It takes away 108 of 176 wrong places and none of 236 balls. App network then: 211/34.

**The followed trail**, whole chain (older finders, tracker, checker), moments with the right place shown:

| | right, of 255 | wrong | own clips: known places, of 536 | own clips: bounces, of 83 |
|---|---|---|---|---|
| before (0.5, no check) | 184 | 7 | 498 | 74 |
| 0.5 + check | 188 | 5 | 499 | 75 |
| 0.3 + check | 194 | 8 | 509 | 76 |
| 0.25 + check | 210 | 6 | 486 | 67 |
| **0.3 + check, weak places only where nothing strong is seen (`strongFirst`, 0.5)** | **207** | **7** | **509** | **79** |

By video before / now: clay match 30/33 of 37, clay lesson 50/53 of 64, Hamburg 35/46 of 62, SwingVision 41/45 of 55, indoor 28/30 of 37. Wrong ones are now mostly in the clay lesson (5 of 7: balls lying on the court, feet).

**How far to trust it.** The setting was chosen on the same videos, and neighbouring settings differ by up to 7 moments, so the gain on a new video is probably smaller. "Bounces" are those that at least half of twelve settings found, not a list made by eye. The own clips are training clips, scored without the older finders; they only show that nothing got worse. The check helps less when the camera moves, because then everything changes. The browser code gives the same change map as this calculation (largest difference 1e-7). Time on this machine without a graphics chip: 0.65 s per picture against 0.58 s.

**Way back:** threshold 0.5 in `heatBallWeights.ts`, and leave out `onlyMoving` and `strongFirst` in `HeatBallFinder.step`. The weights did not change.

## The whole app on unseen film (29 December)

AI Analytics from upload to the finished video in Chromium, `?try=court,players`, on pieces of three of the unseen videos. This machine has no graphics chip and is too slow for the ball network, so its answers were worked out beforehand (same weights, threshold and movement check) and handed to the app; everything else ran as it is. No page error; the video was made each time.

| | Hamburg clay, 10 s | SwingVision blue, 10 s | indoor, 11 s |
|---|---|---|---|
| court | found, 0.7 px | found, 0.2 px | found, 1.0 px |
| right player followed | yes | yes | yes |
| skeleton shown | 77% | 100% | 93% |
| flights / bounces | 12 / 4 | 10 / 4 | 15 / 6 |
| strokes of the near player, picture only: before -> now, of | 2 -> 3 of 4 | 1 -> 1 of 3 | 1 -> 3 of 5 |
| the same with the sound | 4 of 4 (2 without a side) | | |

**New hit rule** (`shots.ts` `hitsBetween`): the ball comes in, is lost at the player, and the next flight leads back to the player. Every added stroke was looked at and is real. The rule was made on these three films, so their gain is not an untouched test.
On our own clips (four clips, 9 pieces of about 10 s, network answers handed over as above): 31 strokes counted before, all 31 still there at the same moment, none counted twice, one more found (IMG_6664, 14.2 s: a backhand, looked at; its side is given as unknown).

**A clay match film with very faint lines** (6 s, older ball finder): right player, skeleton 98%, court not found on the middle picture of the clip; on single pictures it is found in 3 to 4 of 15, and where it is found it is right (looked at).

## What was trained on 29 December and did not win

| Try | Result | In the app |
|---|---|---|
| Ball, loss that knows the movement check | at 0.5 right/wrong/missed 636/30/67 against 671/32/45 | no |
| Ball, change pictures as extra input (3 networks) | about as many balls, twice the wrong places, on clay (26 against 13 and 14) | no |
| Ball, continued from the app's weights | worse at 0.5, even at 0.3 and 0.4 | no |
| Ball, fast film at 24-30 pictures a second, half mixed with the app's weights | by eye on two left-out films about level at the same number of wrong places; on blurred own clips at 0.5 fewer missed (31 against 37, 28 against 40), but fooled more often at known wrong spots (24 against 14, 29 against 23, 15 against 7). On the five unseen videos 205 right and 9 wrong of 255, against 207 and 7 | no |
| Ball, a second small network checking each place | 3889/135/175 against 3993/85/121 | no |
| Skeleton rounds 17 and 18 | more left-right swaps on IMG_6664 | no |
| Racket with 76 clay labels | better on clay, worse at contact on hard court | no |
| Court, the net's tape as second line | drawn and artificially faded courts 162 -> 301 of 750 and 90 -> 119 of 196; on 22 stretches of real film from 12 videos **no court more** (one single picture more), 20 to 30% slower | no |
| Racket hand read around the hits | right on the film it was made for, wrong on IMG_6705 | no |

The gains of 29 December came from what is around the networks: movement check, weak places, calmer joints and handle, two flights read together.
