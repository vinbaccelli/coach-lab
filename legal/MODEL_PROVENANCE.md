# Model provenance (models shipped in `public/models/`)

Purpose: one place that records, for every model file we serve, where it came from and what we know about its
licence and training data. Required by the legal review of 2026-12-07 (item 8: "exact model versions and their
provenance"). **Not legal advice.** Statuses: VERIFIED = read from the primary source by us; REPO = stated in our
own repo files; TO CHECK = nothing recorded yet, must be filled before a production release.

| File | What | Source (as far as we know) | Code licence | Weights / training data | Status |
|---|---|---|---|---|---|
| `rtmpose/rtmpose-t.onnx` | Live skeleton (default) | OpenMMLab RTMPose body7, `download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/` (REPO: `public/models/rtmpose/README.md`) | Apache-2.0 (MMPose) | **No licence statement for the weights.** Trained on AI Challenger, COCO, CrowdPose, MPII, sub-JHMDB, Halpe, PoseTrack18; some are non-commercial (see `docs/RTMPOSE_LICENCE.md`) | **YELLOW, open.** Not approved for production deploy until counsel reviews |
| `rtmpose/rtmpose-s.onnx` | Lab only (`?live=rtmpose-s`) | same | same | same | Do not ship to production (per `docs/RTMPOSE_LICENCE.md`) |
| `rtmpose/yolox-tiny-coco.onnx` | Person box for RTMPose | Megvii YOLOX release 0.1.1rc0 `yolox_tiny.onnx` (REPO) | **Apache-2.0** (VERIFIED: LICENSE file in the YOLOX repo is the Apache License 2.0; the legal review's "MIT" is a slip) | COCO. Annotations CC BY 4.0, images are Flickr photos with per-image licences | **YELLOW** |
| `dfine-n/onnx/model_q4f16.onnx` | Racket detector (Motion Layer) | `onnx-community/dfine_n_coco-ONNX`, base `ustc-community/dfine-nano-coco` (REPO: `lib/stroMotionDraft/racketDetect.ts`) | Apache-2.0 (VERIFIED: D-FINE LICENSE) | Card of the base model says `license: apache-2.0`, dataset COCO (VERIFIED via Hugging Face). Objects365 checkpoints are excluded by D-FINE's own note; ours is the COCO one | **YELLOW** (exact checkpoint/commit not pinned) |
| `movenet-lightning/`, `movenet-thunder/` | Live skeleton fallback | TensorFlow Hub MoveNet (TO CHECK exact URL and version) | Apache-2.0 expected | TO CHECK | TO CHECK |
| `pose_landmarker_full.task`, `pose_landmarker_heavy.task` | AI Track (MediaPipe) | `storage.googleapis.com/mediapipe-models/pose_landmarker/...` (REPO: `docs/RESEARCH_pose_precision.md`) | Apache-2.0 (MediaPipe) | Google model card terms: TO CHECK | TO CHECK |
| `sam2/` | Segmentation (Motion Layer) | TO CHECK (Hugging Face export, q4f16) | TO CHECK | TO CHECK | TO CHECK |
| `mobilesam/` | Segmentation | TO CHECK | TO CHECK | TO CHECK | TO CHECK |
| `selfie_multiclass_256x256.tflite`, `magic_touch.tflite` | Segmentation (MediaPipe) | TO CHECK | TO CHECK | TO CHECK | TO CHECK |

## Rules going forward

1. A model file may not be added to `public/models/` without a row here (source URL, version/commit, licence of
   code and of weights, training data).
2. Weights from the research candidates (WASB, RacketVision, TrackNet family) are **RED** for production and
   **must not** be added to `public/models/`. See `docs/RESEARCH_ai_analytics.md` §13 and the legal opinion of
   2026-12-07.
3. Our own models (trained only on recordings we hold consent for) get their own row with the dataset version
   they were trained on (`DATASET_PROVENANCE.md`).
