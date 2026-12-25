"""python train.py NAME steps clip,clip,... ; resumable"""
import sys,os,time,numpy as np,torch,torch.nn.functional as F
from net3 import CutNet3 as CutNet; from data10 import Data10 as Data; from common import W
name,steps,clips=sys.argv[1],int(sys.argv[2]),sys.argv[3].split(','); torch.set_num_threads(int(os.environ.get('TH','1'))); B=8
torch.manual_seed(0); old=torch.load(f'{W}/ck_'+name.replace('_p224',os.environ.get('FROM','_aA7'))+'.pt',weights_only=False)['e']; n=CutNet(); n.load_state_dict(old); n=n.to(memory_format=torch.channels_last); ema=CutNet(); ema.load_state_dict(n.state_dict())
wd=[p for p in n.parameters() if p.ndim>1]; nd=[p for p in n.parameters() if p.ndim<=1]
o=torch.optim.AdamW([{'params':wd,'weight_decay':.02},{'params':nd,'weight_decay':0}],lr=3e-3)
ck=f'{W}/ck_{name}.pt'; st=0
if os.path.exists(ck):
    k=torch.load(ck,weights_only=False); n.load_state_dict(k['n']); ema.load_state_dict(k['e']); o.load_state_dict(k['o']); st=k['s']; print('resume',st)
D=Data(clips,seed=1000+st); t0=time.time(); L=[]
def loss(z,t,w):
    b=(F.binary_cross_entropy_with_logits(z,t,reduction='none')*w).sum()/w.sum(); p=torch.sigmoid(z); m=(w>0).float()
    i=(p*t*m).sum((2,3)); return b+.7*(1-(2*i+30)/(((p+t)*m).sum((2,3))+30)).mean()
for s in range(st,steps):
    lr=5e-4*min(1,(s+1)/150)*(.5+.5*np.cos(np.pi*s/steps))+1e-5
    for g in o.param_groups: g['lr']=lr
    b=[D.one() for _ in range(B)]
    x=torch.from_numpy(np.stack([q[0] for q in b])).permute(0,3,1,2).float().div(127.5).sub(1).contiguous(memory_format=torch.channels_last)
    t=torch.from_numpy(np.stack([q[1] for q in b])); w=torch.from_numpy(np.stack([q[2] for q in b]).astype(np.float32))
    n.train(); z,z4=n(x); l=loss(z,t,w)+.3*loss(z4,F.avg_pool2d(t,4),F.avg_pool2d(w,4))
    o.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(n.parameters(),2.); o.step(); L.append(l.item())
    d=min(.998,(s+1)/(s+20))
    with torch.no_grad():
        for a,c in zip(ema.state_dict().values(),n.state_dict().values()):
            a.lerp_(c,1-d) if a.is_floating_point() else a.copy_(c)
    if (s+1)%50==0: print(name,s+1,round(float(np.mean(L[-50:])),4),round((time.time()-t0)/(s+1-st),2),'s/step',flush=True)
    if (s+1)%250==0 or s+1==steps:
        torch.save({'n':n.state_dict(),'e':ema.state_dict(),'o':o.state_dict(),'s':s+1},ck+'.t'); os.replace(ck+'.t',ck)

