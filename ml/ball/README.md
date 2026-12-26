# Anglemotion ball model: own data, own training

- `data/samples.json`, `data/labels.json`: our hand labels (1 = ball in flight, 2 = ball lying/held, 0 = not a ball) for candidates found in our own recordings (`/home/user/raw-footage`, never in git). `data/labels.py` is how they were entered.
- `make_label_sheets.js`: draws the labelling sheets (3 pictures 4 frames apart around each candidate).
- `dump_features.ts`: the app's own `ballFeatures` for every labelled sample (run with tsx).
- `crossval.py`: leave-one-clip-out comparison; `train.py`: trains and writes `lib/analytics/ball/ballVerifierWeights.ts`.
Tooling only needs numpy + scikit-learn (BSD) on a developer machine; nothing third-party is shipped. See docs/BALL_MODEL_OWNERSHIP.md.
