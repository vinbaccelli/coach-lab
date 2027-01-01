# AI on an iPhone without running out of memory

Safari gives one page a limited amount of memory (Apple does not publish it) and closes the page above it. This is how AI Analytics
stays below it with the full models: same models, same input size, same number of pictures.

## The pipeline
1. **Before anything**: the video, the drawings, the section and the choices are kept on the device (`keepVideo`).
2. **Player check**: the answer is saved.
3. **Skeleton**, in its own worker. Every raw answer of the model is written to a journal every few seconds. At the end the finished skeleton is saved,
   THEN the worker gives back its graphics memory and ends, and the next step waits for that.
   - If the phone shows a frozen picture (KNOWN_ISSUES 116), the skeleton is read while the video plays, as a step of its own.
4. **Court**: saved when found.
5. **Ball**, in its own worker. Readings are saved every 4 s; at the end the worker ends the same way.
6. **Result** saved whole (the last five videos). The pieces are deleted.
7. **Generate** draws the video from saved results only: skeleton, player circle, ball trail, contacts, stats, data column, drawings. No model is loaded.

After a crash the page offers **Carry on** or **Discard**. Carry on opens the kept video, puts drawings and section back and goes on with the first step that is
not finished. The skeleton pass replays its journal, so it gives exactly what an unbroken pass gives. The ball is read again from 1.2 s before the cut.
Saved work belongs to one file, section, speed and tapped player (`jobKey`); anything else starts fresh.

**A finished analysis** is offered too, however the page ended (KNOWN_ISSUES 155). Drawings, ball fixes and court marks made after it are written next
to the kept video at the end of each tap and when the page is hidden, and again before Generate. Picking the same original video again opens the kept
smaller copy, so "Bring back your last analysis" still recognises it. Not covered: the Metrics tool's own Generate (nothing of it is kept).

Code: `lib/modelWorkers/`, `lib/analytics/checkpoints.ts`, `lib/analytics/playbackSkeleton.ts`, `components/aiAnalytics/CarryOn.tsx`.

## Fallback
Workers are on for phones only. `/analysis?workers=off` gives the old way (models in the page), `?workers=on` the new one anywhere; the tab remembers it.
Without graphics in workers (iPhones before iOS 17), or when a worker cannot start, the page runs the model as before.

## Measured (30 Dec 2026, Chromium on Linux with graphics in software, whole browser, MB; NOT an iPhone)
| | in the page (before) | own worker (now) |
|---|---|---|
| Skeleton step, peak (0.5x, 4 s clip) | 1777 | 1117 |
| Ball step, peak | 1796 | 1584 |
| 6 s after the analysis | 1616 | 776 |
| Graphics memory after the analysis | 830 | 74 |

- Graphics memory after ending a worker that does not clean up itself: 810 MB still there after 7.5 s. When it hands it back first: about 90 MB within 1.5 s.
- The ball model alone: 1222 to about 790 MB of graphics memory, because in-between pictures are now freed at once. Same output to the last bit, same speed.
- Much of what the page still holds after a step is Chrome's reusable buffers: 508 to 229 MB when the system asks for memory (180 before any AI).
- Repeated runs, plain Chrome without test tools: 208 with the video loaded, then 181, 188 after runs 1 to 2 (asked for memory after each): nothing adds up.
  (Under Playwright it seems to grow by 43 MB per run: its network recorder keeps a copy of every engine file.)

## Checked in a real browser
- Workers on and off give the same skeleton: largest joint difference 0.0000 px at every moment both read.
- Page killed in the middle of the skeleton, in the middle of the ball, and after the ball: Carry on finishes each, does not ask for the player again, leaves nothing behind.
- Drawing back after the crash; final video after the crash has skeleton, circle, ball trail, contacts, stats and drawing (ball readings put in by hand here:
  graphics in software read too few pictures a second to follow a real ball).
- Frozen-picture route: skeleton and ball no longer loaded together.
- **Not checked: a real iPhone.** WebKit on Linux has no graphics in workers, so the worker route ran in Chromium only.

## What was compared
| Option | Result |
|---|---|
| Close the model in the page | graphics and WebAssembly memory stay |
| Hidden iframe per model | works in Chromium; in WebKit the memory often did not come back |
| **Worker per model, OffscreenCanvas, ended after its step** | memory comes back, no pile-up: chosen |
| Limit tfjs' texture store | real use went up |
| Half precision, other tfjs settings | small savings, answers change: not used |
| WebGPU | the pose engine we use offers only WebGL or the processor in the browser; for the ball model it would need a second engine and new accuracy checks |

## Every tool
| Tool | Now on phones |
|---|---|
| AI Analytics skeleton, AI Track in the toolbar | own worker, ended after the pass |
| Ball | own worker, ended after the pass |
| Motion Layer racket finder | own worker since earlier (RACKET_WORKERS.md) |
| Racket head / swing path (`?try=racket`) | the skeleton is released first; its own nets still run in the page |
| Both players (`?try=players`) | still in the page |
| Motion Layer cut-out models | still in the page |
| Live skeleton (AI Track off) | still in the page |

A toolbar AI Track result is kept while the page is open, and is not saved over a crash by itself; AI Analytics saves its own.
