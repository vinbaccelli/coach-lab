"""wide net -> up to 3 places -> zoom net on each -> one joined racket. usage: test3.py S WIDE ZOOM clip [lam none start]"""
import sys,json,time,pickle,os; S,A,Zt,c=sys.argv[1:5]; sys.path.insert(0,S+"/code")
import torch; from rnet import *; from data import *; from ev import *; import join as J
torch.set_num_threads(int(os.environ.get("TH","1"))); lab=json.load(open(S+"/labels/labels.json"))
J.RAT=tuple(np.round(J.fit_ratio([d for d in lab if d["clip"] not in("3904",c)]),3)); C=Clip(S,c)
fold=c if c!="3904" else "ALL"; pk=f"{S}/runs/{A}+{Zt}_{c}.maps3"
def load(t): n=Net(); k=torch.load(f"{S}/runs/{t}_{fold}.pt"); n.load_state_dict(k["ema"]); return n,k["st"]
nA,sA=load(A); nZ,sZ=load(Zt); seg={}
for d in lab:
    if d["clip"]==c: seg.setdefault(d["stroke"],[]).append(d["frame"])
D={}; old=pickle.load(open(pk,"rb")) if os.path.exists(pk) else None
if old and old[0]==(sA,sZ): D=old[1]
else:
    for s,fr in seg.items():
        fr=list(range(max(0,min(fr)-3),min(C.N,max(fr)+4))); P,Q=infer(nA,C,fr,maps=True); cc=[J.centres(q,window(C,n),C.h[n],mid=C.C[n]) or [C.C[n]] for n,q in zip(fr,Q)]; W=[[] for _ in fr]
        for k in range(3):
            I=[i for i in range(len(fr)) if len(cc[i])>k]
            if I:
                P2,Q2=infer(nZ,C,[fr[i] for i in I],maps=True,view=ZOOM,ctr={fr[i]:cc[i][k] for i in I})
                for i,p,q in zip(I,P2,Q2): W[i].append((q,mat(*cc[i][k],ZOOM*C.h[fr[i]],2*Z),p))
        D[s]=(fr,Q,W)
    pickle.dump(((sA,sZ),D),open(pk,"wb"))
if __name__=="__main__":
    best={}
    for lam in(0,.15):
        for none in(-9,):
            j={};r={}
            for s,(fr,Q,W) in D.items():
                cs=[J.low(J.merge([w[:2] for w in ws],C.h[n],40,(q,window(C,n)),lam),C.C[n],C.h[n]) for n,q,ws in zip(fr,Q,W)]; j.update(zip(fr,J.join(None,None,[C.h[n] for n in fr],fr,cs=cs,none=none*(1+lam))))
                r.update({n:(np.c_[a[0][1],a[0][2]] if a else np.full((4,3),np.nan)) for n,a in zip(fr,cs)})
            if none==-9: print(c,"lam",lam,"      raw ",line(score(r,lab,c)))
            print(c,"lam",lam,"none",none,"join",line(score(j,lab,c,.45)),flush=True)
            if lam==.15 and none==-9: json.dump({"raw":{n:np.round(v,3).tolist() for n,v in r.items()},"join":{n:np.round(v,3).tolist() for n,v in j.items()}},open(f"{S}/runs/{Zt}3_{c}.pred.json","w"))
