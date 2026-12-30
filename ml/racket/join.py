"""Joins the four points over time into one racket: best path through a few candidates per picture, then a smooth, certainty-weighted fit.
In: belief maps per picture (4 x 56*56+1), window matrices, player height. Out per picture: 4 x (x, y, certainty) or nan = show nothing."""
import numpy as np, cv2
from rnet import *; from data import app
RAT=(0.,.38,.69,1.)           # where throat and head centre lie between handle end and tip (mean of our labels, filled by fit_ratio)
yy,xx=np.mgrid[0:O,0:O]; RC=TOL*O/VIEW
ker=lambda view:(np.hypot(*np.mgrid[-4:5,-4:5])<=TOL*O/view*1.07).astype(np.float32)
def peaks(m,k=4):
    b=cv2.GaussianBlur(m,(0,0),1.,borderType=cv2.BORDER_CONSTANT); o=[]
    for _ in range(k):
        i=int(b.argmax()); y,x=divmod(i,O); 
        if b[y,x]<2e-3 and o: break
        d=(xx-x)**2+(yy-y)**2; w=m*(d<=6.3); t=w.sum()+1e-9; o.append(((w*xx).sum()/t,(w*yy).sum()/t)); b=np.where(d<=16,0,b)
    return o
def at(D,p):  # belief inside the tolerance circle around p (cells), bilinear
    x=min(max(p[0],0),O-1.001); y=min(max(p[1],0),O-1.001); i,j=int(y),int(x); a,b=y-i,x-j
    if not(-1<p[0]<O and -1<p[1]<O): return 0.
    return float((1-a)*((1-b)*D[i,j]+b*D[i,j+1])+a*((1-b)*D[i+1,j]+b*D[i+1,j+1]))
def cands(pr,M,h,K,view=VIEW):
    KER=ker(view)
    m=pr[:,:-1].reshape(4,O,O).astype(np.float32); D=[np.clip(cv2.filter2D(v,-1,KER,borderType=cv2.BORDER_CONSTANT),0,1) for v in m]; I=np.linalg.inv(M); cell=O/(2*Z); s=np.sqrt(abs(np.linalg.det(M[:2,:2])))*cell*h  # cells per height
    pk=[peaks(v) for v in m]; C=set()
    def add(H,P):
        l=np.hypot(P[0]-H[0],P[1]-H[1])/s
        if l<.52: C.add((round(H[0],2),round(H[1],2),round(P[0],2),round(P[1],2)))
    for H in pk[0]:
        for P in pk[3]: add(H,P)
        for c in pk[2]: add(H,(H[0]+(c[0]-H[0])/RAT[2],H[1]+(c[1]-H[1])/RAT[2]))
    for P in pk[3]:
        for c in pk[2][:2]: add((P[0]+(c[0]-P[0])/(1-RAT[2]),P[1]+(c[1]-P[1])/(1-RAT[2])),P)
    o=[]
    for H0,H1,P0,P1 in C:
        H=np.array([H0,H1]);P=np.array([P0,P1]); q=[H+(P-H)*r for r in RAT]; v=np.array([at(D[j],q[j]) for j in range(4)]); l=np.hypot(*(P-H))/s
        u=np.log(v+.02)@np.array([.8,.7,1.1,1.1])-(max(0,l-.42)/.03)**2; o.append((u,app(I,(np.stack(q)+.5)/cell-.5),v))
    o.sort(key=lambda a:-a[0]); return o[:K]
def low(cs,c,h,K=14,w=3.):
    """in no label is the handle end lower than about a quarter of the player's height below the player's middle: lower places are shoes and shadows"""
    o=[(u-w*min(max(0,(q[0][1]-c[1])/h-.22)/.08,4)**2,q,v) for u,q,v in cs]; o.sort(key=lambda a:-a[0]); return o[:K]
def merge(ws,h,K,wide=None,lam=.3):
    """candidates of several zoom windows of one picture; wide=(map,M): the wide net's opinion is added with weight lam"""
    o=[]
    for p,M in ws: o+=cands(p,M,h,K,ZOOM)
    if wide is not None and lam>0:
        KR=ker(VIEW); D=[np.clip(cv2.filter2D(v,-1,KR,borderType=cv2.BORDER_CONSTANT),0,1) for v in wide[0][:,:-1].reshape(4,O,O).astype(np.float32)]; n=[]
        for u,q,v in o:
            g=(app(wide[1],q)+.5)*O/(2*Z)-.5; w=np.array([at(D[j],g[j]) for j in range(4)]); n.append((u+lam*(np.log(w+.03)@np.array([.8,.7,1.1,1.1])),q,v))
        o=n
    o.sort(key=lambda a:-a[0]); return o[:K]
def centres(p,M,h,k=3,sep=.28,mid=None):
    """up to k places where the wide net sees a racket"""
    o=[]
    cs=cands(p,M,h,60)
    for u,q,v in (cs if mid is None else low(cs,mid,h,60)):
        c=(q[0]+q[3])/2
        if all(np.hypot(*(c-d))>sep*h for d in o): o.append(c)
        if len(o)==k: break
    return o
def join(pr,Ms,hs,frames,view=VIEW,cs=None,fps=60.,K=14,gap=.1,win=3,none=-9.,start=6.):
    n=len(frames); G=int(round(gap*fps)); cs=cs or [cands(p,M,h,K,view) for p,M,h in zip(pr,Ms,hs)]; best=[];back=[]
    # best path; a picture may be skipped (nothing) at a cost, at most G in a row before the chain starts afresh
    # leaving a picture empty is worth 0, a racket is worth its belief minus NONE, starting a chain costs START
    for i in range(n):
        b=[];k=[]; fm=-1e9; fj=None
        for j in range(i):
            if len(best[j]) and max(best[j])>fm: fm=max(best[j]); fj=(j,int(np.argmax(best[j])),1)
        for u,q,v in cs[i]:
            u=u-none; bb=u-start; kk=None
            if fm+u-start>bb: bb=fm+u-start; kk=fj
            for j in range(max(0,i-G-1),i):
                dt=frames[i]-frames[j]
                if dt>G+1: continue
                for a,(u2,q2,v2) in enumerate(cs[j]):
                    h=hs[i]; dh=np.hypot(*(q[0]-q2[0]))/h/dt; e,e2=q[3]-q[0],q2[3]-q2[0]
                    dv=np.hypot(*(e-e2))/h/dt     # change of the handle-to-tip arrow, player heights per picture
                    t=best[j][a]+u-(dh/.045)**2*.5-min((dv/.10)**2*.5,9)-(dh>.2)*9
                    if t>bb: bb=t;kk=(j,a)
            b.append(bb);k.append(kk)
        best.append(b);back.append(k)
    pick={}; seg={}; sid=0; e=[(max(b),i) for i,b in enumerate(best) if b]
    if not e or max(e)[0]<=0: return np.full((n,4,3),np.nan)
    i=max(e)[1]; a=int(np.argmax(best[i]))
    while True:
        pick[i]=a; seg[i]=sid; k=back[i][a]
        if k is None: break
        if len(k)==3: sid+=1
        i,a=k[0],k[1]
    out=np.full((n,4,3),np.nan); F=np.array(frames,float)
    for s in set(seg.values()):
        id=sorted(i for i in pick if seg[i]==s); t=F[id]; Q=np.array([cs[i][pick[i]][1] for i in id]); V=np.array([cs[i][pick[i]][2] for i in id])
        w=np.clip(V[:,[0,2,3]].mean(1),.02,1)**2; e=Q[:,3]-Q[:,0]; an=np.unwrap(np.arctan2(e[:,1],e[:,0])); le=np.hypot(*e.T)
        for i in range(id[0],id[-1]+1):
            d=F[i]-t; near=np.abs(d).min()
            m=np.abs(d)<=win+near; ww=w*m*np.exp(-(d/(.75+.55*near))**2/2)
            if near>0 and (d[d>0].min() if (d>0).any() else 99)+(-d[d<0].max() if (d<0).any() else 99)>G+1: continue
            deg=min(2,int(m.sum())-1); 
            def fit(y): 
                A=np.vander(-d[m],deg+1); r=np.sqrt(ww[m]+1e-6)[:,None]; y=y[m].reshape(m.sum(),-1); R=np.eye(deg+1)*1e-3; R[-1,-1]=0
                return np.linalg.solve(A.T@(A*r*r)+R*1e-1*ww[m].sum(),A.T@(y*r*r))[-1]
            H=fit(Q[:,0]); th=fit(an)[0]; l=float(np.clip(fit(le)[0],0,.47*hs[i])); q=H+np.outer(RAT,[np.cos(th),np.sin(th)])*l
            # certainty: what the picture itself believes near the joined racket, helped by its neighbours
            nb=(V*ww[:,None]).sum(0)/(ww.sum()+1e-9)
            own=V[id.index(i)]*np.exp(-(np.hypot(*(q-Q[id.index(i)]).T)/hs[i]/TOL)**2*.7) if i in pick and seg[i]==s else nb*.7
            out[i,:,:2]=q; out[i,:,2]=.6*own+.4*nb
    return out
def fit_ratio(lab):
    r=[]
    for d in lab:
        if "p" in d and d["f"][1]!="h" and d["f"][3]!="h":
            p=np.array(d["p"]); e=p[3]-p[0]; l=e@e
            if l>(.25*d["h"])**2: r.append([(p[j]-p[0])@e/l for j in range(4)])
    return np.median(r,0)
