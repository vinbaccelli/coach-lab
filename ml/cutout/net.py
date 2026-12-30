"""CutNet: our own small cut-out network. Encoder/decoder with separable convolutions, a wide-view
middle, and full-resolution detail features so that a thin racket frame survives. Trained from zero."""
import torch,torch.nn as nn,torch.nn.functional as F
class Sep(nn.Module):
    def __init__(s,i,o,st=1,d=1,k=3):
        super().__init__(); s.dw=nn.Conv2d(i,i,k,st,d*(k//2),d,groups=i,bias=False); s.b1=nn.BatchNorm2d(i)
        s.pw=nn.Conv2d(i,o,1,bias=False); s.b2=nn.BatchNorm2d(o); s.r=(i==o and st==1)
    def forward(s,x):
        y=s.b2(s.pw(F.relu(s.b1(s.dw(x))))); return F.relu(y+x if s.r else y)
class CutNet(nn.Module):
    def __init__(s,c=(12,24,48,80,128)):
        super().__init__(); a,b,d,e,f=c
        s.s0=nn.Sequential(nn.Conv2d(3,a,3,1,1,bias=False),nn.BatchNorm2d(a),nn.ReLU())
        s.s1=nn.Sequential(nn.Conv2d(a,b,3,2,1,bias=False),nn.BatchNorm2d(b),nn.ReLU(),Sep(b,b))
        s.s2=nn.Sequential(Sep(b,d,2),Sep(d,d),Sep(d,d))
        s.s3=nn.Sequential(Sep(d,e,2,k=5),Sep(e,e),Sep(e,e),Sep(e,e))
        s.s4=nn.Sequential(Sep(e,f,2,k=5),Sep(f,f,d=1,k=5),Sep(f,f,d=2),Sep(f,f,d=3),Sep(f,f,k=5))
        s.g=nn.Linear(f,f)
        s.u3=nn.Conv2d(f,e,1); s.d3=nn.Sequential(Sep(e,e),Sep(e,e)); s.u2=nn.Conv2d(e,d,1); s.d2=nn.Sequential(Sep(d,d),Sep(d,d))
        s.u1=nn.Conv2d(d,b,1); s.d1=nn.Sequential(Sep(b,b),Sep(b,b)); s.u0=nn.Conv2d(b,a,1); s.d0=nn.Sequential(nn.Conv2d(a,a,3,1,1,bias=False),nn.BatchNorm2d(a),nn.ReLU())
        s.o=nn.Conv2d(a,1,1); s.o2=nn.Conv2d(d,1,1)
    def forward(s,x):
        up=lambda t:F.interpolate(t,scale_factor=2,mode='bilinear',align_corners=False)
        x0=s.s0(x);x1=s.s1(x0);x2=s.s2(x1);x3=s.s3(x2);x4=s.s4(x3)
        x4=x4*torch.sigmoid(s.g(x4.mean((2,3))))[:,:,None,None]
        y=s.d3(up(s.u3(x4))+x3);y2=s.d2(up(s.u2(y))+x2);y=s.d1(up(s.u1(y2))+x1);y=s.d0(up(s.u0(y))+x0)
        return (s.o(y),s.o2(y2)) if s.training else s.o(y)
if __name__=='__main__':
    import time; torch.set_num_threads(1); n=CutNet(); print('numbers',sum(p.numel() for p in n.parameters()))
    n=n.to(memory_format=torch.channels_last); x=torch.rand(12,3,256,256).to(memory_format=torch.channels_last)
    o=torch.optim.AdamW(n.parameters())
    for q in range(4):
        t=time.time(); a,b=n(x); (a.mean()+b.mean()).backward(); o.step(); print(round(time.time()-t,2))

