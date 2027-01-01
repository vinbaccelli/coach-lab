# Auto swing path

The coach picks the stroke, presses one button, and gets the swing path as a **normal swing path**. OFF for users
(`ENABLE_AUTO_SWING_PATH` in `lib/featureFlags.ts`). Our own racket model is plugged in and can be tried on one device with
`/analysis?try=racket` (`lib/tryFeature.ts`); without that address nothing of it is loaded.

## What the coach does

1. Draw → **Auto swing path** (under Swing path). A small card opens and the timeline's green handles show.
2. Choose the stroke: move the green handles, or, when AI Analytics has run on this video, tap one of its strokes in the card (the
   handles move to it and can still be corrected). A section the coach already chose is never replaced.
3. **Draw path**: progress, with Cancel. The path appears in the current style. If the racket was not seen well enough, the card says
   so and nothing is drawn.

## How it works

| Step | Where |
|---|---|
| Button state, progress, cancel, messages | `hooks/useAutoSwingPath.ts`, `components/AutoSwingPathCard.tsx` |
| Section check, proposed start/end around an AI Analytics stroke | `lib/swingPath/range.ts` |
| Racket head positions (the plug) | `lib/swingPath/source.ts` |
| Positions → few points with times | `lib/swingPath/buildPath.ts` |
| Added to the drawings | `components/Canvas.tsx` `addSwingPath` |

`addSwingPath` stores the same object `finishManualSwingPath` stores (`tool: 'manualSwing'`, points, colour, width, `times`), with one
undo step. Nothing marks it as automatic, so colour, width, undo, select/delete, save, resize, the generated video and "shown only
between its first and last time" (`swingPathVisibleAt`) are the manual path's own code. That includes its limit: the outline Eraser does
not cut swing paths, manual or automatic (`OUTLINE_ERASER_STROKES`).

`buildSwingPath` drops false points, fills holes up to 0.15 s (or 10 % of the section in slow motion), smooths only where the detector's own
shake explains the difference (so the top of the backswing and contact are not cut), and thins to at most 60 points, measured against
the curve the canvas really draws. It **fails** instead of guessing when the head was seen in fewer than 6 pictures, when the longest
unbroken piece covers less than half of the section, when the head was seen in less than 60 % of that piece's pictures, or when it hardly moves.
When one end of the section was not seen, the path covers the rest and the message says which end is missing.
These limits were set on made-up tracks: check them on the real detector's output.

## Our own racket model (`?try=racket`)

`ml/racket` (own design, trained from zero on the owner's clips) in the browser: handle end, throat, head centre and tip per picture,
each with a certainty. The path follows the **tip**.

| Step | Where |
|---|---|
| Read the section picture by picture on its own hidden video, each picture once with its own time | `lib/racket/reader.ts` |
| Where the player is and how tall: AI Track's skeleton (read only) where it covers the section, else the app's skeleton model 15 times a second | `lib/racket/player.ts`, `findPlayer` in `lib/racket/source.ts` |
| The two networks (wide, then zoom around up to three places), on the graphics chip or, when that is slower, the processor | `lib/racket/net.ts`, `source.ts` `Nets` |
| One racket over time | `lib/racket/join.ts` (= `ml/racket/join.py`) |
| Path with holes | `buildSwingPieces` in `lib/swingPath/buildPath.ts`, `breaks` on the stroke in `components/Canvas.tsx` |
| Racket line and head speed on the picture | `lib/racket/show.ts`, Canvas `setRacketOverlay` |

- **Never an invented path.** A picture below certainty 0.45 (`RACKET_MIN`) or a point that jumps off the path ends the line; the next
  certain picture starts a new piece. Nothing is drawn between pieces. Fewer than half of the pictures certain: no path, and the card says so.
- **Speed** is a share of the fastest moment found in this clip (in the sections looked at so far). With the court marked, also "at least
  N km/h": movement across the picture at the player's distance, rounded down to 5; movement towards or away from the camera is not seen.
  Without a marked court the racket itself is the ruler (1 Jan 2027, `racketRuler`): 68.5 cm over the length that nine tenths of a stroke's pictures stay
  below, shown as "about N km/h". Hand marks: that length is 0.32 to 0.41 of the player's height in 63 of 66 strokes; the tip then moves at most 54 to 91 km/h on 23 practice strokes.
- **Weights**: `public/models/racket/racket-v2.bin` (641 KB; round 2, 1 January 2027, results in `ml/racket/README.md`), made by `python ml/racket/export_web.py` from `ml/racket/weights` (numpy only).
  A new model needs a new file name. `export_web.py fixture` also writes the made-up picture and numbers of `tests/racket.test.ts`.
- A video of about 30 pictures a second has no pictures 1/60 s apart: the model then compares pictures 1 and 2 away instead of 1 and 3.
- The racket line and the speed go into the generated video with the drawings (Canvas `drawExportOverlay`, `opts.drawings`; checked with
  the Metrics export; AI Analytics' Generate calls the same function), when they are ticked in the card.
- **Slow device.** Before the first run the networks are timed on this device. Above 0.5 s per picture (`SLOW_PICTURE_MS`) the card says about
  how long the section takes and offers every second picture: the networks skip the ones between, which get their racket from the joining over time.
- **Locked player.** AI Track's skeleton (so the locked player) is used where it covers the section. Without it the detector finds the
  player itself, and stops with a message when that player's size cannot be the locked one's (`fitsLock`). Two players of one size are not told apart.

## Trying it without the detector

```
npx tsx scripts/swing-path/make-clip.ts /tmp/swing.webm     # needs ffmpeg with VP9
NEXT_PUBLIC_AUTO_SWING_PATH=demo npm run dev
```

Upload the clip on /analysis (without `?try=racket`). The made-up racket head (`lib/swingPath/fakeSource.ts`) moves like the one in the clip, with shake, false
finds and a hole at contact. The strokes are at about 1.0–2.4 s and 3.8–5.2 s. A production build ignores the variable.
