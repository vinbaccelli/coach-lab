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
| Following | `follow.ts` | From the hit outwards, forwards and backwards. Each pose must stand on the far side, have a body's height there, be in running reach and wear the same clothes. Else the whole pose is thrown away: a hole, never a joint of somebody else. |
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

## A failing test, left as it is (V1_FREEZE rule 8)
`tests/bothPlayers.test.ts` "hidden for half a second: … found again after it": expected at least 12 poses after 2.1 s, got 7. My assessment: the made-up scene is wrong, not the code. It
paints the person who stands further back OVER the player, so the player stays covered until about 2.4 s, and the code rightly shows nothing. The same scene painted in the right order is a
second test and passes. The architect decides whether the first one may be corrected.
