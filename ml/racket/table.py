"""distances and honesty of the certainty: table.py S ZOOMTAG clips"""
import sys,json,numpy as np; S,T=sys.argv[1:3]; L=json.load(open(S+"/labels/labels.json")); allp=[]
for c in sys.argv[3].split(","):
    J=json.load(open(f"{S}/runs/{T}3_{c}.pred.json"))["join"]; E=[];V=[];F=[]
    for d in L:
        if d["clip"]!=c: continue
        q=np.array(J[str(d["frame"])],float); V.append(np.nan_to_num(q[:,2])); F.append([f!="h" for f in d["f"]] if "p" in d else [False]*4)
        E.append(np.nan_to_num(np.hypot(*(q[:,:2]-np.array(d["p"])).T)/d["h"],nan=9) if "p" in d else np.full(4,9.))
    E=np.array(E);V=np.array(V);F=np.array(F); allp.append((E,V,F))
    print(T,c,"distance in player heights, median/90%:"," ".join(f"{n} {np.median(E[F[:,j],j]):.3f}/{np.percentile(E[F[:,j],j],90):.3f}" for j,n in enumerate(("handle","throat","centre","tip"))))
E,V,F=[np.concatenate(x) for x in zip(*allp)]; g=E<=.07
for t in(.35,.45,.55,.65,.75,.85): s=V>=t; print(f"shown from {t}: right&shown {np.round(100*(g&s&F).sum(0)/F.sum(0),1)} wrong/100 {np.round(100*(s&~g).sum(0)/len(E),1)}")
for a,b in((0,.3),(.3,.5),(.5,.7),(.7,.8),(.8,.9),(.9,1.01)): s=(V>=a)&(V<b); print(f"certainty {a}-{b}: n {s.sum()} truly right {100*g[s].mean():.0f}%")
