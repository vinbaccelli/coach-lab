"""round 9: masks decided by our own best net of the same fold, plus the loose balls of round 8"""
from data7 import *
class Data9(Data7):
    def __init__(s,clips,seed=0):
        super().__init__(clips,seed); H=[c for c in STILL if c not in clips][0]
        for j,c in enumerate(clips):
            s.D[j]['M']=np.load(f'{MM}/no_{H}/{c}_N.npy',mmap_mode='r')
            if j in s.B: s.B[j]['M']=np.load(f'{MM}/no_{H}/{c}_Nb.npy',mmap_mode='r')
    def one(s):
        X,T,w=super().one(); r=s.r; X=X.copy(); k=N/256; t=T[0]>0
        if r.random()<.03: X[...,3:6]=X[...,:3]; X[...,6:]=X[...,:3]
        if r.random()<.35:
            for _ in range(int(r.integers(1,3))):
                R=r.uniform(2.2,6)*k; c=np.float32([r.uniform(40,130),r.uniform(170,250),r.uniform(170,240)])*r.uniform(.6,1); v=r.normal(0,30,2)*k; L=v*r.uniform(0,.22); y,x=np.where(cv2.dilate(T[0],np.ones((41,41)))>0) if r.random()<.7 and t.any() else np.where(T[0]>-1); j=r.integers(len(y)); p=np.array([x[j],y[j]],float)
                for u,q in enumerate((0,-1,1)):
                    b=np.zeros((N,N),np.float32); e=p+v*q; z=max(1,int(np.hypot(*L)))
                    for a in np.linspace(-.5,.5,z): 
                        l=np.zeros((N,N),np.float32); cv2.circle(l,tuple(int(o*16) for o in e+L*a),int(R*16),1,-1,cv2.LINE_AA,4); b+=l/z
                    if u==0: b[t]=0
                    b=cv2.GaussianBlur(b,(0,0),.6)[...,None]; P=X[...,3*u:3*u+3]; X[...,3*u:3*u+3]=np.clip(P*(1-b)+b*c,0,255).astype(np.uint8)
                    if u==0: w=w*(1+1.5*((b[...,0]>.3)&~t))
        return X,T,w

