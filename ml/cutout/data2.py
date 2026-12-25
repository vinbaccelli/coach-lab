from data import *
class Data2(Data):
    """round 2: masks with whole rackets, more pictures; plus blurred and recoloured rackets, and people right behind the player"""
    def __init__(s,clips,seed=0):
        super().__init__(clips,seed); s.D=[]
        for c in clips:
            z=np.load(f'{W}/ds2_{c}.npz'); d={k:z[k] for k in 'IGMVR'}; a=d['R'].reshape(len(d['R']),-1).sum(1); d['big']=np.where(a>250)[0]; s.D.append(d)
    def cut(s,mat):
        d=s.D[s.r.integers(len(s.D))]; i=d['big'][s.r.integers(len(d['big']))] if s.r.random()<.6 else s.r.integers(len(d['I']))
        w=lambda a,f: cv2.warpAffine(a,mat,(N,N),flags=f)
        I,G,M,V,R=w(d['I'][i],1).astype(np.float32),w(d['G'][i],1).astype(np.float32),w(d['M'][i],0),w(d['V'][i].astype(np.uint8)*255,0),w(d['R'][i].astype(np.uint8)*255,0)>0
        r=s.r
        if R.sum()>60:
            soft=cv2.GaussianBlur(cv2.dilate(R.astype(np.float32),np.ones((3,3))),(0,0),1)[...,None]
            if r.random()<.35: I=I*(1-soft)+soft*(s.hue(I) if r.random()<.6 else np.clip(I*r.uniform(.4,1.7),0,255))
            if r.random()<.35:                       # swing blur on the racket only: the smear belongs to the player
                n=int(r.integers(5,17)); K=np.zeros((n,n),np.float32); c=(n-1)/2; a=r.uniform(0,3.14); cv2.line(K,(int(round(c-c*np.cos(a))),int(round(c-c*np.sin(a)))),(int(round(c+c*np.cos(a))),int(round(c+c*np.sin(a)))),1); K/=K.sum()
                sm=cv2.filter2D(R.astype(np.float32),-1,K); a_=np.clip(sm,0,1)[...,None]; D=cv2.filter2D((I-G)*R[...,None],-1,K); I=np.where((M==255)[...,None]&~R[...,None],I,np.clip(G+D,0,255) *(a_>.02)+(a_<=.02)*np.where(R[...,None],G,I))
                M=M.copy(); body=(M==255)&~R; M[(sm>.45)]=255; M[(sm>.08)&(sm<=.45)&~body]=128; M[R&(sm<=.08)]=0
        return I.astype(np.float32),G,M,V
    def comp(s,B,I,G,M,tint=True):                    # unsure spots inside the player are pasted along, or the legs would be missing
        f=(M==255).astype(np.uint8); c=cv2.morphologyEx(f,cv2.MORPH_CLOSE,np.ones((9,9),np.uint8))
        return super().comp(B,I,G,np.where((M==128)&(c>0),255,M),tint)
    def back(s):
        B=super().back(); r=s.r
        if r.random()<.3:                             # spectators or a coach close behind: background, whatever they look like
            for _ in range(int(r.integers(1,4))):
                m=s.mat(r.uniform(.3,.8)); m[:,2]+=[r.uniform(-90,90),r.uniform(-60,40)]; i,g,mm,_v=s.cut(m); mm=np.where(mm==128,0,mm); B,_=s.comp(B,i,g,mm)
            if r.random()<.5: B=cv2.GaussianBlur(B.astype(np.float32),(0,0),r.uniform(.5,2.5))
            if r.random()<.6:                         # a wall in front of them, as at a real court
                y=int(r.uniform(.3,.6)*N); B[y:]=s.back0()[y:] if r.random()<.5 else r.uniform(0,255,3)
        return B.astype(np.float32)

