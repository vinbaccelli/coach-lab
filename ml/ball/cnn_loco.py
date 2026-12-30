"""Experiment: our own tiny 3-frame CNN ball verifier, leave-one-clip-out, vs the shipped boosted trees (AUC 0.949).
Own code, own weights, trained from our own hand labels. PyTorch is tooling only (BSD).
usage: python cnn_loco.py patches.npz [epochs]
"""
import sys, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from sklearn.metrics import roc_auc_score

torch.set_num_threads(4); torch.manual_seed(0); np.random.seed(0)
d = np.load(sys.argv[1]); EP = int(sys.argv[2]) if len(sys.argv) > 2 else 40
P = d['P'].astype(np.float32) / 255.0            # N,3,48,48,3
N = len(P); X = P.transpose(0, 1, 4, 2, 3).reshape(N, 9, 48, 48)   # frames*rgb as channels
y = (d['y'] == 1).astype(np.float32); clip = d['clip']


class Net(nn.Module):
    def __init__(s):
        super().__init__()
        def blk(i, o, st): return nn.Sequential(nn.Conv2d(i, o, 3, st, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
        s.f = nn.Sequential(blk(9 + 6, 24, 1), blk(24, 32, 2), blk(32, 48, 2), blk(48, 64, 2))
        s.o = nn.Linear(64, 1)
    def forward(s, x):
        # add the two frame differences explicitly (motion is the main cue)
        a, b, c = x[:, 0:3], x[:, 3:6], x[:, 6:9]
        x = torch.cat([x, c - b, b - a], 1)
        return s.o(s.f(x).mean((2, 3))).squeeze(1)


def aug(xb):
    n = xb.shape[0]
    out = torch.empty(n, 9, 32, 32)
    for i in range(n):
        dx, dy = np.random.randint(0, 17, 2)
        t = xb[i, :, dy:dy + 32, dx:dx + 32]
        if np.random.rand() < .5: t = t.flip(2)
        if np.random.rand() < .5: t = t.flip(1)
        t = t * (0.7 + 0.6 * np.random.rand()) + (np.random.rand() - .5) * 0.15
        out[i] = t
    return out


def centre(xb): return xb[:, :, 8:40, 8:40]


def fit(tr):
    m = Net(); opt = torch.optim.AdamW(m.parameters(), 3e-3, weight_decay=1e-3)
    Xt = torch.from_numpy(X[tr]); yt = torch.from_numpy(y[tr])
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 6e-3, total_steps=EP * ((len(tr) + 63) // 64))
    pw = torch.tensor((1 - yt.mean()) / yt.mean())
    for ep in range(EP):
        m.train(); perm = torch.randperm(len(tr))
        for k in range(0, len(tr), 64):
            ix = perm[k:k + 64]
            loss = F.binary_cross_entropy_with_logits(m(aug(Xt[ix])), yt[ix], pos_weight=pw)
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
    return m


@torch.no_grad()
def predict(m, ix):
    m.eval(); xs = torch.from_numpy(X[ix]); r = 0
    for f1 in (False, True):
        for f2 in (False, True):
            t = centre(xs)
            if f1: t = t.flip(2)
            if f2: t = t.flip(3)
            r = r + torch.sigmoid(m(t))
    return (r / 4).numpy()


t0 = time.time(); pred = np.zeros(N)
for c in sorted(set(clip)):
    te = np.where(clip == c)[0]; tr = np.where(clip != c)[0]
    m = fit(tr); pred[te] = predict(m, te)
    print(f'{c:8s} n={len(te):3d} pos={int(y[te].sum()):3d} AUC={roc_auc_score(y[te], pred[te]):.3f}  ({time.time()-t0:.0f}s)', flush=True)
print('POOLED LOCO AUC', round(roc_auc_score(y, pred), 4), ' (shipped trees 0.949, finder score 0.856)')
np.save(sys.argv[1].replace('.npz', '_cnnpred.npy'), pred)
