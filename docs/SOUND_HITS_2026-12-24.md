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

# Part 4: our hits against the court next door (2026-12-24)

**Idea, measured on real unmixed clips.** The hits of one player on one court sound alike. The strongest sign is the echo: 28-60 ms after a hit
nearby the sound is 19-28 dB down, after a hit across the net only 11-18. `lib/analytics/sound/ours.ts` holds a small model of how much one source
varies and how much sources differ (trained from zero by `ml/sound/source.py` on clean clips only, never on mixes). With the clip left out it recognises 75-100% of
the same player's hits from five others and takes 3-24% of other courts' hits for them.

- **With a skeleton** (`joinHits.ts`), only where a second court is PROVED (part 7): the hits the followed player's arm confirms are the pattern; clicks unlike it lose, and a far hit counts more
  half way between two near ones (measured: at 0.50 of the gap, spread 0.045). Each contact has `ours`, 0-1.
- **Without a skeleton** (`oursByEar(hearHits(clicks))`): every click gets `ours` 0-1 and near / far. Near = the loud source with little echo, far = the one that takes turns with it.

**What is a test and what is not.** No clip of ours has a loud second court (one single foreign hit in all of them), so a second court was MIXED IN: each
other recording laid under the clip, turned round to three positions. The hit model and the source model never saw either recording. The settings were chosen by
hand on the first three rows, so those are **not blind**; the rows marked * were mixed after everything was frozen (same clips, new mixes).
**A real recording with a second court has still to be tried.** Loudness = their near hits against ours. "False" = wrong hits per 100 true ones.

With the skeleton (six clips; found / true, near and far):

| second court | before: near, far, false | now: near, far, false |
|---|---|---|
| none | 69/69, 46/48, 2.6 | the same: nothing is judged by its source |
| 8 dB softer | 1174/1242, 786/864, 7.4 | 1175/1242, 811/864, 5.0 |
| as loud | 1059/1242, 584/864, 22.2 | 1076/1242, 720/864, 12.5 |
| 8 dB softer * | 1203/1242, 770/864, 7.3 | 1200/1242, 802/864, 5.2 |
| 4 dB softer * | 1118/1242, 691/864, 13.7 | 1127/1242, 778/864, 7.5 |
| as loud, echoing hall * | 1070/1242, 550/864, 23.5 | 1122/1242, 682/864, 12.4 |
| 8 dB softer, same tone as ours * | 1161/1242, 777/864, 7.7 | 1157/1242, 809/864, 5.2 |
| 4 dB louder * | 987/1242, 421/864, 29.7 | 1031/1242, 565/864, 18.6 |
| our own recording as the neighbour, as loud * | 240/276, 117/192, 23.9 | **233/276**, 147/192, 15.6 |

By ear alone (four clips from behind; clicks the hit model calls a hit; false includes bounces and other sounds):

| second court | our hits heard | of these kept | false before -> now | wrong court chosen |
|---|---|---|---|---|
| none | 95% | 100% | 19 -> 3 | 0 of 4 |
| 8 dB softer | 91% | 97% | 55 -> 8 | 0 of 72 |
| 8 dB softer * | 91% | 96% | 54 -> 8 | 0 of 72 |
| 4 dB softer * | 88% | **85%** | 69 -> 19 | 5 of 72 |
| as loud | 81% | **73%** | 76 -> 33 | 23 of 72 |
| 4 dB louder * | 65% | **53%** | 78 -> 52 | 52 of 72 |

So the goal (95% of ours kept, far fewer false) is met up to a neighbour 8 dB softer. **As loud as ours it is not met**: by ear nothing says which
court is ours, and 5-20% of our hits drown. With a skeleton it holds much longer. Matching the numbers of the match page's own simulation was not possible here.
`ours` was checked against the truth with the clip left out: said 0.98, true 0.98; said 0.91, true 0.89; below 0.8 it is too modest (said 0.75, true 0.91).

**Speed.** 90 minutes: `oursByEar` 0.6 s; `joinHits` 21 s at a stretch on a computer (before: not finished after 5 minutes), so long matches with a skeleton should
still be joined in parts.

# Part 5: serves again (2026-12-24)

**There is still only ONE clip with serves (CLAY_back, 7).** Leaving whole videos out is therefore impossible, and no other video at hand has a serve. The serve rules were
not changed, because tuning them further on the same seven proves nothing. What was done instead:

- The source pattern of part 4 with this clip left out of its model: **no gain.** As filmed 5 of 7 serve moments within 12 ms, none wrong, as before (returns 0 of 3, as before);
  with the server tapped in each scene 6 of 7 within 15 ms, none wrong (before 6 of 7 with 1 wrong). Measured with part 6 in place. With the shipped model, which has heard these serves, it is 6 and 7 of 7: that is not a test and must not be quoted.
- How fragile are the rules? Each of the eight thresholds x0.6, x0.75, x1.25, x1.5: in 27 of the 32 the same 3 of 7 serves are recognised as filmed and
  after a tap, and none on six clips without serves. The exceptions: hand height x0.6 gives 3 false serves on the other clips, x1.5 finds 1-2; share x1.5 finds none; racket
  hand height x1.5 finds 2 as filmed; the time for the racket hand x0.6 finds 2 after a tap. So the rules do not hang on a hair; what limits them is the skeleton, which loses the small server.
- **Needed:** 3 or more videos with 10 serves each, from different courts, before serves are switched on.

# Part 6: the ball bounced before a serve is not a hit (2026-12-24)

**Found on an unseen court:** the server's bounces before the serve were given in turn to the far and the near player, and "longest rally" said 18 instead of about 10.

**Rules, always on** (`joinHits.ts`):
1. A rally starts at a serve. From up to 4 s before the ball hand goes up until the serve, sounds in a series or in the last 2 s are not hits, except the other player's
   answer to the last stroke and moments when the arm swings. In the 1.5 s before the serve's contact nothing is a hit, not even a stroke the pictures found; nor is, in the
   2 s before the toss, a stroke found while the arm hardly moved (the hand bounces the ball: seen at 30.9 s of that film).
2. One player cannot hit twice within 0.7 s: of two strokes found that close, one stays. (Until now a stroke found by the pictures was never dropped.)

**By ear alone** (`bouncedBefore`): after a pause of 2.1 s the same sound two or more times, no more than 1.5 s apart, then a different one. Never inside a running exchange.

**Tested on composed matches:** 72 made from our four clips (rally, pause, 2-5 bounces, serve, rally). In this version every bounce is another recording's sound that the
hit model calls a hit, which our own ground sounds never do:

| 129 bounces each | counted as hits before -> now | true hits before -> now |
|---|---|---|
| the followed player serves (serve seen in the skeleton) | 83 -> 5 | 828/846 -> 828/846 |
| the far player serves (nothing seen) | 87 -> **105: not solved** | 864/882 -> 864/882 |
| by ear alone, both (258) | 134 -> 43 | 1631/1728 -> 1628/1728 |

# Part 7: judged by sound only where a second court is proved (2026-12-24)

**Blind test on the unseen court** (30 pictures a second, 640x360; done by another session, first rally checked by eye): rules 1 and 2 of part 6 alone gave exactly the 10 true
hits. The source, rhythm and repeat rules of part 4 made it WORSE (23 hits instead of 32 in 53 s): in that film both players' hits sometimes sound alike and one player's
do not always. They fitted our own recordings. **The class of mistake:** the clip was left out of the model, but not out of the choice of the rules.

**Now** those rules only run with proof of a second court (`secondCourt`; the result says how much proof there was, `second`). In one exchange the only other sound of the ball is
its landing, at most 0.65 s before the next hit. An exchange is foreign with a hit-like sound (over 0.7) at another moment, with two more of them, or with an answer
quicker than 0.9 s (ours: 1.0 s and more). Proof = at least 3 foreign exchanges and 12% of all. Without it the result is identical to the rules being off (219 of 219 cases compared).

| | proof found |
|---|---|
| our six clean clips | 0 of 6 |
| composed matches, one court | 2 of 144 |
| second court 16 / 8 dB softer / as loud | 5 of 108 / 37 of 100 / 69 of 94 |

So part of the gain next to a softer court is given up (its table in part 4 shows this version). The limits 0.7, 0.65, 0.9, 3 and 12% were chosen on these same clips, so
they are not blind either; how `second` looks on the unseen court has still to be read there.

## The unseen court again, with the serve rules (25 December, night)

Same film (green court, 640x360, 30 a second), first 70 s; the first rally checked by eye.

| Version | First rally (10 real hits) | Ball bounces before the two serves (5) counted |
|---|---|---|
| Second (24 December) | 10 found, at the right moment | 5 |
| With the rules against a court next door always on | 6 right, 3 moved to another sound, 1 missing | 0 |
| **Now: those rules only with proof of a second court** | **10 right** | **0** |

The proof first asked for (12% of the exchanges with a foreign sound) was met by this film (5 of 29) although only one court is seen; it is now 25% and at least 4. That limit was chosen with this film, so it is no longer a blind test for the sound. No missing landing is added here (the far ball is seen in too few pictures).
A rally that starts with a serve now starts at the serve. When the far player serves, bounces that sound like hits are still counted.

# Part 8: does the sound belong to the video, in short sections with a weak skeleton (2026-12-25)

**Found on the unseen court:** a 23 s section with a serve and about 17 hits was refused ("not this video"): the skeleton had finished only 3 strokes, and the check needs
finished strokes.

**Now** (`joinHits.ts`), when the old check says no:
1. `serveOpens`: 1.9 s of quiet, a hit 0.08 s before to 0.2 s after the skeleton's serve moment, then 4 hits in turn.
2. `pictureFits`: a fast arm at the hits heard, the arm's top speeds, strokes, serves, and landings seen when the ground is heard are added up at the delays that can be right,
   and compared with the same sum at up to 540 delays that cannot be. It must be 3 spreads above their mean.

**A hole closed on the way:** serves are first put on the nearest click and then counted as agreeing with the sound, so they agreed with any sound. A far hit is no longer made up
just before a serve either.

**Measured both ways.** Every own clip whole and in 10, 15 and 25 s pieces; foreign = the pictures of one clip with the sound of every other. "Weak skeleton" = 13 pictures a second and
every fourth stroke. Accepted, before -> now:

| | own sound | foreign sound |
|---|---|---|
| whole clips | 7 -> 7 of 7 | 4 -> 3 of 42 |
| whole, weak skeleton | 6 -> 7 of 7 | 4 -> 2 of 42 |
| 25 s | 7 -> 7 of 8 | 2 -> 2 of 52 |
| 25 s, weak | 6 -> 7 of 8 | 1 -> 1 of 52 |
| 15 s | 17 -> 17 of 20 | 17 -> 16 of 332 |
| 15 s, weak | 3 -> **11** of 20 | 6 -> 6 of 332 |
| 10 s | 28 -> 28 of 36 | 61 -> 60 of 1092 |
| 10 s, weak | 0 -> **5** of 36 | 1 -> 5 of 1092 |
| 25 s with a serve, weak (composed matches) | 36 -> 24 of 36 | 93 -> 20 of 1065 |

In the last row the old 36 came from the hole: it took almost any sound. The click times and strokes reported from the film are accepted now (as numbers; the film itself was not here).
**Side effect:** next to a second court as loud as ours, 14 of 108 mixes were refused, now none; near hits found 87% -> 93%, but false hits per 100 are 16.9.
With the stricter proof of a second court (4 and 25%) this version measures, false hits per 100: none 2.6, 16 dB softer 3.1, 8 dB softer 5.9, as loud 16.9. The tables of parts 4
and 7 were made with 3 and 12%.
**Not blind:** the limits were chosen on these same pieces. **Still open:** 10 s sections with a weak skeleton are mostly refused (31 of 36), and about 5% of foreign tennis sound is
accepted in short sections, as before.

