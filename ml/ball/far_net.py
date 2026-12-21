"""The far-ball network (own architecture): shared by far_train.py and far_score.py."""
import torch, torch.nn as nn


class Net(nn.Module):
    def __init__(s):
        super().__init__()
        def blk(i, o, st): return nn.Sequential(nn.Conv2d(i, o, 3, st, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
        s.f = nn.Sequential(blk(15, 16, 1), blk(16, 24, 1), blk(24, 32, 2), blk(32, 48, 2))
        s.o = nn.Linear(48, 1)
    def forward(s, x):
        a, b, c = x[:, 0:3], x[:, 3:6], x[:, 6:9]
        return s.o(s.f(torch.cat([x, c - b, b - a], 1)).mean((2, 3))).squeeze(1)
