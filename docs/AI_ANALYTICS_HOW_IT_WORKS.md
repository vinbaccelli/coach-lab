# AI Analytics lab: what it is built from (2026-12-08)

For comparing with other ideas.

**In the app (I1-I6):** toolbar → **AI Analytics** (next to Metrics and Motion Layer; same plan gate as AI Track).
The section is the **green handles on the timeline** (the same section AI Track and Metrics use; none set = the whole
video). **Analyze**, then **Review** (Play the section at 1× / 0.5× / 0.25× / 0.1×, looping), switch the effects on and off
live (skeleton, ball trail, contact circles + shot numbers, speed next to the shot, bounce circles, swings without the ball),
then **Generate**: one button that analyses the section if needed and renders a video with the effects, the coach's
drawings and (optionally) the data column. After Generate the video plays in the panel (speed buttons) with Download / Share
(`components/aiAnalytics/AiAnalyticsPanel.tsx`, engine `lib/analytics/runAnalysis.ts`, effects `lib/analytics/overlay.ts`).
The skeleton is drawn with the app's own AI Track skeleton look (`Canvas.tsx` `drawSkeletonOverlay`: colours, foot lines, the
coach's skeleton settings) from the analysis's own poses; drawings and the data column come from the canvas's export overlay
(`drawExportOverlay`, shared with the Metrics export). It is separate from Metrics: its own analysis, its own results; the
effects show only while its screen is open. The video renderer underneath (`lib/cropExport.ts`) is shared on purpose, so a
later combined Generate (Metrics + Motion Layer on its stroke + AI Analytics over the whole video) can switch each tool's
layer on or off. Not done yet: Motion Layer's stroke inside the AI Analytics Generate. Everything below runs **in the browser** on the coach's own device: no server,
no per-use cost, the video never leaves the device. Lab page: `/lab/ball-tracker` (login only). Research
background: `docs/RESEARCH_ai_analytics.md`.

## 1. The pipeline in one picture

```
video file
  │  plays muted at 0.25× (slows to 0.15× / 0.1× by itself on slow devices), every frame read
  │  exactly once with requestVideoFrameCallback
  ├─► BALL FINDER (every frame)      motion + colour + size  ──► ball candidates (several per frame)
  │                                                              │
  │                                                     BALL TRACKER ──► flights, bounces, hits
  ├─► SKELETON (up to 30 per second) AI Track's pipeline ──► player joints
  │                                                              │
  │                                                     SHOT DETECTOR ──► shots: time, FH/BH/overhead,
  │                                                                       contact point, contact height
  └─► COURT TAPS (optional, coach) ──► court map in metres ──► SPEEDS (with a confidence label)
```

## 2. Each part

| Part | How it works | Technology | Our file | Licence |
|---|---|---|---|---|
| Frame reading | Plays the clip slowly and reads each presented frame with its exact media time. If processing can't keep up, it lowers the playback speed instead of skipping frames. | Browser `<video>` + `requestVideoFrameCallback` | `app/lab/ball-tracker/page.tsx` | – |
| **Ball finder** | Compares each frame with the 2 before it: only pixels that changed from both are "moving". So balls lying on the court, signs and banners never count. Moving pixels are grouped into blobs; a blob counts if its size and shape fit a ball (a dot or a short blur streak) and its average colour is tennis-ball yellow-green. Up to 5 scored candidates per frame. If most of the picture moves, it's a camera move and the frame is skipped. | Classical image processing (frame differencing, connected components, HSL colour). **No AI model.** | `lib/analytics/ball/motionDetect.ts` | Our own code |
| **Ball tracker** | Links candidates frame to frame by predicting where the ball should be next (position + speed + gravity-like acceleration). Joins pieces that were cut at a bounce or hit. Fits each flight with a smooth curve (least squares), removes single wild detections, fills missed frames from the curve, and finds bounces (falling then rising) and hits/deflections (direction change). Each flight gets a confidence. | Gated nearest-neighbour tracking, polynomial curve fitting, residual-based splitting | `lib/analytics/ball/track.ts` | Our own code |
| **Skeleton** | The same pipeline as the app's AI Track: MediaPipe finds every person in the frame; the biggest person at the start is taken as the player, and AI Track's follow logic keeps following that person (everyone else is a known "other", so it does not jump to the opponent). Then AI Track's clean-up: split at gaps, repair outlier joints, zero-lag smoothing. | Google **MediaPipe Pose Landmarker** (full model, multi-person) | `lib/mediapipePose.ts`, `lib/aiTrackLock.ts`, `lib/trackSmoothing.ts` (existing) | Apache-2.0 (code); model terms: to check (see `legal/MODEL_PROVENANCE.md`) |
| **Shot detector** | Measures the racket wrist's speed in "torso lengths per second" (so near and far players compare). A swing = a speed peak. Speeds over 20 are skeleton glitches and ignored. A swing becomes a numbered **shot** when the ball confirms it: the incoming flight ends at the racket and/or the outgoing flight starts there (within 1.6 torso lengths of the wrist). Contact time = the last moment the incoming ball is seen at the racket. Forehand/backhand/overhead is read in the player's own left→right axis during the swing into contact (works from behind or in front). | Signal processing on the skeleton + ball | `lib/analytics/shots.ts` | Our own code |
| Court calibration | The coach taps 4+ known court points; we compute the image→court map (a homography). With 6+ taps it tells which tap to redo. Valid for points on the ground only. | Projective geometry (normalised DLT) | `lib/analytics/calibration/court.ts` | Our own code |
| **Speed, side view** | A flying ball falls at 9.81 m/s². Its fall in the picture gives the metres-per-pixel at its distance, so speed needs no calibration. Cross-checked with the court when taps exist. Uses the slow-motion factor (fixed 2026-12-11: before, an N× slow clip read N× too fast, and its arc was refused as "not curving down"). | Physics | `lib/analytics/speed.ts` | Our own code |
| **Speed, from behind** | With court AND net marked: the 3D flight (below). With only the floor marked: distance on the court from the player's feet at contact to the next bounce, divided by the time (an average over the flight, lower than off the racket). Uses the slow-motion factor (fixed 2026-12-11: before, an N× slow clip read N× too slow). | Court map + timing | `lib/analytics/speed.ts` | Our own code |
| **Court and net marking (E5)** | The coach pauses on a frame, opens **Mark court and net** and taps the corners / service lines / net posts (floor, blue) and the net post tops and centre top (orange, 1.07 m and 0.914 m). Floor marks give the court map; two or more net tops add the height direction, which gives the whole camera (any 3D point to a pixel, and a pixel plus a height back to the court). The green court and net lines are drawn over the frame while marking and, if switched on, over the video, so a wrong mark shows as a line that misses. Marks stay for the next clip (same camera position); the slow-motion factor box is stored for the net clearance. Needs a camera that does not move or zoom. | Projective geometry (normalised DLT for the floor, linear solve for the height column) | `lib/analytics/calibration/camera.ts`, `components/aiAnalytics/CourtMarkDialog.tsx` | Our own code |
| **Slow-ball finder (C3)** | A second finder next to the frame difference: a background picture kept as an approximate median of recent frames (each pixel steps toward the new frame a little per frame). A ball that drifts too slowly to show between nearby frames (slow motion, a ball at the top of its arc) still differs from the background; a ball lying still is absorbed into it and never found. Its finds are added only where the first finder has none nearby. On synthetic frames it finds a clear slow ball in every frame with no false finds, but only part of a small faint far ball. | Classical background subtraction (McFarlane & Schofield approximate median, 1995) | `lib/analytics/ball/motionDetect.ts` (`BackgroundBallFinder`) | Our own code |
| **3D flight (C1)** | With the court AND net marked, each flight is lifted into the court: the 6 numbers of a gravity arc (start point and velocity) are fitted so that the arc, seen through the marked camera, lands on the ball's pixels (Levenberg-Marquardt). Gravity removes the depth ambiguity of one camera, which is why the slow-motion factor must be right. Gives the **net clearance** (height above the tape where the arc crosses the net plane; tape 0.914 m at the centre, 1.07 m at the posts) and the **speed off the racket** from behind. Air drag is not modelled; the arc is fitted on the seen part only. | Physics + least squares | `lib/analytics/flight3d.ts` | Our own code |
| **Per-shot insights** | One result per shot that every effect reads: speed (3D fit, else the side-view gravity estimate, else contact-to-bounce), net clearance, first bounce placed on the court and in/out of the singles court on the other side. | – | `lib/analytics/rally.ts` | Our own code |
| **Effects and toolbar** | The toolbar screen works like Motion Layer: one on/off row per effect (icon + label; icons only in the narrow rail). Ball tail styles: Comet, Neon line, Ghost balls, Fire. Player circle styles: Halo, Spotlight, Target. One tap on the "style" row under an effect cycles it. Net clearance and the placement map need marks: switching them on without marks opens the marking with a one-line message (net clearance asks for the top of the net at the centre first). Stats panel: a broadcast-style card along the bottom that fills in shot by shot (strokes, forehand/backhand split, top and average speed, net clearance, speed history bars, shot sequence). Placement map: a small court from above, top right, a dot per landing (blue forehand, orange backhand, red ring = out), the newest pulsing. Live, review and Generate draw the same thing. | Canvas 2D | `lib/analytics/drawEffects.ts`, `lib/analytics/overlay.ts`, `components/aiAnalytics/AiAnalyticsPanel.tsx` | Our own code |
| **Max height** | The highest point of each shot above the floor, from TIME alone: contact time, the first bounce, the slow-motion factor and a rough contact height (hips + the wrist's place between hips and shoulders, from the skeleton). Gravity fixes the whole arc: v = (g T²/2 − h0) / T, peak = h0 + v²/2g. Needs NO court marks, any camera angle. Air drag was measured on simulated flights and does not bias it. Not shown for a flight longer than 2.6 s or a peak above 5.5 m (a missed bounce looks like one: a real clip gave 6.1 m). Simulated flights: peak error median 4 cm, 90% within 6 cm (true flight time, contact height guessed within ±25 cm). **On real clips only 2 of 8 shots got a number** (most bounces are missed), and none is checked against a measured height. | Physics | `lib/analytics/maxHeight.ts` | Our own code |
| **Fix the ball (user in control)** | Two toggles in the AI Analytics panel, working on the MAIN picture (no separate screen): **Fix the ball** and **Contact and bounce**. While one is on, the cursor over the picture is a ball marker (or a cross) and a click is NOT given to the drawing tools (`Canvas.setAiAnalyticsPicker`; taken on lift, so pinch-zoom and drags still work). The user plays or steps the video with the app's own controls and clicks the ball on any frame where the green track is wrong or missing; the app then follows the ball by itself (`useFollowBall` + `lib/analytics/ball/follow.ts`, own hidden video, cancelable) until it loses it for 0.25 s. The user's clicks are **connected** by a smooth path (one point per frame; clicks up to max(2.6 s real, 6 s of video) apart are one flight, unless a shot lies between them; a lone click is held for 0.5 s so the video shows it), so the user does not click every frame; the tracker's points between two clicks that agree with that path (within 4% of the picture diagonal) are kept, the ones off it and every point next to a click are replaced (`withManualBall` and `pathAt`, `lib/analytics/manualBall.ts`). Only the clicks count as measurements for the flight maths. **Contact**: a click within 0.35 s (real) of a detected shot corrects its time and place; anywhere else it **adds a shot** (stroke read from the skeleton by `strokeAt`, forehand when the pose is unclear) and the shots are numbered again in time order. **Bounce**: time + place of the first bounce of the shot before it; with no shot yet the bounce is kept and joins its shot once the contact is marked (any order works). Also: Not in the frame, No bounce here, Use the tracker here, Undo (a click and what was followed from it is one step), frame steps and jumps to the next open problem (lost-ball stretches, missing bounces; with no shot at all, every untracked stretch of 0.3 s or more). Drawn on the picture by `lib/analytics/drawFix.ts` (green = tracker, orange = you). The user's bounces are ball events flagged `manual` in the analysis shown to every effect, so Generate draws the bounce ring like the tracker's own, and they replace the tracker's bounce for that shot ("No bounce" removes it). **Precision (phone):** with the toolbar's Precision on, the picker uses the app's own precision crosshair (anchor finger moves it above the finger, a second finger's tap places the point; `Canvas.precisionCommitAt`). In the net/court marking dialog a **Precision** button (on by default on touch screens) gives the same two-finger gesture: one finger moves a crosshair 20% of the picture's height above it, a second finger's tap places the mark; lifting the first finger alone places nothing. There is no magnifier or nudge bar (they covered the picture). A **bright-ball finder** (`lib/analytics/ball/brightBlob.ts`) adds candidates for a small white ball in slow motion (the yellow-green colour score and the motion finders cannot see it). Everything is saved at once, kept per video and **kept in the browser under a fingerprint of the video file** (`lib/analytics/persist.ts`), so loading the same file again brings the clicks, bounces, contacts, added shots and the court and net marks back (the analysis itself is run again). The trail follows the user's own clicked piece whenever it overlaps a tracker piece (`ballTail`), and the max-height label is placed at the tracked path's highest point when no ball was seen near the computed apex time. A **Precision** button (phone) sits under the Hand button on the picture, always at hand, and used by the tail, the speeds, the max height and Generate. Nothing is required. The max height is from the flight time between contact and bounce, not from the picture height of the apex (a picture height only converts to metres at the net's depth). A drag of 12 px or more moves (pans) the video instead of picking; a tap still picks. Undo keeps its history while the two toggles are switched off and on (reset when another video is loaded). |
| **Trail and the racket** | Tracker pieces that stay at a wrist are the racket and are left out of the trail, except in a shot's contact window (0.5 s before to 0.3 s after, × slow motion), where the real ball is at the hand too (KNOWN_ISSUES 094). |
| **Saved net taps** | With net taps saved for this video and no full court, tapping Net clearance opens the marking screen to check them; Save switches the effect on. |
| **Generate on a phone** | Records at 720p (1080p on a computer): the 1080p recording was killed by the phone for memory. |
| Confidence labels | Every speed is "measured", "estimate" or "unavailable" with a reason (frame rate, view, calibration, track quality). **Not yet checked against a radar.** | Rules | `lib/analytics/speed.ts` | Our own code |

Not used on purpose: YOLO (AGPL licence), any ball model trained on TV footage (legal review: not cleared),
any server. The racket detector that Motion Layer already has (D-FINE-N) is not wired in yet: too slow to run on
every frame.

## 3. Measured so far

| Test | Result |
|---|---|
| Synthetic flights, 1,200 runs at 30/60/120 fps, 10% missed frames, false detections in 25% of frames | Exactly one correct bounce in 98.5-99.5% of runs |
| Synthetic clip in a real browser, known scale | Bounce at 0.77 s (true 0.769), speeds within 2%, gravity scale 10.02 mm/px (true 10.00) |
| Your forehand clip (26.11.22, from behind, 1080p 60 fps) | 3 shots found / 3 real, all forehands, contact on the ball |
| Your night clip (26.11.16, from behind, 1080p 60 fps) | 5 shots found / 5 real, all forehands; contact detected 0.1-0.3 s late |
| Your side-view and clay clips (lab v2, before the motion finder) | Poor: the colour-only finder locked onto rackets, banners and lying balls |
| 3D flight, simulated (with air drag; marks off by ±1.5 px, pixels ±1 px; 60 fps and 240 fps slow motion) | Net clearance within ~2 cm (median) / ~8 cm (90%); speed off the racket within ~4% (median) / ~9% (90%). A wrong slow-motion factor gives wrong numbers. |
| Fix the ball, browser (fh clip, Chromium, main canvas) | Toggle turned the canvas cursor into a ball marker; Next problem jumped; a click on the ball followed it for 17 frames (orange); Undo took back the click and the follow in one step; Contact toggle: a click far from any shot added shot #3 (stroke 2·1, contact box, SHOTS card updated); Bounce click drew an orange ring; toggling off restored the cursor; no page errors |
| Unit tests | see the latest run in the change summary |

Not measured yet: accuracy of the speeds (needs the radar), side views with the new finder, many players and
courts (needs the recording set, `docs/AI_ANALYTICS_RECORDING_GUIDE.md`).

## 4. Known weaknesses

1. **The ball finder is not a trained model.** Small far balls, balls against yellow/bright backgrounds, and
   balls blurred into the racket are often missed. This is the main limit; a model trained on our own consented
   recordings is the planned fix.
2. Contact is detected 0.1-0.3 s late on some shots (the ball is often not seen during the last frames before
   the racket).
3. Side views: the shot logic is view-independent, but the ball finder has only been checked from behind.
4. Speed from behind needs court taps and a camera that does not move or zoom.
5. On a phone, analysis takes about 4-10× the section length.
6. No racket tracking yet.
7. The contact point (where the ring is drawn) is sometimes placed on the wrong ball (seen once near the far end
   of the court in a generated video), even when the shot time is right.
8. Generated videos are silent for now. Net clearance, the placement map and speed from behind need the court (and net) marked and the right slow-motion factor; they are checked on simulated flights only, not yet on real clips or against a radar.
10. The in/out call uses the singles court and the first bounce found after the shot; a missed bounce means no dot. It is not a line-calling system.
11. The slow-ball finder helps with a clear slow ball; a small faint far ball (the first seconds of your slow-motion clip) is only partly found. A trained ball model is still the real fix.
9. The data column in Generate is the coach's own rows plus the joint angles of the analysed player; not checked on phones yet.

## 5. Ideas worth comparing (for your research)

| Idea | What it would improve | Cost / risk |
|---|---|---|
| Train our own ball model (TrackNet / WASB-style heatmap network, our code, our footage) | Ball finding: the biggest gain | Needs the recorded + annotated set and some GPU training time |
| Permission from the RacketVision authors (email drafted) | Ready ball + racket-pose models and data | Depends on their answer |
| Racket keypoints (D-FINE-N box + small keypoint model) | Racket path, racket-head speed, cleaner contact | Training data needed; slow on phones |
| Automatic court-line detection | No manual taps | Medium effort; patents to check (legal review) |
| 3D trajectory with physics (net height, bounce on the ground) | **Done for the seen part of a flight (C1).** Next: add air drag and the bounce to the fit | Patent risk to check (legal review) |
| Optional server GPU for long videos | Speed on weak devices | Recurring cost, video upload (privacy) |
| Native iPhone app with Apple's Vision / Neural Engine (what SwingVision does) | Speed and accuracy on iPhone | A different product (not a web app) |
