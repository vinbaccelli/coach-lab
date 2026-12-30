# Both players: two skeletons, two identities, where each stood (2026-12-24)

**OFF by default.** To try it on one device: `/analysis?try=players` (it also switches the sound step on). `?try=none` forgets it.
Then: AI Analytics → mark the court → Analyze → **Both players**.

## What it does
1. The analysis runs as always. The followed player, their skeleton and their strokes are only read.
2. **Both players** makes a second pass over the clip for the far player (`lib/analytics/players/`), on its own hidden video. It can be cancelled.
3. One card with two rows (hits, forehands, backhands, balls in), one map of the landings of both, one map of where each stood when they hit.
   Player one is an amber circle, player two a blue diamond: different for colour-blind people too, and never the colour alone.
   In the generated video they take the place of the one-player card and map, and go where neither player is. The data column keeps clear of them.
4. **They changed ends here** is the user's word. It is never guessed.

## How it works
| Step | File | Why |
|---|---|---|
| Who is who | `court.ts` | A player is a side of the net on the marked court. Never "the bigger one", never "nearest to where they were". |
| Who hit | `findHitter.ts` | The person whose racket and arm move most in the 0.1 s around the hit the sound gave. |
| The skeleton | `seededPose.ts` | The app's own engine (MediaPipe; heavy, on a phone the lighter "full"). Its person finder misses a player of 55-60 px; its joint step does not. In video mode the finder is skipped, so the engine is shown the near player first, then the far one in the same place of the square. |
| People who stand still | `standing.ts` | Line judges, ball kids, a coach at the wall. What every pixel shows most often over 15 pictures of a quarter of a minute has them in it and the player not. They are looked for once there, then painted over with the wall beside them in every picture, only on their own outline and only where the picture shows them: the engine has nobody else to jump to. Somebody whose place shows the bare wall at another time (a player waiting for a serve) is not one of them. |
| Did an arm swing | `strokeSide.ts` | Way of the hand round the body within 0.4 s, and how much moves in the picture there. No swing: the hit is not counted, and the list says "the picture shows no swing". Swing not clear: a hit without a side. |
| Reading pictures | `framePixels.ts` | Only the piece of the picture that is needed is copied. Drawing whole pictures to a canvas left them all in the browser's cache (450 MB). Falls back to drawing when the first picture does not come out the same. |
| Following | `follow.ts` | From the hit outwards, forwards and backwards. Each pose must stand on the far side, have a body's height there, be in running reach and have the same shirt, the same shorts and the same legs, each on its own (a body put together from two people fails on one). After a loss nothing is taken until three pictures in a row are surely them, and a place more than a body away only counts when the next hit's part is there too. Else the whole pose is thrown away: a hole, never a joint of somebody else. |
| Place | `position.ts` | Sideways from the hit itself, depth from the lowest foot in the third of a second around it. |
| Forehand / backhand | `strokeSide.ts` | The hands' side of the body, plus the side on which the racket moved. Not clear = unknown. |
| Two datasets | `match.ts` | `hits` (who, when, stroke, where BOTH stood) and `landings`, joined by the hit. Either can miss without spoiling the other. |

## Measured
Offline, on every far hit of four clips with a still camera, 15 pictures a second, with the app's own code and engine in Chromium. The rules were written while
looking at these four clips: **there is no blind clip yet.** The near player's skeleton was the stored one, not read again.

| clip | far player found | wrong person | swapped | far stroke side (right / wrong / unknown) | far place against my reading by eye: sideways, depth (middle / 90%) |
|---|---|---|---|---|---|
| IMG_6768 | 480 of 484 | 0 of 32 looked at | 0 | 12 / 0 / 0 | 0.03 m, 0.51 / 0.86 m |
| IMG_6705 | 385 of 390 | 0 of 26 | 0 | 10 / 0 / 0 | 0.03 m, 0.30 / 0.62 m |
| IMG_6664 | 683 of 687 | 0 of 45 | 0 | 17 / 0 / 1 | 0.03 m, 0.37 / 0.88 m |
| IMG_3904 | 301 of 301 | 0 of 20 | 0 | 7 / 0 / 0 | 0.00 m, 0.34 / 0.57 m |

- An earlier version of the same code was looked at in 247 more pictures: never the wrong person.
- Swapped: besides the pictures looked at, checked by numbers on all 1,849 poses. No jump faster than a person runs, no joint on the near player's body. The part around each hit is
  followed on its own; where two parts meet (44 times) the two bodies are at most 0.07 body heights apart.
- The place is inside its stated error at 44 of 48 hits.

- In the real page in Chromium (10 s of IMG_6705, `?try=players`): 4 + 4 hits, all eight moments and sides right, the video generated with the card, both maps and the data column, nothing covering anything. No landings there: that computer was too slow for the new ball model.
- The usual way (person finder on a close crop): 15 of 48 hits found. Shown the near player first: 48 of 48.
- Who hit, from the movement alone: right 48 of 48, with ball kids, a coach and walkers behind.
- The hit nobody hit (a coach's feed at 13.3 s on IMG_6768): the arm moved at 2.3 body lengths a second, real strokes 7.8 or more. Not counted.
- Near player: all 5,384 stored poses stand on the near side. Place at 16 hits read by eye: 4 cm sideways and 0.15 m in depth in the middle, worst 0.48 m, one hit without a place.

### What a jump or a hidden foot does
One picture line is 0.24-0.40 m of depth at the far baseline (0.03-0.05 m at the near one). A foot 10 cm in the air looks about a metre further away. So the lowest foot
around the hit is used, not the one at the hit. If all feet are hidden there is no place: it is not guessed. "≈" in the list marks a depth that can be off by more than half a metre.

## Stress
| Case | Checked on | Result |
|---|---|---|
| Two people cross; one hidden for 0.45 s; one leaves the picture; clip starts in a rally; 8 pictures a second | made-up scenes, `tests/bothPlayers.test.ts` | never on the other person |
| Two people walk past right behind the player | real, IMG_6664 0-5 s | right person in every picture looked at |
| Third persons on the court | real, three clips | never taken |
| 30 pictures a second | real clips read at 15 a second | the same results |
| Far player hidden by the near one, change of ends, doubles | no clip | not tested on real pictures |

## Time and memory
Measured on a computer without a graphics chip (4 cores), IMG_3904, 8.9 s with 3 far hits, 30 pictures a second:

| | heavy model (computers) | light model (phones) |
|---|---|---|
| one look | 183 ms | 50 ms |
| the whole step | 83 s | 55 s (18 s of it is playing the clip at half speed) |
| engine and page alone, in memory | 566 MB | 273 MB |
| with the video, inside the browser | up to 0.96 GB | up to 0.85 GB |

- The engine times itself and takes the processor when the graphics path is slow (here 700 ms against 175 ms a look).
- When everything would take more than 90 s of looking, the pictures between the hits are thinned to 8 a second. Around the hits it stays 30.
- One part of the clip in memory at a time (at most about 40 MB of pictures). Everything is freed at the end.
- **A phone has not been measured.** Its memory is the main risk: the page's own skeleton engine is loaded at the same time.

The light model on all 48 hits: 1,808 of 1,862 pictures, nobody mixed up, 46 of 47 sides right, none wrong, one low stretch (8.7 s on IMG_6705) not seen at all. Depth is a little less exact on IMG_6664 (0.69 m).

## Not reliable
- **Needs the sound and the marked court.** No far hit heard = nothing to follow. On CLAY_back (hand-held, serves) the sound is not used, so this does not run there.
- **A camera that moves:** the marks are for one picture. Not supported.
- Depth of the far player: about half a metre, up to a metre. Good for "behind or inside", not for centimetres.
- Balls of the near player that land far away are often not found (none on IMG_6664), so "in" counts only the landings seen.
- A left-handed far player is recognised only after three clear strokes on each side; no clip of one.
- Clothes help on two clips (others differ by 66-80, the player from himself at most 25), hardly on IMG_3904 (39-44) and not on IMG_6664, where everybody wears black. There only place and movement tell people apart.
- **Not checked on a phone.**

## A test corrected (approved by the owner, 25 December)
`tests/bothPlayers.test.ts`, "hidden for half a second …": the made-up scene painted the person who stands further back over the player. Now painted in the right order; the code was right.

## Blind test on an unseen court: not ready (24 December)
See KNOWN_ISSUES 135: jumped to a line judge, lost the player at 2 of 6 real hits, 2 strokes right, 2 wrong, 4 unknown.

## Second version (25 December): a line judge beside the player, hits nobody hit
**Not yet repeated on that unseen film.** Built from its description: the owner's clips made smaller (640x360, 30 pictures a second, compressed until blurred), with a person put in who stands still
beside the place where the player hits (in blue shirt, white trousers and red cap, or in the player's own colours). The skeleton read from the clean 1280 px clip is the truth. Light model (phones).

| scenes | pictures on somebody standing | far player right in | found at the hit | stroke side right / wrong / unknown |
|---|---|---|---|---|
| judge where the rules were made (IMG_6768, 6705; 4 scenes, 46 hits) | 130, now 0 | 80%, now 90% | 46, now 46 | 33 / 11 / 2, now 42 / 0 / 4 |
| judge at another place (three clips; 6 scenes, 60 hits) | 323, now 2 | 68%, now 84% | 54, now 60 | 49 / 5 / 6, now 47 / 1 / 12 |
| nobody put in (IMG_6768, 6705; 23 hits) | 0, now 0 | 91%, now 97% | 22, now 23 | 20 / 0 / 3, now 22 / 0 / 1 |
| **IMG_3904, kept aside until everything was frozen** (3 scenes, 21 hits) | 21, now 0 | 81%, now 95% | 17 of 18, now 18 | 18 / 2 / 1, now 18 / 0 / 3 |

What is blind: only the IMG_3904 row, and its people were still put in by us. In the second row the following had not seen those places, but the limits for a swing were set with them too.
- Invented hits while the player runs back from a real one: a stroke was named at 35 of 44, now at 5 of 44 (22 "no swing", 17 not clear). IMG_3904, kept aside: 6 of 7, now 0 of 7.
- The old numbers count every picture, the new ones every second one between the hits.
- The one "wrong" side is a hit at which the truth itself is unknown.
- At full size nothing was lost: 30 of 30 hits, 99% of the pictures, sides 28 right, 0 wrong, 2 not said (heavy model, three clips).
- Hardest: IMG_6664 made smaller, a player of 24 px in black before a dark wall. Half of the pictures, 4 of 7 sides not said.
- **Price:** more "unknown". A two-handed stroke right in front of the body moves little beside it (IMG_6705 at 8.7 and 16.4 s) and gets no side.

**Can still fail:** two people in the same colours who both WALK (only the next hit's part tells them apart); a judge who walks to another place within a quarter of a minute; a player who stays in one place for a quarter
of a minute; an engine at under 25 px; a court on which racket and wall have nearly the same brightness (then "not clear").

**Time and memory** (IMG_6705, 9 s, 3 far hits, light model, Chromium without a graphics chip, 4 cores): 40 s, now 29 s. Extra memory at the peak 780 MB, now 330 MB for a moment at the start, about 200 MB while it works.
450 MB were whole video pictures kept by the browser after each was drawn to a canvas (`framePixels.ts`). **Not measured on a phone**; an iPhone may give its pictures in a form this cannot copy, then it draws as before.
Between the hits the skeleton is now read 15 times a second, not 30.

## Third version (25 December): what the repeat on the unseen court still showed
Repeat of the blind part by the coordinating session, second version: no stroke at the two false hits, skeleton in 82% of the pictures (67% before). Still wrong: a skeleton on a line judge who MOVES (14.73 s), a body mixed from two
people (11.97 s), a lunging forehand called backhand (3.76 s), a forehand called overhead because the free arm was high (11.97 s). That film is no longer blind for these.
1. **Judge who moves.** The clothes are now learned from the parts in which somebody was seen to swing, and at the end every single picture is checked against them: other clothes, nothing is drawn. Nobody known: only parts with a swing are drawn.
   Made-up scene, a judge who shifts from foot to foot, half of the hits false: on the judge 62 pictures, now 0; right in 42%, now 77%.
2. **Mixed body.** Dropped when 1.5 times as wide as the player's own upper usual width (shoulders or hips), when one half wears another shirt, or when it is a little too wide and one half wears other shorts. Costs nothing on the full-size clips (99.6% of the pictures).
3. **Side.** The side of the body on which the racket moves decides, not the hands: right at 99% of 180 strokes of our clips, the racket hand of the skeleton at 76%. Both sides move: not said. Overhead needs the racket hand clearly above the head and something moving up there (**no real overhead of a far player in our clips: tested on made-up bodies only**).
   A left-hander needs clearer proof (0.8 instead of 0.35): a wrong "left" had turned eight strokes round in the scene with the moving judge.

Not blind: all of this was written with these scenes and that report. Still weak: with somebody moving right beside the player many sides are not said (7 of 10 and 5 of 13 in two such scenes); in the two half-false scenes 1 of 6 false hits still got a stroke; two people in the same colours.

## Fourth version (25 December): a second person with a racket on the far side
Benchmark: `scripts/players-bench` (README there). Real players of our own clips, cut out and laid over an empty court, so the truth is known.
| scenes | pictures with the player | right | on somebody else | swaps | lost | hits found | side right / wrong / unknown / refused |
|---|---|---|---|---|---|---|---|
| 13 the rules were made on, third version | 2028 | 64% | 556 | 16 | 173 | 29 of 43 | 25 / 8 / 8 / 2 |
| the same, now | 2028 | 94% | 3 | 1 | 118 | 40 of 43 | 35 / 1 / 7 / 0 |
| **14 kept aside until the end, third version** | 2127 | 79.5% | 296 | 11 | 139 | 37 of 46 | 26 / 5 / 14 / 1 |
| **the same, now** | 2127 | 86.5% | 22 | 0 | 266 | 43 of 46 | 38 / 0 / 7 / 1 |
| the same, now, without the ball | 2127 | 67.9% | 22 | 0 | 661 | 35 of 46 | 26 / 0 / 18 / 2 |

An earlier set of 14 kept aside showed one more fault (a bystander in the player's clothes was started on, 24 pictures); it was mended, so that set no longer counts as a test.
What was wrong: the racket swings towards the other one and the engine takes whichever body it likes; from there everything followed. Now:
1. At a hit everybody who moves is found, and the racket's movement is given, point by point, to the hand it goes on from.
2. **The ball.** The app's own ball track passes within 0.6 body heights of the hitter's hand at 35 of 46 far hits. The ball at one person's hand says who hit and on which side.
3. Over the whole rally the player is the one with the ball at the hand, else with clearly most of the swinging. When it is even, NOBODY is drawn.
4. Clothes are compared with the rival's ("nearer to whom?"), stretch by stretch between meetings. A rival in the same colours: what lies behind a meeting counts only when the next hit's part is there too.

Hiding has its price: one kept-aside scene of side by side in the dark is almost empty (4%), and without the ball four times as much is hidden.
Real clips at full size: 34 of 36 hits found, sides 34 right, 0 wrong, 3 not said (one of them the coach's feed); IMG_6768 92% of the pictures (99% before: the part around the feed), IMG_6664 90%.
False hits while running back get a stroke at 5 of 22 (third version 2 of 22).

**Forehand and backhand by eye.** Near player: 50 of 50 right. Far player on the real clips: none wrong. Not said: IMG_6705 8.7 s (a short backhand block in front of the body: neither racket beside it nor ball), 21.5 s (ball and racket on different sides: a late forehand).

**Place at contact against feet read by eye** (21 hits; one reader): every place came out too far back, because the skeleton's foot points lie above the sole. The floor is now put 1.9% of a body's height lower.
Set on two clips; far players of the other two: middle 0.36 m, now 0.10 m. All: near 0.16 m, now 0.06 m (worst 0.33); far 0.38 m, now 0.09 m (worst 0.25). Sideways 0.01-0.02 m (worst 0.11).

**Racket of the far player: not switched on.** Our model finds the near player's racket also when the picture is made as small as a far player (IMG_3904, 45 labels: tip within 7% of a body at 96% at 390 px and still at 50 px).
So there is no height in pixels below which it fails. But on the real far players (45-87 px, 46 hits, read by eye) it is sure of itself at only 19 of 46 contacts, all 19 right, and 0.1 s earlier at 6 of 46, ALL WRONG (the free arm on IMG_3904).
It has only seen players from behind. It needs labels of far players; until then nothing is drawn.
