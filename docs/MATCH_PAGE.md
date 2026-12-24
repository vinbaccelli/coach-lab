# Match page: points, score and statistics of a match video (2026-12-24)

Switch: **OFF**. To try it on one device: `/match?try=match` (`lib/tryFeature.ts`). Nothing else in the app changes; no database, no upload.

## What it does
1. Open a video. Its sound is searched for racket hits (`lib/analytics/sound`), the hits become **proposed** points (orange).
2. One tap says who won. Only those points count. The score, server, side of service and ends are replayed from the first point after every change.
3. The statistics come from the confirmed points only. A number that is not known shows a dash and the reason.
4. Everything is saved in the browser after every tap, under the fingerprint of the file. After a reload the same video is opened again.

| file | what |
|---|---|
| `lib/match/score.ts` | scoring: advantage or not, tie-break, match tie-break, sets, service order, ends |
| `lib/match/findPoints.ts` | hits into points; what is not taken is kept with its reason (grey on the strip, one tap takes it) |
| `lib/match/whoHit.ts` | which hits are the near player's (louder), the other's, or a bounce taken for a hit |
| `lib/match/hint.ts` | who hit last; a proposal for the winner only when the last ball was seen clearly out; never counted |
| `lib/match/undo.ts` | undo steps small enough to be kept in the browser, so undo works after a reload |
| `lib/match/readStrokes.ts` | the quick reading: three pictures at each heard hit |
| `lib/match/matchDoc.ts` | the user's decisions: start, end, join, split, remove, take back, add; undo = the document before |
| `lib/match/matchStats.ts` | the statistics |
| `lib/match/listen.ts`, `pictures.ts`, `matchStore.ts` | reading the sound, reading one point's pictures, saving |
| `components/match/*`, `app/match/page.tsx` | the page |

## Measured
**No full match video exists yet, so nothing here is measured on a real match.**

Made-up matches, 20 of 100 points each, not used while the rules were written (`tests/helpers/simMatch.ts`; hits only, no sound). The pauses, faults
and noise in them are our assumptions.

| case | found | false per 100 | start within 1 s | end within 1 s |
|---|---|---|---|---|
| normal | 93% | 1 | 91% | 91% |
| quick players (13 s between points) | 93% | 8 | 85% | 89% |
| 5 minutes of warm-up first | 94% | 1 | 91% | 89% |
| other player often not heard (35%) | 90% | 1 | 85% | 80% |
| many other sounds (2 a minute) | 90% | 6 | 82% | 78% |
| neighbouring court 14 dB softer | 83% | 2 | 79% | 64% |
| neighbouring court 8 dB softer | 78% | **23** | 60% | 49% |
| neighbouring court as loud | 84% | **55** | 54% | 46% |

A 6 minute test video joined from real serves and real rally pieces, with made-up pauses, faults and one long break: 12 of 12 points, none false,
starts and ends within 0.4 s, all 12 shot counts right. Two rules were added while looking at it, so it is **not a blind test**. The same video 14
times in a row (90 minutes, MP4, 516 MB) in Chromium on a computer: 168 of 168 points, 26 s, 120 kB saved.

### Reading the pictures of one point (the 9 s rally of the test video, computer without a graphics card)
| | before | now |
|---|---|---|
| time | 162 s | **5 s** (all 12 points of the video: 42 s) |
| where it went | skeleton 92 s (258 pictures), slow playback 47 s, ball and loading 23 s | skeleton only, three pictures at each heard hit |
| forehand / backhand, three real clips filmed from behind | 14 of 22 (the old rule on the new, few pictures; two clips) | 39 of 39 |

Where the balls landed still needs the slow reading: its own button, one point at a time, asked first. Nothing starts by itself; Stop answered in 1.5 s and
what was read before stays. The rule for the side was chosen on these same three clips, so it is not a blind test. Racket hand: the user says it (right if not).

**Correction:** in the test video this reading called one backhand a forehand (59.8 s), and an earlier note here said its strokes were right. The skeleton was
squashed in one picture and missing in two. Now a stroke needs two good pictures of a body of the usual size, else a dash.

### Forehand and backhand on strokes the rule was not chosen on
| clip | filmed | first try: right / wrong / dash | after the fix |
|---|---|---|---|
| IMG_3904 | from behind | 8 / 0 / 0 | 8 / 0 / 0 |
| CLAY_side (IMG_1460 is the same recording) | side | 10 / 0 / 0, by luck | 0 / 0 / 10 |
| IMG_6490 | side | 2 / **7** / 0 | 0 / 0 / 9 |
| CLAY_back, 7 serves, not marked as serves | behind | 0 / **4** / 0, 3 not seen | 3 read as overhead, 4 not seen |

The fix: the side is told only when the player is seen from behind (width of the hips), and a hand far above the shoulders is a serve or smash. Only IMG_3904
is a blind success: the fix was made because of the other three. **Every one of the unseen ground strokes is a forehand**, so backhands (17) are measured only on the
clips the rule was chosen on. No clip from the front exists: then a dash too.

### The first visit, walked through on a phone screen: what was unclear, and now
| unclear | now |
|---|---|
| what orange and grey bars mean | one line above the score until the first decision |
| after a tap the page jumps on: did it count? how to correct? | "Point 1: Ann. To correct it, tap it in the list, or Undo." |
| what "Start here" needs | "Fix this point. Stop the video at the right moment, then tap." |
| after a correction, no way back to the open points | "Go on: next open point" |
| all decided: what next? | "See the statistics" |
| "Read this point": which one? | "Read point 3", "Read all 12" |
| who is near the camera, asked on another page | asked right there |
| "Other match", "Score", coming back | "Close this match", "See score", "Your work on this match is back." |
| listening could not be stopped | Stop |

### A 90 minute file (516 MB MP4, Chromium on a computer)
Read in 28-35 s. The page's process: 268 MB before, 559 MB at most, 437 MB after deciding 60 points. While it listens the page answers within 30 ms; Stop 65 ms.
A video without sound: said at once, points can be marked by hand.

### Who won: can it be guessed? No.
All nine clips were looked at for rally ends that can be judged. **One** (IMG_6768 at 11.8 s, a ball into the net). The others are cut before the end
or the ball leaves the picture; the seven serves are cut within two seconds, and in at least three of them the server is seen playing on.

| | right | wrong | don't know |
|---|---|---|---|
| the first version (most points end with a miss) | 1 | 0 | 0 |
| now | 0 | 0 | 1 |

One case proves nothing, so the page no longer guesses and shows no percentage. It says who hit last (right for both players on every hit of the three
clips after this version's correction, found while checking). Only a last ball seen landing clearly out (0.6 m wide, 1.5 m long) gives "perhaps"; that was
never seen on a clip, so it is **untested on real pictures**.

### Lost work, tried in Chromium at phone size
Reload while listening (names stay, it listens again) · reload in the middle of the points (score the same) · undo three times after a reload · the same video in
two tabs (each follows the other) · two videos with the same name (two matches) · storage full (said at once, "Save a copy" works, the copy opens on
another device and finds its video) · storage refused (said at once) · a correction inside a finished set (unit test).
Not covered: Safari may clear a site's storage after a week without a visit; "Save a copy as a file" is for that.

Real clips, which must give no points: the three practice rallies 0 false. The reel of 7 serves: 1 false proposal (marked unsure, 50%).

## Not reliable
- **Who won cannot be heard or guessed**, see above.
- A neighbouring court about as loud as this one. The page says when it hears another court.
- Warm-up played like points (long pauses): use "Match starts here".
- A fault and a quick next point look alike; so do a let and a fault.
- "Serves with nothing back" and "Double faults" follow from one hit heard and the user's winner.
- Forehand, backhand and places: only the player near the camera, with the camera still.
- Sound of other files than MP4 / MOV: 60 MB and 30 minutes at most.
- Not checked on a real phone.
- A match filmed in several files: each file is its own match here (set the score it starts with under Match).
- Doubles: names can be teams, but who of the two hit is not known.

## Found on the way (not changed: outside this page)
`readSound` (`lib/analytics/sound/readSound.ts`) fetches the `blob:` address, which copies the whole video each time it is called. **Symptom:** called
once per 10 minutes on a 516 MB video, everything after minute 40 came back as "no sound", without a message. **Cause:** the copies fill the browser's
storage for files. **Effect today:** AI Analytics calls it once per analysis, so one copy; a very large video on a phone may be refused and then gives
the result without sound. **Proposed fix:** hand it the File, as this page does (`lib/match/listen.ts`). Severity: low while `?try=sound` is off.

## A failing test, waiting for a decision (V1_FREEZE rule 8)
`tests/matchScore.test.ts`, "correcting the first point replays everything after it": expected games [1, 0], actual [2, 0]. The points `ABBBAAAA AAAA`
are two whole games (15-40, deuce, game; then a game to love), so the code is right and the new test's expected value is wrong. It was **not** edited.
Proposed: delete it; "correcting one earlier point: 2-0 becomes 2-1" just below checks the same thing with the right numbers.

`lib/match/guess.ts` `guessWinner` (the rules of thumb) is no longer used by the page. It and its test ("guesses: always with a reason, never certain,
none without a server" in `tests/matchDoc.test.ts`) can go once the architect says so (rule 8).
