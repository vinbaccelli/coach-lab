import sys,os,time,json,copy,math,numpy as np,torch,torch.nn.functional as F
S,HO,TAG,STEPS,TH=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),int(sys.argv[5]); sys.path.insert(0,S+"/code")
from rnet import *; from data import *; from ev import infer,score,line
torch.set_num_threads(TH); BS=16
clips=[c for c in("6768","6705","6664","CLAY") if c!=HO]   # 3904 never enters training here
lab=json.load(open(S+"/labels/labels.json")); f=f"{S}/runs/{TAG}_{HO}.pt"
net=Net(); ema=copy.deepcopy(net); op=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=.02); st=0
if os.path.exists(f):
    c=torch.load(f); net.load_state_dict(c["net"]); ema.load_state_dict(c["ema"]); op.load_state_dict(c["op"]); st=c["st"]
elif os.environ.get("INIT") and os.path.exists(os.environ["INIT"].replace("@",HO)):
    c=torch.load(os.environ["INIT"].replace("@",HO)); net.load_state_dict(c["ema"]); ema.load_state_dict(c["ema"])
ZM=TAG.startswith("z"); A=Aug(S,clips,lab,(sum(map(ord,TAG+HO))*9973+st)%2**31,zoom=ZM); torch.manual_seed(st); t0=time.time(); al=0
def ev(): 
    if HO not in HIT: return
    fr=[d["frame"] for d in lab if d["clip"]==HO]; C=Clip(S,HO); ctr=None
    if ZM:  # window placed on the hand label plus a fixed random shift: a progress number only, not a result
        q=np.random.default_rng(1); ctr={d["frame"]:(np.mean([d["p"][0],d["p"][3]],0) if "p" in d else C.C[d["frame"]])+q.uniform(-.15,.15,2)*C.h[d["frame"]] for d in lab if d["clip"]==HO}
    P=infer(ema,C,fr,tta=False,view=ZOOM if ZM else VIEW,ctr=ctr); print(TAG,HO,st,line(score(dict(zip(fr,P)),lab,HO)),flush=True)
while st<STEPS:
    lr=2e-3*min(1,(st+1)/300)*(.02+.98*.5*(1+math.cos(math.pi*st/STEPS))); [g.update(lr=lr) for g in op.param_groups]
    x,T,W,L=map(torch.from_numpy,A.batch(BS)); net.train(); z,m=net(x); ce=-(T*z.log_softmax(2)).sum(2)
    loss=(ce*W).sum()/W.sum()+.3*F.binary_cross_entropy_with_logits(m,L,pos_weight=torch.tensor(8.))
    op.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),2.); op.step(); st+=1; al=al*.99+.01*float(loss.detach()) if al else float(loss.detach())
    d=min(.998,(st+1)/(st+20))
    with torch.no_grad():
        for a,b in zip(ema.state_dict().values(),net.state_dict().values()):
            if a.dtype.is_floating_point: a.lerp_(b,1-d)
            else: a.copy_(b)
    if st%100==0: print(TAG,HO,st,f"{(time.time()-t0)/60:.1f} min loss {al:.3f}",flush=True)
    if st%500==0 or st==STEPS: torch.save(dict(net=net.state_dict(),ema=ema.state_dict(),op=op.state_dict(),st=st),f+".t"); os.replace(f+".t",f)
    if st%1000==0 or st==STEPS: ev()
