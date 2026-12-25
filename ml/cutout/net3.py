"""CutNet with three pictures in (now, before, after)"""
import torch,torch.nn as nn
from net import CutNet
class CutNet3(CutNet):
    def __init__(s,old=None):
        super().__init__(); a=s.s0[0].out_channels; d=s.o2.in_channels; s.s0[0]=nn.Conv2d(9,a,3,1,1,bias=False)
        # the difference to the neighbours, seen coarser, enters where the net already looks wider
        s.m=nn.Sequential(nn.Conv2d(6,24,5,2,2,bias=False),nn.BatchNorm2d(24),nn.ReLU(),nn.Conv2d(24,24,3,2,1,groups=1,bias=False),nn.BatchNorm2d(24),nn.ReLU(),nn.Conv2d(24,d,1))
        if old is not None:                              # start from our own round-2 numbers of the same held-out clip
            k=s.state_dict()
            for n,v in old.items():
                if k[n].shape==v.shape: k[n]=v.clone()
            w=torch.zeros_like(k['s0.0.weight']); w[:,:3]=old['s0.0.weight']; w[:,3:]=torch.randn_like(w[:,3:])*.01; k['s0.0.weight']=w
            s.load_state_dict(k); nn.init.zeros_(s.m[-1].weight); nn.init.zeros_(s.m[-1].bias)
    def forward(s,x):
        import torch.nn.functional as F
        up=lambda t:F.interpolate(t,scale_factor=2,mode='bilinear',align_corners=False); c=x[:,:3]
        x0=s.s0(x);x1=s.s1(x0);x2=s.s2(x1)+s.m(torch.cat([(x[:,3:6]-c),(x[:,6:]-c)],1)); x3=s.s3(x2);x4=s.s4(x3)
        x4=x4*torch.sigmoid(s.g(x4.mean((2,3))))[:,:,None,None]
        y=s.d3(up(s.u3(x4))+x3);y2=s.d2(up(s.u2(y))+x2);y=s.d1(up(s.u1(y2))+x1);y=s.d0(up(s.u0(y))+x0)
        return (s.o(y),s.o2(y2)) if s.training else s.o(y)

