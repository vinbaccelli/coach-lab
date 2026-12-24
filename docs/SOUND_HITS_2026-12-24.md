# Racket contacts of both players from the sound (2026-12-24)

Switch: `SOUND_HITS_ON` in `lib/analytics/runAnalysis.ts`. **OFF.** To try it on one device: `/analysis?try=sound`. While off, nothing is read and every result is as before.

## What it does
1. `lib/analytics/sound/readSound.ts`: the clip's own sound, 16 kHz mono, from the local `blob:` file only (no network request). MP4 / MOV: our
   own reader (`mp4Audio.ts`) takes only the sound's bytes and decodes them in 20 s pieces. Other files are decoded whole, up to 60 MB.
2. `onsets.ts`: every short sharp sound, its start to 2 ms, and its shape. No speech is read or kept.
3. `hitSound.ts` + `hitModel.ts`: racket hit or not. Our own 18-number logistic model, trained from zero (`ml/sound/train.py`).
4. `joinHits.ts`: the best chain of hits, from the sound, the racket arm, the ball and the two players taking turns.
   A stroke found today is never removed. The sound's travel (3 ms a metre) is measured on the clip; the far player gets 70 ms more.
5. Result: today's strokes at a better moment and side, strokes the pictures missed, and (new, optional) `contacts` of both players and `rallies`.

## Measured
Truth: 98 contacts read picture by picture on four clips filmed from behind. The clip under test was never in the model's training.
The chaining rules were written while looking at these four clips, so only the "unseen clip" lines below are a blind test.

| clip | near today (0.2 s) | near today (0.1 s) | near with sound (0.1 s) | far with sound (0.1 s) | far wrong |
|---|---|---|---|---|---|
| IMG_6768 | 12/13 | 12/13 | 13/13 | 12/12 | 1 (a coach's feed) |
| IMG_6705 | 9/11 | 9/11 | 11/11 | 9/11 | 0 (one inferred hit is 0.17 s off) |
| IMG_6664 | 13/18, 2 late | 9/18 | 18/18 | 18/18 | 1 (first 0.1 s of the clip) |
| IMG_3904 | 8/8 | 8/8 | 8/8 | 7/7 | 0 |

- Near strokes with sound: none wrong, middle time error 6-12 ms, largest 30 ms (today: middle up to 78 ms, largest 196 ms).
- Forehand / backhand of the near player: 50/50 with sound (today 41 of the 42 it finds). The far player's side is not read.
- Bounces taken for hits by the sound model alone: 2 of 43.

### The unseen clip (clay, filmed from the side, 30 pictures a second, only one player in the picture)
Rules and model were frozen before its pictures were looked at. Its skeleton and ball came from the app itself in Chromium (the whole-picture ball
model was too slow on that computer, so the older finders were used and almost no ball was found).

| | today | sound, first try (blind) | sound, after two fixes made because of it |
|---|---|---|---|
| strokes confirmed (0.1 s) | 0/9 (9 swings seen, no ball) | 9/9 | 9/9 |
| wrong | 0 | 1 (nobody in view: a man walked past the camera) | 0 |
| forehand / backhand | - | 8/9 | 9/9 |
| largest time error | - | 19 ms | 19 ms |

The two fixes: where the skeleton has a hole a new stroke needs a very sure sound, and it is refused when the arm is seen all the time and stands still; left and right are read
from the hands only when the player is seen from behind or from the front. The other player is out of the picture: 11 hits were heard, 8 of
them fit the rhythm between two strokes, 3 fall in the pause (10.0, 13.1, 16.8 s). They cannot be checked by eye.

### Two more clips, skeleton and ball from the app in Chromium
| clip | today | with sound |
|---|---|---|
| CLAY_side, 10 forehands | 2 confirmed | first try 8/10, none wrong; after two fixes made because of it 10/10, none wrong, side 9/10 (one unknown: no skeleton there) |
| CLAY_back, 7 serves | 0 confirmed | **0/7: the sound is not used** (see the limits) |

IMG_1460 is the same recording as CLAY_side from 10.8 s on (identical sound), so it is not counted.

## When the sound is no use
| case | result |
|---|---|
| no sound track, silent track, music only | as today |
| music, another clip's sound or late sound laid over the video | the sound does not fit the strokes seen: as today |
| slow motion | as today (the sound is stretched) |
| wind, hiss at a third of a hit's loudness | near unchanged; far 44 of 48 or better |
| applause nearly as loud as the hits | near 49/50 with 1 wrong; far 42/48 with 9 wrong |
| fewer than 2 strokes seen | as today |

## Cost
5 minutes of MP4 (101 MB) in Chromium on a computer: 7 MB read, at most 0.5 MB at once, 8 s (busy machine); listening 1.1 s, never more than
90 ms without a pause. Kept in memory during the step: 19 MB. **Not checked on a phone** (Safari's decoder may cut the first frames of a piece;
the code allows for it, but that was only tested with a pretend decoder).

## The made-up player of the tests
Its hand first swept across the whole body from the wrong side before the hit, so forehand or backhand was truly unclear and "filmed from the side,
the side of the stroke stays as read today" failed. Corrected with the owner's approval on 2026-12-24 (V1_FREEZE rule 8): seen from behind, a
right-hander's hand comes from the right and crosses the body after the hit. What the test expects did not change.

## Known limits
- **Serves:** the wrist is fastest 0.2-0.3 s before the contact and the ball was not found there, so the sound does not line up with the swings seen
  and is not trusted: the result is as today. The sound model itself hears the 7 serves. A rule for serves needs more than this one clip to be tested.
- A soft slice or stop shot of the far player is no louder than the background: not heard. If the ball came back it is still counted, at a guessed
  moment (`sound`, `arm`, `ball` all false).
- Any racket on the far side counts as "far": a coach's feed too.
- Nothing on screen shows `contacts` and `rallies` yet.

# Part 2 (2026-12-24, later): landings and serves, same switch

## Landings that the tracker missed (`lib/analytics/sound/heardLandings.ts`)
Between two hits of a rally the ball lands once, and nothing else makes it fall and then rise. So once the hits are known:
- a fall and a rise that lead to one place are the landing, even when that moment was not seen (no sound of it needed; a click makes it surer);
- a fall alone is enough on the near side when a sound of the ground comes within 0.12 s. A second small model of our own (`GROUND_MODEL`) hears it;
- a rise alone is never enough; nothing is carried on for more than 0.12 s; a landing the tracker has is not touched;
- a "landing" of the tracker right on a racket contact that was heard becomes that contact (`notAtHits`).
New ones are bounce events with `heard` = how sure (0.95 seen both sides and heard, 0.85 seen both sides, 0.6 fall and sound).

Truth: 96 landings on the four hard-court clips, by eye with the detector's mark drawn in; 51 with a checked pixel. **The new ball network was trained
on these clips**, so it sees the ball better here than on a new court: the rows with the ball hidden are the honest ones. The rules were written on
these clips too; the sound model never heard the clip under test.

| ball hidden around every landing | near today | near now | far today | far now | new ones off, middle (worst tenth) |
|---|---|---|---|---|---|
| not hidden | 38/48 | **48/48** | 34/48 | 37/48 | 3 px (3) |
| 0.05 s before to 0.05 s after | 25 | **42** | 31 | 33 | 6 px (9) |
| 0.1 s before to 0.1 s after | 3 | **31** | 23 | 24 | 9 px (17) |
| 30 pictures a second, not hidden | 33 | **41** | 24 | 24 | 4 px |
| 30 pictures a second, 0.05 s each side | 19 | **36** | 25 | 25 | 11 px (largest 37) |

- Of 133 landings added in all hiding tests, 131 were real. On the clips as they are: all 13 added are real, and wrong ones go from 2 to 1.
- Is it the sound? With the clicks moved to wrong times a fall alone finds 2 or 3 instead of 34. The ones seen from both sides come from knowing the hits.
- On the two clips filmed from the side the ball lands outside the picture: nothing is added, as it should be.
- **Far landings gain little.** Only 8 of 47 can be heard at all: they are too soft for this distance.

## Hits again, with the new ball network
It made the join worse at first (5 false strokes): the far ball over the player's head was taken for a ball beside them, and a doubtful stroke of today's could
take the other player's click. Both fixed: near player 69/69 on six clips, none wrong, with the old and the new network; side 67/69; far 46/48.
The sound's delay now comes from the landings the tracker saw (within 12 ms), so the contact is timed better (IMG_6705: 12 ms off before, now 3).

## Serves (`lib/analytics/sound/serves.ts`): TUNED ON ONE CLIP, not a blind result
The ball hand stays up a torso length above the shoulder with the racket hand low, then the racket hand goes up. The click gives the moment.
- CLAY_back: 0 of 7 strokes before. Now 5 of 7 within 12 ms as filmed (3 marked as serves), 6 of 7 with the server tapped in each scene (3 marked).
- Every serve where the app's skeleton stays on the server is recognised (5 different ones). In the other two it follows a spectator in
  front, even after a tap: that is the skeleton's problem, not solved here.
- Still wrong there: 3 clicks given to the wrong player; the 3 returns are not found.
- No serve is added on the six other clips.

## Whole app on a court never used for training or tuning (24 December, evening)

The comparison video (green court, 640x360, 30 pictures a second), first 70 s: the skeleton from a run of the whole app in a browser, the ball places of the shipped network from the offline run.

- 41 hits heard, near and far player in turn with three exceptions (two of them across a long pause). The first 21 s were then checked by eye: the serves are at 2.98 and 20.06 s, and five of the clicks before them (0.53, 2.28, 17.04, 18.06, 19.21 s) are the server bouncing the ball, counted as hits of both players. The app says "longest rally 18 hits" where the rally had about 10. **Not solved; the switch stays off.**
- One wrong landing (8 m off, in truth a racket contact) is removed. No missing landing is added: 34 landings shown, 25 of the 50 known ones found (26 before; the one lost was that wrong place, counted because only its time fitted).
- So on far, low-resolution film at 30 pictures a second the sound cleans up but does not yet find more. On our own clips at 60 a second it does.

# Part 3: reading the sound of long videos (2026-12-24)

**What was wrong.** `readSound` asked the video's blob address for its file (`fetch(src).blob()`): the whole video was copied into memory each time,
and sections over 30 minutes were refused. Every failure gave the same silent "no sound".

**Now.** `listen` (readSound.ts) reads with `slice` from the File itself: the page tells `lib/localFiles.ts` which File an address belongs to
(weakly held). An address nobody told us about is read in ranges; a browser that ignores ranges is stopped before a large file arrives. Of an MP4 / MOV
only the box headers, the sound track's index and the sound's own bytes are read. Each 20 s piece is turned into clicks and let go
(`OnsetFinder`), so sections up to 3 hours work. Cancelling takes effect at once, also while the browser decodes. No network request is made.
When there is no sound, `noSound` in the analysis result says why in plain words (`WHY`: no sound track, unknown format, fragmented file, broken
index, too big to read whole, decoder, file gone, outside the section, ...). Nothing on screen shows it yet.

**Measured** in Chromium on a computer (all its processes together, memory above the idle page):

| file, section | before | now, from the File | now, by ranges |
|---|---|---|---|
| 15 MB, 46 s | +47 MB, 0.4 s | +30 MB, 0.4 s | +40 MB, 0.5 s |
| 100 MB, 5 min | +278 MB, 5.0 s | +201 MB, 5.9 s | +184 MB, 9.9 s |
| 1.8 GB, first 29 min | +2005 MB, 48 s | +184 MB, 30 s | not measured |
| 1.8 GB, all 90 min | +1745 MB, then **no sound** | +394 MB, 103 s | +1496 MB, 210 s |

Of the 1.8 GB file 119 MB were read, never more than 2 MB at once; the page never stood still longer than 80 ms. The long files are our own clips
repeated by ffmpeg, which cuts the sound into 47 slices a second, so a real phone file needs far fewer reads. By ranges Chromium itself holds on to
memory with that many requests: hand over the File (`listen(..., { file })`) for long matches.
The clicks, their hit scores and their times are **identical to the last digit** (hash of all numbers): six clips and both long files where the old code
gave a result, and pieces of 100 / 7,777 / 320,000 samples on eight sound tracks.
**Not tested on an iPhone or in Safari**, where the failure was seen: WebKit cannot run here.

**Still whole:** WebM (up to 60 MB) and MP4 files with an unknown sound format or in fragments.
