# Dataset provenance

Records every dataset used to train, fine-tune or evaluate any AngleMotion model. **Not legal advice.**
Classification follows the legal opinion of 2026-12-07.

## Datasets we do NOT use for commercial training

| Dataset | Why | Allowed use |
|---|---|---|
| TrackNet tennis (NCTU) | Broadcast match footage; no dataset licence found | None until rights are clarified in writing |
| RacketVision raw footage and weights | MIT tag on Hugging Face, but footage source unverified and the weights have no licence | None until the authors answer (see `docs/AI_ANALYTICS_EMAIL_RACKETVISION.md`) |
| THETIS | "Freely available for research purposes" | None |
| TenniSet | Match footage, rights unclear | None |

Counsel's advice is that even internal benchmarking with these needs clarification first. Until then we do not
download or use them.

## Datasets we build ourselves

Each release gets a row here before any model is trained on it.

| Dataset version | Recorded | Players (adult only) | Consent form version | Clips | Frame rates | What is labelled | Model(s) trained on it |
|---|---|---|---|---|---|---|---|
| (none yet) | | | | | | | |

Per participant, keep a record of: signed consent (form version, date), withdrawal date if any, which clips are
theirs. A withdrawal must be traceable to the clips, frames and annotations that come from that person
(`docs/AI_ANALYTICS_RECORDING_GUIDE.md`, section 5).
