import json,sys,numpy as np,torch
from rnet import *; from data import *
yy,xx=np.mgrid[0:O,0:O]
def decode(pr,view=VIEW):  # pr: 4 x (O*O+1) belief -> 4x3 (x,y in cells, certainty = belief inside the tolerance circle)
    import cv2
    out=np.zeros((4,3)); R=TOL*O/view
    for j in range(4):
        m=pr[j,:-1].reshape(O,O).astype(np.float32); b=cv2.GaussianBlur(m,(0,0),1.,borderType=cv2.BORDER_CONSTANT); k=b.argmax(); y,x=divmod(k,O)
        d=(xx-x)**2+(yy-y)**2; w=m*(d<=6.3); t=w.sum()+1e-9; px,py=(w*xx).sum()/t,(w*yy).sum()/t
        out[j]=px,py,m[(xx-px)**2+(yy-py)**2<=R*R*1.15].sum()
    return out
MAPS=np.float16  # the belief maps are kept small while scoring; export_web.py asks for full precision
def infer(net,C,fr,tta=True,maps=False,bs=32,view=VIEW,ctr=None):
    net.eval(); P=[];Q=[]
    with torch.no_grad():
        for i in range(0,len(fr),bs):
            Ms=[window(C,n,view) if ctr is None else mat(*ctr[n],view*C.h[n],2*Z) for n in fr[i:i+bs]]; x=torch.from_numpy(np.stack([stack(C,n,M) for n,M in zip(fr[i:i+bs],Ms)]).astype(np.float32).transpose(0,3,1,2)/64.-2)
            p=net(x)[0].softmax(2)
            if tta:
                q=net(x.flip(3))[0].softmax(2); q=torch.cat([q[:,:,:-1].reshape(-1,4,O,O).flip(3).flatten(2),q[:,:,-1:]],2); p=(p+q)/2
            for a,M in zip(p.numpy(),Ms):
                d=decode(a,view); I=np.linalg.inv(M); u=(d[:,:2]+.5)/O*2*Z-.5; P.append(np.concatenate([app(I,u),d[:,2:]],1))
                if maps: Q.append(a.astype(MAPS))
    return (np.array(P),np.array(Q)) if maps else np.array(P)
def score(P,lab,clip,thr=.5,fr=None):
    """P: frame -> 4x3 (x,y,certainty; nan = nothing). """
    hit=np.array(HIT[clip]); q=[d for d in lab if d["clip"]==clip]; r={}
    for part in("all","near"):
        ok=np.zeros(4);n=np.zeros(4);wr=np.zeros(4);sh=np.zeros(4);dirs=[];N=0; shd=0; nd=0; oks=np.zeros(4)
        for d in q:
            if part=="near" and np.abs(hit-d["frame"]).min()>9: continue
            N+=1; a=P.get(d["frame"]); a=np.full((4,3),np.nan) if a is None else a; show=np.nan_to_num(a[:,2])>=thr
            if "p" not in d: wr+=show; sh+=show; continue
            t=np.array(d["p"]); e=np.hypot(*(a[:,:2]-t).T)/d["h"]; good=np.nan_to_num(e,nan=9)<=TOL; vis=np.array([c!="h" for c in d["f"]])
            n+=vis; ok+=vis&good; oks+=vis&good&show; wr+=show&~good; sh+=show
            if vis[2]:
                nd+=1
                if np.isfinite(a[[0,3],:2]).all() :
                    u,w=a[3,:2]-a[0,:2],t[3]-t[0]; dirs.append(abs(np.degrees(np.angle(np.exp(1j*(np.arctan2(u[1],u[0])-np.arctan2(w[1],w[0])))))))
        dirs=np.array(dirs) if dirs else np.array([180.])
        r[part]=dict(n=N,found=(100*ok/n).round(1).tolist(),found_shown=(100*oks/n).round(1).tolist(),shown=(100*sh/N).round(1).tolist(),wrong100=(100*wr/N).round(1).tolist(),dir_med=round(float(np.median(dirs)),1),dir15=round(100*float((dirs<=15).sum())/max(nd,1),1))
    return r
def line(r): return " | ".join(f"{k} n{v['n']} found H/T/C/P {v['found']} shown-ok {v['found_shown']} wrong/100 {v['wrong100']} dir med {v['dir_med']} within15 {v['dir15']}%" for k,v in r.items())
