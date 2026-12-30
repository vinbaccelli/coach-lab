"""round 3: the picture plus the ones 1/12 s before and after, composited onto the same (slightly shifted) background. """
from data2 import *
def shift(sq_from,sq_to,n=352):
    """352-crop pixels of one square -> 352-crop pixels of another"""
    a=sq_from[2]/sq_to[2]; return np.float32([[a,0,(sq_from[0]-sq_to[0])*n/sq_to[2]],[0,a,(sq_from[1]-sq_to[1])*n/sq_to[2]]])
mul=lambda A,B:np.float32((np.vstack([A,[0,0,1]])@np.vstack([B,[0,0,1]]))[:2])
def thin_parts(I,G,M):
    """arm + racket: what a big round brush cannot reach, in the upper part of the player, or lower down where the court shows through (strings)"""
    f=(M==255).astype(np.uint8); ys=np.where(f.any(1))[0]
    if len(ys)<20: return f>0
    o=cv2.morphologyEx(f,cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(27,27))); _n,_l,_s,_=cv2.connectedComponentsWithStats(o); o=(_l==1+_s[1:,4].argmax()).astype(np.uint8) if _n>1 else o; t=(f>0)&(cv2.dilate(o,np.ones((5,5)))==0); yb=np.where(o.any(1))[0]; yb=yb if len(yb) else ys; top,bot=yb[0],ys[-1]
    see=cv2.medianBlur(np.abs(I.astype(np.int16)-G).max(2).astype(np.uint8),3)<45; up=np.arange(352)[:,None]<top+.55*(bot-top); lo=np.arange(352)[:,None]<top+.85*(bot-top)
    return cv2.morphologyEx((t&(up|(see&lo))).astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,2),np.uint8))>0
class Data3(Data2):
    def __init__(s,clips,seed=0):
        super().__init__(clips,seed); s.pick=None
        for c,d in zip(clips,s.D):
            z=np.load(f'{W}/ds2_{c}.npz')['id']; d['pos']={int(v):j for j,v in enumerate(z)}; d['ids']=z; d['sq']=np.array([np.load(f'{W}/mk/{c}/{int(v):05d}.npy')[:3] for v in z],float)
            d['R']=np.stack([thin_parts(d['I'][j],d['G'][j],d['M'][j]) for j in range(len(z))]); a=d['R'].reshape(len(z),-1).sum(1); d['big']=np.where(a>np.percentile(a,45))[0]
    def choose(s):
        d=s.D[s.r.integers(len(s.D))]; i=d['big'][s.r.integers(len(d['big']))] if s.r.random()<.65 else s.r.integers(len(d['I'])); return d,int(i)
    def cut3(s,mat,step=0,pick=None):
        """one picture of a moving player, brought into the crop of picture `pick`"""
        d,i=pick; j=i if step==0 else d['pos'].get(int(d['ids'][i])+step)
        if j is None: return None
        m=mat if j==i else mul(mat,shift(d['sq'][j],d['sq'][i])); keep=s.D; big=d['big']
        class One(dict): pass
        t={k:d[k][j:j+1] for k in 'IGMVR'}; t['big']=np.array([0]); s.D=[t]
        try: o=Data2.cut(s,m)
        finally: s.D=keep
        w=cv2.warpAffine(d['R'][j].astype(np.uint8)*255,m,(N,N),flags=0)>0
        return o+(w,)
    def one(s):
        r=s.r; m=s.mat(); pick=s.choose(); st=r.bit_generator.state; F=[s.cut3(m,0,pick)]
        after=r.bit_generator.state
        for q in(-1,1): r.bit_generator.state=st; F.append(s.cut3(m,q,pick))
        r.bit_generator.state=after
        if r.random()<.08: F[1]=None
        if r.random()<.08: F[2]=None
        I,G,M,V,R=F[0]; T=(M==255).astype(np.float32); W_=np.ones((N,N),np.float32); W_[M==128]=0
        def same(f,L):                                   # the same random choices for all three pictures
            a=r.bit_generator.state; O=[]; e=a
            for x in L:
                if x is None: O.append(None); continue
                r.bit_generator.state=a; O.append(f(x)); 
                if x is L[0]: e=r.bit_generator.state
            r.bit_generator.state=e; return O
        if r.random()<.33:
            f=r.random()<.6; X=same(lambda q:s.hue(np.where((q[3]==0)[...,None],G,q[0]),.5) if f else np.where((q[3]==0)[...,None],G,q[0]),F)
        else:
            B=s.back(); Bs=[B,B.copy(),B.copy()]
            for _ in range(r.integers(0,4) if r.random()<.35 else 0):     # small far people; half of them move too
                m2=s.mat(r.uniform(.12,.42)); m2[:,2]+=r.uniform(-120,120,2); p2=s.choose(); mv=r.random()<.5; a=r.bit_generator.state
                for u,q in enumerate((0,-1,1)):
                    r.bit_generator.state=a; c=s.cut3(m2,q if mv else 0,p2)
                    if c is None: r.bit_generator.state=a; c=s.cut3(m2,0,p2)
                    mm=np.where(c[2]==128,0,c[2]); Bs[u],_=s.comp(Bs[u],c[0],c[1],mm)
            if r.random()<.6 and T.any():
                y=np.where(T.any(1))[0]; fy=y[-1]-2; q=r.uniform(-1.6,1.6); h=r.uniform(.12,.55)*(1 if r.random()<.6 else -1); S=np.float32([[1,-q*abs(h),q*abs(h)*fy],[0,-h,fy+h*fy]]); bl=r.uniform(.5,5); dk=r.uniform(.25,.75)*np.float32([.8,.9,1])[r.permutation(3)]
                for u in range(3):
                    if F[u] is None: continue
                    sh=cv2.GaussianBlur(cv2.warpAffine((F[u][2]==255).astype(np.float32),S,(N,N)),(0,0),bl); Bs[u]=Bs[u]*(1-sh[...,None]*dk)
            L=[None if F[u] is None else (F[u],Bs[u]) for u in range(3)]; X=same(lambda q:s.comp(q[1],*q[0][:3])[0],L)
            if r.random()<.25:
                for x in X:
                    if x is not None: x[V==0]=0
        for u in(1,2):                                   # the camera moves a little (sometimes a lot) between pictures
            if X[u] is None or r.random()<.35: continue
            z=1.5 if r.random()<.6 else 8.; g=r.normal(0,.002 if z<2 else .01); X[u]=cv2.warpAffine(X[u].astype(np.float32),np.float32([[1+g,0,r.normal(0,z)-g*N/2],[0,1+g,r.normal(0,z*.5)-g*N/2]]),(N,N),borderMode=cv2.BORDER_REFLECT)
        if r.random()<.5:
            a,b,c,e=r.uniform(.6,1.6),r.uniform(.7,1.25),r.uniform(-25,25),r.uniform(-14,14,3); X=[None if x is None else (255*(np.clip(x,0,255)/255)**a-128)*b+128+c+e for x in X]
        if r.random()<.2: gx=np.linspace(r.uniform(.5,1.3),r.uniform(.5,1.3),N)[None,:,None]; gx=gx if r.random()<.5 else gx.transpose(1,0,2); X=[None if x is None else x*gx for x in X]
        if r.random()<.4: b=r.uniform(.4,1.6); X=[None if x is None else cv2.GaussianBlur(x.astype(np.float32),(0,0),b) for x in X]
        if r.random()<.15:
            n=int(r.integers(3,8)); K=np.zeros((n,n),np.float32); c=(n-1)/2; a=r.uniform(0,3.14); cv2.line(K,(int(round(c-c*np.cos(a))),int(round(c-c*np.sin(a)))),(int(round(c+c*np.cos(a))),int(round(c+c*np.sin(a)))),1); X[0]=cv2.filter2D(X[0].astype(np.float32),-1,K/K.sum())
        if r.random()<.4: g=r.uniform(1,9); X=[None if x is None else x+r.normal(0,g,x.shape) for x in X]
        X=[None if x is None else np.clip(x,0,255).astype(np.uint8) for x in X]
        if r.random()<.35: q=int(r.integers(35,90)); X=[None if x is None else cv2.imdecode(cv2.imencode('.jpg',x,[1,q])[1],1) for x in X]
        X=[X[0] if x is None else x for x in X]
        fgu=(T>0).astype(np.uint8); thin=T-cv2.morphologyEx(fgu,cv2.MORPH_OPEN,np.ones((13,13),np.uint8)); edge=cv2.dilate(fgu,np.ones((5,5)))-cv2.erode(fgu,np.ones((5,5)))
        W_=W_*(1+2.5*cv2.dilate(np.clip(thin,0,1).astype(np.float32),np.ones((5,5)))+1.0*edge)
        Rt=(R&(T>0)).astype(np.float32); W_=W_*(1+1.5*cv2.dilate(Rt,np.ones((9,9))))
        return np.concatenate(X,2),T[None],W_[None]
if __name__=='__main__':
    import time; D=Data3(['IMG_6768','IMG_6664'],3); cv2.imwrite('thin.jpg',np.vstack([np.hstack([(lambda a,q:(a.__setitem__(q,(0,0,255)),a[36:316:2,36:316:2])[1])(d['I'][j].copy(),d['R'][j]) for j in d['big'][o::len(d['big'])//11][:11]]) for d in D.D for o in(0,5,9)])); t=time.time(); A=[D.one() for _ in range(24)]; print((time.time()-t)/24,'s each')
    rows=[]
    for X,T,_ in A:
        l=X[...,:3].copy(); l[T[0]>0]=l[T[0]>0]//2+np.uint8([0,90,0]); l[T[0]>9]=[0,0,255]; rows.append(np.hstack([X[...,3:6],X[...,:3],X[...,6:],l]))
    cv2.imwrite('aug3.jpg',cv2.resize(np.vstack([np.hstack(rows[q:q+3]) for q in range(0,24,3)]),None,fx=.55,fy=.55,interpolation=cv2.INTER_AREA))

