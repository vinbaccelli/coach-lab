"""Racket from the empty court, near the hand. Uses only what the app has: N pictures of the clip, the joints, the person cut.
Written with plain loops-able steps so that it can become TypeScript."""
from racket import *
_im={}
def frame(c,i):
    k=(c,i)
    if k not in _im:
        if len(_im)>900: _im.clear()
        _im[k]=cv2.imread(f'{W}/fr/{c}/{i:05d}.jpg')
    return _im[k]
_kp={}
def joints(c,i):
    import common; places(c)
    if c not in _kp: _kp[c]=np.array(common._P[c[-4:]]['people'],float)
    a=_kp[c]; j=np.argmin(abs(a[:,0]-ftime(c,i))); return a[j,1:].reshape(21,3) if abs(a[j,0]-ftime(c,i))<.6 else None
def plate(c,i,n=24,span=100,excl=True,sq=None):
    """median of n pictures within +-span*5 pictures; the player box is left out when joints are known"""
    N=len(glob.glob(f'{W}/fr/{c}/*.jpg')); ids=sorted({int(np.clip(round(i-span+2*span*(q+.5)/n),0,N-1)) for q in range(n)}) if span<N else [int((q+.5)*N/n) for q in range(n)]
    S=np.stack([boxed(frame(c,q),sq) for q in ids]).astype(np.int16); V=np.ones(S.shape[:3],bool)
    if excl:
        for q,t in enumerate(ids):
            k=joints(c,t)
            if k is None: continue
            k=k[k[:,2]>.3]; x0,y0,x1,y1=k[:,0].min(),k[:,1].min(),k[:,0].max(),k[:,1].max(); h=y1-y0
            V[q,max(0,int(y0-.4*h-sq[1])):max(0,int(y1+.12*h-sq[1])),max(0,int(x0-.4*h-sq[0])):max(0,int(x1+.4*h-sq[0]))]=0
    cnt=V.sum(0); few=cnt<3; back=None
    if excl and span<N and few.any(): back=plate(c,i,n,N,True,sq)       # player stood here all the time: look at the whole clip
    V[:,few]=1; S[~V]=999; S.sort(0); m=np.maximum((V.sum(0)-1)//2,0)
    o=np.take_along_axis(S,np.broadcast_to(m[None,...,None],(1,)+S.shape[1:]),0)[0].astype(np.float32)
    if back is not None: o[few]=back[few]
    return o
def heads(m,h,fill_r,r):
    """close small breaks, then fill only holes that look like a racket head (roundish, thin rim)"""
    p=60; c=cv2.morphologyEx(cv2.copyMakeBorder(m,p,p,p,p,cv2.BORDER_CONSTANT,value=0),cv2.MORPH_CLOSE,r(fill_r)); thick=cv2.morphologyEx(c,cv2.MORPH_OPEN,r(.022)); out=cv2.copyMakeBorder(m,p,p,p,p,cv2.BORDER_CONSTANT,value=0).copy()
    cn,hi=cv2.findContours(c,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_NONE)
    if hi is not None:
        for u,q in zip(cn,hi[0]):
            if q[3]<0: continue
            ar=cv2.contourArea(u)
            if ar<.0004*h*h: cv2.drawContours(out,[u],-1,1,-1); continue
            if ar>.045*h*h or ar/(cv2.contourArea(cv2.convexHull(u))+1)<.8: continue
            (_,_),(w,l),_=cv2.minAreaRect(u); hm=np.zeros_like(c); cv2.drawContours(hm,[u],-1,1,-1); z=cv2.dilate(hm,r(.03))>0
            if ar/(w*l+1)>.62 and thick[z].mean()<.22: out[hm>0]=1; out|=((cv2.dilate(hm,r(fill_r))>0)&(c>0)).astype(np.uint8)
    return out[p:-p,p:-p]
def near(I,G,k,h,sq,person,T=8.,tk=1.15,reach=.62,touch=.12,link=.11,hik=2.,hif=.08,fr=.026,clean_=True,tight=.35):
    s=I.shape[0]; yy,xx=np.mgrid[:s,:s].astype(np.float32); P=k[:,:2]-np.array(sq[:2]); r=lambda f:cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*max(1,int(round(f*h)))+1,)*2)
    A=I.astype(np.float32); d0=np.abs(A-G).max(2); q=d0<14
    if q.sum()>300: G=G*np.median((A[q]+4)/(G[q]+4),0)
    D=A-G; d=np.sqrt((cv2.GaussianBlur(D,(0,0),max(.6,.0035*h))**2).sum(2))
    tex=cv2.morphologyEx(cv2.GaussianBlur(G,(0,0),.7),cv2.MORPH_GRADIENT,np.ones((3,3))).max(2); d=d-np.minimum(cv2.dilate(tex,np.ones((3,3)))*.2,20)
    H=[]
    for w,e in ((9,7),(10,8)):
        if k[w,2]<.2: continue
        v=P[w]-P[e]; H.append(P[w]+v/(np.linalg.norm(v)+1e-6)*.045*h)
    if not H: H=[P[w] for w in (9,10) if k[w,2]>0]
    if not H: return np.zeros((s,s),bool)
    hd=np.min([np.hypot(xx-p[0],yy-p[1]) for p in H],0); Z=hd<reach*h
    q=Z&~(cv2.dilate(person.astype(np.uint8),r(.12))>0); T=float(np.clip(tk*np.percentile(d[q],88),T,20)) if q.sum()>200 else T
    body=cv2.morphologyEx(person.astype(np.uint8),cv2.MORPH_OPEN,r(.018))>0
    low=(d>T)&Z&~body
    if clean_:                                       # shadow on the ground: all colours darker by the same share, and soft
        rt=(A+4)/(G+4); m_=rt.mean(2); fy=[P[w][1] for w in (15,16) if k[w,2]>.2]; g0=(max(fy) if fy else P[:,1].max())-.22*h
        low&=~((m_<1.03)&(m_>.4)&(rt.max(2)-rt.min(2)<.1+.2*(1-m_))&(np.abs(m_-cv2.blur(m_,(9,9)))<.06)&(yy>g0))
    hi=d>hik*T
    low=cv2.morphologyEx(cv2.morphologyEx(low.astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,2),np.uint8)),cv2.MORPH_CLOSE,r(.006))
    n,l,st,_=cv2.connectedComponentsWithStats(low,connectivity=8); area=st[:,4]; nh=np.bincount(l[hi&(low>0)],minlength=n); md=np.full(n,1e9); np.minimum.at(md,l.ravel(),hd.ravel())
    good=[j for j in range(1,n) if area[j]>=.0003*h*h and nh[j]>=hif*area[j]]
    if clean_:
        gr=lambda M:np.hypot(cv2.Sobel(M,cv2.CV_32F,1,0),cv2.Sobel(M,cv2.CV_32F,0,1)); gi,gg=gr(cv2.GaussianBlur(A.mean(2),(0,0),1)),gr(cv2.GaussianBlur(G.mean(2),(0,0),1)); keep=[]
        for j in good:
            L=(l==j).astype(np.uint8); rim=(cv2.dilate(L,np.ones((3,3)))-cv2.erode(L,np.ones((3,3))))>0
            if gi[rim].mean()<.75*gg[rim].mean(): continue                         # its outline is in the empty court, not in the picture: a ghost of the player
            b=st[j]; 
            if md[j]>.05*h and max(b[2],b[3])<.075*h and area[j]>.55*b[2]*b[3]: continue   # small and compact: the ball
            keep.append(j)
        good=keep
    acc=[j for j in good if md[j]<touch*h]; ok=np.isin(l,acc).astype(np.uint8) if acc else np.zeros((s,s),np.uint8)
    for _ in range(3):
        if not ok.any(): break
        dist=cv2.distanceTransform(1-ok,cv2.DIST_L2,5); new=[j for j in good if j not in acc and dist[l==j].min()<link*h]
        if not new: break
        acc+=new; ok|=np.isin(l,new).astype(np.uint8)
    if not ok.any(): return ok>0
    raw=ok.copy()
    f=heads(ok,h,fr,r)
    if clean_:                                       # half-seen head: away from the forearms, mostly filled and roundish -> its outline
        m=f.copy()
        for w,e in ((9,7),(10,8)):
            if k[w,2]>.2: cv2.line(m,tuple(int(v) for v in P[w]),tuple(int(v) for v in P[e]),0,int(.09*h))
        m=cv2.morphologyEx(cv2.morphologyEx(m,cv2.MORPH_CLOSE,r(.02)),cv2.MORPH_OPEN,r(.008)); n2,l2,s2,_=cv2.connectedComponentsWithStats(m,connectivity=8)
        if n2>1:
            j=1+s2[1:,4].argmax(); u=cv2.convexHull(cv2.findContours((l2==j).astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE)[0][0]); ar=cv2.contourArea(u)
            if .004*h*h<ar<.05*h*h and s2[j,4]>.66*ar: cv2.fillPoly(f,[u],1)
    if tight:                                        # the outer rim runs a little wide: trim it, never the inside of the head
        core=cv2.erode(f,r(.012))>0; f=(core|((f>0)&(d>tight*cv2.dilate((np.maximum(d,0)*raw).astype(np.float32),r(.014))))).astype(np.uint8)
    return (f>0)&~body
def size(c,i,h):
    """steady body size: a crouch or a lost ankle in one picture must not shrink the search"""
    v=[]
    for t in range(i-12,i+13,3):
        k=joints(c,t)
        if k is not None: k=k[k[:,2]>.3]; v.append(k[:,1].max()-k[:,1].min())
    return float(np.percentile(v,75)) if v else h
def cached(fn):
    C={}
    def g(n,*a):
        if n not in C: C[n]=fn(n,*a)
        return C[n]
    return g
def mk(n_=24,span=100,excl=True,**kw):
    @cached
    def f(n,c,i,I,h,sq):
        return near(I,plate(c,i,n_,span,excl,sq),joints(c,i),size(c,i,h),sq,today(n,sq,'none'),**kw)
    return f
if __name__=='__main__':
    A=mk(); P=lambda f:(lambda *a:f(*a)|today(a[0],a[5],'none')); M={'today phone':METHODS['today phone'],'p+near loose':P(mk(tight=0)),'p+near .35':P(A),'p+near .5':P(mk(tight=.5)),'today+near':lambda *a:A(*a)|today(a[0],a[5],'mobile')}
    R=table(M); json.dump(R,open('near_scores.json','w'),default=float)
    T=[]
    for n,c,i,I,G,h,sq in cases():
        z=230; t=[cv2.resize(I,(z,z),interpolation=cv2.INTER_AREA)]
        for P in (A(n,c,i,I,h,sq),):
            a=I.astype(float); a[P]=a[P]*.45+np.array([0,255,255])*.55; e=(G==2); cc,_=cv2.findContours(e.astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE); a=a.astype(np.uint8); cv2.drawContours(a,cc,-1,(0,0,255),1); t.append(cv2.resize(a,(z,z),interpolation=cv2.INTER_AREA))
        t=np.hstack(t); cv2.putText(t,f"{n[4:]} {R[n]['p+near .35']['iou']:.2f}",(3,12),0,.4,(0,255,255),1); T.append(t)
    cv2.imwrite('near.jpg',np.vstack([np.hstack(T[j:j+4]) for j in range(0,28,4)]))

