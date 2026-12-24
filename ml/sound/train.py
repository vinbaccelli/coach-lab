"""The racket-hit and the ground sound models (lib/analytics/sound/hitModel.ts), trained from zero: logistic regression on 18 numbers per click.

  python3 ml/sound/train.py <folder>

<folder> is private and never committed. It holds clicks.json {clip: [onset, ...]} (findOnsets on each clip's sound) and
truth.json {clip: {hits: [{t, who, kind}], bounces: [{t, side, sure}], unclear: [t], otherHits: [t]}} (contacts seen in the pictures).
Prints a test that leaves one clip out at a time, then writes the model trained on all of them.
"""
import json, sys
import numpy as np

HIT, BOUNCE, OTHER, SKIP = 1, 2, 0, -1


def features(clicks):
    """The same numbers as clickFeatures in hitSound.ts."""
    loud = sorted((o['loud'] for o in clicks), reverse=True)
    top = np.mean(loud[:min(len(loud), max(3, len(loud) // 8))])
    out = []
    for o in clicks:
        b = np.array(o['bands'])
        near = max([q['rise'] for q in clicks if q is not o and abs(q['t'] - o['t']) < .3] + [0])
        out.append([o['rise'], o['loud'], o['loud'] - top, *(b - b.mean()), *o['decay'], min(o['attack'], 20), o['crest'], near - o['rise']])
    return np.array(out)


def labels(clicks, truth):
    t = np.array([o['t'] for o in clicks])
    lab = np.zeros(len(t), int)
    delay = {}
    for who in ('near', 'far'):  # how late the sound comes on this clip
        d = [max((o['rise'], o['t'] - h['t']) for o in clicks if 0 <= o['t'] - h['t'] < .2)[1] for h in truth['hits']
             if h['who'] == who and any(0 <= o['t'] - h['t'] < .2 for o in clicks)]
        delay[who] = float(np.median(d)) if d else delay.get('near', .03) + .07
    for b in truth['bounces']:
        d = np.abs(t - b['t'] - delay[b['side']])
        if d.min() < .045:
            lab[d.argmin()] = BOUNCE if b['sure'] == 'high' else SKIP
    for i, x in enumerate(t):
        if any(0 < x - h['t'] - delay[h['who']] < .13 for h in truth['hits']) or any(abs(x - u - .08) < .4 for u in truth['unclear'] + truth['otherHits']):
            lab[i] = SKIP
    for h in truth['hits']:
        d = np.abs(t - h['t'] - delay[h['who']])
        if d.min() < .045:
            lab[d.argmin()] = HIT
    return lab


def fit(X, y, l2=3., steps=60):
    mean, std = X.mean(0), X.std(0)
    w = np.where(y == 1, .5 / y.mean(), .5 / (1 - y.mean()))
    Z = np.c_[(X - mean) / std, np.ones(len(X))]
    b, R = np.zeros(Z.shape[1]), np.eye(Z.shape[1]) * l2
    R[-1, -1] = 1e-6
    for _ in range(steps):
        p = 1 / (1 + np.exp(-Z @ b))
        s = np.linalg.solve((Z * (w * p * (1 - p))[:, None]).T @ Z + R, Z.T @ (w * (p - y)) + R @ b)
        b -= s
        if np.abs(s).max() < 1e-6:
            break
    return mean, std, b


def main(folder):
    clicks, truth = (json.load(open(f'{folder}/{n}.json')) for n in ('clicks', 'truth'))
    X = {c: features(clicks[c]) for c in clicks if truth.get(c, {}).get('hits')}
    Y = {c: labels(clicks[c], truth[c]) for c in X}

    def model(what, against, clips, l2):
        """`what` against the sounds in `against`: a test that leaves one clip out at a time, then the model on all of them."""
        use = {c: np.isin(Y[c], [what, *against]) for c in clips}
        pick = lambda cs: (np.concatenate([X[c][use[c]] for c in cs]), np.concatenate([(Y[c][use[c]] == what) * 1. for c in cs]))
        for c in clips:
            mean, std, b = fit(*pick([k for k in clips if k != c]), l2)
            p = 1 / (1 + np.exp(-(np.c_[(X[c] - mean) / std, np.ones(len(X[c]))] @ b))) > .5
            print(f'  {c}: ' + ', '.join(f'{n} {int(p[Y[c] == v].sum())}/{int((Y[c] == v).sum())}' for n, v in (('hits', HIT), ('landings', BOUNCE), ('other sounds', OTHER))))
        return fit(*pick(clips), l2)

    print('taken for a racket hit:')
    hit = model(HIT, [BOUNCE, OTHER], list(X), 3.)
    print('taken for the ground (hits are left out: they are known by then):')
    ground = model(BOUNCE, [OTHER], [c for c in X if (Y[c] == BOUNCE).any()], 6.)
    r = lambda v: '[' + ', '.join(f'{q:.4g}' for q in v) + ']'
    body = lambda m: f'{{\n  mean: {r(m[0])},\n  std: {r(m[1])},\n  w: {r(m[2][:-1])},\n  b: {m[2][-1]:.4g},\n}};\n'
    with open('lib/analytics/sound/hitModel.ts', 'w') as f:
        f.write("/** Written by ml/sound/train.py from the owner's clips; do not edit by hand. */\nimport type { HitModel } from '@/lib/analytics/sound/hitSound';\n"
                f'export const HIT_MODEL: HitModel = {body(hit)}'
                '/** The ball on the ground against the other sounds (footsteps, neighbours). */\n'
                f'export const GROUND_MODEL: HitModel = {body(ground)}')


if __name__ == '__main__':
    main(sys.argv[1])
