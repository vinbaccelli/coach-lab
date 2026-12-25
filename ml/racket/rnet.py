"""Our own small racket model (4 points: handle end, throat, head centre, tip). Own design, weights from zero.
In: five colour pictures (frames -3,-1,0,+1,+3) of the near player, one window of 2.2 player heights, 224x224, area-shrunk.
Out: per point a 56x56 map plus one 'not visible' number; softmax gives an honest share of belief."""
import torch,torch.nn as nn,torch.nn.functional as F
OFF=(-3,-1,0,1,3); Z=224; O=56; VIEW=2.2; ZOOM=1.25; TOL=0.07
class DS(nn.Module):
    def __init__(s,c,k=5,e=1.5):
        super().__init__(); m=int(c*e)
        s.a=nn.Conv2d(c,c,k,1,k//2,groups=c,bias=False); s.b=nn.BatchNorm2d(c); s.c=nn.Conv2d(c,m,1); s.d=nn.Conv2d(m,c,1,bias=False); s.e=nn.BatchNorm2d(c)
    def forward(s,x): return x+s.e(s.d(F.relu(s.c(s.b(s.a(x))),True)))
def dn(i,o): return nn.Sequential(nn.Conv2d(i,i,4,2,1,groups=i,bias=False),nn.Conv2d(i,o,1,bias=False),nn.BatchNorm2d(o),nn.ReLU(True))
class Net(nn.Module):
    def __init__(s,w=(24,40,64,96,112)):
        super().__init__(); a,b,c,d,e=w
        s.s=nn.Sequential(nn.Conv2d(15,a,5,2,2,bias=False),nn.BatchNorm2d(a),nn.ReLU(True))
        s.d1=nn.Sequential(dn(a,b),DS(b),DS(b)); s.d2=nn.Sequential(dn(b,c),DS(c),DS(c)); s.d3=nn.Sequential(dn(c,d),DS(d),DS(d)); s.d4=nn.Sequential(dn(d,e),DS(e),DS(e))
        s.u3=nn.Conv2d(e,d,1); s.r3=DS(d); s.u2=nn.Conv2d(d,c,1); s.r2=DS(c); s.u1=nn.Conv2d(c,b,1); s.r1=nn.Sequential(DS(b),DS(b))
        s.h=nn.Conv2d(b,5,1); s.n=nn.Linear(e+b,4)
    def forward(s,x):
        x1=s.d1(s.s(x)); x2=s.d2(x1); x3=s.d3(x2); x4=s.d4(x3)
        up=lambda t:F.interpolate(t,scale_factor=2,mode='bilinear',align_corners=False)
        y=s.r3(x3+up(s.u3(x4))); y=s.r2(x2+up(s.u2(y))); y=s.r1(x1+up(s.u1(y)))
        m=s.h(y); no=s.n(torch.cat([x4.mean((2,3)),y.amax((2,3))],1))
        return torch.cat([m[:,:4].flatten(2),no[:,:,None]],2), m[:,4]
