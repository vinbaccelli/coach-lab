"""round 8: Data7 + plain dark or bright shirts (the hole in the dark shirt), loose moving balls that are background, players who stand still"""
from data7 import *
class Data8(Data7):
    def comp(s,B,I,G,M,tint=True):
        r=s.r                                          # every draw happens whatever the picture: the three pictures must get the same choices
        if tint and r.random()<.4:
            f=(M==255).astype(np.uint8); y=np.where(f.any(1))[0]; a,b,k,fl,v=r.uniform(.05,.2),r.uniform(.4,.65),r.uniform(.7,1),r.uniform(3,9),r.random(); c=np.float32(r.uniform(8,60,3) if v<.7 else r.uniform(170,250)+r.uniform(-15,15,3)); sl=r.uniform(-.3,.3)
            if len(y)>40:
                h=y[-1]-y[0]; q=int(N*.085)|1; o=cv2.morphologyEx(f,cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(q,q))); g=np.arange(N)[:,None]+sl*(np.arange(N)[None]-N/2); m=(o>0)&(g>y[0]+a*h)&(g<y[0]+b*h)
                m=cv2.GaussianBlur(m.astype(np.float32),(0,0),.8)[...,None]*k; d=I-cv2.GaussianBlur(I,(0,0),fl); I=I*(1-m)+m*np.clip(c+d*.5,0,255); G=np.where(m>.3,I+90,G)   # G far away: never treated as see-through strings
        return super().comp(B,I,G,M,tint)
    def one(s):
        X,T,w=super().one(); r=s.r; X=X.copy(); k=N/256; t=T[0]>0
        if r.random()<.1: X[...,3:6]=X[...,:3]; X[...,6:]=X[...,:3]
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
if __name__=='__main__':
    import time; D=Data8(['IMG_6768','IMG_6705','IMG_6664'],5); t=time.time(); A=[D.one() for _ in range(24)]; print((time.time()-t)/24,'s each'); R=[]
    for X,T,_ in A: l=X[...,:3].copy(); l[T[0]>0]=l[T[0]>0]//2+np.uint8([0,90,0]); R.append(np.hstack([X[...,:3],l]))
    cv2.imwrite('aug8.jpg',cv2.resize(np.vstack([np.hstack(R[q:q+4]) for q in range(0,24,4)]),None,fx=.55,fy=.55,interpolation=cv2.INTER_AREA))

