"""Cuts the pictures the trainer needs: a square of 3 player heights (as in the app, lib/racket/source.ts) around the player, only near the marked strokes.
usage: python prepare.py S clip video.mp4 players.json     (players.json from players.mts; S/labels/labels.json must exist)
Out: S/data/{clip}_x.npy (kept pictures x 448 x 448 x 3, blue-green-red) and S/data/{clip}_t.npz (F = their picture numbers, C middle of the player, h height, k half side)."""
import sys,json,os,cv2,numpy as np
S,c,video,pl=sys.argv[1:5]; PX=448; J=json.load(open(pl)); lab=[d for d in json.load(open(S+"/labels/labels.json")) if d["clip"]==c]; os.makedirs(S+"/data",exist_ok=True)
F=np.array(sorted(int(n) for n in J["at"])); P=np.array([J["at"][str(n)] for n in F],float); N=int(F[-1])+1; fr=np.arange(N)
C=np.round(np.c_[np.interp(fr,F,P[:,0]),np.interp(fr,F,P[:,1])])
# the older clips keep the height they were marked with; the newer ones have only a rough guess there, so the skeleton's height counts
if c in("6768","6705","6664","3904"): h=np.full(N,float(lab[0]["h"]))
elif c=="CLAY": h=np.interp(fr,[2400,2470],[164,215])
else:
    h=np.full(N,np.nan)
    for a,b,v in J["heights"]: h[a:b+1]=v
    h=np.interp(fr,fr[np.isfinite(h)],h[np.isfinite(h)])
k=int(round(1.5*np.max(h[F]))); X=np.lib.format.open_memmap(f"{S}/data/{c}_x.part.npy","w+",np.uint8,(len(F),PX,PX,3)); v=cv2.VideoCapture(video); n=-1; got=0
for i,f in enumerate(F):
    while n<f:
        if not v.grab(): break
        n+=1
    if n<f: break
    ok,g=v.retrieve(); 
    if not ok: break
    x0,y0=(C[f]-k).astype(int); H,W=g.shape[:2]; q=np.zeros((2*k,2*k,3),np.uint8); a,b=max(0,-y0),max(0,-x0); u=g[max(0,y0):min(H,y0+2*k),max(0,x0):min(W,x0+2*k)]; q[a:a+u.shape[0],b:b+u.shape[1]]=u
    X[i]=cv2.resize(q,(PX,PX),interpolation=cv2.INTER_AREA if 2*k>PX else cv2.INTER_LINEAR); got+=1
X.flush(); del X
if got<len(F)-3: sys.exit(f"{c}: the video gave only {got} of {len(F)} pictures")
F=F[:got]; have=set(F.tolist()); miss=[d["frame"] for d in lab if d["frame"] not in have]
np.savez(f"{S}/data/{c}_t.npz",C=C,W=np.zeros((N,2)),k=k,N=N,h=h,F=F,fps=J["fps"]); os.replace(f"{S}/data/{c}_x.part.npy",f"{S}/data/{c}_x.npy")
print(c,got,"pictures kept, half side",k,"marked pictures without a cut-out:",miss or "none",flush=True)
