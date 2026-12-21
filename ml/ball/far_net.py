"""The far-ball network (own architecture): shared by far_train.py, far_score.py and far_export.py.
`ch` = the channels of its four 3x3 conv blocks (strides 1, 1, 2, 2); FAR_CH env picks them, e.g. "8,12,16,24"."""
import os
import torch, torch.nn as nn

DEFAULT_CH = tuple(int(c) for c in os.environ.get('FAR_CH', '16,24,32,48').split(','))
STRIDES = (1, 1, 2, 2)


class Net(nn.Module):
    def __init__(s, ch=None):
        super().__init__()
        ch = tuple(ch or DEFAULT_CH); s.ch = ch
        def blk(i, o, st): return nn.Sequential(nn.Conv2d(i, o, 3, st, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
        ins = (15,) + ch[:-1]
        s.f = nn.Sequential(*[blk(i, o, st) for i, o, st in zip(ins, ch, STRIDES)])
        s.o = nn.Linear(ch[-1], 1)
    def forward(s, x):
        a, b, c = x[:, 0:3], x[:, 3:6], x[:, 6:9]
        return s.o(s.f(torch.cat([x, c - b, b - a], 1)).mean((2, 3))).squeeze(1)
