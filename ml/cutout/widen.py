"""our own net made wider; starts out giving exactly the answers of the narrow one"""
import torch,torch.nn as nn
from net import CutNet; from net3 import CutNet3
WIDE=(16,34,68,116,186)
class CutNetW(CutNet3):
    def __init__(s,old=None):
        CutNet.__init__(s,WIDE); a,d=WIDE[0],WIDE[2]; s.s0[0]=nn.Conv2d(9,a,3,1,1,bias=False)
        s.m=nn.Sequential(nn.Conv2d(6,32,5,2,2,bias=False),nn.BatchNorm2d(32),nn.ReLU(),nn.Conv2d(32,32,3,2,1,bias=False),nn.BatchNorm2d(32),nn.ReLU(),nn.Conv2d(32,d,1))
        if old is not None:
            k=s.state_dict(); mods=dict(s.named_modules())
            for n,v in old.items():
                w=k[n].clone(); 
                if v.ndim==0: k[n]=v.clone(); continue
                m=mods[n.rsplit('.',1)[0]]; dw=isinstance(m,nn.Conv2d) and m.groups>1; o=v.shape[0]
                if v.ndim>1 and not dw: w[:o,v.shape[1]:]=0      # old channels do not listen to the new ones yet
                w[tuple(slice(0,q) for q in v.shape)]=v; k[n]=w
            s.load_state_dict(k)
if __name__=='__main__':
    from common import W; old=torch.load(f'{W}/ck_no_IMG_6664_aA7.pt',weights_only=False)['e']
    a=CutNet3(); a.load_state_dict(old); a.eval(); b=CutNetW(old).eval(); x=torch.rand(1,9,320,320)*2-1
    print('numbers',sum(p.numel() for p in b.parameters()),'largest change',float((a(x)-b(x)).abs().max()))

