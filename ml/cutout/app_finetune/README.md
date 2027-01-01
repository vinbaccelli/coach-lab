# Going on from the app's own cut-out network (1 January 2027)

The app's weights are read back from `lib/stroMotionDraft/cutNetWeights.ts` (batch norm is already folded in). No new network, no outside weights.

- `see.py CLIP N`: today's cut-out next to the plain difference with the empty court.
- `mk.py CLIP COUNT FIX`: training outlines. They are our own network's outlines; on a still camera (FIX 1) the shoes and bright windows are corrected from the empty court. Yellow = do not care.
- `tr.py NAME STEPS THREADS`: the training, goes on by itself after a stop.

Needs the player tracks of `ml/skeleton/track.mts`. Paths are those of the work folder. Footage and outlines are never committed.
