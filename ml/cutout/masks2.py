"""Training masks, round 2: the old body mask + the racket from the empty court (3 plates). python masks2.py CLIP -> ds2_CLIP.npz (nothing here reads hand-traced masks)"""
import sys
from near import *
from multi import best,med
c=sys.argv[1]; N=352; F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg')); n=len(F); T=np.load(f'{W}/T_{c}.npy'); REG=c=='IMG_3904'
def img(i):
    a=cv2.imread(F[i]); return cv2.warpAffine(a,T[i],(a.shape[1],a.shape[0]),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE) if REG else a
S=np.stack([img(int((q+.5)*n/21)) for q in range(21)]); full=[med(s).astype(np.uint8) for s in np.array_split(S,3)]+[med(S).astype(np.uint8)]; del S
L=[]
for i in range(0,n):
    f=f'{W}/mk/{c}/{i:05d}.png'; k=joints(c,i)
    if not os.path.exists(f) or k is None: continue
    x,y,z=np.load(f[:-3]+'npy'); sq=(int(round(x)),int(round(y)),int(round(z))); I=boxed(cv2.imread(F[i]),sq); m=boxed(cv2.imread(f,0),sq)
    Gs=[boxed(cv2.warpAffine(g,T[i],(g.shape[1],g.shape[0])) if REG else g,sq).astype(np.float32) for g in full]
    q=k[k[:,2]>.3]; h=size(c,i,q[:,1].max()-q[:,1].min()); G=best(I,Gs,h)
    body=cv2.morphologyEx((m==255).astype(np.uint8),cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*int(.012*h)+1,)*2))>0
    r=near(I,G,k,h,sq,m==255); u=r&(m!=255)
    M=np.where(u,255,m).astype(np.uint8)
    # near the ground: a darker court is shadow, never a sure label; the racket step may not add anything there either
    fy=[k[w,1]-sq[1] for w in (15,16,17,18) if k[w,2]>.2]; low=np.arange(I.shape[0])[:,None]>(max(fy) if fy else q[:,1].max()-sq[1])-.3*h
    A=I.astype(np.float32); d0=np.abs(A-G).max(2); c0=d0<14; g=np.median((A[c0]+4)/(G[c0]+4),0) if c0.sum()>300 else 1
    rt=cv2.GaussianBlur((A+4)/(G*g+4),(0,0),1); mr=rt.mean(2); sha=(mr<1.03)&(mr>.35)&((rt.max(2)-rt.min(2)<.12+.2*(1-mr)) if not REG else (np.abs(rt-np.array([.62,.54,.12])).max(2)<.14))
    if c=='IMG_6664': M[low&(cv2.dilate((sha&(M==255)).astype(np.uint8),np.ones((3,3)))>0)&(M==255)]=128; M[low&u]=128
    # loose bits of the old mask that the racket step does not confirm and that hang on nothing: leave them out
    nl,l,st,_=cv2.connectedComponentsWithStats((M==255).astype(np.uint8),connectivity=8)
    if nl>2:
        j=1+st[1:,4].argmax()
        for t in range(1,nl):
            if t!=j and st[t,4]<.002*h*h and not (r&(l==t)).any(): M[l==t]=128
    # around the racket the edge is less sure: a thin "do not care" band
    ring=(cv2.dilate(u.astype(np.uint8),np.ones((3,3)))>0)&(M==0); M[ring]=128
    s2=(0,0,I.shape[0]); val=np.ones(I.shape[:2],np.uint8)*255; val=boxed(np.full((cv2.imread(F[i]).shape[0],cv2.imread(F[i]).shape[1]),255,np.uint8),sq)
    L.append((i,crop(I,s2,N),crop(G.astype(np.uint8),s2,N),crop(M,s2,N,cv2.INTER_NEAREST),crop(val,s2,N,cv2.INTER_NEAREST)>0,crop((r&~body).astype(np.uint8)*255,s2,N,cv2.INTER_NEAREST)>0))
np.savez(f'{W}/ds2_{c}.npz',**{k:np.stack([q[j] for q in L]) for j,k in enumerate(['id','I','G','M','V','R'])})
s=176; O=[]
for p in range(0,len(L),100):
    A=[]
    for i,I,G,M,V,R in L[p:p+100]:
        a=I.astype(float); a[M==0]=a[M==0]*.35+np.array([190,0,190])*.65; a[M==128]=a[M==128]*.5+np.array([0,200,255])*.5; a=cv2.resize(a.astype(np.uint8)[36:316,36:316],(s,s),interpolation=cv2.INTER_AREA); cv2.putText(a,str(i),(2,12),0,.42,(0,255,255),1); A.append(a)
    while len(A)%11: A.append(np.zeros_like(A[0]))
    cv2.imwrite(f'r2_{c}_{p//100}.jpg',np.vstack([np.hstack(A[q:q+11]) for q in range(0,len(A),11)]),[1,88])
print(c,len(L))

