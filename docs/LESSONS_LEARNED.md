# Lessons learned

Per CLAUDE.md §10. One entry per incident, newest last, in the format that
section specifies: **symptom → verified root cause → fix → the *class* of
mistake**. The class line is the point of the entry — it is what generalises to
the next incident that looks nothing like this one.

Record an entry when something cost real debugging time and the cause was not
obvious from the error. Do not record ordinary bugs fixed in the course of the
work they belong to.

> The companion **known-issues** log §10 also asks for is
> `docs/KNOWN_ISSUES.md`. Defects found while working on something else go there
> (symptom, root cause, fault assessment, proposed fix, severity) — not here.

---

## 001 — A deleted `/dev/*` harness breaks the next production build

*2026-09-05 · branch `snapshot-v1`*

### Symptom

`npx next build` failed during "Linting and checking validity of types":

```
Failed to compile.
Type error: Cannot find module '../../../../../app/dev/control-panel/page.js'
or its corresponding type declarations.
```

The named file did not exist, nothing in the committed source referenced it,
and the actual change in the working tree was unrelated (a component rewrite).
The error pointed at a path no code had ever imported, which is what made it
expensive: the instinct is to look for the import, and there isn't one.

### Verified root cause

To visually verify `components/ControlPanelHome.tsx` — which is only reachable
behind Supabase auth — a temporary route `app/dev/control-panel/page.tsx` was
created, using the dev-only `/dev/*` convention that `middleware.ts:35` already
allows outside production. The dev server ran with `NEXT_DIST_DIR=.next-3001`.

Loading that route made Next generate a route type at
`.next-3001/types/app/dev/control-panel/page.ts`, which **imports the route
module** to type-check it.

`tsconfig.json`'s `include` lists `.next-3001/types/**/*.ts` (along with twelve
other `.next-*/types` directories). So when the harness page was deleted, the
generated type it produced stayed behind, remained inside the compiler's
include set, and still imported a module that no longer existed.

The artifact outlived its source. Because the orphan sits in `include`, any
type-check over the project resolves it — the build's type step is simply where
it surfaced first.

### Fix

After removing a temporary `/dev/*` route, delete what the dev server generated
from it, before the next build:

```bash
rm -rf .next-3001/types/app/dev .next-3001/server/app/dev .next-3001/static/chunks/app/dev
```

Clearing the whole dist directory (`rm -rf .next-3001`) also works and is safer
if unsure which artifacts exist. Then re-run `npx tsc --noEmit -p tsconfig.json`
before the build, so an orphan is caught in seconds rather than minutes.

The same applies to every `.next-*` directory named in `tsconfig.json`'s
`include`, not just `.next-3001` — whichever `NEXT_DIST_DIR` the dev server was
using when the temporary route was loaded.

### Class of mistake

**Deleting a temporary file is not the same as undoing the change it caused.**
Scaffolding that a build tool has already *observed* leaves derived artifacts —
generated types, manifests, caches — and when those artifacts sit inside a
config's include set, they keep asserting the existence of something that is
gone. The resulting error names the deleted thing, never the tool that
generated the reference, so it reads as unrelated to the work in hand.

When removing anything temporary, ask what read it while it existed and what
that reader wrote down.

---

## 002 — A service worker's catch-all decides what goes stale, and it is easy to under-notice

**Symptom.** "Clicking Demo (Tutorial) loads the tennis court video." Reported
twice in one day as a wiring bug; both times the wiring was correct.

**Verified root cause.** `public/sw.js` ended with a blanket
stale-while-revalidate for every same-origin request that fell through the
earlier branches:

```js
return cached || networkFetch;   // hands back the OLD copy, refreshes for next time
```

A plain `fetch('/x.mp4')` has `request.destination === ''`, so it missed the
image/font branch and landed in that catch-all. Files served from `public/` have
**stable, unhashed URLs**, so re-encoding a video in place left every browser
that had already fetched it serving the old bytes indefinitely — there is no new
URL to break the tie.

**The distinction that matters.** Build output was never at risk. Next emits
content-hashed filenames, so a new build is a NEW URL and a cached entry cannot
shadow it. Verified by rebuilding: changing emitted code moved the analysis
chunk from `page-20a0462fb88eef0c.js` to `page-97c9b85e228d079a.js`, and
reverting restored the original hash. **Hashing is what makes caching safe; the
absence of hashing is what makes it dangerous.** The two must not share one
strategy.

**Fix.** Three routes instead of one catch-all: media never cached (unhashed,
large, and Range/206 responses cannot be stored at all); `/_next/static/`
cache-first (content-hashed, so staleness is impossible); everything else
network-first with the cache as an offline fallback only. `CACHE_NAME` bumped to
`angle-motion-v3` so `activate` evicts the entries the old rules wrote.

**Class of mistake.** *Applying one cache strategy across URLs with different
freshness guarantees.* The safety of a cache-first or SWR strategy comes entirely
from whether the URL changes when the content changes. `app/ServiceWorkerRegistration.tsx`
already carried a long comment about this exact hazard in DEV (where Next's chunk
names are stable) and tears the worker down there — the same reasoning was never
applied to unhashed production assets in `public/`.

**Second-order lesson.** Both times, the reported symptom pointed at
application code that turned out to be correct. When served bytes and source
agree but behaviour does not, suspect the layer between them — service worker,
CDN, or HTTP cache — before editing the source.


---

## 003 — A capability probe answered the wrong question, and hid an upstream EP bug for two rounds

*2026-09-16 · branch `claude/zealous-faraday-ijq9nz`*

### Symptom

Auto-racket detection found nothing, on every frame, on the coach's machine.
Object Select failed to prepare any frame. Both reported the identical error:

```
Error: failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE:
.../tensor_shape.cc:67 dimension <= num_dims was false. Invalid dimension of
4294967295 for SizeToDimension. Tensor has 1 dimensions.
```

The same code, the same models and the same footage worked perfectly in every
environment available for testing — 7/8 frames detected, rising to 8/8 with the
batch scale floor. Two earlier rounds looked for the cause in the application:
a released ImageBitmap, a collapsed body-scale unit, a degenerate capture. A
zero-pixel guard was added and did not help, because there was nothing wrong
with the input to guard against.

### Verified root cause

**ORT's WebGPU execution provider cannot run this model, and the machines used
for testing could never reach that code path.**

`4294967295` is `(size_t)(-1)` on wasm32: a negative axis arriving at an
unsigned dimension check. It is
[microsoft/onnxruntime#32438](https://github.com/microsoft/onnxruntime/issues/32438),
filed against `onnx-community/dfine_n_coco-ONNX` — which is exactly what
`public/models/dfine-n` is. The session is created successfully, the EP accepts
the whole graph, and the **first** `run()` throws. The issue records that the
wasm EP runs the same graph correctly at every input size, and that neither
`graphOptimizationLevel: 'disabled'` nor `freeDimensionOverrides` helps. Open
and unfixed at the time of writing.

Both `racketDetect.ts` and `samRacket.ts` chose their execution provider with
the same test:

```ts
if (adapter?.features?.has('shader-f16')) device = 'webgpu';
```

That asks whether the adapter can **compile** fp16 shaders. It cannot say
whether the EP will **execute** a given graph, and the two come apart precisely
here. An adapter with `shader-f16` passes, loads, and then fails every frame. An
adapter without it falls to wasm and everything works.

**Which is why this was invisible.** Every available test environment runs
SwiftShader, which does not expose `shader-f16`, so the probe failed, wasm was
chosen, and the pipeline passed end to end. The bug was unreachable in testing
and unavoidable in production on any machine with a real fp16-capable GPU.
Measured directly: forcing `device: 'webgpu'` on SwiftShader does not even
create a session (`Program Transpose requires f16 but the device does not
support it`), confirming the branch had never once been executed.

The input was never implicated, and this was checkable rather than assumable.
`RTDetrImageProcessor` resizes to a fixed 640×640 with `do_pad: false`, so
`pixel_values` is `[1,3,640,640] float32` for every frame regardless of source
size — logged directly off the real path. A constant, well-formed rank-4 input
cannot explain a failure that varies by machine, and "Tensor has 1 dimensions"
was never `pixel_values` but an internal tensor built mid-graph by the EP.

### Fix

Two different fixes, because the two models are in different situations.

**D-FINE is pinned to wasm.** The bug is a property of the model and the EP, not
of the device, so no capability check can express it and no probe should be
attempted. The pin carries the issue number and an escape hatch
(`window.__autoRacketWebGPU = true`) so the fix can be re-tested without a code
change once upstream lands one. Cost: ~580ms/frame against ~200–400ms, over the
1–15 frames of a batch, against a feature that previously returned zero
detections on affected machines.

**SAM verifies its EP by execution.** There is no evidence SAM-2 hits #32438, so
WebGPU is still worth having where it works (~4s per encode against ~9s). But
the first real run is now the test: if it throws while on WebGPU, the session is
released, the embedding cache is dropped with it — those tensors belong to the
runtime being abandoned — and the encode re-runs on a wasm session. Once per
tab. Verified by fault injection: the downgrade fires, the cache clears, the
rebuild lands on wasm, and Object Select arms normally.

### Class of mistake

***Probing for a capability when the question is whether the thing works.***
A feature flag describes what hardware supports, not what a software stack does
with it. Where the two can differ, the only honest test is to run the thing and
watch — which is what "verified by execution" means and why the SAM fix is
shaped the way it is.

### Second-order lesson

***A test environment that cannot reach a branch reports success for it.***
Every environment available here lacked `shader-f16`, so every test run took the
wasm path and passed, and three rounds of "measured, verified in a real browser"
evidence were all measurements of the branch that was not broken. Local
verification proves that the path *you executed* works. When a bug reproduces
for the user and not for you, establish *which branch each of you actually ran*
before investigating anything else — here, one line of the log
(`ready in 2779ms (webgpu...)` against `(wasm...)`) named the entire difference
and was present from the first report.

---

## 004 — A fix that type-checks, reads correctly, and does nothing

**Date:** 2026-09-26. Found while fixing the toolbar-resize annotation desync
(KNOWN_ISSUES #010).

**Symptom.** Two consecutive attempts at the re-projection fix compiled clean
(`tsc` exit 0), read correctly on the page, and changed the measured outcome by
exactly zero. The marks drifted the same 0.0554 of frame width before and after
each attempt — byte-identical numbers, three runs apart.

**Verified root cause — two different silent no-ops, stacked.**

1. The first version read the pre-resize letterbox from `videoBoundsRef`. That
   ref is rewritten by the rAF render loop, and the resize handler is a PASSIVE
   `useEffect`, so the browser painted between React's commit and the callback.
   By the time the code ran, `videoBoundsRef` already held the POST-resize rect,
   the old-vs-new delta measured zero, and the guard skipped the remap.

2. The second version gated on `renderVideoRef.current`. For a plain HTML5
   upload — the most common case, and the reported one — that flag is FALSE:
   the clip is shown as a native `<video>` underlay rather than painted onto
   the canvas (`paintVideoOnCanvasA`, app/analysis/page.tsx:6716). The whole
   block was dead for exactly the scenario it was written for.

Neither could be seen from the diff. Both were found in one shot by a
five-line `console.log` inside the effect, printing what it actually measured:
`hasVideo:false, prevAnchor:null` is unambiguous where a code read is not.

**Class of mistake.** *Treating "it compiles and the logic reads right" as
evidence that it runs.* Same family as #003 (a capability probe answering the
wrong question) — the check performed was not the check needed. A guard that
is never true and a guard that is always true both produce a clean build and a
silent no-op.

**What to do instead.** For any fix whose effect is a runtime state change,
measure the SAME NUMBER before and after in a real browser. If the number is
unchanged, the fix did not run — do not reason about why it should have.
Instrument the branch and read what it decided. Here that also caught a third,
smaller defect the numbers exposed: the corrected version still left a 3.2%
residual, which the log traced to the very first resize step happening before
the anchor was seeded (predicted 0.4293, measured 0.4292 — an exact match that
confirmed the cause before the fix was written).

**Final state:** drift 0.0554 → 0.0005 of frame width, the residual being
red-pixel bounding-box quantisation at the new scale rather than real error.

---

## 005 — A `null` set in the same event as its replacement never reaches the DOM

*2026-09-27 · branch `claude/text-tool-fix`*

### Symptom

Typing a label, then clicking elsewhere on the canvas with the Text tool, left
the old label correctly committed at its own spot — and opened the new box
**already containing a copy of that same text**, instead of empty.

The commit half had been verified the same day and was genuinely correct. Only
the *new* box was wrong, which is why the earlier check passed: it confirmed the
old text landed in the right place and never re-read the new box's contents.

### Verified root cause

**The draft `<textarea>` is uncontrolled, and React never unmounted it between
the two drafts, so the browser kept the old text in the node.**

The element has no `value`, no `defaultValue` and no `key` — the typed text lives
only in the DOM node, and `commitNewTextDraft` reads it back through a ref. The
pointer-down handler for the Text tool commits the open draft and opens the next
one back to back:

```
if (newTextDraftRef.current) commitNewTextDraftRef.current?.();  // setNewTextDraft(null)
setNewTextDraft({ pos, ... });                                    // the new draft
```

Both are `setState` calls inside one React synthetic event on React 18, so they
**batch**. State went draft A → draft B with no `null` render in between, the
`{newTextDraft && …}` test never went false, React reconciled the same
`<textarea>` at the same position and reused the node — and with no value-ish
prop, nothing existed that would have reset it.

The code's own comment already named element reuse as the hazard and assumed
that *calling commit* answered it. It did not: commit's `null` is precisely what
batching coalesces away.

### Fix

Clear the node explicitly (`newTextInputRef.current.value = ''`) inside
`commitNewTextDraft`, right after reading the value. Keying the element to force
a remount was considered and rejected: unmounting a *focused* textarea risks a
stray `onBlur` firing against the draft that replaced it, and that handler
commits — it would close the box the coach had just opened. The clear leaves
mount/unmount behaviour untouched, which matters because the focus-race fix this
branch exists to deliver is built on that behaviour.

### Class of mistake

**Reasoning about a state transition as a sequence when the framework delivers it
as a single step.** An intermediate state that is set and replaced within one
batch does not exist as far as rendering is concerned: no effect sees it, no
element unmounts on it, no conditional goes false on it. Any cleanup that relies
on passing *through* that state — unmounting to reset an uncontrolled input,
clearing a ref in a `!value` effect branch — silently does nothing.

The related half: **verifying the assertion you wrote rather than the behaviour
the user reported.** "The first text lands at its original spot" was true and was
never the complaint. A two-part expectation needs both parts checked, and the
part you did not write the code for is the one to check first.


## 006 — Three Generate bugs that all came from reading state by position instead of by identity

*2026-09-26 · branch `claude/trusting-allen-ik77qp` · found by Vin in hands-on testing after launch*

Three separate defects in Metrics/Generate, diagnosed together. They look
unrelated — a false hardware warning, a misplaced skeleton, an unplayable file —
and they share one shape.

### Symptom 1 — "This device can't run foot lines smoothly live", ~20 s in, on capable hardware

**Verified root cause.** `detectPoseLive` returned bare `null` both when the
landmarker failed to initialise *and* when the video simply had no decodable
frame this instant (`lib/mediapipePose.ts` — `readyState < 2 || videoWidth < 16`).
The caller could only read `null` as "this device cannot run the model", so it
latched MediaPipe off for the session and blamed the hardware. `readyState`
drops below 2 on every seek, every buffering stall and every return to a
throttled tab — and the live loop detects on exactly those events
(`detectStaticFrame` is wired to `pause`/`seeked`). One scrub was enough.

Two more defects sat behind it. The "re-arm" the page documented on the foot-line
toggle never existed — the toggle effect reset the sample counters but left
`mpLiveDisabledRef`/`mpLiveNotifiedRef` latched, so only a reload could recover.
And the latency guard that was supposed to be the real capability test ran
**once per session**, on the first six post-warmup detections whenever they
arrived, with `s.length === MP_LIVE_GUARD_SAMPLES` — after which the array grew
forever and was never read again. Those six samples were frequently *paused*
detections, which re-run MediaPipe's full person detector on a cold region of
interest and cost several times what playback costs. The verdict was measured on
work that playback never performs.

**Fix.** A distinct `notReady` marker so a not-ready frame skips the tick; the
toggle actually re-arms; and the guard now samples only while playing, discards
the first detections after a seek, rolls its window (clearing it after each
verdict, as `poseWorker` already did with `inferSamples`), and requires two
consecutive over-budget windows before reverting.

### Symptom 2 — in a generated video spanning several snapshots, the skeleton is misplaced from the second snapshot onward, but looks right live

**Verified root cause.** AI Detect stored the snapshot's frozen pose as
`skFrames[skFrames.length - 1]` — the newest entry in the live pose cache **by
array position**, with no check that it belonged to the frame on screen.
Detection on a paused frame is asynchronous (the `seeked` handler starts it; it
lands 30-100 ms later) and the handler read the cache synchronously on click. A
coach who scrubbed to the next phase and hit AI Detect straight away stored the
*previous* phase's pose. The first snapshot escaped because the coach had usually
been playing there and its detection had long since landed.

It is invisible live — live shows the live or baked pose, which tracks the player
— and only surfaces where the stored pose is the sole source: a Generate hold.
The export was never at fault; it was the first honest look at the data.

The same path had a second defect. `saveActiveSnapshot` read
`biomechSelectedPhaseId` from its closure, and it is called from inside
`handleReplaySnapshots` — one long-running async function. So for an entire
replay or recording, every hold boundary persisted canvas state into whichever
snapshot happened to be selected when Record was pressed, overwriting that one
snapshot's pose, column and drawings with mid-motion state.

**Fix.** Pick the cached pose by time (same 0.12 s tolerance the canvas's own
`syncFromCache` uses) and detect on demand when nothing matches, rather than
storing a pose from another moment; and read the save target from a ref.

### Symptom 3 — the exported video will not play: "not supported"

**Verified root cause.** The recording is WebM/VP9 and is converted to MP4 by
ffmpeg.wasm. When that conversion failed the code kept the **WebM** and both
download buttons named it `.mp4` — a Matroska stream in an MP4 filename, which
every OS player rejects. Worse, the failure was usually silent: the "conversion
failed" status was gated on `retimeFactor < 1`, but the track-backed path records
at the coach's target rate, making `retimeFactor` exactly 1 — the common case.

Measured, in a real Chromium with the app's own COOP/COEP headers and a
canvas-`captureStream` WebM: the primary `libx264 -movflags +faststart` pass
succeeds and yields a valid H.264 MP4 at 640×360 and at 1280×720/≈20 s, with and
without the `setpts` retime. So the encoder is not the weak link — the **core
load** is (`@ffmpeg/core` is fetched from jsdelivr at runtime and is not a
dependency). With jsdelivr unreachable, `toBlobURL` throws `TypeError: Failed to
fetch` and the whole conversion returns `ok: false`. That is the file the coach
could not play, and its first four bytes are `1a 45 df a3` — EBML, i.e. WebM.

**Fix.** Name the file from the blob, not from intent; report a failed conversion
unconditionally; spend both of the first two ladder rungs on libx264 before
reaching `mpeg4` (MPEG-4 Part 2 is a valid MP4 container that Safari, QuickTime
and current Chrome refuse to decode, and it used to be attempt two); and validate
the bytes at both ends, as the screen-record converter in the same file already
did.

### Class of mistake

***Reading time-indexed state by position, and collapsing distinct failures into
one signal.***

Every one of these is a lookup that threw away the key. The pose cache is keyed
by `timeSeconds` and was read with `.at(-1)`. The snapshot to persist is
identified by an id that changes during the run and was read from a closure. The
latency verdict is about playback and was fed whatever samples arrived. And
`null` was made to carry both "not ready yet" and "cannot ever work", so the
caller had to guess — and guessed the expensive way, permanently, out loud, to
the user. Where a value has a key, match on the key; where two conditions have
different remedies, give them different signals.

### Second-order lesson

***A pipeline that falls back must never also rename the output.*** The Generate
export's fallback was defensible — ship the unconverted recording rather than
nothing. Labelling it `.mp4` is what turned a graceful degradation into a broken
deliverable, and doing it silently is what made it unreportable: the preview
plays WebM happily in Chrome, so the app looked like it had succeeded. The
working screen-record path in the same repo already tracked a real `outExt` and
refused to deliver on failure. Two converters, one file apart, opposite
honesty.

---

## 007 — A bundler ate the worker's dynamic import, and the error message was hidden behind a modal

*2026-09-30 · branch `claude/trusting-allen-ik77qp` · found by Vin testing the 004 H1 fix*

Two bugs stacked: MP4 conversion could never succeed, and the change meant to
*report* that failure reported it somewhere the coach could not see.

### Symptom

`Generate → Record video` produced a WebM and, in the console,
`[Generate] MP4 conversion failed: Error: Cannot find module
'blob:http://localhost:3001/3ca4f49a-…'`. On screen: nothing at all. Generate
appeared to finish (playable preview, download button) or to hang.

### Verified root cause 1 — webpack compiled `import(url)` into a module lookup

`@ffmpeg/ffmpeg`'s worker loads the core like this
(`dist/esm/worker.js`):

```js
try { importScripts(_coreURL); }                                   // classic worker
catch { self.createFFmpegCore = (await import(/* @vite-ignore */ _coreURL)).default; }
```

Two facts make that fatal under webpack:

1. `classes.js` always constructs the worker with `{ type: "module" }`, and module
   workers have no `importScripts` — so the try ALWAYS throws and the catch is the
   only path ever taken.
2. The pragma on that import is `@vite-ignore`. **Webpack has no equivalent**, so
   webpack compiles the call into its own registry. Read out of the built chunk,
   it becomes `t(30260)(s)` — `__webpack_require__` against a generated context
   module, with the URL passed as a **module key**. No registry entry is keyed by a
   runtime URL, so it throws `Cannot find module 'blob:…'`.

This had nothing to do with where the core was fetched from: reproduced with the
core served **same-origin, 200 OK**. It also hit every caller, since they share
one `getFFmpeg()` (known issue 015).

**Fix.** Serve `@ffmpeg/ffmpeg`'s worker as a static file from `public/ffmpeg/`
(staged from node_modules by `scripts/copy-ffmpeg-worker.mjs`, same pattern as
`copy-ort-wasm.mjs`) and pass it as `classWorkerURL`. Webpack never sees that
file, so the `import()` inside stays native.

The first attempt at that fix was wrong and measuring caught it: a root-relative
`'/ffmpeg/worker.js'` is resolved against `import.meta.url`, which webpack inlines
as the module's **filesystem** path, so the browser tried
`file:///ffmpeg/worker.js` and refused it. The URL has to be absolute
(`location.origin + path`) so the base cannot matter.

### Verified root cause 2 — the failure notice was painted under an opaque modal

The 004 change did call `setProcessingStatus(...)` on failure, correctly. But that
status renders as a `position: fixed` banner at **`zIndex: 240`**, and the Generate
workspace is a full-viewport modal (`inset: 0`) at **`zIndex: 10050`** behind
`rgba(0,0,0,0.85)`, hidden only while `generateRecording` is true. So
`setGenerateRecording(false)` in the `finally` un-hid the modal in the **same React
commit** that set the failure text. The message was correct, in state, and
permanently behind an opaque overlay — while the modal showed a playable WebM
preview and a button labelled "MP4".

**Fix.** Surface the verdict where the coach is looking: a `conversionNotice` prop
rendered inside the workspace next to the preview, plus an honest download-button
label derived from the blob. The banner is kept for the snapshot-strip path, which
is bottom-anchored and does not cover it.

### Class of mistake

***"Reported" is a claim about what reached the user, not about what the code
called.*** 004 was verified by reading the diff and by a console line. Both were
correct, and the user still saw nothing, because a status write is only half of a
status: the other half is stacking context. Any "now it tells the user" fix has to
be checked at the pixel the user looks at — here, `elementFromPoint` at the
notice's own centre, which is what finally proved it.

### Second-order lesson

***A repro that bypasses the build is not a repro of the app.*** 004's
investigation measured the ffmpeg encoders in a standalone Chromium page that
imported `@ffmpeg/ffmpeg` as raw ESM from `node_modules`. Every encoder passed —
truthfully — and the conclusion drawn from it ("the encoder is not the weak link,
the CDN is") was wrong, because the harness had no bundler and the bug *is* the
bundler. The same trap as 003's second-order lesson, one layer out: there, the
environment could not reach the broken branch; here, the environment did not
contain the broken transform. When a measurement is meant to stand in for the
app, the toolchain is part of what must be reproduced — this time the probe was a
real route in a real `next build`, and it reproduced Vin's error to the character
on the first run.
---

## 006 — A feature "stopped working when recording started" because a second renderer took over

*2026-09-26 · branch `claude/dreamy-lamport-urns2o`*

### Symptom

Webcam background removal worked in the Recording Hub preview and appeared to
stop the instant recording began; the PiP shape/geometry was wrong in the
recorded file too. Reported as two bugs (background removal, PiP rendering), and
an earlier round had proposed a fix for the first one alone.

### Verified root cause

One line: `components/Canvas.tsx` gated the canvas-drawn webcam PiP on
`!isRecordingRef.current`. That PiP was the *only* renderer that knew about
background removal (`webcamMaskRef`), the circle/rect shape, the coach's dragged
rect and the opacity. Suppressing it handed the webcam to two renderers that had
never heard of any of those settings: the encode composite's Source B stamp in
`contexts/RecordingContext.tsx` (raw stream, hard-coded 16:9 bottom-right box)
and the Document PiP window's raw `<video>` in `lib/pipRecorderSurface.ts`.

The MediaPipe segmenter itself never stopped — its effect depends only on
`[webcamCutout, webcamActive]`, so fresh masked frames were being produced the
whole time with nobody consuming them. Nothing was broken; the consumer had been
switched off.

### Fix

Canvas publishes its live PiP presentation (cutout canvas, shape, normalized
rect, aspect, opacity) through `lib/webcamPipPresentation.ts`; the composite
reads it once per painted frame and reproduces it. Whole-screen shares keep the
canvas PiP visible instead (the screen grab already contains it) and run the
floating window controls-only, so exactly one webcam reaches the file in every
share mode.

### Class of mistake

**Two renderers for one feature, and only one of them knows the settings.** The
tell was the phrasing: "works in preview, stops when recording starts" is almost
never a feature breaking — it is a *different code path taking over*, with its
own, poorer idea of what to draw. Find the handover before debugging the
feature. The corollary: when a display path is suppressed "to avoid doubling",
whatever replaces it inherits every setting the suppressed path owned, and
nothing enforces that — the settings simply disappear, silently, with no error.


---

## 008 — A control tied to a mode turned itself off in the order coaches actually work

### Symptom

Vin armed "Erase part of line" in Style, picked Circle to draw the mark he wanted
to cut, and the eraser had gone: the drag drew a new circle instead.

### Verified root cause

The eraser was a checkbox inside Style mode, and #56 made leaving Style disarm it
(an armed eraser nobody could see was cutting holes in later Select drags). Every
tool choice leaves Style (`handleToolChange` in `app/analysis/page.tsx`), so
"arm, then pick the drawing tool" always disarmed it. Both behaviours were
correct on their own; the control lived in the wrong place.

### Fix

The eraser is a tool on the Draw list (`Eraser`, tool id `erase`). Its armed size
is derived from the active tool in the page
(`activeTool === 'erase' && !styleMode ? eraserSize : 0`), so there is no
separate on/off state to forget: it is on exactly while its row is lit. One drag
cuts every outline the ring passes over (`eraseAt` in `components/Canvas.tsx`).

### Class of mistake

**A mode-scoped switch with a lifetime of its own.** If a setting can stay on
after the screen that shows it is gone, it needs a disarm rule, and every disarm
rule eventually fires in a workflow nobody pictured. When the thing is really an
action on the canvas, make it a tool: tools already have one owner (the active
tool), one visible state (the lit row), and one exit (picking another tool).

---

## 009 — "Re-acquire near where they were last seen" adopted the other player

**Symptom.** First run of the locked-player AI Track on a two-player clip: the
locked (left) player was followed correctly, the stretch where they left the
frame stayed empty — and after they came back the track was on the RIGHT player.

**Verified root cause.** While the player is out of view the search radius
grows with time (by design: they may come back somewhere else). After about a
second it reached the other player, who was the same size, so size matching
could not tell them apart.

**Fix.** Follow everyone, not just the locked player (`followStep` in
`lib/aiTrackLock.ts`): every candidate is assigned to at most one tracked
person, best continuation first. A person who stays in view while the locked
player is gone keeps continuing their own track and can never be adopted;
only a NEW appearance can be the locked player coming back. Regression test:
"the other player, visible while ours is out of view, is never adopted".

**Class of mistake.** Identity by proximity alone. A growing search area needs
an exclusion of everyone already accounted for, or it eventually finds the
wrong look-alike.

## 010 — A third-party widget can be blocked by our own security headers

**Symptom.** Adding the Trustpilot TrustBox: with a stub widget served
without a COEP header, the widget rendered as an empty grey error box in
Chromium, and the plain fallback link was already gone (the bootstrap removes
it before the iframe loads).

**Verified root cause.** The site sends `Cross-Origin-Embedder-Policy:
credentialless` on every page (`next.config.js`). COEP applies to iframes;
`credentialless` relaxes only subresources.

**Fix.** Mark the widget's iframe `credentialless` (per-iframe exemption, Chrome/Edge
110+) as it is inserted — `markCredentialless` in `lib/trustpilot.ts`.
KNOWN_ISSUES 033.

**Class of mistake.** Checking only CSP for an embed. On this site, check
COOP/COEP too: every new iframe needs its own COEP header or the
`credentialless` attribute, and must be tried in a browser with the real headers.

## 011 — "The ball jumps back": the press never reached the ball

**Symptom.** Motion Layer: dragging the playhead ball would not leave it where
it was dropped (reported on a real phone while testing the timeline PR).

**Verified root cause.** The playhead ball is `pointer-events: none` and a
frame-stop ball is drawn on top of it whenever the playhead rests on a frame
stop — so the "ball drag" was a frame-stop drag. Found by recording a stack
for every `HTMLMediaElement.currentTime` write during the drag, not by
reading the new timeline code the bug was reported against. KNOWN_ISSUES 038.

**Fix.** A press on the ball over a frame stop scrubs the playhead once it
moves; holding still first grabs the frame stop (`lib/timelinePress.ts`).

**Class of mistake.** Two draggable things drawn at the same spot, with the
one the user sees as "on top" not the one that receives the press. When a
control "does the wrong thing", first prove which element got the
pointerdown; and check the bug on the base branch before suspecting the PR.

## 012 — A "cheaper" render loop that quietly dropped a quarter of the frames

**Symptom.** Metrics export: a CPU profile showed `drawImage` was nearly all of
the export's main-thread time (8.3 s of an 18 s render), because the rAF loop
redraws each 30 fps frame twice on a 60 Hz display.

**What happened.** Drawing only when `requestVideoFrameCallback` reported a new
frame cut `drawImage` time by 24 %, but the exported files had 392–433 frames
instead of 540: the callback does not fire for every frame when the page is
busy. The change was reverted before review; the rAF loop is kept.

**Class of mistake.** Judging a performance change only by the cost it removes.
For any capture/render change, also count what comes out (frames, duration) —
a smoother UI bought with a choppier video is a regression.

## 013 — A probe that reads 0 must first be shown to read more than 0

**Symptom.** The Metrics export PR (#92) reported "0 pose-worker messages during
the export, with the skeleton on" as proof of no pose work.

**What was actually true.** The test tapped the Skeleton row (which turns it
ON) and then "Skeleton on / off" (which turned it OFF again), and in the
headless test browser the live pose worker never sends frames at all. The probe
could not have read anything but 0. Found while verifying the export overlays.

**Fix.** The overlay PR checks the probe against a positive case first: a CPU
profile of an AI Track pass (MediaPipe `vision_wasm_internal.*`, ~118 s of
self time) compared with a profile of the export (0 ms of those scripts).

**Class of mistake.** Negative evidence from an unvalidated instrument. Before
quoting "0 X during Y", show the same instrument counting X when X happens.

## 014 — "The skeleton is in the export" is not "the skeleton follows the player"

**Symptom.** PR #93 reported the exported skeleton as verified (skeleton pixels
present in every sampled frame). On Vin's phone, with the export analyzing the
skeleton itself, the skeleton was there but frozen in one position.

**What the check missed.** It counted skeleton-coloured pixels per frame. A
frozen skeleton has exactly as many. Nothing compared one frame with the next,
or the drawn joints with the stored track at that frame's time.

**Fix.** The verification now taps every pose the pass stores, reports the
pose's motion over the range, finds the joint dots in exported frames at 5
times, and compares them with the stored track at each frame's time and with
the previous sampled frame (exported shift vs track shift). The panel itself
now refuses a static or sparse track (`checkAnalyzedTrack`).

**Class of mistake.** Checking presence when the requirement is behaviour over
time. For anything that should move or change, measure the change.

## 015 — A guard tested only against the failure I simulated

**Symptom.** The self-check added for the frozen skeleton (c8c72033) passed its
tests and refused the simulated frozen pass. Vin still got a frozen skeleton on
the phone.

**What was missing.** The simulation was the cleanest possible failure (the
same pose on every frame, motion exactly 0), and the guard was a fixed
threshold on the pose alone. A real failure need not be that clean: a picture
refreshed only now and then, or a stale picture plus detector noise, both clear
a "did it move at all" bar. One of the tests even pinned "still with jitter
passes" as wanted behaviour.

**Fix.** Guard against the mechanism, not one symptom: refuse exact frame-to-
frame repeats (a real detection never repeats), and compare the skeleton with
the video itself while rendering (did the picture move, did the skeleton?).
Each hole is reproduced as a test that the old guard passes.

**Class of mistake.** Validating a detector only on the one failure you
manufactured. List the ways the failure can look before choosing the measure,
and prefer a measure tied to ground truth (here the video frames) over a
threshold on the output alone.

## 016 — "Audio length equals video length" is not "audio in sync"

**Symptom.** The first snapshot-hold export had a 13.25 s video and a 13.2 s
audio track, which looked right. A test clip with a beep at every whole second
showed the beeps playing DURING the holds and arriving up to 2.2 s before
their frames afterwards.

**Verified root cause.** During a hold the source `<video>` is paused, so its
captured audio track sends no samples; the recorder does not leave a gap, it
packs the following audio straight after. (The track lengths still matched
because the audio simply ended early with silence padding.)

**Fix.** With holds, the audio goes through Web Audio, whose destination track
runs in real time and sends silence while the source is paused. Measured:
silent holds (RMS 0.0000) and a constant beep-to-frame offset before and after
each hold (−92 to −148 ms; main's own path measures −175 to −208 ms).

**Class of mistake.** Checking a sync property by comparing lengths. Encode a
signal you can find in both streams (here: frame numbers in the picture, beeps
in the sound) and compare them event by event.

## 017 — Picking the moment a stored coordinate is valid without reading who mutates it

**Symptom.** The first `drawingsBox` rule kept the box from the snapshot's
creation, because stored strokes do not move on resize. A snapshot resized
while active and then saved would have been exported with the wrong box.

**Verified root cause.** The CANVAS re-fits its own strokes on every resize
(`components/Canvas.tsx` letterbox remap, KNOWN_ISSUES 010); only the stored
JSON stops moving, at the moment it is saved. The live green test stroke still
lined up after a resize, which gave it away.

**Fix.** The box is recorded at every save (the strokes being stored are in
today's box), and the active snapshot is exported with today's box. Verified
with a resize while the snapshot was active and an unsaved edit on the active
one.

**Class of mistake.** Deciding when data is "fixed" from one place that stores
it, without reading every place that changes it. Before choosing a capture
point, list the writers.

## 018 — A display fix that changed how the file loads

**Symptom.** PR #94 round 2 (first frame on iPhone) made Vin's camera-roll
uploads fail with "Could not load this video file" — worse than the black
frame it was fixing.

**Verified root cause.** One of the five layered strategies changed the load
input itself: a media fragment on the blob URL (`blob:…#t=0.001`). The others
only acted after the file had loaded. A refused URL fails before metadata, and
the page reports every such failure as "Could not load".

**Fix.** The src is set once, exactly as on main; only strategies that act on
an already-loaded element remain, each unable to surface an error; an error
after one of them on a loaded video is ignored, every other error is shown as
before.

**Class of mistake.** Stacking "harmless" fallbacks without separating the
ones that can break the primary path (here: loading) from the ones that cannot.
On a platform you cannot run, never change the inputs of the thing that already
works; add only steps that act after it succeeded, and make each fail closed.

## 019 — A coordinate helper's units, assumed from its name

**Symptom.** PR #97 snapshot drawings in export holds were in the right place in
every Chromium test and nowhere on an iPhone-sized 2× screen (KNOWN_ISSUES 060).

**Verified root cause.** `getVideoBounds()` reads like "the video box" but
returns backing-store px with the zoom applied, for frame capture. My tests ran
at devicePixelRatio 1 with no zoom, where it equals the logical box, AND built
their test strokes with the same function, so a wrong box could not show.

**Fix.** Use the box the strokes are actually stored in; test strokes are built
from that box too, at dpr 2 (phone) as well as 1.

**Class of mistake.** Taking a function's units from its name, then testing it
with fixtures derived from the same function at the one setting (dpr 1, no
zoom) where the bug cancels out. Read the return statement; test at the device
settings the users have.


## 020 — A simulation built from the hypothesis cannot confirm it

**Symptom.** The Metrics export's skeleton analysis gave a 100%-repeated pose
on an iPhone, while the toolbar AI Track worked on the same video and phone
(KNOWN_ISSUES 061).

**What went wrong.** Round 3 named a cause: the panel lacked the Skeleton pose
loop's second read of each seeked frame. I "confirmed" it with a Chromium mock
whose WebGL upload returned the last 2D read. That mock was the hypothesis
written as code, so of course it produced the phone's numbers before the fix
and not after. On the iPhone the round-3 fix changed nothing ("91 poses in
3.1 s · repeated 100%"), and the export got slower. The real cause is still
unmeasured.

**What changed.** The panel now calls the toolbar's own AI Track handler, with
the real Skeleton switch on, so there is no second code path to differ. It
also writes an on-device frame log (currentTime, presented mediaTime, wall
time) so the next iPhone run measures instead of guessing.

**Class of mistake.** Treating a reproduction as evidence when the mock was
derived from the theory it was meant to test, and reporting it as "confirmed".
A mock can show the code reacts as intended to an assumed platform behaviour.
Only the platform can show that behaviour exists. When the platform is not
available, say "unverified" and ship instrumentation that measures it there.

## 021 — A fallback that still depends on the thing that failed

**Symptom.** PR #97 snapshot holds on an iPhone: media time stuck at 0.000
during a hold, audio drifting −1.21 s, and once "Export produced an empty
file" (KNOWN_ISSUES 057).

**Verified root cause (code read + Chromium mock of the iOS behaviour).** The
"seek did not land" fallback went on painting from the same paused hidden
video whose seek had failed, and painted nothing when it had no frame. The
`play()` after the hold was called once and only logged, so a rejected call
left the video paused for the rest of the render. Only a 0-byte file counted
as empty.

**Fix.** The hold paints a copy taken before the risky step (pause + seek);
`play()` is retried until media time actually moves, with a clear error after
4 s; a render with no painted frame is an error, not a file.

**Class of mistake.** A fallback that leans on the component that just failed,
and a call whose outcome is logged but never acted on. A fallback must not
depend on what failed; "called play()" is not "it plays", so check the effect
(time moves) and act on its absence.

---

## Stuck main video (KNOWN_ISSUES 074)

- **Symptom:** ~1 load in 10 on iPhone: "playing" at t=0.000, seeks end at 0.000, no replay after the end; refresh fixes it.
- **Verified:** the state is the element's own (`paused`/`currentTime` read directly), and no app code resets slot A's time. Root cause not proven without the device.
- **Fix:** detect (frozen clock while playing; seek that did not land), trace the state that tells the candidate causes apart, recover by reloading the same blob, and make Play after the end start from 0.
- **Class of mistake:** a workaround that drives the media element (prime/nudge) can leave it in a state the app never notices. Anything that pokes the element needs a watchdog that notices the element stopped obeying.

---

## 022 — A form that fits on a desktop overflowed the phone because of one input's intrinsic width

*2026-11-14 · branch `feat/nutrition` (player database PR E)*

- **Symptom:** the nutrition plan editor was 470 px wide inside a 358 px section on a 390 px phone: fields cut off on the right, the page scrolled sideways inside the card.
- **Verified root cause (measured in Chromium at 390 px):** each number field was `<span style="display:flex"><input style="width:100%">kcal</span>` inside a grid. In the min-content pass a percentage width counts as `auto`, so the input contributed its intrinsic width (`size=20` characters at 16 px); the grid column took the largest such contribution and every row grew to it.
- **Fix:** inputs in flex rows get `width: 0; flex: 1 1 auto` (they contribute nothing to the min-content width and grow to fill); number fields sit in a `repeat(auto-fill, minmax(116px, 1fr))` grid so phones get two per row.
- **Class of mistake:** `width: 100%` does not stop an input from widening its container: it only applies once the container's width is known. Measure the widest element at phone width (`getBoundingClientRect().right > innerWidth`) before trusting a screenshot taken at desktop width.

---

## 023 — An RLS check that compared a column with itself

*2026-11-14 · branch `fix/tracker-entry-policies` (KNOWN_ISSUES 079)*

- **Symptom:** a database test expected an insert to be refused (an entry pointing at one player's tracker but filed under another player) and the insert succeeded.
- **Verified root cause:** in `exists (select 1 from player_trackers t where t.id = tracker_id and t.player_id = player_id)`, the unqualified `player_id` resolves to `t.player_id`: SQL looks in the subquery's own tables first. `tracker_id` happened to work only because `player_trackers` has no column of that name.
- **Fix:** write the policy row's own columns with the table name (`player_tracker_entries.player_id`); a regression test inserts the cross-player row and expects 42501.
- **Class of mistake:** a security condition that reads correctly to a human but binds to a different column than intended, and a test suite that only tried the obvious attack (someone else's tracker), not the mismatched pair (my tracker, someone else's player). In policies, qualify every outer column inside a subquery, and test each relation the policy is meant to tie together.

---

## 024 — New tests written from assumptions became blockers under Rule 8

*2026-11-14 · player database PRs F, G, H*

- **Symptom:** three new tests failed on their own defects, not on the app: a selector `has-text("Me")` that also matched "Biometrics", an expected text without the space the page renders, a workflow whose earlier steps used up the data a later step needed, and a TypeScript narrowing mistake in a unit test. Under Rule 8 each one had to go to the owner instead of being corrected, and two PRs stayed unmerged.
- **Verified root cause:** the tests were written from what the page was expected to show, then run for the first time as the real check.
- **Fix:** for the Mental workflow the page was explored first with a throwaway script (scratchpad, not committed), selectors and texts were taken from that run, the committed test was type-checked before its first run, and it passed all 26 checks on the first try.
- **Class of mistake:** when a failing test can no longer be edited without approval, its first run is the only free one. Explore the real page with a scratch script, type-check, then write the test from what was observed.

## 025 — A cross-origin frame under the site's COEP header renders blank

**Symptom.** Timeline YouTube videos were empty grey boxes on phones (KNOWN_ISSUES 080).
**Verified root cause.** `Cross-Origin-Embedder-Policy: credentialless` on every page blocks cross-origin frames in Chromium unless the frame has the `credentialless` attribute; the timeline frame was a plain `<iframe>`.
**Fix.** Reuse `components/reports/VideoBlock.tsx` (marks the frame, always shows a "Watch on YouTube" link).
**Class of mistake.** Writing a new embed instead of reusing the one that already encodes a platform constraint. Any new `<iframe>` in this app must go through `VideoBlock` (or set `credentialless`), and a browser check must load it against a stub without COEP headers: a blocked frame fires no error, so nothing else catches it.

## 026 — A fixture that cannot show the bug, and a reference the bug itself biases

**Symptom.** Tests written for the limb-swap fix (KNOWN_ISSUES 081) failed: the leg cases asked a length-based rule to detect a swap of mirror-symmetric legs (no length changes, valid skeleton), and a "genuine crossing" fixture did not cross anything.
**Verified root cause.** (1) Wrote tests from the assumption that any swap is detectable, without measuring the corrupted data first (same class as LESSONS 024). (2) The first fix used a reference length from the clip's own best assignment; when limbs are genuinely crossed on every frame that reference is biased low and the correct pose looks "too long": 90 and 40 false repairs, caught only because a test with a genuine-crossing fixture existed.
**Fix.** Measure the ratios first; use a ruler a swap cannot bias (the bone above, same frame); realistic wide-stance fixtures for the legs.
**Class of mistake.** A detector validated only on the corruption it should catch, never on the genuine look-alike it must leave alone. Every "repair" rule needs a false-positive fixture written from the legitimate case.

## 027 — A recovery path that re-reads a status the failure cannot change

**Symptom.** "YouTube not connected" with no Connect button, after the grant was revoked at Google.
**Verified root cause.** Four places handled `needsConnect` by calling `refresh()` and expecting the UI to flip to "Connect"; but the status endpoint answers "is there a stored row", which a revocation does not change, so it kept returning "connected". A fifth place (the background queue) had no recovery at all and threw the file away.
**Fix.** The place that learns the truth (the failed upload) records it (`lib/youtube/grantState.ts`), and the shared state every button reads takes it into account.
**Class of mistake.** A "refresh and the UI will fix itself" recovery whose refresh source cannot see the failure; and a background job that fails with an error text for something only a user click can fix (a popup needs a user gesture), instead of keeping its input and waiting. Also: a popup flow that must be tested with the app's real cross-origin headers; with them, a popup can read as closed the moment it opens.

## 028 — A filter tested only on what it should remove, never on the real ball it must keep

**Symptom.** After the racket filter (`98d53149`) the AI Analytics trail stopped before every contact and flashed on and off (KNOWN_ISSUES 094).
**Verified root cause.** `racketLike` drops a tracker piece that stays near a wrist. The ball arriving at the racket is near the wrist too, so the real ball was dropped. Measured on sinner12: trail in 188 of 373 frames (was 362 without the filter).
**Fix.** Pieces in a shot's contact window are never filtered; the measurement is rerun before and after.
**Class of mistake.** Same as 026: a rule validated on the clutter it targets, never on the genuine look-alike (the ball at contact). Measure a new filter's effect on real clips (coverage at contacts) before pushing.

## 029 — "It tracks so much better" was the user's own saved clicks coming back
**Symptom.** The user reported much better tracking on the Sinner clip; on the next test it was bad again (KNOWN_ISSUES 099).
**Verified root cause.** The panel silently restored the user's earlier clicks for the same video file. Nobody had measured the tracker's own hit rate on a fixed clip, so the restored clicks were taken for a better tracker. Measured now: 31–35 % of sampled frames on the ball.
**Fix.** No silent restore; a sampled hit-rate audit (48 frames, crops judged by eye) before and after any tracker change.
**Class of mistake.** Judging a detector from how a session feels instead of a fixed measurement, and state that reappears with no visible sign. Any "better" claim about the tracker needs the before/after hit rate on the same clips.

## 030 — "0 wrong of 84" was counted on pictures nobody had measured
**Symptom.** The court finder reported all 21 pictures of CLAY_back as sure and none wrong; one of them had the service line 17 px off and the net floating in the air.
**Verified root cause.** The count of wrong answers only looked at the one picture with marks set by eye; the other 20 counted as right because nothing contradicted them. The cause in the finder: a net half seen was enough, and a near service line that did not show was no reason to doubt.
**Fix.** Every picture was drawn with its found court and looked at; the net and the near service line must show; regression tests on drawn courts that fooled earlier versions (tests/findCourt.test.ts).
**Class of mistake.** Reading "no error found" as "no error" where nothing was compared.

## 030 — A fix for a made-up case broke five real strokes
**Symptom.** Both players: 46 of 47 far strokes read on the right side; after making the start safer for two people standing together (a unit test), five came out on the wrong side.
**Verified root cause.** To look for a second person, the engine was also shown the places beside the player. There it sometimes returned the SAME man with his joints shifted, and that copy was taken for somebody else.
**Fix.** The places beside are only looked at when the hand of the one in the middle does not move.
**Class of mistake.** Fixing what a made-up test shows without running the real clips again. Every change of a rule reruns all of them.

## 031 — The player was "not there" because the video was still seeking
**Symptom.** Racket model behind `?try=racket`: 14 of 23 strokes gave nothing at all, different ones each run; the rest were right.
**Verified root cause.** The new picture reader took the picture's own report (`requestVideoFrameCallback`) as the end of a seek. That report often comes before `seeked`, while `readyState` is still 1, and `detectPosePreciseTracked` returns null for such a video.
**Fix.** `lib/racket/reader.ts` waits for both. Then 21 of 23; the other two were KNOWN_ISSUES 108 (small player not found in the whole picture), solved with the app's person finder as a start. Now 23 of 23.
**Class of mistake.** "The picture is there" and "the element is ready" are two events, in no fixed order; and a helper that answers "nobody" when it means "not ready".

## 032 — Five rounds of training, and the wrong places were things that never move
**Symptom.** Ball networks trained on different machines with more and more data stayed equal on videos none had seen: 210 to 216 of 261 balls, 57 to 95 wrong places.
**Verified root cause.** Looked at one by one, most wrong places were beams, trees, letters and marks on the clay. The network gets the differences between pictures, but nothing forces it to use them.
**Fix.** A fixed rule after the network: no change in the picture, no ball (`onlyMoving`). 108 of 176 wrong places gone, no ball lost, and weaker places could be let in.
**Class of mistake.** Training against a kind of mistake that one line of arithmetic excludes. Look at the mistakes before starting another round. And the setting that won on the new videos (0.25) lost 7 bounces on our own clips: always measure on both.

## 033 — A rule that was right six times out of six, because it was measured with its own answer
**Symptom.** The racket hand read around the hits was right on all six films; built in, it was wrong on IMG_6705 and lost two strokes.
**Verified root cause.** The first measurement used strokes found by a detector that had been told "right hand". Those are the moments when the right wrist is fast.
**Fix.** Measured again with hits read from the ball alone; the rule was dropped.
**Class of mistake.** The thing to be judged was already in the selection. The same for the court finder's second try: +100% on drawn courts made for it, nothing on 22 stretches of real film. Judge on real film, chosen without the rule.


## 034 — "The clip works here" was not the clip the coach used

**Symptom.** 0% skeleton on the phone, strokes found on pieces of the same film here. **Cause.** The whole-picture pose search finds nobody on this wide shot; it was never checked on the opening picture the pass starts from. **Fix.** Ask and show the skeleton before the long wait, and look closer when the whole picture shows nobody (KNOWN_ISSUES 150). **Class.** A long pass whose first step can fail silently: check that step first and show it.

## 035 — Ending a worker did not give its graphics memory back

**Symptom.** After the ball model's worker was ended, 810 MB of graphics memory stayed. **Cause.** The browser frees a dead worker's graphics context when it gets round to it. **Fix.** The worker drops its own context first, says so, and only then is ended; the next model waits for that. Now about 90 MB within 1.5 s. **Class.** "Closed" is not "freed": measure the process, not the object. The other way round too: 43 MB per run that "leaked" were copies kept by the test tool's network recorder, seen only by reading the memory itself and repeating in a plain browser.

## A public page inside an app that locks `<body>`
**Symptom.** Published Academy articles could not be scrolled.
**Verified root cause.** The app-wide `body { overflow: hidden }` reaches every route; the new public layout had no scrolling box of its own, and the tests only checked that pages load (KNOWN_ISSUES 154).
**Fix.** The layout releases the lock; a browser test scrolls to the footer.
**Class of mistake.** "The page loads and the HTML is complete" is not "a reader can read it". Every new public page needs a scroll check at phone size.

## Saved, but never offered
**Symptom.** A finished analysis was on the phone and the coach lost it anyway (KNOWN_ISSUES 155).
**Verified root cause.** The offer depended on how the page had ended, and the tests of that work killed the page the one way that was detected.
**Fix.** Offer whatever is saved, and test with a new page that knows nothing about a crash.
**Class of mistake.** Recovery that depends on diagnosing the failure only recovers from the failures that were imagined.

## A number that is right only in the view it was made in
**Symptom.** The ruler doubled every length at 200% zoom (KNOWN_ISSUES 172).
**Verified root cause.** Calibration was stored in screen pixels; only the drawing of saved lines knew about the zoom.
**Fix.** Everything is kept as a part of the picture; the screen is used only to draw.
**Class of mistake.** Storing a value in the units of the moment. Ask of every stored point: what changes if the person zooms, turns the phone or opens another film?

## "Saved" shown before it was
**Symptom.** Notes written with a weak signal were gone the next day (KNOWN_ISSUES 171).
**Verified root cause.** The page showed the change at once and reported a failure where nobody looked; every save sent the whole form, so the order of answers and the age of the page decided what stayed.
**Fix.** One queue, only changed fields, the failure where the person is looking, with a button.
**Class of mistake.** Testing a save only with one tab and a fast connection.
