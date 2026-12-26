import numpy as np,cv2,glob
from common import *
N=int(os.environ.get('CUTN','256'))
class Data:
    """clips = the clips allowed for this training. Nothing from a held-out clip is ever loaded, not even its empty court."""
    def __init__(s,clips,seed=0):
        s.r=np.random.default_rng(seed); s.D=[]; s.st=[]
        for c in clips:
            z=np.load(f'{W}/ds_{c}.npz'); s.D.append({k:z[k] for k in 'IGMV'})
            F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg'))
            for f in F[::max(1,len(F)//5)]:
                a=cv2.imread(f); s.st.append(a[:int(a.shape[0]*.42)])       # stands, boards, sky: people here are background
    def noise(s):
        r=s.r; a=np.zeros((N,N,3),np.float32)
        for q in (4,8,16,32,64,128):
            if r.random()<.6: a+=cv2.resize(r.normal(0,1,(q,q,3)).astype(np.float32)*(1 if r.random()<.5 else np.ones(3,np.float32)),(N,N),interpolation=cv2.INTER_CUBIC)*r.uniform(5,40)*(8/q)**r.uniform(0,.6)
        return a+r.uniform(20,235,3).astype(np.float32)
    def hue(s,a,p=1.):
        r=s.r
        if r.random()>p: return a
        h=cv2.cvtColor(np.clip(a,0,255).astype(np.uint8),cv2.COLOR_BGR2HSV).astype(np.int16)
        h[...,0]=(h[...,0]+r.integers(0,180))%180; h[...,1]=np.clip(h[...,1]*r.uniform(.3,1.5),0,255); 
        return cv2.cvtColor(h.astype(np.uint8),cv2.COLOR_HSV2BGR).astype(np.float32)
    def back(s):
        r=s.r; q=r.random()
        if q<.45:                                    # an empty court, recoloured
            d=s.D[r.integers(len(s.D))]; a=d['G'][r.integers(len(d['G']))].astype(np.float32)
            k=r.uniform(.45,1); w=int(352*k); x,y=r.integers(0,353-w,2); a=cv2.resize(a[y:y+w,x:x+w],(N,N),interpolation=cv2.INTER_LINEAR); a=s.hue(a,.8)
            if r.random()<.4: a=a+(s.noise()-128)*r.uniform(.1,.35)
        elif q<.7: a=s.stand()
        elif q<.82:                                  # court below, stands above
            a=s.stand(); b=s.back0(); y=int(r.uniform(.1,.8)*N); t=r.uniform(-.25,.25); m=(np.arange(N)[:,None]>y+t*(np.arange(N)[None]-128))[...,None]; a=np.where(m,b,a)
        elif q<.94: a=s.noise()
        else: a=np.ones((N,N,3),np.float32)*r.uniform(0,255,3).astype(np.float32)
        a=np.clip(a,0,255).astype(np.uint8).copy()
        for _ in range(r.integers(0,5)):             # lines, posts, wires
            c=[int(v) for v in (r.integers(180,256,3) if r.random()<.6 else r.integers(0,256,3))]
            p=r.integers(-40,N+40,4); cv2.line(a,(int(p[0]),int(p[1])),(int(p[2]),int(p[3])),c,int(r.integers(1,5)),cv2.LINE_AA)
        return a.astype(np.float32)
    def back0(s):
        d=s.D[s.r.integers(len(s.D))]; a=d['G'][s.r.integers(len(d['G']))][150:330,20:330].astype(np.float32); return s.hue(cv2.resize(a,(N,N)),.85)
    def stand(s):
        r=s.r; a=s.st[r.integers(len(s.st))]; w=int(r.uniform(90,min(a.shape[:2])-1)); y=r.integers(0,a.shape[0]-w); x=r.integers(0,a.shape[1]-w)
        a=cv2.resize(a[y:y+w,x:x+w],(N,N),interpolation=cv2.INTER_LINEAR if w<N else cv2.INTER_AREA)[:,::1 if r.random()<.5 else -1]; return s.hue(a.astype(np.float32),.4)
    def cut(s,mat):
        d=s.D[s.r.integers(len(s.D))]; i=s.r.integers(len(d['I']))
        w=lambda a,f,b=0: cv2.warpAffine(a,mat,(N,N),flags=f,borderValue=(b,b,b))
        return w(d['I'][i],cv2.INTER_LINEAR).astype(np.float32),w(d['G'][i],cv2.INTER_LINEAR).astype(np.float32),w(d['M'][i],cv2.INTER_NEAREST),w(d['V'][i].astype(np.uint8)*255,cv2.INTER_NEAREST)
    def mat(s,sc=None):
        r=s.r; k=(r.uniform(.78,1.25) if sc is None else sc)*N/352; a=np.deg2rad(r.normal(0,5)); f=-1 if r.random()<.5 else 1
        A=np.array([[k*np.cos(a)*f*r.uniform(.92,1.08),-k*np.sin(a)],[k*np.sin(a)*f,k*np.cos(a)]]); t=np.array([N/2,N/2])+r.uniform(-18,18,2)-A@[176,176]
        return np.float32(np.c_[A,t])
    def comp(s,B,I,G,M,tint=True):
        r=s.r; fg=(M==255).astype(np.float32); al=cv2.GaussianBlur(fg,(0,0),.7)
        al=np.clip((al-.3)/.6,0,1) if r.random()<.7 else al           # slightly inside, so little of the old court comes along
        d=np.abs(I-G).max(2); body=cv2.morphologyEx(fg,cv2.MORPH_OPEN,np.ones((9,9)))
        see=(1-cv2.GaussianBlur(body,(0,0),1))*np.clip((42-d)/26,0,1)  # strings: let the new background through
        C=I
        if tint:
            if r.random()<.5: C=s.hue(I) *.6+I*.4 if r.random()<.5 else s.hue(I)
            C=(C-128)*r.uniform(.7,1.3)+128+r.uniform(-35,35)+r.uniform(-12,12,3)
        thru=B*np.clip((I+4)/(G+4),.5,1.8); C=C*(1-see[...,None])+thru*see[...,None]
        return B*(1-al[...,None])+C*al[...,None],al
    def one(s):
        r=s.r; m=s.mat(); I,G,M,V=s.cut(m)
        W_=np.ones((N,N),np.float32); W_[M==128]=0; T=(M==255).astype(np.float32)
        if r.random()<.33:
            X=s.hue(I,.5) if r.random()<.6 else I       # own surroundings with real shadow
        else:
            B=s.back()
            for _ in range(r.integers(0,4) if r.random()<.35 else 0):    # small far people = background
                sc=r.uniform(.12,.42); m2=s.mat(sc); m2[:,2]+=r.uniform(-120,120,2); i2,g2,mm,_v=s.cut(m2); mm=np.where(mm==128,0,mm); B,_=s.comp(B,i2,g2,mm)
            if r.random()<.6:                            # a drawn shadow of the same player = background
                y=np.where(T.any(1))[0]
                if len(y):
                    fy=y[-1]-2; q=r.uniform(-1.6,1.6); h=r.uniform(.12,.55)*(1 if r.random()<.6 else -1)
                    S=np.float32([[1,-q*abs(h),q*abs(h)*fy],[0,-h,fy+h*fy]]); xs=T.nonzero()[1].mean()
                    sh=cv2.GaussianBlur(cv2.warpAffine(T,S,(N,N)),(0,0),r.uniform(.5,5)); B=B*(1-sh[...,None]*r.uniform(.25,.75)*np.float32([.8,.9,1])[r.permutation(3)])
            X,_=s.comp(B,I,G,M)
            if r.random()<.25: X[V==0]=0
        if r.random()<.5:                                # light, contrast, white balance, gamma
            X=np.clip(X,0,255); X=255*(X/255)**r.uniform(.6,1.6); X=(X-128)*r.uniform(.7,1.25)+128+r.uniform(-25,25)+r.uniform(-14,14,3)
        if r.random()<.2: gx=np.linspace(r.uniform(.5,1.3),r.uniform(.5,1.3),N)[None,:,None]; X=X*(gx if r.random()<.5 else gx.transpose(1,0,2))
        if r.random()<.4: X=cv2.GaussianBlur(X.astype(np.float32),(0,0),r.uniform(.4,1.6))
        if r.random()<.15:
            n=int(r.integers(3,8)); K=np.zeros((n,n),np.float32); c=(n-1)/2; a=r.uniform(0,3.14); cv2.line(K,(int(round(c-c*np.cos(a))),int(round(c-c*np.sin(a)))),(int(round(c+c*np.cos(a))),int(round(c+c*np.sin(a)))),1); X=cv2.filter2D(X.astype(np.float32),-1,K/K.sum())
        if r.random()<.4: X=X+r.normal(0,r.uniform(1,9),X.shape)
        X=np.clip(X,0,255).astype(np.uint8)
        if r.random()<.35: X=cv2.imdecode(cv2.imencode('.jpg',X,[1,int(r.integers(35,90))])[1],1)
        fgu=(T>0).astype(np.uint8); thin=T-cv2.morphologyEx(fgu,cv2.MORPH_OPEN,np.ones((13,13),np.uint8)); edge=cv2.dilate(fgu,np.ones((5,5)))-cv2.erode(fgu,np.ones((5,5)))
        W_=W_*(1+2.5*cv2.dilate(np.clip(thin,0,1).astype(np.float32),np.ones((5,5)))+1.0*edge)
        return X,T,W_

