"""One exam: wide net, up to 3 places, zoom net on each, joined over time as in the app (test3.py without its stored maps).
usage: python exam.py S clip[,clip] WIDE ZOOM      each net: a checkpoint (.pt) or our packed weights (.npz)"""
import sys,json,os; S,cl,A,B=sys.argv[1:5]; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import torch; from rnet import *; from data import *; from ev import *; import join as J; from pack import unpack
torch.set_num_threads(int(os.environ.get("TH","2"))); import glob; X=[d for f in glob.glob(os.path.dirname(os.path.abspath(__file__))+"/labels/exam_*.json") for d in json.load(open(f))]; lab=json.load(open(S+"/labels/labels.json"))+X; rat=[d for d in lab if d["clip"] not in("3904","6490","grassexam")]; J.RAT=tuple(np.round(J.fit_ratio(rat),3))
def net(f): n=Net(); n.load_state_dict(unpack(dict(np.load(f))) if f.endswith(".npz") else torch.load(f)["ema"]); return n
nA,nB=net(A),net(B)
for c in cl.split(","):
    C=Clip(S,c); seg={}; j={}
    for d in lab:
        if d["clip"]==c: seg.setdefault(d["stroke"],[]).append(d["frame"])
    for fr in seg.values():
        fr=list(range(max(0,min(fr)-3),min(C.N,max(fr)+4))); _,Q=infer(nA,C,fr,maps=True); cc=[J.centres(q,window(C,n),C.h[n],mid=C.C[n]) or [C.C[n]] for n,q in zip(fr,Q)]; W=[[] for _ in fr]
        for k in range(3):
            I=[i for i in range(len(fr)) if len(cc[i])>k]
            if I:
                _,Q2=infer(nB,C,[fr[i] for i in I],maps=True,view=ZOOM,ctr={fr[i]:cc[i][k] for i in I})
                for i,q in zip(I,Q2): W[i].append((q,mat(*cc[i][k],ZOOM*C.h[fr[i]],2*Z)))
        cs=[J.low(J.merge(ws,C.h[n],40,(q,window(C,n)),.15),C.C[n],C.h[n]) for n,q,ws in zip(fr,Q,W)]; j.update(zip(fr,J.join(None,None,[C.h[n] for n in fr],fr,cs=cs,none=-9*1.15)))
    print(c,os.path.basename(A),os.path.basename(B),line(score(j,lab,c,.45)),flush=True)
