"""The "same source?" model (lib/analytics/sound/sourceModel.ts), trained from zero: how much the hits of ONE player on one court differ among
themselves, against how much players and courts differ. Clean recordings only, never mixed ones.

  python3 ml/sound/source.py <folder> <file to write>

<folder> as in train.py (private, never committed): clicks.json and truth.json. Prints, with the tested clip left out, how many hits of the same
player are recognised from five others and how many of other courts are taken for them.
"""
import json, sys
import numpy as np
from train import labels, HIT

KEEP = 8  # directions


def points(o):
    b = np.array(o['bands'])
    return np.r_[b - b.mean(), o['decay'], o['loud'], o['crest'], min(o['attack'], 20)]


def fit(sources):
    within = sum((x - x.mean(0)).T @ (x - x.mean(0)) for x in sources) / sum(len(x) - 1 for x in sources)
    within = .8 * within + .2 * np.diag(np.diag(within))
    m = np.array([x.mean(0) for x in sources])
    mean = m.mean(0)
    between = (m - mean).T @ (m - mean) / (len(m) - 1)
    between = .7 * between + .3 * np.diag(np.diag(between))
    inv = np.linalg.inv(np.linalg.cholesky(within))
    e, u = np.linalg.eigh(inv @ between @ inv.T)
    k = np.argsort(-e)[:KEEP]
    return mean, u[:, k].T @ inv, np.maximum(e[k], .05)


def likeness(model, x, own):
    mean, T, l = model
    z, a, n = (x - mean) @ T.T, (own - mean) @ T.T, len(own)
    rest = l / (n * l + 1)
    return (-.5 * (z - n * rest * a.mean(0)) ** 2 / (1 + rest) - .5 * np.log(1 + rest) + .5 * z ** 2 / (1 + l) + .5 * np.log(1 + l)).sum(1)


if __name__ == '__main__':
    folder, target = sys.argv[1], sys.argv[2]
    clicks, truth = json.load(open(folder + '/clicks.json')), json.load(open(folder + '/truth.json'))
    S = {}
    for c, on in clicks.items():
        if 'hits' not in truth.get(c, {}):
            continue
        lab, t = labels(on, truth[c]), np.array([o['t'] for o in on])
        near = np.median([min((o['t'] - h['t'] for o in on if 0 <= o['t'] - h['t'] < .13), default=.035) for h in truth[c]['hits'] if h['who'] == 'near'])
        for who in ('near', 'far'):
            at = [h['t'] + near + (.07 if who == 'far' else 0) for h in truth[c]['hits'] if h['who'] == who]
            x = [points(o) for o, l in zip(on, lab) if l == HIT and at and min(abs(o['t'] - a) for a in at) < .035]
            if len(x) >= 3:
                S[c, who] = np.array(x)
    rng = np.random.default_rng(0)
    for k, x in S.items():
        if len(x) < 7:
            continue
        same, other = [], []
        for _ in range(20):
            i = rng.permutation(len(x))
            same += list(likeness(fit([v for q, v in S.items() if q[0] != k[0]]), x[i[5:]], x[i[:5]]) > 0)
            for q in S:
                if q[0] != k[0]:
                    other += list(likeness(fit([v for r, v in S.items() if r[0] not in (k[0], q[0])]), S[q], x[i[:5]]) > 0)
        print(k, f'same player {np.mean(same):.2f}  other courts {np.mean(other):.2f}')
    mean, T, l = fit(list(S.values()))
    row = lambda v, d: '[' + ', '.join(repr(round(float(a), d)) for a in v) + ']'
    open(target, 'w').write("import type { SourceModel } from '@/lib/analytics/sound/ours';\n\n/** Made by ml/sound/source.py. Order: 8 bands, 4 decays, loud, crest, attack. */\n"
                            'export const SOURCE_MODEL: SourceModel = {\n  mean: ' + row(mean, 4) + ',\n  T: [\n' + ''.join('    ' + row(r, 5) + ',\n' for r in T) + '  ],\n  between: ' + row(l, 3) + ',\n};\n')
