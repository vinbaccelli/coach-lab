"""Anglemotion ball verifier: train on our own labelled candidates (ml/ball/data) and write lib/analytics/ball/ballVerifierWeights.ts.
Model: 120 boosted depth-2 decision trees (about 15 KB), our choice from a leave-one-clip-out comparison (ml/ball/crossval.py).
Features come from the app's own code (lib/analytics/ball/ballVerifier.ts ballFeatures) dumped to a json by dump_features.ts, so
training and inference see identical numbers. Tooling only: numpy + scikit-learn (BSD) run on a developer machine; the shipped
model is the plain number tables in the output file, evaluated by our own TypeScript.
Usage: python train.py feat_all.json ../../lib/analytics/ball/ballVerifierWeights.ts"""
import json, sys, numpy as np
from sklearn.ensemble import GradientBoostingClassifier
D = json.load(open(sys.argv[1])); X = np.array([d['f'] for d in D]); Y = np.array([d['y'] for d in D])
m = GradientBoostingClassifier(n_estimators=120, max_depth=2, learning_rate=0.08, subsample=0.8, random_state=0).fit(X, Y)
prior = float(np.log(Y.mean() / (1 - Y.mean())))
trees = []
for est in m.estimators_[:, 0]:
    t = est.tree_
    trees.append({'f': t.feature.tolist(), 't': [round(float(v), 8) for v in t.threshold], 'l': t.children_left.tolist(), 'r': t.children_right.tolist(), 'v': [round(float(v[0][0]), 5) for v in t.value]})
open(sys.argv[2], 'w').write(f"""// Written by ml/ball/train.py from {len(Y)} hand-labelled candidates ({int(Y.sum())} ball in play) of Anglemotion's own recordings.
// Boosted decision trees: probability = sigmoid(init + rate * sum of the leaf values). Node arrays: feature (-2 = leaf), threshold, left, right, value.
export const VERIFIER_MODEL = {{ init: {round(float(m.init_.class_prior_[1]) and float(np.log(m.init_.class_prior_[1] / (1 - m.init_.class_prior_[1]))), 5)}, rate: {m.learning_rate}, trees: {json.dumps(trees, separators=(',', ':'))} as Array<{{ f: number[]; t: number[]; l: number[]; r: number[]; v: number[] }}> }};
""")
print('trained on', len(Y), 'samples;', len(trees), 'trees written; prior', prior)
