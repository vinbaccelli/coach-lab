import json,cv2,numpy as np,os
from rnet import OFF,Z,O,VIEW,ZOOM
cv2.setNumThreads(1)
HIT={"6768":[36,171.5,337,474,621,905,1060.5,1204,1348.5,1499,1635,1780],"6705":[6,162,298,462,615,765,912,1059,1201,1389,1531],
"6664":[67,218,384,533,705,850,1029,1168,1301,1451.5,1612,1771,1916,2077,2235,2381,2541,2686],"CLAY":[257,555.5,853.5,1172.5,1515,1995,2315,2490],"3904":[57,237,418,583,747,916,1070,1238],
"federer2024":[82,159,237,334],"clay-ballmachine-2players":[360,1297,7214,7446,7674,7910],
"grass-feeding-1by1":[3464,3854,4745,6085,7388],"CLAY_side":[26,186,512,748],"clay-serves":[1150,1395,2141],"grassexam":[3074,4526,5602],"6490":[109,254,838]}  # the last three: about, by eye. 6490 and grassexam are exams only: never in training
class Clip:
    def __init__(s,S,c):
        t=np.load(f"{S}/data/{c}_t.npz"); s.c=c; s.X=np.load(f"{S}/data/{c}_x.npy",mmap_mode="r"); s.C=t["C"].astype(float); s.W=t["W"].astype(float); s.k=int(t["k"]); s.N=int(t["N"]); h=t["h"]
        s.h=h.astype(float) if h.ndim else np.full(s.N,float(h)) if c!="CLAY" else np.interp(np.arange(s.N),[2400,2470],[164,215]); s.g=s.X.shape[1]/(2*s.k)
        s.F=t["F"] if "F" in t else np.arange(s.N)       # prepare.py keeps only the pictures near the strokes
        s.slow="fps" in t and float(t["fps"])<45         # 30 pictures a second: neighbours at most 2 away, as in the app
    def off(s,ds): return [int(np.sign(d)*min(abs(d),2)) for d in ds] if s.slow else list(ds)
    def near(s,n): i=min(int(np.searchsorted(s.F,n)),len(s.F)-1); i-=i>0 and n-s.F[i-1]<s.F[i]-n; return i,int(s.F[i])
    def warp(s,n,M,big):  # M: original picture -> 448 window
        i,n=s.near(n); g=s.g; x0,y0=s.C[n]-s.k
        T=np.array([[1/g,0,x0+.5/g-.5],[0,1/g,y0+.5/g-.5],[0,0,1]])
        return cv2.warpAffine(s.X[i],(M@T)[:2].astype(np.float32),(big,big),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
def mat(cx,cy,side,big,rot=0,fl=False):
    a=big/side; c,s=np.cos(rot),np.sin(rot); R=np.array([[a*c,-a*s,0],[a*s,a*c,0],[0,0,1.]])
    if fl: R=np.diag([-1.,1,1])@R
    return np.array([[1,0,big/2-.5],[0,1,big/2-.5],[0,0,1.]])@R@np.array([[1,0,-cx],[0,1,-cy],[0,0,1.]])
def window(C,n,view=VIEW,dx=0,dy=0,**k):
    h=C.h[n]; return mat(C.C[n][0]+dx*h,C.C[n][1]+dy*h,view*h,2*Z,**k)
def stack(C,n,M):  # plain input, used for testing
    return np.concatenate([cv2.resize(C.warp(n+d,M,2*Z),(Z,Z),interpolation=cv2.INTER_AREA) for d in C.off(OFF)],2)
def app(M,p): return p@M[:2,:2].T+M[:2,2]
def dense(lab,c,slow=False):
    """hand labels of a clip plus straight in-between frames (gap <=3 frames): frame -> (points 4x2, flags, weight)"""
    q=sorted((d for d in lab if d["clip"]==c),key=lambda d:d["frame"]); o={d["frame"]:((np.array(d["p"]),d["f"],1.) if "p" in d else (None,"hhhh",1.)) for d in q}
    for a,b in zip(q,q[1:]):
        g=b["frame"]-a["frame"]
        if 1<g<=3 and not slow and "p" in a and "p" in b:
            A,B=np.array(a["p"]),np.array(b["p"]); u,w=A[3]-A[0],B[3]-B[0]; t0,t1=np.arctan2(u[1],u[0]),np.arctan2(w[1],w[0]); dt=np.angle(np.exp(1j*(t1-t0)))
            if abs(dt)>1.6: continue
            for n in range(a["frame"]+1,b["frame"]):
                r=(n-a["frame"])/g; th=t0+dt*r; e=np.array([np.cos(th),np.sin(th)]); H=A[0]*(1-r)+B[0]*r
                l=[np.hypot(*(A[j]-A[0]))*(1-r)+np.hypot(*(B[j]-B[0]))*r for j in range(4)]
                o[n]=(np.stack([H+e*x for x in l]),"".join(max(x,y,key="sbh".index) for x,y in zip(a["f"],b["f"])),.6)
    return o
def rough(lab,c):  # where the racket is about, for wiping it out only (gaps up to 9 pictures)
    q=sorted((d for d in lab if d["clip"]==c and "p" in d),key=lambda d:d["frame"]); o={}
    for a,b in zip(q,q[1:]):
        g=b["frame"]-a["frame"]
        if g<=9:
            A,B=np.array(a["p"]),np.array(b["p"])
            for n in range(a["frame"],b["frame"]+1): o[n]=A+(B-A)*(n-a["frame"])/g
    return o
def draw(B,G,hp,ang,om,sp,r):
    """our own drawn racket: returns per time a premultiplied colour + alpha layer and the four points. G: hand per time (window px), ang: direction at time 0, om: turn per picture"""
    L=hp*r.uniform(.36,.45); hand=r.uniform(.08,.17); tilt=np.arcsin(r.uniform(-.9,.9))*r.uniform(0,1); dt=r.normal(0,.05); roll=r.uniform(0,2*np.pi); dr=r.normal(0,.12); sh=r.uniform(.05,.6)
    cols=r.uniform(0,255,(4,3)) if r.random()<.6 else np.repeat(r.uniform(0,255,(1,3)),4,0); 
    if r.random()<.35: cols[0]=r.uniform(200,255) if r.random()<.5 else r.uniform(0,40)
    if r.random()<.35: cols=r.uniform(0,70,(4,3))
    if r.random()<.3: roll=np.pi/2+r.normal(0,.2)
    sa=r.uniform(.05,.5); hw=r.uniform(.175,.205); out=[]; pts=[]; t=np.linspace(0,2*np.pi,28)
    ov=np.c_[.7075+.2925*np.cos(t),hw*np.sin(t)]
    st=[np.array([[.7075+.2925*c,-hw*np.sqrt(1-c*c)],[.7075+.2925*c,hw*np.sqrt(1-c*c)]]) for c in np.linspace(-.85,.85,8)]+[np.array([[.7075-.2925*np.sqrt(1-c*c),hw*c],[.7075+.2925*np.sqrt(1-c*c),hw*c]]) for c in np.linspace(-.8,.8,6)]
    wf=max(1,int(round(.034*L*r.uniform(.8,1.3)))); wh=max(2,int(round(.055*L)))
    B0=B; B=int(1.02*hp)+8
    for d,g in zip(OFF,G):
        o0=np.round(g-B/2); g=g-o0; K=int(np.clip(abs(om)*sh*L/3,1,10)); acc=np.zeros((B,B,4),np.float32); 
        for k in range(K):
            tt=d+(k/(K-1)-.5)*sh if K>1 else d; th=ang+om*tt; ti=tilt+dt*tt; ro=roll+dr*tt
            a=np.array([np.cos(ti)*np.cos(th),np.cos(ti)*np.sin(th)]); n1=np.array([-np.sin(th),np.cos(th)]); n2=np.array([-np.sin(ti)*np.cos(th),-np.sin(ti)*np.sin(th)]); b=np.cos(ro)*n1+np.sin(ro)*n2
            f=lambda uv: np.round((g+L*((uv[:,:1]-hand)*a+uv[:,1:]*b))*8).astype(np.int32)
            m=np.zeros((B,B,4),np.uint8); lay=np.zeros((B,B),np.uint8)
            for l in st: cv2.polylines(lay,[f(l)],False,255,1,16,3)
            A=lay.astype(np.float32)/255*sa; C=np.empty((B,B,3),np.float32); C[:]=cols[0]
            for uv,w,c in((ov,wf,cols[1]),(np.array([[.44,-.075],[.31,-.012],[.31,.012],[.44,.075]]),wf,cols[2]),(np.array([[0,0],[.33,0]]),wh,cols[3])):
                lay[:]=0; cv2.polylines(lay,[f(uv)],False,255,w,16,3); z=lay.astype(np.float32)/255; C+=(c.astype(np.float32)-C)*z[...,None]; A=np.maximum(A,z)
            acc[...,:3]+=C*A[...,None]; acc[...,3]+=A
            if d==0 and k==K//2:
                th=ang; a=np.array([np.cos(tilt)*np.cos(th),np.cos(tilt)*np.sin(th)]); pts=np.stack([g+L*(u-hand)*a for u in(0,.415,.7075,1.)])+o0
        out.append((acc/K,o0.astype(int)))
    return out,pts,L
def region(p,big,wid,sh):  # soft mask over the racket: head as a thick capsule, shaft thinner
    m=np.zeros((big,big),np.uint8); q=[tuple(int(round(v)) for v in x) for x in p]
    cv2.line(m,q[0],q[1],255,max(2,int(sh))); cv2.line(m,q[1],q[3],255,max(3,int(wid))); return m
class Aug:
    def __init__(s,S,clips,lab,seed,zoom=False):
        s.zoom=zoom; s.R={c:rough(lab,c) for c in clips}; s.fake=float(os.environ.get("FAKE",".5"))
        s.C={c:Clip(S,c) for c in clips}; s.L={c:dense(lab,c,s.C[c].slow) for c in clips}; s.r=np.random.default_rng(seed); s.items=[]; w=[]
        for c in clips:
            hit=np.array(HIT[c]); tot=0; ww=[]
            for n,(p,f,wt) in s.L[c].items():
                s.items.append((c,n)); ww.append((1.6 if np.abs(hit-n).min()<=9 else 1.)*(1 if wt==1 else .5))
            w+=list(np.array(ww)/np.sum(ww)**.6)
        s.p=np.array(w)/np.sum(w)
    def one(s):
        r=s.r; c,n=s.items[r.choice(len(s.items),p=s.p)]; C=s.C[c]; p,f,wt=s.L[c][n]; B=2*Z
        rot=r.normal(0,.18); u=r.random(); rot=r.uniform(-np.pi,np.pi) if u<.08 else r.uniform(-1.3,1.3) if u<.33 else rot
        if s.zoom:
            h=C.h[n]; W=C.W[n].reshape(-1,2); c0=p[[0,3]].mean(0) if p is not None else W[r.integers(len(W))]
            if not np.isfinite(c0).all() or np.hypot(*(c0-C.C[n]))>1.2*h: c0=C.C[n]
            u=r.random()
            if u<.12: c0=C.C[n]+np.array([r.normal(0,.3),r.uniform(.3,.55)])*h     # at the feet and the shadow
            elif u<.3: c0=C.C[n]+np.array([r.normal(0,.28),r.normal(.1,.38)])*h   # somewhere else on the player: must learn to say 'not here'
            c0=c0+r.uniform(-.24,.24,2)*h; M=mat(c0[0],c0[1],ZOOM*h*np.exp(r.uniform(-.25,.25)),B,rot=rot,fl=r.random()<.5)
        else: M=window(C,n,VIEW*np.exp(r.uniform(-.28,.25)),r.uniform(-.17,.17),r.uniform(-.17,.17),rot=rot,fl=r.random()<.5)
        hp=np.sqrt(abs(np.linalg.det(M[:2,:2])))*C.h[n]   # player height in window pixels
        rec=r.random()<.45 and p is not None; swing=r.random()<.25 and p is not None; nc=r.integers(0,256,3).astype(np.float32); st=1 if r.random()<.75 else 2 if r.random()<.5 else 1
        off=[d*(st if abs(d)>1 or st==1 else 1) for d in OFF]
        off=C.off(off)
        if r.random()<.15: off=[-d for d in off]
        I=[]; sa=r.uniform(4,18); fake=None; wr=None; empty=False
        if p is not None:
            W=C.W[n].reshape(-1,2); e=np.hypot(*(W-p[0]).T); j=int(np.nanargmin(e)) if np.isfinite(e).any() else -1
            if j>=0 and e[j]<.25*C.h[n]:
                Wd=np.array([C.W[min(max(n+d,0),C.N-1)].reshape(-1,2)[j] for d in off]); wr=Wd if np.isfinite(Wd).all() else None
            if not C.W.any() and all((n+d) in s.R[c] for d in off):   # clip without wrists: the hand is a little above the handle end
                wr=np.array([s.R[c][n+d][0]+.12*(s.R[c][n+d][3]-s.R[c][n+d][0]) for d in off])
            if wr is not None and r.random()<s.fake and all((n+d) in s.R[c] for d in off) and "h" not in f[0]:
                v=p[3]-p[0]; g0=p[0]+v*(.12 if np.hypot(*v)>.2*C.h[n] else .1)
                hands=np.array([app(M,(s.L[c][n+d][0][0]+.12*(s.L[c][n+d][0][3]-s.L[c][n+d][0][0])) if s.L[c].get(n+d) is not None and s.L[c][n+d][0] is not None else g0+w-wr[off.index(0)]) for d,w in zip(off,wr)])
                om=r.normal(0,.07) if r.random()<.5 else r.normal(0,.28); fake,fp,_=draw(B,hands,hp,r.uniform(-np.pi,np.pi),om,0,r); keep=r.random()<.75; rec=swing=False; empty=r.random()<.2
            band=(r.random()<.35 and wr is not None); bc=r.uniform(0,255,3) if r.random()<.5 else np.full(3,r.uniform(190,255)); ba=r.uniform(0,np.pi); bl,bw=r.uniform(.012,.035)*hp,r.uniform(.018,.028)*hp; bo=r.normal(0,.018*hp,2)
        else: band=False
        shade=None
        if r.random()<.3:   # shadow of a racket on the ground: must be ignored
            g0=app(M,C.C[n]+np.array([r.uniform(-.6,.6),r.uniform(.38,.62)])*C.h[n]); dv=r.normal(0,.02,2)*hp
            shade,_,_=draw(B,np.array([g0+dv*d for d in off]),hp*r.uniform(.8,1.3),r.uniform(-np.pi,np.pi),r.normal(0,.06),0,r); sq=r.uniform(.2,.7); sk=r.uniform(.3,.75)
        for t,d in enumerate(off):
            g=C.warp(n+d,M,B)
            if shade is not None:
                l,(ox,oy)=shade[t]; a=l[...,3]; b0=a.shape[0]; hh=max(2,int(b0*sq)); a=cv2.GaussianBlur(cv2.resize(np.clip(a,0,1),(b0,hh),interpolation=cv2.INTER_AREA),(0,0),1.5); oy+=(b0-hh)//2
                X0,Y0,X1,Y1=max(ox,0),max(oy,0),min(ox+b0,B),min(oy+hh,B)
                if X1>X0 and Y1>Y0: g=g.copy(); g[Y0:Y1,X0:X1]=(g[Y0:Y1,X0:X1]*(1-sk*a[Y0-oy:Y1-oy,X0-ox:X1-ox,None])).astype(np.uint8)
            if fake is not None:
                q=app(M,s.R[c][n+d]); m=region(q,B,.25*hp,.09*hp); ker=np.ones((9,9),np.uint8); ring=(cv2.dilate(m,ker,iterations=2)>0)&(m==0); bst=(18.,None)
                for e in r.permutation([-34,-24,-17,-11,11,17,24,34])[:3]:
                    if not 0<=n+d+e<C.N: continue
                    g2=C.warp(n+d+e,M,B); er=np.abs(g2[ring].astype(np.float32)-g[ring]).mean() if ring.any() else 99
                    if er<bst[0]: bst=(er,g2)
                    if er<7: break
                if bst[1] is None:
                    sm=cv2.resize(g,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA); ms=(cv2.resize(m,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA)>8).astype(np.uint8); g2=cv2.resize(cv2.inpaint(sm,ms,3,cv2.INPAINT_TELEA),(B,B))
                else: g2=bst[1]
                a=(cv2.blur(m,(13,13))/255.).astype(np.float32)[...,None]; a=np.clip(a*1.6,0,1); o=g; hd=np.zeros((B,B),np.uint8); cv2.circle(hd,tuple(int(v) for v in hands[t]),max(2,int(.035*hp)),255,-1); hd=(cv2.blur(hd,(5,5))/255.).astype(np.float32)[...,None]
                a=a*(1-hd); g=g+a*(g2.astype(np.float32)-g); l,(ox,oy)=fake[t]; b0=l.shape[0]; X0,Y0,X1,Y1=max(ox,0),max(oy,0),min(ox+b0,B),min(oy+b0,B)
                if X1>X0 and Y1>Y0 and not empty: l=l[Y0-oy:Y1-oy,X0-ox:X1-ox]; g[Y0:Y1,X0:X1]=g[Y0:Y1,X0:X1]*(1-l[...,3:])+l[...,:3]
                if keep: g=g*(1-hd)+o*hd
                g=np.clip(g,0,255).astype(np.uint8)
            if band:
                z=np.zeros((B,B),np.uint8); w0=app(M,wr[t])+bo; v=np.array([np.cos(ba),np.sin(ba)])*bl/2; cv2.line(z,tuple(int(x) for x in w0-v),tuple(int(x) for x in w0+v),255,max(2,int(2*bw)),16); z=(cv2.GaussianBlur(z,(0,0),1.2)/255.)[...,None]; g=(g*(1-z)+bc*z).astype(np.uint8)
            q=s.L[c].get(n+d); q=q[0] if q is not None else (p if d==0 else None)
            if q is not None and (rec or swing):
                q=app(M,q); m=region(q,B,.17*hp,.05*hp)
                if swing:
                    # smear around the hand, as a quicker swing would
                    a=sa
                    acc=np.zeros_like(g,np.float32); K=7
                    for k in range(K):
                        R=cv2.getRotationMatrix2D((float(q[0][0]),float(q[0][1])),a*(k/(K-1)-.5),1); acc+=cv2.warpAffine(g,R,(B,B),borderMode=cv2.BORDER_REPLICATE)
                    mm=(cv2.GaussianBlur(cv2.dilate(m,np.ones((9,9),np.uint8)),(0,0),4)/255.)[...,None]; g=(g*(1-mm)+acc/K*mm).astype(np.uint8)
                if rec:
                    x0,y0=np.maximum(q.min(0)-.12*hp,0).astype(int); x1,y1=np.minimum(q.max(0)+.12*hp,B).astype(int)
                    if x1-x0>12 and y1-y0>12:
                        u=g[y0:y1,x0:x1]; sm=cv2.resize(u,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA); k=int(.13*hp/4)|1; bg=cv2.resize(cv2.medianBlur(sm,max(3,k)),(u.shape[1],u.shape[0])).astype(np.float32)
                        a=np.clip(np.abs(u-bg).max(2)/45.,0,1)*(cv2.GaussianBlur(m[y0:y1,x0:x1],(0,0),2)/255.); a=a[...,None]; g=g.copy(); g[y0:y1,x0:x1]=(u*(1-a)+(bg+(nc-bg))*a).astype(np.uint8)
            I.append(cv2.resize(g,(Z,Z),interpolation=cv2.INTER_AREA))
        x=np.concatenate(I,2).astype(np.float32).reshape(Z,Z,5,3)
        # court of another colour: everything near a colour picked from the ground is moved to another colour
        if r.random()<.6:
            for _ in range(int(r.integers(1,4))):
                feet=r.random()<.25
                yy,xx=(r.integers(Z//3,Z-5),r.integers(5,Z-5)) if r.random()<.6 else np.clip(r.normal(Z/2,Z*.13,2),5,Z-6).astype(int); col=x[yy-2:yy+3,xx-2:xx+3,2].mean((0,1))
                if feet: xx,yy=np.clip(app(M,C.C[n]+np.array([r.uniform(-.2,.2),r.uniform(.4,.52)])*C.h[n])/2,5,Z-6).astype(int); col=x[yy-2:yy+3,xx-2:xx+3,2].mean((0,1))
                if col.max()<8: continue
                nw=np.clip(col*r.uniform(.5,1.5)+r.normal(0,45,3),5,250) if r.random()<.6 else r.uniform(20,235,3)
                dd=((x-col)**2).sum(3); a=np.exp(-dd/(2*r.uniform(18,40)**2))[...,None]; x=x+(nw-col).astype(np.float32)*a
        if r.random()<.35: x=x[...,r.permutation(3)]
        if r.random()<.15: x[:]=x.mean(3,keepdims=True)
        x=x*np.exp(r.normal(0,.12,3)).astype(np.float32)*np.float32(np.exp(r.normal(0,.22)))+np.float32(r.normal(0,14)); x=np.clip(x,0,255)
        if r.random()<.5: x=255*(x/255)**np.float32(np.exp(r.normal(0,.3)))
        x=x.reshape(Z,Z,15)
        if r.random()<.25: x=np.dstack([cv2.GaussianBlur(x[...,i:i+3],(0,0),.7) for i in range(0,15,3)])
        if r.random()<.5: x=x+r.normal(0,r.uniform(1,7),(Z,Z,1)).astype(np.float32)
        T=np.zeros((4,O*O+1),np.float32); W=np.ones(4,np.float32)*wt; ln=np.zeros((O,O),np.uint8)
        if p is None or empty: T[:,-1]=1
        else:
            if fake is not None: f='ssss' if abs(om)<.12 else 'bbbb'; W[:]=.8
            q=fp if fake is not None else app(M,p); q=(q+.5)/(2*Z)*O-.5; g=np.arange(O)
            for j in range(4):
                sg=.95 if f[j]=='s' else 1.2 if f[j]=='b' else 1.6; W[j]*=1. if f[j]=='s' else .8 if f[j]=='b' else .35
                if (q[j]<-.5).any() or (q[j]>O-.5).any(): T[j,-1]=1; continue
                e=np.exp(-((g-q[j][0])**2)/(2*sg*sg)); v=np.exp(-((g-q[j][1])**2)/(2*sg*sg)); t=np.outer(v,e); T[j,:-1]=(t/t.sum()).ravel()
            a,b=[tuple(int(round(v)) for v in q[j]) for j in(0,3)]; cv2.line(ln,a,b,1,1)
        return x.transpose(2,0,1)/64.-2,T,W,ln.astype(np.float32)
    def batch(s,n):
        a=[s.one() for _ in range(n)]; return [np.stack([z[i] for z in a]).astype(np.float32) for i in range(4)]
