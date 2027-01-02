# RESEARCH — AI Analytics: ball, racket, stroke and speed tracking for AngleMotion

Research and design document only. **No feature code, no new dependencies.** Written 2026-12-07 against
`origin/main` @ `5c76178c`.

## How to read this document

Every claim carries one of these tags:

| Tag | Meaning |
|---|---|
| **[V]** | Verified by me from a primary source I opened: our own code (cited `file:line`), a repository's LICENSE/README that I cloned, or a Hugging Face API/model card I fetched. |
| **[S]** | Secondary: a web-search summary, a third-party page, or a paper abstract. The underlying page was **not** opened by me. Treat numbers as unverified until someone reads the paper table. |
| **[A]** | Arithmetic or physics I computed. Reproducible from the stated inputs. |
| **[R]** | My engineering recommendation or judgement. Not a fact. |

**Research limitation (important).** This sandbox could reach GitHub (via `git clone`) and Hugging Face, but
paper sites (arxiv.org, thecvf.com, aaai.org, bmvc) were blocked. I added them to the environment's allow-list
with your approval. Downloading the papers was then refused by the session's permission classifier, and I
did not work around it. So **no benchmark number in this report was read from a paper table by me**. Paper
numbers are marked [S]. Section 16's proof of concept exists precisely so we measure on our own videos
instead of trusting any of them.

---

## 1. Executive summary

1. **[V] We already have more of this than it looks.** AngleMotion ships three pose engines, an
   ONNX object detector that finds rackets in blurred frames (D-FINE-N, measured 93.3% hit rate where
   COCO-SSD got 6.7%), two segmentation models (SAM-2, MobileSAM) and a stroke-phase vocabulary. Ball
   detection today is a **colour threshold**, not a model, and the ball trail is **manual clicks**.
2. **[S/V] The right family for the ball is multi-frame heatmap trackers, not single-frame detectors.**
   TrackNet → TrackNetV2 → WASB → TrackNetV3/V4/V5, TOTNet and BlurBall all feed several consecutive frames
   and output a heatmap. The strongest permissively licensed option with **tennis** weights is
   **WASB-SBDT (NTT, MIT licence, BMVC 2023)** [V licence; S accuracy].
3. **[V] Code licences are mostly fine. The weights and training data are the real blocker.** Every tennis
   ball model with public weights was trained on **broadcast match footage** (TrackNet's tennis set) or on
   datasets whose footage rights are not stated. For a commercial product, the safe long-term path is
   **our own model trained on our own consented recordings**, possibly bootstrapped from MIT weights after
   a legal check. **Decision (owner, 2026-12-07): coaches' uploads are NOT used as training data.** Our
   training set is recorded on purpose, with players who sign a consent form.
4. **[V] Avoid:** Ultralytics YOLOv8/11/26 and YOLOv10 (AGPL-3.0), YOLOv9 (GPL-3.0), YOLO-NAS weights
   (non-commercial, per [S]), THETIS (research-only, per [S]). **Prefer:** YOLOX, RT-DETR, D-FINE (COCO
   weights), DEIM, and RF-DETR N/S/M/L + Keypoint (all Apache-2.0 [V]).
5. **[A] Ball speed is physics-limited by frame rate and camera position.** At 30 fps a 150 km/h ball moves
   about 1.4 m between frames. Speed can be **measured** only with ≥60 fps, a calibrated court and a
   trajectory roughly across the image. Otherwise it is an **estimate** or **unavailable**. The product must
   say which, per shot.
6. **[R] Recommended architecture.** Browser-first and modular (a new `lib/analytics/` with replaceable
   per-model adapters), run as an **offline pass** like AI Track, reading the existing baked pose
   read-only. Later, our own trained ball and racket models. No server until a measured need. First
   deliverable: a proof of concept that runs WASB-tennis converted to ONNX in the browser on 30+ of our own
   annotated clips, with pass/fail criteria (§16).
7. **[R] Do first:** fix the two open analysis bugs (crash after AI Track; Generate length), because AI
   Analytics would run on the same pose bake and export path.

---

## 2. Existing AngleMotion architecture (what we build on)

### 2.1 Pose engines (three, by design)

| Engine | Where | Runtime | Role |
|---|---|---|---|
| **RTMPose-t** (+ YOLOX-tiny COCO person box) | `lib/rtmpose/engine.ts:1-12`, wired in `components/Canvas.tsx:5200-5278` | onnxruntime-web, **wasm EP** (`engine.ts:46,84`), proxy worker | **Default live skeleton.** Falls back to MoveNet after 5 failures (`Canvas.tsx:5278`) or with `?live=off` (`:5200`) [V] |
| **MoveNet** Thunder/Lightning | `lib/poseWorker.ts:1-80`, `lib/poseWorkerBridge.ts` | tfjs in a Web Worker: WebGPU → WebGL (OffscreenCanvas) → WASM | Live fallback; adaptive Thunder↔Lightning by measured latency (`THUNDER_BUDGET_MS = 80`, `poseWorker.ts`) [V] |
| **MediaPipe Pose Landmarker full** (33 landmarks incl. heel/toe) | `lib/mediapipePose.ts:1-30` | `@mediapipe/tasks-vision` IMAGE mode | **AI Track**: frame-stepped offline pass (`runPrecisionPass`, `app/analysis/page.tsx:1628`; `runAiTrackRange`, `:1875`), and the export's analysis-by-playing (`lib/playbackAnalysis.ts:1-17`) [V] |

The baked AI Track is time-keyed and exposed as `getBakedPoseAt(t)` / `isRangeBaked(a,b)`
(`components/Canvas.tsx:360-361, 4135-4137`). The player lock lives in `lib/aiTrackLock.ts`, and foot
lines in `lib/aiTrackFootLines.ts` [V]. **[R] AI Analytics should read this bake and never write it.** That
respects the protected pose-provenance and mode-ownership invariants (CLAUDE.md §6).

**Licensing status of the pose stack [V]** (`docs/RTMPOSE_LICENCE.md`): RTMPose code is Apache-2.0, but
the body7 **weights have no licence statement** and their training sets include non-commercial data. The
file says RTMPose-t is "not approved for a production deploy" pending the architect's lawyer. Any new
model must clear the same bar.

### 2.2 Object detection and segmentation already in the repo

| Asset | Where | Facts |
|---|---|---|
| **D-FINE-N** (`onnx-community/dfine_n_coco-ONNX`, q4f16, 5.8 MB) | `public/models/dfine-n/`, `lib/stroMotionDraft/racketDetect.ts:1-60` | Racket detector for Motion Layer, **gated by the wrist** so a 0.10 score threshold is safe. Measured on 15 frames: hit 93.3% vs COCO-SSD 6.7%, blurry half 87.5% vs 0% (`racketDetect.ts:18-24`). ORT's `SimplifiedLayerNormFusion` breaks the graph, so the session uses `graphOptimizationLevel:'basic'` (`:33-43`). WebGPU path hit onnxruntime#32438 (`:164-201`). Base model `ustc-community/dfine-nano-coco` is **Apache-2.0, COCO-trained** (HF card [V]). [V] |
| **COCO-SSD** (tfjs MobileNetV2) | `lib/racketCocoDetect.ts:1-60` | Older racket box finder, ~20 MB, main-thread tfjs WebGL. [V] |
| **YOLOX-tiny COCO** | `public/models/rtmpose/yolox-tiny-coco.onnx` | Person box for RTMPose (Apache-2.0 per `public/models/rtmpose/README.md`). [V] |
| **SAM-2** (q4f16) and **MobileSAM** | `public/models/sam2/`, `public/models/mobilesam/` | Segmentation for Motion Layer. [V] |
| MediaPipe selfie multiclass, MagicTouch | `public/models/*.tflite` | Segmentation. [V] |

### 2.3 Ball, swing and biomechanics code that exists today

- **Ball "detection" = HSL colour + blob** (`lib/ballDetection.ts:1-80`). It runs on a 320 px copy when the
  `ballShadow` tool is active (`components/Canvas.tsx:5968-6003`; `app/analysis/page.tsx:1252`). It is not a
  model and has no temporal logic. [V]
- **Ball trail = manually clicked points** with a fading tail (`lib/ballTrail.ts:1-50`, marked "V2 feature").
  Rendering exists (`drawBallTrailOnCanvas`, `drawRealtimeBallTrail`, `Canvas.tsx:2126,2226`). [V]
- **Swing segmentation = wrist-speed threshold** (`lib/swingDetection.ts:1-60`). [V]
- **Stroke phases (eBook vocabulary)**: Split Step, Unit Turn, Power Position, Racket Drop, Racket Lag,
  Contact, Extension, Finish & Recovery, per stroke type (`lib/biomechanics/strokePhases.ts`). Phase
  timing from wrist speed plus template ratios (`lib/biomechanics/phaseDetection.ts`). Joint angles, balance
  and foot metrics in `lib/biomechanics/measurements.ts`. [V]
- **Motion Layer analytics schema** (`lib/stroMotionAnalytics.ts`, prep/swing/follow-through). [V]
- **Sessions and player profile**: `lib/sessions/*` (e.g. `adapters/aiMetricsAdapter.ts`) and
  `lib/players/*` (timeline, metrics, history). [V]

### 2.4 Runtimes and platform facts

- `onnxruntime-web` resolves to **`1.26.0-dev.20260416-b7804b056c`, a dev build** (`package-lock.json`). [V]
  *Known-issue candidate:* production depends on a pre-release runtime. Record it, don't change it here.
- `@tensorflow/tfjs` 4.22 + `tfjs-backend-webgpu`, `@mediapipe/tasks-vision` 0.10.35,
  `@huggingface/transformers` 4.2 (`package.json:19-29`). [V]
- Cross-origin isolation is configured per route: COOP `same-origin`, COEP `unsafe-none` or
  `credentialless` (`next.config.js:59-72`). Threaded WASM is available only where `crossOriginIsolated` is
  true (`lib/rtmpose/engine.ts:26-33`). [V]
- Models are **self-hosted** under `public/models/` (≈230 MB on disk today, `du`). [V]

**[R] Takeaways for the design:**
(a) ONNX Runtime Web is our de-facto inference runtime for new models, and D-FINE proves the pattern.
(b) Offline, frame-stepped passes with a time-keyed bake are the proven way to get per-frame accuracy
    without freezing the UI.
(c) The racket box already exists. What's missing is a real ball tracker, racket keypoints, event logic
    and a shot model.

---

## 3. State of the art in tennis ball tracking

### 3.1 Why generic detectors struggle [R, with S support]

A tennis ball in 720p–1080p phone footage is often only a few pixels across, smeared into a streak by
motion blur, and absent in some frames. A single-frame detector (YOLO, DETR families) must decide from
one blurry blob. The heatmap trackers below take **N consecutive frames** (TrackNet uses 3 [S]) and learn
motion as well as appearance. BlurBall reports that labelling the **midpoint** of the blur streak instead of
its leading edge improves detection across models [S]. TrackNetV4 adds frame-difference "motion attention"
[S]. TOTNet uses 3D convolutions and occlusion-aware training [S].

### 3.2 The TrackNet family and successors

| Project | Code / licence | Paper | Weights | Training data | Notes |
|---|---|---|---|---|---|
| **TrackNet** (2019) | Official TF code at nol.cs.nctu.edu.tw (not reachable here). Unofficial PyTorch: [yastrebksv/TrackNet](https://github.com/yastrebksv/TrackNet), **no LICENSE file** [V] | [arXiv 1907.03698](https://arxiv.org/abs/1907.03698) | yastrebksv README links weights [V] | Tennis broadcast clips. The yastrebksv README says "10 broadcast videos… 1280×720, 30 fps" [V]. A search summary quotes the paper as labelling ~20,844 frames of the 2017 Summer Universiade men's final [S]. Counts conflict. | The origin of the heatmap approach. **No licence → cannot use the code commercially.** |
| **TrackNetV2** (2020) | Official TF at NCTU. PyTorch port [ChgygLin/TrackNetV2-pytorch](https://github.com/ChgygLin/TrackNetV2-pytorch), **no LICENSE** [V] | IEEE ICPAI 2020 ([IEEE 9302757](https://ieeexplore.ieee.org/document/9302757)) | Converted TF weights in the port [V] | Badminton (Shuttlecock Trajectory Dataset) | Badminton-trained. |
| **WASB-SBDT** (2023) | [nttcom/WASB-SBDT](https://github.com/nttcom/WASB-SBDT), **MIT** © NTT Communications [V] | [arXiv 2311.05237](https://arxiv.org/abs/2311.05237), BMVC 2023 | **Tennis weights published** for WASB and 6 re-implemented baselines (DeepBall, DeepBall-Large, BallSeg, TrackNetV2, ResTrackNetV2, MonoTrack), via Google Drive (`MODEL_ZOO.md`) [V] | Tennis = the TrackNet NCTU dataset (`GET_STARTED.md:8`) [V] | High-resolution features, position-aware training, temporal-consistent inference [S]. Third-party summaries report tennis AP 94.2 for WASB vs 87.3 MonoTrack, and F1 ~95.6 vs 86.6 TrackNetV2 [S, **unverified**]. The paper says WASB "is not the fastest" [S]. **Best tennis starting point.** |
| **TrackNetV3** (qaz812345, 2024) | [qaz812345/TrackNetV3](https://github.com/qaz812345/TrackNetV3), **MIT, explicitly covering the "pretrained model checkpoints"** [V: LICENSE line 5-6, README "License"] | ACM MM Asia 2023 (not opened) | Google Drive [V] | **Badminton only** (Shuttlecock Trajectory Dataset, README:14,82) [V] | Adds background estimation (median image) and a trajectory "rectification" (inpainting) module [V: README]. The only repo here whose licence explicitly covers weights, but it is shuttlecock-trained. |
| **TrackNetV3** (alenzenx, different work) | [alenzenx/TracknetV3](https://github.com/alenzenx/TracknetV3), **MIT** [V] | Paper on Google Drive | Drive link [V] | "Small sample dataset" (32,421 train images) [V], sport not stated in README | Name collision with the above. Low priority. |
| **TrackNetV4** (2024/25) | [TrackNetV4/TrackNetV4](https://github.com/TrackNetV4/TrackNetV4), **MIT** [V] | [arXiv 2409.14543](https://arxiv.org/abs/2409.14543), ICASSP 2025 [S] | not checked | Tennis + shuttlecock [S] | Motion attention maps, plug-in for heatmap trackers [S]. An independent reproduction reported mixed gains [S]. |
| **TrackNetV5** | not checked | [arXiv 2512.02789](https://arxiv.org/abs/2512.02789) [S] | – | – | Polarity-aware motion module, critiques V4 [S]. |
| **TOTNet** (2025) | [AugustRushG/TOTNet](https://github.com/AugustRushG/TOTNet), **MIT** [V] | [arXiv 2508.09650](https://arxiv.org/abs/2508.09650), CVIU [S] | not checked | 4 datasets incl. tennis; new table-tennis set TTA [S] | 3D conv, visibility-weighted loss. RMSE 37.30 → 7.19 px on TTA [S]. Positioned for offline analytics [S], which fits our offline pass. |
| **BlurBall** (2025) | [cogsys-tuebingen/blurball](https://github.com/cogsys-tuebingen/blurball), **MIT**. LICENSE copyright line is NTT's (it derives from WASB) [V] | [arXiv 2509.18387](https://arxiv.org/abs/2509.18387), CVPRW 2026 [S] | not checked | Table tennis; videos said to be Creative-Commons online videos [S] | Predicts position **and blur length/direction** [S]. Blur direction is a free velocity cue. |
| **RacketVision** (AAAI 2026 oral) | [OrcustD/RacketVision](https://github.com/OrcustD/RacketVision), **MIT** [V] | [arXiv 2511.17045](https://arxiv.org/abs/2511.17045) | [linfeng302/RacketVision-Models](https://huggingface.co/linfeng302/RacketVision-Models): `balltrack_best.pth`, racket-pose and trajectory checkpoints. **No model card, no licence field** [V: HF API] | Badminton, table tennis, tennis; 1,672 clips, 435,179 frames [S]. HF dataset card says `license: mit` [V]. Footage provenance not verified. | **Unique: ball + 5-keypoint racket pose + trajectory prediction in one benchmark** (README "Overview") [V]. |

### 3.3 Generic detectors (for completeness and for the racket)

| Model | Licence (repo) [V] | Weights caveat | Fit for the ball |
|---|---|---|---|
| Ultralytics YOLOv8/11/26 | **AGPL-3.0** ([LICENSE](https://github.com/ultralytics/ultralytics/blob/main/LICENSE)); commercial needs an Enterprise licence (README:33,281) | same | **RED** licence. Single-frame anyway. |
| YOLOv10 (THU-MIG) | **AGPL-3.0** | same | RED |
| YOLOv9 (WongKinYiu) | **GPL-3.0** | same | RED for a closed web bundle |
| YOLO-NAS (Deci) | code Apache-2.0 | weights research/non-commercial [S] | RED (weights) |
| YOLOX (Megvii) | **Apache-2.0** | COCO weights (per-image Flickr rights, see RTMPose doc) | GREEN code. Single-frame. |
| RT-DETR (lyuwenyu) | **Apache-2.0** | – | GREEN code. Single-frame. |
| D-FINE (Peterande) | **Apache-2.0** | README:137: Objects365 checkpoints "should not be assumed to be commercially cleared". **Our N model is COCO-only** [V]. | GREEN with the COCO weights |
| DEIM | **Apache-2.0** | – | GREEN code |
| RF-DETR (Roboflow) | **Apache-2.0** for N/S/M/L detection, all Seg sizes, **and RF-DETR Keypoint**. Atto/Femto/Pico/XL/2XL are **PML 1.0** (self-hosting needs an Enterprise add-on) (README:23,37) [V] | per size | GREEN (Apache sizes). RF-DETR Keypoint is a candidate for **racket keypoints**. |
| SAHI (tiled inference) | **MIT** [V] | – | Helps small objects, but multiplies compute per frame. |

**[R] Verdict.** Single-frame detectors are the right tool for the **racket** and the **person**, not for the
ball. For the ball, use a multi-frame heatmap tracker.

---

## 4. Candidate model ranking (ball)

Ranking by **[R]**: fitness for *our* use (phone video, offline in-browser pass, commercial). Accuracy
columns are [S] and unverified.

| Rank | Candidate | Tennis weights? | Code licence [V] | Weights/data risk | Browser conversion [R] | Why |
|---|---|---|---|---|---|---|
| 1 | **WASB (HRNet-style)** | **Yes** | MIT | YELLOW: broadcast TrackNet data, no data licence | PyTorch → ONNX, plain convs; must measure speed | Best reported tennis results among open models [S]; all baselines in one repo, useful for the bake-off |
| 2 | **TrackNetV3 (qaz812345)** architecture | No (badminton) | MIT incl. weights | GREEN-ish weights but wrong sport | Same | Rectification/inpainting module is directly useful; retrain on tennis |
| 3 | **RacketVision BallTrack** | Yes (multi-sport) | MIT | YELLOW: weights unlicensed, footage provenance unverified | Unknown until inspected | Comes with racket pose. Strategically important. |
| 4 | **TOTNet** | Evaluated on tennis [S] | MIT | not checked | 3D conv is supported by ORT, cost unknown | Occlusion robustness |
| 5 | **TrackNetV4 / V5 motion modules** | V4 tennis [S] | MIT (V4) | not checked | Adds frame-difference ops; cheap | A plug-in to whichever base we pick |
| 6 | **BlurBall labelling + blur head** | No (table tennis) | MIT | – | Same as WASB | Adopt the **blur-midpoint labelling** and blur outputs in our own dataset |
| – | YOLO-family single-frame | – | AGPL/GPL | RED | – | Licence and accuracy both against it |

---

## 5. Dataset research

| Dataset | Content | Licence finding | Commercial training? |
|---|---|---|---|
| **TrackNet tennis** (NCTU) | Broadcast match clips, ball x/y + visibility per frame; 1280×720 @30 fps per README [V]; frame count conflicting [S] | No official licence found. A Roboflow mirror says CC BY 4.0 and hyper.ai says "Other". Both are third parties [S]. **The footage is TV broadcast, so the broadcaster's copyright applies.** | **YELLOW/RED.** Needs legal advice. Do not ship weights trained on it without clearance. |
| **RacketVision** | 3 sports, ball + racket 5-kp + trajectories; 1,672 clips [S] | HF card `license: mit` [V]. Footage source not verified (paper not opened). | **YELLOW** until the footage source is confirmed. |
| **TenniSet** ([HaydenFaulkner/Tennis](https://github.com/HaydenFaulkner/Tennis)) | 5 matches, dense temporal events (serve/hit, 11 classes), captions [V] | Code MIT [V]. Videos are matches (likely broadcast) [R]. | YELLOW/RED for the footage. Useful for evaluating event detection. |
| **THETIS** | 12 stroke types, 55 players, RGB + Kinect skeletons [S] | "Freely available for research purposes" [S] | **RED** for commercial training without permission |
| **Shuttlecock Trajectory Dataset** (TrackNetV2/V3) | Badminton | not found | Wrong sport. YELLOW. |
| **BlurBall TT** | Table tennis, blur-annotated | CC-licensed source videos [S] | Wrong sport. Labelling scheme reusable. |
| **AngleMotion's own recordings** | Clips we record on purpose (not coaches' uploads, by owner decision) | Ours, with a signed consent form per player | **GREEN**, the only clean path |

**Combining datasets.** Technically practical: TrackNet, WASB and TrackNetV3 all use a per-frame
`(frame, visibility, x, y)` label format [V: repo dataset code]. Legally it inherits the most restrictive
licence. **[R]** Combine public sets **only for internal evaluation**, and train shipped weights on data we
have rights to.

---

## 6. Ball trajectory reconstruction

**[R] Pipeline (offline, after the per-frame heatmaps):**

1. **Candidates.** Take the top-k heatmap peaks per frame with scores, not just the argmax. WASB's tracker
   and TrackNetV3's inference both post-process heatmaps temporally [V: `src/trackers`, `predict.py`
   exist; behaviour per README].
2. **Association.** A constant-acceleration Kalman filter in image space (gravity appears as near-constant
   vertical acceleration between events). Use gated nearest-neighbour or Hungarian assignment across
   candidates, and allow multiple hypotheses for a few frames when two balls are visible (practice baskets!).
3. **Event segmentation.** Split the track at **hits** (sharp direction change near the racket or wrist)
   and **bounces** (image-space vertical velocity flips sign while horizontal velocity barely changes).
   Fit each segment with a low-order model (parabola in image space, or a physics model after calibration).
4. **Gap filling.** Within a segment, interpolate missing frames from the fitted curve. Across events,
   never interpolate. TrackNetV3's "rectification" learns this inpainting [V README]. A curve fit is the
   transparent first version.
5. **Offline smoothing.** The whole clip is available, so use a Rauch–Tung–Striebel (forward-backward)
   smoother, not a causal filter. That matches the zero-lag smoothing AI Track already uses for pose
   (`docs/RESEARCH_pose_precision.md` §0).
6. **Confidence per point and per segment.** Combine detector score, residual to the segment fit, and gap
   length. Points that are interpolated are flagged as interpolated and drawn differently.
7. **Optical flow** is optional. It is expensive in the browser and largely subsumed by multi-frame
   heatmaps. Blur direction (BlurBall-style) gives a velocity cue cheaply.

**What a single camera can and cannot give [R, with S support]:**

| Output | Single camera, uncalibrated | With court calibration (4+ court line points → homography) |
|---|---|---|
| Ball position in the image, trail, direction, curvature | Yes | Yes |
| Bounce **frame** | Yes (image kinematics) | Yes |
| Bounce **location on court (m)** | No | **Yes**: the bounce is on the ground plane, so the homography maps it |
| Ball height in flight, 3D path | No | Only with physics priors and assumptions; "inherently ill-posed" monocular [S: arXiv 2506.05763] |
| Contact frame | Approximate (ball direction change ± wrist-speed peak) | Same |
| Contact height | In body units (vs hip, shoulder from pose) | Metres with a scale reference |

Court-keypoint detection: an unofficial 14-point detector exists ([yastrebksv/TennisCourtDetector](https://github.com/yastrebksv/TennisCourtDetector), **no LICENSE** [V]).
**[R]** Start with **4–6 coach taps** on court corners (we already have a ruler/scale tool: `lib/ruler`,
`lib/markScale.ts`), and add automatic detection later.

---

## 7. Racket tracking

**What exists [V]:** wrist-gated D-FINE-N boxes (Motion Layer), COCO-SSD boxes, SAM-2 masks.

**What the research offers:**
- **RacketVision** defines a **5-keypoint racket pose** and benchmarks racket detection + pose on tennis
  (README "RacketPose: Detect rackets and estimate 5-keypoint pose") [V]. Its RacketPose module uses
  mmdet + mmpose (README env section) [V], both Apache-2.0 code. Weights unlicensed [V].
- **RF-DETR Keypoint** is Apache-2.0 [V] and could be trained on racket keypoints.

**[R] Recommended approach: a combination.**
1. **Box**: keep D-FINE-N, wrist-gated (already measured on blurry frames).
2. **Keypoints inside the box**: a small top-down keypoint head (head tip, head centre, throat, butt,
   plus one side point), the same pattern as RTMPose's person→crop→keypoints. Train on RacketVision
   (internal eval only, pending licence) plus our own annotations.
3. **Mask** (optional, Motion Layer already has SAM-2): orientation from the mask's principal axis as a
   cross-check.

From those: orientation (handle→tip vector), a **racket-head trajectory**, and racket-head image speed.

**Reliability on phone footage [A].** Racket-head speed at contact is commonly well over 100 km/h. At
100 km/h = 27.8 m/s, the head moves **0.93 m per frame at 30 fps**, 0.46 m at 60 fps, 0.23 m at 120 fps
and 0.12 m at 240 fps. At 30 fps the racket near contact is a smear across most of the swing arc in
one or two frames. **Contact-point accuracy is frame-rate-bound:** at 30 fps, contact timing is only known
to ±1 frame (±33 ms). The ball travels 1.25 m in 33 ms at 150 km/h. **[R]** Present contact as
"estimated" below 120 fps.

---

## 8. Stroke detection and classification

**Today [V]:** wrist-speed swing segments (`lib/swingDetection.ts`), template-ratio phase timing
(`lib/biomechanics/phaseDetection.ts`), and the eBook phase vocabulary (`strokePhases.ts`).

**[R] Two-stage design that fuses signals:**

1. **Event detection (when).** A hit candidate scores high when several independent cues agree:
   a wrist-speed peak (pose), ball direction reversal (ball track), ball–racket proximity (racket track),
   and racket-head speed peak. This is far more robust than wrist speed alone, and it **counts shots
   that had a ball**, not shadow swings.
2. **Classification (what).** Start rules-first, then learn:
   - *Forehand vs backhand*: the racket (or racket wrist) side relative to the shoulder line at contact,
     with the player's handedness set on the player profile. Two-handed backhand: both wrists close at
     contact. Rules are transparent and correctable.
   - *Serve / overhead / smash*: contact above the head (wrist above the nose by more than k × torso
     length). Serve = first shot of the point, ball toss visible, player behind the baseline (needs a court).
   - *Volley*: short backswing amplitude plus no bounce between the opponent's hit and contact (needs the
     ball track).
   - *Defensive / slice*: low-to-high vs high-to-low racket-head path (needs racket keypoints). Mark
     experimental.
   - Then a **learned temporal model** over [pose sequence, racket-head path, ball path] (ST-GCN or a
     small transformer; BST does this for badminton with pose + shuttle trajectory [S]) once **we** have
     a few thousand labelled shots. THETIS/TenniSet are research-only or rights-unclear, so use them for
     evaluation, not training (§5).
3. **Phases.** Anchor on the detected **contact** frame, then refine the existing template phases (Split
   Step … Finish & Recovery) from wrist/racket kinematics. This reuses `STROKE_PHASE_DEFINITIONS` and
   the phase UI instead of inventing a second vocabulary.

---

## 9. Speed estimation and biomechanics

### 9.1 Four different quantities

| Quantity | Source | Notes |
|---|---|---|
| Wrist speed | pose | Easy and robust. **Not** racket or ball speed. |
| Racket-head speed | racket keypoints | Needs ≥120 fps for a usable peak [A, §7] |
| Ball speed (measured) | ball track + calibration | Only under the conditions below |
| Ball speed (estimated) | ball track + assumed scale | Must be labelled "estimate" with a range |

### 9.2 Physics limits [A]

Ball displacement per frame:

| Ball speed | 30 fps | 60 fps | 120 fps | 240 fps |
|---|---|---|---|---|
| 100 km/h (27.8 m/s) | 0.93 m | 0.46 m | 0.23 m | 0.12 m |
| 150 km/h (41.7 m/s) | 1.39 m | 0.69 m | 0.35 m | 0.17 m |
| 200 km/h (55.6 m/s) | 1.85 m | 0.93 m | 0.46 m | 0.23 m |

Speed is estimated from a **multi-frame fit** over a free-flight segment, not from one frame pair.
More samples per segment means a better fit. A 0.5 s flight gives 15 samples at 30 fps and 120 at
240 fps [A].

**Observability [R].** Speed along the camera's viewing axis is invisible in 2D. A ball hit straight at
or away from a camera placed behind the player mostly changes **size**, not position. So:

- **Side view + court calibration + ≥60 fps + ≥8 clean samples in the segment**: **Measured** (target
  ±10%, to be validated against a radar in the POC).
- Behind or front view, or no calibration: **Estimate** (show a range), or **not available**.
- Speeds right after contact decay fast with drag, so report "speed after contact" (first segment) and
  say so.

A smartphone-vs-radar validation exists for serve speed (Athla Velocity vs Stalker, J. Hum. Sport &
Exercise 2023) [S]. The specific accuracy figures were not read.

### 9.3 Biomechanics from 2D pose (what is automatic vs needs confirmation)

| Measurement | Automatic? | Caveat [R] |
|---|---|---|
| Joint angles (elbow, knee, …) | Yes (already in `measurements.ts`) | 2D projection: view-dependent. Exact only in-plane. |
| Contact height | Yes, in body units | Metres need a scale (player height or court) |
| Contact position vs body (in front / beside) | Yes, side view | Behind view gives lateral, not depth |
| Contact distance from player | Side view only | – |
| Shoulder / hip rotation | Rough from 2D (shoulder-width foreshortening) | MediaPipe `worldLandmarks` give approximate 3D. Not read today (`RESEARCH_pose_precision.md` §0). Coach confirmation recommended. |
| Hip–shoulder separation | Rough | Needs a rear/overhead view or 3D. Mark "estimated". |
| Trunk inclination | Yes (side view) | – |
| Timing (phase durations, contact timing) | Yes | Bound by frame rate |
| Footwork pattern (split step, steps, stance) | Yes (heel/toe exist in MediaPipe) | Court position needs calibration |
| Ball speed, racket-head speed | Conditional (§9.2) | Confidence tier per shot |

---

## 10. Browser deployment feasibility

**Runtime choice [R]: ONNX Runtime Web** (MIT [V: RTMPOSE_LICENCE table]), because it already ships
three of our models. WebGPU EP for heavy models, with WASM fallback. Docs:
[WebGPU EP](https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html),
[tutorial](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html) [S]. WebGPU has been default since Chrome/Edge 113 (desktop) and Chrome 121 Android,
and FP16 since 121 [S: Microsoft blog 2024]. Safari/Firefox status not verified. fp16 output bugs have been
reported for some models (onnxruntime#26732) [S]. **Our own measured caveats [V]:** D-FINE needed
`graphOptimizationLevel:'basic'`, and its WebGPU path hit onnxruntime#32438. **[R]** So every new model
gets a load-and-parity test on WASM and WebGPU before adoption.

| Model (candidate) | Original | Conversion | Size / memory | Speed | GPU / CPU | Mobile | Licence |
|---|---|---|---|---|---|---|---|
| WASB / TrackNet-style ball | PyTorch | `torch.onnx.export`; convs + upsampling (standard ops) [R] | **To measure.** Not verified. | **To measure in POC** | WebGPU preferred; WASM likely too slow for full-res multi-frame [R] | Offline pass only; phones probably slow [R] | MIT code; weights YELLOW |
| Racket box: D-FINE-N | PyTorch → ONNX (exists) | Done | 5.8 MB q4f16 [V] | ~400 ms/frame on WASM (racketDetect.ts comment) [V] | WASM today | Works with the phone budget (`phoneBudget.ts`) [V] | Apache-2.0, COCO [V] |
| Racket keypoints (new, small top-down) | PyTorch (mmpose or RF-DETR-Keypoint) | ONNX export | small (to measure) | per crop, cheap [R] | either | yes | Apache-2.0 code; our weights |
| Pose | existing | – | existing | existing | existing | existing | see RTMPose doc |
| Stroke classifier (temporal) | PyTorch | ONNX, tiny | < 5 MB [R estimate] | negligible | CPU fine | yes | ours |

**Throughput patterns already proven in the repo [V]:** frame-stepped offline passes, analysis by
playing with requestVideoFrameCallback (`lib/playbackAnalysis.ts`), workers (`poseWorker.ts`), ORT proxy
worker (`engine.ts:26-33`), lazy model load and prefetch (`lib/modelPrefetch.ts`), and a phone budget.
**[R]** The ball tracker runs as a **separate offline pass** (like AI Track) over the selected section,
with progress, cancel (CLAUDE.md §6: long operations must be cancelable) and a time-keyed result cache.

**Cost scenarios [R]. Inference cost is the only variable; storage and bandwidth exist today.**

| Scenario | Recurring inference cost | Notes |
|---|---|---|
| A. Fully browser | **€0 per analysis** | One-off model download per user (cache-controlled, tens of MB) |
| B. Optional server GPU for long clips | `minutes × 60 × fps × (ms per frame ÷ 1000) ÷ 3600 × GPU €/hour` | *Illustration only, both inputs assumed:* 10 min @ 60 fps, 10 ms/frame → 0.1 GPU-hours. At an assumed €1/GPU-hour that is €0.10 per 10-minute clip, plus upload egress and the video leaving the device (privacy). |
| C. Training our models | One-off GPU hours per training run + **annotation labour** (the dominant cost) | Annotation tooling can reuse our canvas |

---

## 11. Camera and recording limitations (compatibility matrix) [A/R]

| Recording | Ball detection | Ball trail | Bounce | Contact | Ball speed | Racket-head speed |
|---|---|---|---|---|---|---|
| **30 fps** | Possible, many blur/gaps | Yes (with gap fill) | Frame ±1 | ±33 ms, **estimate** | **Estimate only** | No |
| **60 fps** | Good | Yes | Good | ±17 ms, estimate | **Measured** if side view + calibrated, else estimate | Rough |
| **120 fps** | Good, less blur | Yes | Good | ±8 ms | Measured (conditions) | Estimate |
| **240 fps** | Best (often 720p) | Yes | Good | ±4 ms, **measured** | Measured | Measured (conditions) |

| Factor | Effect [R] |
|---|---|
| 720p | Ball ~2–5 px at baseline distances. Heatmap models were built for this (TrackNet used 1280×720 [V README]). |
| 1080p | Better. Downscale for inference, refine with a crop around the peak. |
| 4K | Decode-heavy in the browser. Downscale. Little gain for ball tracking. |
| **Side view** | Best for speed, contact position and racket path |
| **Behind the player** | Best for direction, placement, footwork. Speed along the depth axis is weak. |
| Front / baseline from the other end | Like behind |
| Elevated | Best for court calibration and bounce location |
| Indoor | Flicker/low light → longer exposure → longer blur streaks |
| Outdoor | Shadows, sun glare. Background (e.g. a yellow wall) causes colour false positives (why HSL fails) |
| Phone stabilisation / zoom changes | Break a fixed court homography. Detect and re-calibrate. |

**[R] Product rule:** each measurement carries a confidence tier (Measured / Estimated / Not available)
computed from fps, calibration, view angle and track quality. The UI never shows a number without its tier.

---

## 12. Competitor analysis

| Product | What it does (sourced) | Processing | Ball speed? | Racket? |
|---|---|---|---|---|
| **SwingVision** | Shot speed, depth, accuracy, rally length, line calling; "patented AI… single camera" [S: App Store]. Founder: needs 60 fps to see bounces, "impossible without the Neural Engine", 1080p @60 [S: Apple "Behind the Design"] | On-device (iPhone Neural Engine) [S] | Yes (serve speed accuracy improvements in release notes) [S] | Not stated |
| **Rally AI** (rallyai.app) | Listing: on-device pose, court detection, ball tracking; per-shot speed, placement, trends; Apple Watch swing counting [S]. Your screenshots show strokes, FH/BH split, "shot speed ROUGH ESTIMATE", speed history and shot sequence [V: your images] | On-device [S] | "Rough estimate" (their own label) | Not evident |
| **PlaySight SmartCourt** | Installed multi-camera system; kiosk PC reconstructs ball and player trajectories **in 3D** (ITF 2013 report); cloud upload/streaming [S] | Local hardware + cloud | Yes (multi-camera) | Not stated |
| **SweetSpot**, others | Ball speed, bounce spots, path [S: listing] | – | Claimed | – |

**[R] Where AngleMotion can be different (not by copying a dashboard):**
1. **Coach workflow, not a stats screen.** Shots land on the existing timeline, link to phases, snapshots,
   drawings and the player's development timeline.
2. **Correctable.** Every detection is editable (move the ball point, re-label the stroke, move the contact
   frame). Corrections stay with the coach's analysis. They are not used as training data (owner decision).
3. **Honest confidence tiers** instead of a single number.
4. **Biomechanics phases** already modelled (eBook vocabulary), which consumer apps don't show.
5. **Web, any device, no install**, with processing local to the browser.

---

## 13. Commercial licensing assessment

Not legal advice. Every row needs the same counsel review as `docs/RTMPOSE_LICENCE.md`.

| Technology | Repository licence | Model-weight licence | Dataset licence | Commercial use | Rating | Concerns |
|---|---|---|---|---|---|---|
| ONNX Runtime Web | MIT | – | – | Yes | **GREEN** | We pin a **dev** build today (§2.4) |
| WASB-SBDT | MIT ([LICENSE.md](https://github.com/nttcom/WASB-SBDT/blob/main/LICENSE.md)) [V] | Not stated separately (MIT repo; weights on Google Drive) | TrackNet tennis: no licence found, broadcast footage | Code yes; weights unclear | **YELLOW** | Training data rights |
| TrackNetV3 (qaz812345) | MIT, explicitly incl. checkpoints ([LICENSE](https://github.com/qaz812345/TrackNetV3/blob/main/LICENSE)) [V] | MIT [V] | Shuttlecock set: not found | Code + weights yes; badminton | **GREEN (code) / YELLOW (data)** | Wrong sport |
| TrackNetV4 | MIT [V] | not checked | TrackNet tennis | – | **YELLOW** | Data |
| TOTNet | MIT [V] | not checked | various | – | **YELLOW** | Data |
| BlurBall | MIT (NTT-derived) [V] | not checked | CC videos [S] | – | **YELLOW** | Verify CC variant (BY vs BY-NC) |
| RacketVision | MIT [V] | **None stated** (HF model repo has no card) [V] | MIT tag on HF [V]; footage source unverified | Code yes | **YELLOW** | Weights unlicensed; footage rights |
| yastrebksv TrackNet / TennisProject / CourtDetector | **No licence** [V] | – | – | **No** | **RED** | All rights reserved by default |
| abdullahtarek/tennis_analysis | **No licence** [V]; uses Ultralytics | – | – | No | **RED** | – |
| ArtLabss tennis-tracking | Unlicense (public domain) [V] | uses TrackNet weights | TrackNet | Code yes | **YELLOW** | Bundled TrackNet weights |
| TenniSet | MIT (code) [V] | – | match footage | – | **YELLOW/RED** | Footage |
| THETIS | – | – | research purposes [S] | No | **RED** | – |
| Ultralytics YOLOv8/11/26 | AGPL-3.0 [V] | AGPL / Enterprise | COCO | Only with a paid licence | **RED** | Network-use clause |
| YOLOv10 | AGPL-3.0 [V] | – | COCO | – | **RED** | – |
| YOLOv9 | GPL-3.0 [V] | – | COCO | – | **RED** | Copyleft on distributed JS bundle |
| YOLO-NAS | Apache-2.0 code | Deci non-commercial [S] | – | No | **RED** | – |
| YOLOX | Apache-2.0 [V] | Apache (README) | COCO (Flickr per-image) | Yes | **GREEN** | COCO image rights, as with our current detector |
| RT-DETR | Apache-2.0 [V] | – | COCO | Yes | **GREEN** | Same COCO caveat |
| D-FINE | Apache-2.0 [V] | COCO weights Apache-2.0 (HF card) [V]; Objects365 ones excluded (README:137) [V] | COCO | Yes (COCO weights) | **GREEN** | Don't use `_obj365` checkpoints |
| DEIM | Apache-2.0 [V] | – | – | Yes | **GREEN** | Check weights' data per checkpoint |
| RF-DETR N/S/M/L, Seg, Keypoint | Apache-2.0 [V] | Apache for those sizes [V] | COCO / Objects365? (not checked) | Yes | **GREEN/YELLOW** | Avoid PML sizes; check pretraining data |
| SAHI | MIT [V] | – | – | Yes | **GREEN** | – |
| MMPose / MMDetection / MMAction2 code | Apache-2.0 [V] | per checkpoint | per checkpoint | Code yes | **GREEN code** | Weights per RTMPose doc |
| **Our own data + our own weights** | ours | ours | ours (consent) | Yes | **GREEN** | Needs consent terms + annotation |

**Patents [S].** SwingVision advertises "patented AI". A USPTO patent on single-camera court location,
calibration and 3D trajectory with aerodynamics exists (US 11842572) [S]. **[R]** Before shipping ball
speed or line calling, run a freedom-to-operate check with counsel. Not assessed here.

---

## 14. Recommended architecture

### A. Fully browser
- **+** Zero inference cost, privacy, matches today's philosophy, proven ORT path.
- **−** Heavy multi-frame models may be slow on weak laptops and phones. Long clips take minutes.

### B. Hybrid (browser default, optional server GPU)
- **+** Fast for long matches, phones offload.
- **−** Recurring GPU cost, video upload (privacy, consent, storage), ops burden, a second code path to keep
  in parity.

### C. Custom-trained AngleMotion models (runtime A or B)
- **+** Clean licensing, tuned to phone footage and coach camera angles, improves with corrections.
- **−** Annotation effort, ML training pipeline, validation discipline.

**[R] Recommendation: A + C, keeping B as an escape hatch.** Browser runtime, start from MIT/Apache
architectures, ship weights trained on data we own. Add a server path only if the POC measures in-browser
time beyond an agreed limit on target hardware.

**Module shape [R]:**

```
lib/analytics/
  types.ts            BallPoint, BallSegment, RacketPose, ShotEvent, Measurement{value, tier, why}
  pipeline.ts         offline pass: one decode per frame → fan out to the detectors; progress + cancel
  ball/
    model.ts          adapter interface { load(), infer(frames[]) → heatmap peaks }
    wasbAdapter.ts    first implementation (swappable)
    track.ts          association, segmentation, RTS smoothing, gap fill (pure, unit-tested)
  racket/
    boxAdapter.ts     wraps existing lib/stroMotionDraft/racketDetect.ts (D-FINE-N)
    keypoints.ts      new small keypoint head
  shots/
    events.ts         fused hit/bounce detection (pure, unit-tested)
    classify.ts       rules first, model later
  calibration/        court taps → homography (reuses ruler/markScale concepts)
  measures.ts         speed, contact metrics, tiers (pure, unit-tested)
  store.ts            time-keyed analytics bake, separate from the pose bake
```

**Coordination [R].** One frame decode per timestamp is shared. Pose is **read** from the existing
bake (`getBakedPoseAt`), so we don't run pose twice. The ball model runs full-frame (needs the whole
court). The racket model runs on a **crop around the racket wrist** from pose, which is cheaper and is the
gate that already makes D-FINE reliable. Results are written to the analytics store only. The pose bake,
mode ownership and data-column isolation are untouched (CLAUDE.md §6 protected invariants).

---

## 15. Proposed AI Analytics interface [R]

- **Entry:** an **AI Analytics** tool in the toolbar next to Metrics and Motion Layer
  (`components/ToolPalette.tsx`). Opening it owns the canvas as its own analysis mode, consistent with the
  one-mode-owns-the-canvas contract.
- **Run:** pick the section (the same green section as AI Track), optional "Calibrate court" (4 taps),
  set the player's handedness on first run, then **Analyze**. Shows progress, can be cancelled, and states
  the device estimate up front.
- **Review:** shot markers on the existing timeline (numbered, colour by stroke type, plus a tier dot).
  A compact shot list. Tapping a shot jumps there and loops it.
- **Shot view:** skeleton (existing), ball trail (existing renderer, now fed by the tracker), racket path,
  contact marker, bounce marker. A small card: stroke type, contact timing/height, speed **with tier**,
  and phase chips (existing vocabulary). No permanent dashboard. A summary sheet is opened on demand.
- **Correct:** drag a ball point, delete false points, change the stroke label, move contact ±1 frame.
  Edits are marked "coach-confirmed" and override the model. They are never collected for training.
- **Save:** to the player's profile as a session slice (like `aiMetricsAdapter`), so the development
  timeline can compare sessions (e.g. contact height or FH share over months), comparing only
  like-for-like tiers.
- **Export:** reuses the Metrics export pipeline with a new overlay flag, after the Generate-length bug
  is fixed.

---

## 16. Proof-of-concept plan [R]

**Goal:** prove or kill in-browser ball tracking on *our* footage before building UI.

**Test set (minimum):** 40 clips × 10–20 s, from **≥8 players** (club to advanced, both handednesses),
**≥4 courts** (hard indoor, hard outdoor, clay, artificial grass), views (side 40%, behind 40%,
elevated 20%), **30/60/120/240 fps** (each ≥8 clips), 720p and 1080p, several lighting conditions.
All recorded with written consent for use in model development.

**Ground truth:** per-frame ball centre + visibility (0 absent, 1 visible, 2 occluded, 3 blurred, with
blur-midpoint convention), hit frames, bounce frames, stroke labels. Racket 5 keypoints on a 1,000-frame
subset. **Radar** reading per shot on 10 side-view clips for speed. Two annotators on 10% of frames to
measure annotator agreement.

**Metrics:**
- Detection: precision, recall, F1 at a distance threshold (4 px @720p, scaled), false-positive rate per
  minute, localisation error (median / p90 px).
- Tracking: continuity (share of true flight frames covered by one track), ID switches, gap-fill error.
- Events: hit/bounce detection F1 within ±1/±2 frames; contact-frame error.
- Classification: accuracy and confusion matrix (FH/BH/serve/volley/overhead).
- Speed: MAE and % error vs radar, per tier.
- Cost: ms/frame (WASM vs WebGPU), total time ÷ clip length, peak memory, model download size, on a
  defined laptop set (e.g. Intel iGPU, Apple M-series, mid NVIDIA) and one iPhone and one Android.

**Acceptance criteria (proposed, to agree before measuring):**
- Ball F1 ≥ 0.85 overall and ≥ 0.75 on the worst condition bucket (30 fps indoor).
- False positives ≤ 1 per 10 s of play.
- Hit detection F1 ≥ 0.90 within ±2 frames. FH/BH accuracy ≥ 95% with handedness set.
- "Measured" speed within ±10% of radar on ≥ 80% of qualifying shots. Shots failing the conditions must be
  tiered as Estimate/NA (no silent wrong numbers).
- Analysis time ≤ 3× clip length on the mid laptop with WebGPU, and cancellable.
- Results reported per bucket, not just averaged. No decision from a single demo video.

**Candidates run in the POC:** WASB, TrackNetV2, MonoTrack (all from the WASB zoo, same harness),
TrackNetV3-architecture retrained, RacketVision BallTrack, all converted to ONNX and evaluated
**offline in Python first** (accuracy), then the top two **in the browser** (speed and parity).
Weights from YELLOW sources are used for **internal evaluation only** until counsel clears them.

---

## 17. Implementation roadmap [R]

Effort ranges assume one engineer plus AI pair-programming, and exclude annotation labour. They are
estimates, not measurements.

| Phase | Features | Tech | Depends on | Files likely to change | Effort | Risks | Validation | Browser? | Recurring cost |
|---|---|---|---|---|---|---|---|---|---|
| **0. Prereqs** | Fix crash after AI Track; fix Generate length; decide pinned ORT (non-dev) | – | – | per diagnosis | 2–5 days | – | regression tests + phone check | yes | none |
| **1. Foundation** | `lib/analytics/` types, store, offline pipeline skeleton, calibration taps, tier model; read-only pose access | ORT Web, existing pass infra | 0 | new `lib/analytics/*`; small hooks in `app/analysis/page.tsx`, `components/ToolPalette.tsx`; Canvas overlay entry point | 1–2 weeks | touching the hot files | unit tests (pure modules), tsc, runtime | yes | none |
| **2. Ball detection + tracking** | POC (§16), then the chosen model in the browser | WASB/TrackNet-style ONNX, Kalman/RTS | 1 + POC data | `lib/analytics/ball/*`, `public/models/<ball>/` | POC 3–5 weeks (incl. annotation); integration 2 weeks | speed on weak GPUs; licence of weights | §16 criteria | yes (offline pass) | none |
| **3. Trail + trajectory viz** | Feed `ballTrail` renderer from the tracker; bounce markers; correction UI | existing renderer | 2 | `lib/ballTrail.ts`, `components/Canvas.tsx` (overlay only) | 1–2 weeks | overlay/mode ownership | visual + unit | yes | none |
| **4. Racket tracking** | Keypoints in the wrist-gated box; racket path | D-FINE-N + new keypoint head | 1 | `lib/analytics/racket/*`, reuse `racketDetect.ts` | 3–5 weeks incl. annotation | blur at 30 fps | PCK on the subset | yes | none |
| **5. Stroke detection + classification** | Fused events, rule classifier, shot list, phases anchored on contact | pure TS, later tiny ONNX | 2, 4 | `lib/analytics/shots/*`, `lib/biomechanics/phaseDetection.ts` | 2–3 weeks (rules); model later | edge strokes | F1/accuracy on test set | yes | none |
| **6. Contact + speed** | Contact estimation, speeds with tiers, court metrics | calibration + fits | 2, 4, 5 | `lib/analytics/measures.ts`, `calibration/*` | 2–3 weeks | radar validation logistics; patents (FTO) | radar MAE | yes | none |
| **7. Advanced biomechanics + analytics** | Rotation/separation (world landmarks), session comparison on the player timeline, learned stroke model | MediaPipe world landmarks, ST-GCN/transformer | 5, 6, data | `lib/biomechanics/*`, `lib/sessions/*`, `lib/players/*` | 4–8 weeks | 2D limits | coach review study | yes | optional server only if measured need |

**Highest early value with lowest debt [R]:** Phase 1 → POC of Phase 2 → Phase 3. A reliable ball trail on
the existing timeline is visible, useful to coaches, and is the foundation for every later number.

---

## 18. Final technology recommendations

1. **Ball:** multi-frame heatmap tracker. Start the POC with the **WASB-SBDT** zoo (MIT code, tennis weights,
   all baselines in one harness). Plan to **retrain on our own consented data** with BlurBall-style blur
   labels. [R]
2. **Tracking:** Kalman + event segmentation + offline RTS smoothing + segment-fit gap filling, in pure,
   unit-tested TypeScript. [R]
3. **Racket:** keep **D-FINE-N** (Apache, COCO, already measured on blur), add a small keypoint head
   (RacketVision's 5-point scheme as the reference). [R]
4. **Strokes:** fused event detection (pose + ball + racket), then rules, then a learned temporal model on
   our labels. Reuse the existing phase vocabulary. [R]
5. **Speed:** confidence tiers driven by fps, view, calibration and track quality. Never show an untiered
   number. Validate against radar. [R]
6. **Runtime:** ONNX Runtime Web (WebGPU + WASM), offline pass like AI Track, cancelable. Pin a **non-dev**
   ORT release first. [R]
7. **Licensing:** no AGPL/GPL/non-commercial components. YELLOW items are for internal evaluation only
   until counsel clears them. Write a `THIRD_PARTY_NOTICES` file as `docs/RTMPOSE_LICENCE.md` already
   requires. [R]
8. **Process:** CLAUDE.md applies. Pure modules get tests, the hot files are touched minimally, protected
   invariants are untouched, and performance is measured before and after. [R]

### Decisions and open items (updated 2026-12-07)

1. **Verify the [S] numbers: wanted.** The download is still refused by the session's permission
   classifier even after the owner approved. It needs a Bash permission rule for `curl` to arxiv.org in
   the owner's settings. Open.
2. **Counsel:** TrackNet tennis data, RacketVision footage and weights, D-FINE/COCO position, patents
   (SwingVision, US 11842572). Message for the lawyer drafted. Open.
3. **Coaches' uploads as training data: NO** (owner decision). Training data = our own consented recordings.
4. **Proof of concept (§16): approved.** Acceptance criteria to be confirmed before measuring. Recording the
   test set needs players and consent forms.

## Sources

Repositories (licence files read from clones): WASB-SBDT https://github.com/nttcom/WASB-SBDT ·
TrackNetV3 https://github.com/qaz812345/TrackNetV3 · TracknetV3 (alenzenx) https://github.com/alenzenx/TracknetV3 ·
TrackNetV4 https://github.com/TrackNetV4/TrackNetV4 · TOTNet https://github.com/AugustRushG/TOTNet ·
BlurBall https://github.com/cogsys-tuebingen/blurball · RacketVision https://github.com/OrcustD/RacketVision ·
TrackNet (unofficial) https://github.com/yastrebksv/TrackNet · TennisProject https://github.com/yastrebksv/TennisProject ·
TennisCourtDetector https://github.com/yastrebksv/TennisCourtDetector · TrackNetV2-pytorch https://github.com/ChgygLin/TrackNetV2-pytorch ·
tennis-tracking https://github.com/ArtLabss/tennis-tracking · tennis_analysis https://github.com/abdullahtarek/tennis_analysis ·
TenniSet https://github.com/HaydenFaulkner/Tennis · RT-DETR https://github.com/lyuwenyu/RT-DETR · D-FINE https://github.com/Peterande/D-FINE ·
DEIM https://github.com/ShihuaHuang95/DEIM · RF-DETR https://github.com/roboflow/rf-detr · YOLOX https://github.com/Megvii-BaseDetection/YOLOX ·
Ultralytics https://github.com/ultralytics/ultralytics · YOLOv9 https://github.com/WongKinYiu/yolov9 · YOLOv10 https://github.com/THU-MIG/yolov10 ·
SAHI https://github.com/obss/sahi · MMDetection https://github.com/open-mmlab/mmdetection · MMAction2 https://github.com/open-mmlab/mmaction2

Hugging Face (API/cards read): https://huggingface.co/datasets/Corgiluu/RacketVision ·
https://huggingface.co/datasets/linfeng302/RacketVision · https://huggingface.co/linfeng302/RacketVision-Models ·
https://huggingface.co/ustc-community/dfine-nano-coco · https://huggingface.co/onnx-community/dfine_n_coco-ONNX

Papers (abstract/search level, tables NOT read): TrackNet https://arxiv.org/abs/1907.03698 ·
WASB https://arxiv.org/abs/2311.05237 · TrackNetV4 https://arxiv.org/abs/2409.14543 · TrackNetV5 https://arxiv.org/abs/2512.02789 ·
TOTNet https://arxiv.org/abs/2508.09650 · BlurBall https://arxiv.org/abs/2509.18387 · RacketVision https://arxiv.org/abs/2511.17045 ·
MonoTrack https://arxiv.org/abs/2204.01899 · TT3D https://arxiv.org/abs/2504.10035 · 3D from 2D monocular https://arxiv.org/abs/2506.05763 ·
BST https://arxiv.org/abs/2502.21085 · THETIS https://openaccess.thecvf.com/content_cvpr_workshops_2013/W08/papers/Gourgari_THETIS_Three_Dimensional_2013_CVPR_paper.pdf ·
Stroke recognition (stick figure, LSTM) https://scitepress.org/publishedPapers/2022/108273/pdf/index.html

Docs and products: ORT WebGPU https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html ·
ORT web WebGPU tutorial https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html ·
Microsoft blog https://opensource.microsoft.com/blog/2024/02/29/onnx-runtime-web-unleashes-generative-ai-in-the-browser-using-webgpu/ ·
onnxruntime#26732 https://github.com/microsoft/onnxruntime/issues/26732 ·
SwingVision App Store https://apps.apple.com/us/app/swingvision-tennis-pickleball/id989461317 ·
Apple "Behind the Design: SwingVision" https://developer.apple.com/news/?id=0pg4dthn ·
RallyAI listing https://mwm.ai/apps/rallyai/6768105076 · PlaySight ITF report https://m.itftennis.com/media/6220/pat-13-003-pat-approval-report-playsight-rev-0.pdf ·
Roboflow licensing (YOLO-NAS) https://roboflow.com/model-licenses/yolo-nas · US patent 11842572 https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11842572 ·
Smartphone vs radar serve speed https://rua.ua.es/dspace/bitstream/10045/133640/6/JHSE_18-3_16.pdf
