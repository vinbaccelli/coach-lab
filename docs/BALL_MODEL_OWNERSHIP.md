# Anglemotion ball model: ownership and data provenance

**Rule (binding, from the architect, 2026-12-17):** the ball detection and tracking model is Anglemotion's own: our architecture, our code, weights trained by us, from data we have the right to use. Published work (YOLO, TrackNet family, WASB, RacketVision, TOTNet, HRNet, background modelling) is studied for its *ideas*; none of their code, weights, checkpoints or datasets is used.

## What we do not use
- Third-party pretrained weights or checkpoints (any).
- Datasets with non-commercial, research-only or unclear licences (TrackNet datasets, any "academic use" agreement).
- Ultralytics YOLO code or weights (AGPL-3.0 / enterprise licence; proprietary SaaS needs the commercial licence), or anything derived from it.
- Copied or ported implementations. An open-source *code* licence does not grant rights to its data or weights.
- Dependencies that need a commercial licence or impose copyleft obligations on the app.

## Data register (checked 2026-12-17 against the clips the architect uploaded)
| Clip | What it is | Use |
|---|---|---|
| IMG_3904.mp4, IMG_6664.mp4, IMG_6705.mp4, IMG_6768.mp4 | architect's own phone recordings, confirmed as theirs to train on (2026-12-17). Stored in `/home/user/raw-footage/` (outside git, `raw-footage/` is in .gitignore) | training/eval OK |
| 26.11.16_Forehand.mov, 26.11.22_Forehand.mov (= fh.webm, night.webm, our test copies) | architect's own recordings | training/eval OK |
| ScreenRecording_*.mp4, anglemotion-ai-analytics-*.mp4 | recordings of our own app. They can contain third-party footage inside them: check each before use | per clip |
| Jannik_Sinner_in_960fps_Slow_Motion_-_12kgp-Tennis_720p.mp4 (= sinner.webm, sinner12.webm, sinner15.webm) | **third-party YouTube video, not ours** | **never training data; never committed to the repo; private debugging only** |

| IMG_1460.mp4 (behind the player), IMG_6490.mp4 (side/front, from the stands) | architect's own phone recordings at tournaments, added 2026-12-21 (the architect: "recorded from the back" / "recorded from the side"). In `/home/user/raw-footage/` with checksums | training/eval OK (privacy line below) |
| CLAY_side.mp4 (contains IMG_1460 as its last 16 s), CLAY_back.mp4 | sent by the architect 2026-12-22; confirmed 2026-12-23: "The clay videos are mine". In `/home/user/raw-footage/` with checksums | training/eval OK (privacy line below) |
| Synthetic balls (ml/ball/far_train.py `synth`) | balls we render ourselves (size, motion blur, washed-out colour of real balls in our own clips) pasted on our own clips | training OK (ours) |

Confirmed 2026-12-17 by the architect: IMG_3904, IMG_6664, IMG_6705, IMG_6768 and the Forehand clips are theirs. Still open: anyone filmed has agreed (privacy), before they enter a training set. IMG_1460 and IMG_6490 show professional players and spectators: the same open point applies before any clip or crop leaves Anglemotion.

## Plan for our own weights
1. **Labels:** our own annotation tool output (frame, ball centre, state: visible / partly visible / not visible). Fix-bar clicks from consenting users can become labels later (needs a consent line in the terms; not done).
2. **Weak labels for pre-training only:** yellow-ball colour positions on our own clips (circular for evaluation, acceptable for training; evaluation uses hand labels only).
3. **Model:** small temporal heatmap network (our design), trained by our own scripts, exported as our own weight file, run in the browser (WebGL/WASM). Details in docs/BALL_BASELINE_2026-12-17.md.
4. **Evaluation:** by video, never by neighbouring frames of one video.
