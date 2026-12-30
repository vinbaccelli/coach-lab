"""Our own far-ball model (2026-12-21): a very small 3-frame CNN on 20x20 full-resolution patches around the small-ball
finder's candidates. Own architecture, own weights, trained only on our own recordings: real labelled balls + synthetic balls
pasted on our own footage (physical size and motion blur of a ball 10-25 m away) + the finder's clutter as negatives.
Tested on IMG_6664 15-25 s (16 hand-marked far balls), a clip it never trains on. PyTorch is tooling only (BSD).
usage: python far_train.py far.npz [epochs] [synthetic per epoch] [out.pt]
"""
import sys, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from sklearn.metrics import roc_auc_score

torch.set_num_threads(4); torch.manual_seed(0); rng = np.random.default_rng(0)
d = np.load(sys.argv[1]); EP = int(sys.argv[2]) if len(sys.argv) > 2 else 12; NSYN = int(sys.argv[3]) if len(sys.argv) > 3 else 6000
OUT = sys.argv[4] if len(sys.argv) > 4 else None
import os
# The test frames come from raw6664: it is left out of training entirely (FAR_EXCLUDE adds more clips to leave out).
EXCLUDE = ['raw6664'] + [c for c in os.environ.get('FAR_EXCLUDE', '').split(',') if c]
keep = ~np.isin(d['clip'], EXCLUDE)
print('left out of training:', EXCLUDE)
P = d['P'][keep].astype(np.float32) / 255.0; y = d['y'][keep].astype(np.float32); kind = d['kind'][keep]
print('train patches', len(P), 'real balls', int(((kind == 1) & (y == 1)).sum()), 'negatives', int((y == 0).sum()), flush=True)

# Real ball colours (from our own labelled balls): the most ball-coloured pixel near the centre of the newest frame.
pal = []
for p in P[(kind == 1) & (y == 1)]:
    c = p[2, 10:14, 10:14].reshape(-1, 3); s = (c[:, 0] + c[:, 1]) / 2 - c[:, 2]; pal.append(c[np.argmax(s)])
pal = np.array(pal)
bgs = P[(kind == 2) | (kind == 0)]   # backgrounds to paste on: random places and the finder's clutter

YY, XX = np.mgrid[0:24, 0:24].astype(np.float32)


def synth(n):
    """n synthetic far balls: radius 0.6-2.2 px, 1-18 px of motion per lag, motion blur, washed-out real ball colours."""
    out = bgs[rng.integers(0, len(bgs), n)].copy()
    for i in range(n):
        c = np.array([11.5, 11.5]) + rng.uniform(-1.5, 1.5, 2)
        m = rng.uniform(1, 18); th = rng.uniform(0, 2 * np.pi); v = m * np.array([np.cos(th), np.sin(th)])
        r = rng.uniform(0.6, 2.2); blur = rng.uniform(0, min(8, 0.8 * m)); a = rng.uniform(0.55, 1.0)
        col = pal[rng.integers(len(pal))] * rng.uniform(0.85, 1.15)
        wash = rng.uniform(0, 0.45)
        for j in range(3):
            pos = c - (2 - j) * v
            alpha = np.zeros((24, 24), np.float32)
            for u in np.linspace(-0.5, 0.5, 7):
                q = pos + u * blur * v / m
                dd = np.sqrt((XX - q[0]) ** 2 + (YY - q[1]) ** 2)
                alpha += np.clip(r + 0.5 - dd, 0, 1)
            alpha = (alpha / 7)[..., None] * a
            bgm = out[i, j].reshape(-1, 3).mean(0)
            cc = np.clip((1 - wash) * col + wash * bgm, 0, 1)
            out[i, j] = out[i, j] * (1 - alpha) + cc * alpha
        out[i] += rng.normal(0, 0.012, out[i].shape).astype(np.float32)
    return np.clip(out, 0, 1)


def to_x(p):  # (n,3,24,24,3) -> (n,9,24,24)
    return torch.from_numpy(np.ascontiguousarray(p.transpose(0, 1, 4, 2, 3).reshape(len(p), 9, 24, 24)))


import importlib.util as _u
_sp = _u.spec_from_file_location("far_net", __file__.replace("far_train.py", "far_net.py")); _fn = _u.module_from_spec(_sp); _sp.loader.exec_module(_fn)
Net = _fn.Net


def aug(xb):
    n = xb.shape[0]; out = torch.empty(n, 9, 20, 20)
    for i in range(n):
        dx, dy = rng.integers(0, 5, 2); t = xb[i, :, dy:dy + 20, dx:dx + 20]
        if rng.random() < .5: t = t.flip(2)
        if rng.random() < .5: t = t.flip(1)
        out[i] = t * (0.75 + 0.5 * rng.random()) + (rng.random() - .5) * 0.12
    return out


real_pos = P[(kind == 1) & (y == 1)]; negs = P[y == 0]
m = Net(); opt = torch.optim.AdamW(m.parameters(), 2e-3, weight_decay=1e-3)
t0 = time.time()
for ep in range(EP):
    sp = synth(NSYN)
    Xp = np.concatenate([sp, np.repeat(real_pos, 6, 0)]); Xn = negs[rng.choice(len(negs), min(len(negs), 3 * len(Xp)), replace=False)]
    X = to_x(np.concatenate([Xp, Xn])); Y = torch.cat([torch.ones(len(Xp)), torch.zeros(len(Xn))])
    perm = torch.randperm(len(X)); m.train(); tot = 0
    for k in range(0, len(X), 128):
        ix = perm[k:k + 128]
        loss = F.binary_cross_entropy_with_logits(m(aug(X[ix])), Y[ix], pos_weight=torch.tensor(len(Xn) / len(Xp)))
        opt.zero_grad(); loss.backward(); opt.step(); tot += float(loss) * len(ix)
    print(f'epoch {ep + 1}/{EP} loss {tot / len(X):.4f} ({time.time() - t0:.0f}s)', flush=True)


@torch.no_grad()
def score(p):
    m.eval(); x = to_x(p.astype(np.float32) / 255.0)[:, :, 2:22, 2:22]; r = 0
    for f1 in (False, True):
        for f2 in (False, True):
            t = x
            if f1: t = t.flip(2)
            if f2: t = t.flip(3)
            r = r + torch.sigmoid(m(t))
    return (r / 4).numpy()


TP, Ty, Tf, Tin, Ts = d['TP'], d['Ty'], d['Tf'], d['Tin'], d['Ts']
p = np.concatenate([score(TP[k:k + 2048]) for k in range(0, len(TP), 2048)])
offered = (Ty != 2)
inT = (Tin == 1) & offered
print('\n== IMG_6664 15-25 s, far court (never trained on) ==')
if (Ty[inT] == 1).any():
    print(f'AUC, candidates in the 16 far-ball frames: model {roc_auc_score(Ty[inT] == 1, p[inT]):.3f}  finder score {roc_auc_score(Ty[inT] == 1, Ts[inT]):.3f}')
negall = offered & (Ty == 0)
print(f'the true ball (all 16 frames, offered or not) vs every other candidate: AUC model {roc_auc_score(np.r_[np.ones((Ty == 2).sum()), np.zeros(negall.sum())], np.r_[p[Ty == 2], p[negall]]):.3f}')
top_m = top_f = 0; frames_off = 0
for f in sorted(set(Tf[Tin == 1])):
    sel = (Tf == f) & offered
    if not sel.any() or not (Ty[sel] == 1).any():
        continue
    frames_off += 1
    top_m += int(Ty[sel][np.argmax(p[sel])] == 1); top_f += int(Ty[sel][np.argmax(Ts[sel])] == 1)
print(f'frames where the finder offered the ball: {frames_off} of 16; the top candidate is the ball: model {top_m}, finder score {top_f}')
# How much clutter passes at a threshold that keeps the true balls.
thr = np.sort(p[Ty == 2])[::-1][min(7, (Ty == 2).sum() - 1)]  # keeps 8 of 16 true balls
fp_per_frame = (p[negall] >= thr).sum() / len(set(Tf[negall]))
print(f'at the threshold that keeps 8 of 16 true balls ({thr:.3f}): {fp_per_frame:.2f} clutter candidates per frame pass (was {negall.sum() / len(set(Tf[negall])):.1f} per frame before)')
for f in sorted(set(Tf[Tin == 1])):
    sel = (Tf == f) & offered; tb = (Tf == f) & (Ty == 2)
    rank = int((p[sel] > p[tb][0]).sum()) + 1 if tb.any() else -1
    print(f'  frame {f}: true ball p={p[tb][0]:.3f}, rank {rank} of {sel.sum() + 1}')
if OUT:
    torch.save(m.state_dict(), OUT); print('saved', OUT)
