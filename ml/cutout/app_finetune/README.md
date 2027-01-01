# Going on from the app's own cut-out network (1 January 2027)

The app's weights are read back from `lib/stroMotionDraft/cutNetWeights.ts` (batch norm is already folded in). No new network, no outside weights.

- `see.py CLIP N`: today's cut-out next to the plain difference with the empty court.
- `mk.py CLIP COUNT FIX`: training outlines. They are our own network's outlines; on a still camera (FIX 1) the shoes and bright windows are corrected from the empty court. Yellow = do not care.
- `tr.py NAME STEPS THREADS`: the training, goes on by itself after a stop.

Needs the player tracks of `ml/skeleton/track.mts`. Paths are those of the work folder. Footage and outlines are never committed.

**First training (c1, 900 steps): not offered.** Bodies, legs and shoes more complete, but some rackets got thinner or vanished and now and then a person in the background was kept:
the outlines it learned from missed those rackets, and background people were "do not care".
**Second (c2, 1600 steps): better, offered to the owner, not in the app.** `mk2.py` uses our racket model to point out the racket (missed racket: its long axis is the player, around it "do not care"; found racket counts three times),
marks background people as not the player and closes holes in the trunk; `tr2.py` trains on 13 clips; `ev.py` puts today's cut-out above the new one.
Looked at by eye, 8 of 24 pictures per clip (the 5 that changed most and 3 others). Unseen exam clips: side view: shirts, heads and legs that had holes are whole, rackets fuller; clay match: a
missing back and arm are there; 3904: as good, less shadow, one racket-shaped piece of court too many; feeding clip: bad before and after (the far coach behind the net, blurred). Seen faults:
a piece of a background person in 2 pictures, a bright window taken for a racket in 2. `ex.py` writes the app's weight file.
