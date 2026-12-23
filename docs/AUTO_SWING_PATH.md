# Auto swing path

The coach picks the stroke, presses one button, and gets the swing path as a **normal swing path**. OFF for users
(`ENABLE_AUTO_SWING_PATH` in `lib/featureFlags.ts`) until our own racket-head detector is plugged in.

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

## Plugging the detector in

In `lib/swingPath/source.ts`, `loadRacketHeadSource(video)` returns `null` today. Return an object with
`track(range, signal, onProgress)`; the rules (units, clock, unseen pictures, abort) are in the comments there. Then set the flag to `true`.

- `t` must be the time of the picture itself (`requestVideoFrameCallback`'s `mediaTime` or the decoder's timestamp), not the time asked for.
- List pictures without the head with `score: 0` where possible: the share of pictures seen is then exact.
- Points below score 0.3 are ignored (`MIN_SCORE`): scale the score to that.

## Trying it without the detector

```
npx tsx scripts/swing-path/make-clip.ts /tmp/swing.webm     # needs ffmpeg with VP9
NEXT_PUBLIC_AUTO_SWING_PATH=demo npm run dev
```

Upload the clip on /analysis. The made-up racket head (`lib/swingPath/fakeSource.ts`) moves like the one in the clip, with shake, false
finds and a hole at contact. The strokes are at about 1.0–2.4 s and 3.8–5.2 s. A production build ignores the variable.
