# Benchmark for "both players" (`/analysis?try=players`)

Made-up scenes from our own clips: the real far player of one clip and a real second player of another, cut out and laid over the empty court. Every picture's truth is known.
Kinds: `cross`, `side` (side by side), `hide` (one in front of the other), `net` (to the net), `back` (back to the baseline), `gone05`, `gone2` (gone for 0.5 and 2 s, the other one stays).

A data folder outside the repository (the clips show real people: never commit or publish it, nor the scenes):
- `clips/<clip>.mp4`
- `meta.json`: per clip `w h end`, `cal` (calibrateCourt), `poses` (near skeletons), `far` and `near` hit times, `sides` (stroke sides read by eye where the stored one is unknown)
- `truth/<clip>.json`: the far skeletons at full size (`parts[].poses`, `strokes`)
- `ball.json`: per clip the app's own ball track (optional)

```
python3 scripts/players-bench/scenes.py  <data> 1280 name:host:other:kind:start:length:other_start ...
node    scripts/players-bench/run.mjs    <data> <out name> full name ...        # NOBALL=1 without the ball, APP=<folder> another version
python3 scripts/players-bench/report.py  <data> <out name>
python3 scripts/players-bench/racket_cuts.py <data> near|far   &&   node scripts/players-bench/racket.mjs <data> near|far
```
Needs ffmpeg, numpy, Pillow and Playwright's Chromium. A scene used to change a rule is no test any more: make new ones.
