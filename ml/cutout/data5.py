"""round 5: Data3 with harder surroundings: painted lines through the racket area, fences, nets, busy small texture, more people close behind"""
from data3 import *
class Data5(Data3):
    def back(s):
        B=super().back(); r=s.r; k=N/256
        if r.random()<.3:                                # more people right behind, sharp, no wall
            for _ in range(int(r.integers(1,5))):
                m=s.mat(r.uniform(.25,.75)); m[:,2]+=[r.uniform(-110,110)*k,r.uniform(-90,30)*k]; i,g,mm,_v=s.cut(m); B,_=Data.comp(s,B,i,g,np.where(mm==128,0,mm))
        a=np.clip(B,0,255).astype(np.uint8).copy(); P=lambda c,d:(int(c+d*np.cos(t)),int(c2+d*np.sin(t)))
        if r.random()<.5:                                # court lines, broad and pale, running all the way through
            for _ in range(int(r.integers(1,4))):
                t=r.normal(0,.12) if r.random()<.55 else r.uniform(0,3.14); c=r.uniform(0,N); c2=r.uniform(.05,.95)*N; q=[int(v) for v in np.clip(r.uniform(190,250)+r.uniform(-12,12,3),0,255)]
                cv2.line(a,P(c,-2*N),P(c,2*N),q,int(r.integers(2,10)),cv2.LINE_AA)
        if r.random()<.2:                                # fence or net: a regular grid, partly see-through
            g=np.zeros((N,N),np.float32); w=r.uniform(5,26); t0=r.choice([0.,.785]); y0=int(r.uniform(0,.5)*N); y1=int(r.uniform(.55,1)*N)
            for u in (t0,t0+1.5708):
                nx,ny=-np.sin(u),np.cos(u)
                for d in np.arange(-N,N,w): cv2.line(g,(int(N/2+nx*d-N*np.cos(u)),int(N/2+ny*d-N*np.sin(u))),(int(N/2+nx*d+N*np.cos(u)),int(N/2+ny*d+N*np.sin(u))),1,int(r.integers(1,3)),cv2.LINE_AA)
            g[:y0]=0; g[y1:]=0; g=g[...,None]*r.uniform(.3,1); a=(a*(1-g)+g*(r.uniform(0,255) if r.random()<.6 else r.uniform(0,255,3))).astype(np.uint8)
            if r.random()<.5: a[y0:y0+int(r.integers(3,9))]=240
        return a.astype(np.float32)
if __name__=='__main__':
    import time; D=Data5(['IMG_6768','IMG_6664'],5); t=time.time(); A=[D.one() for _ in range(18)]; print((time.time()-t)/18,'s each'); R=[]
    for X,T,_ in A: l=X[...,:3].copy(); l[T[0]>0]=l[T[0]>0]//2+np.uint8([0,90,0]); R.append(np.hstack([X[...,:3],l]))
    cv2.imwrite('aug5.jpg',cv2.resize(np.vstack([np.hstack(R[q:q+3]) for q in range(0,18,3)]),None,fx=.6,fy=.6,interpolation=cv2.INTER_AREA))

