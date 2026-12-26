"""python mkblur.py CLIP : real extra swing blur. 2 or 3 neighbouring 60/s pictures averaged = one longer exposure; its mask from the empty court of each -> dsb_CLIP.npz (same order as ds2)"""
import sys
from near import *
from multi import best,med
c=sys.argv[1]; N=352; F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg')); n=len(F); z=np.load(f'{W}/ds2_{c}.npz'); ids=[int(v) for v in z['id']]; M0=z['M']; r=np.random.default_rng(9)
S=np.stack([cv2.imread(F[int((q+.5)*n/21)]) for q in range(21)]); full=[med(s).astype(np.uint8) for s in np.array_split(S,3)]+[med(S).astype(np.uint8)]; del S
K={i:(int(r.integers(-1,1)),)*1+(2,) if r.random()<.35 else (-1,3) for i in ids}; need={}
for j,i in enumerate(ids):
    for q in range(K[i][1]): need.setdefault(i*5+K[i][0]+q,[]).append(j)
v=cv2.VideoCapture(f'{W}/clips/{c}.mp4'); acc={}; O=[None]*len(ids); f=-1; LOW={}
while True:
    ok,a=v.read(); f+=1
    if not ok: break
    for j in need.get(f,[]):
        i=ids[j]; x,y,s_=np.load(f'{W}/mk/{c}/{i:05d}.npy'); sq=(int(round(x)),int(round(y)),int(round(s_))); k=joints(c,i); I=boxed(a,sq)
        Gs=[boxed(g,sq).astype(np.float32) for g in full]; q=k[k[:,2]>.3]; h=size(c,i,q[:,1].max()-q[:,1].min()); G=best(I,Gs,h); m=boxed(cv2.imread(f'{W}/mk/{c}/{i:05d}.png',0),sq)
        R=near(I,G,k,h,sq,m==255).astype(np.float32); d=np.abs(cv2.GaussianBlur(I.astype(np.float32),(0,0),.8)-cv2.GaussianBlur(G,(0,0),.8)).max(2); s2=(0,0,I.shape[0])
        e=acc.setdefault(j,[0,0,0,0]); e[0]=e[0]+crop(I,s2,N).astype(np.float32); e[1]=e[1]+crop((R*255).astype(np.uint8),s2,N)/255.; e[2]=e[2]+crop(((d>14)*255).astype(np.uint8),s2,N)/255.; e[3]+=1
        fy=[k[w,1]-sq[1] for w in (15,16) if k[w,2]>.2]; LOW[j]=((max(fy) if fy else q[:,1].max()-sq[1])-.16*h)*N/I.shape[0]
for j,i in enumerate(ids):
    if j not in acc: O[j]=(z['I'][j],M0[j],z['R'][j]); continue
    I,R,D,t=acc.pop(j); R/=t; D/=t; M=M0[j].copy(); was=M==255; R[int(LOW[j]):]=0; o=cv2.morphologyEx((R>=.3).astype(np.uint8),cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); _n,_l,_s,_=cv2.connectedComponentsWithStats(o); R=np.where((R>=.3)&~np.isin(_l,[q for q in range(1,_n) if _s[q,4]>60]),.2,R)
    M[was&(D<.4)&(R<.4)]=128; M[was&(cv2.dilate(((D<.1)&was).astype(np.uint8),np.ones((3,3)))>0)&(cv2.erode(was.astype(np.uint8),np.ones((13,13)))==0)]=128
    M[(R>=.3)]=255; M[(R>.05)&(R<.3)&~(was&(D>=.4))]=128; O[j]=((I/t).round().astype(np.uint8),M,(R>=.3)&~cv2.morphologyEx(was.astype(np.uint8),cv2.MORPH_OPEN,np.ones((9,9),np.uint8)).astype(bool))
np.savez(f'{W}/dsb_{c}.npz',I=np.stack([o[0] for o in O]),M=np.stack([o[1] for o in O]),R=np.stack([o[2] for o in O]))
G=z['G']; mv=np.array([np.abs(O[j][0].astype(int)-z['I'][j]).mean() for j in range(len(ids))]); P=np.sort(np.argsort(-mv)[:len(ids)//3])[::max(1,len(ids)//3//24)][:24]; A=[]
for j in P:
    I,M,_=O[j]; a=I.astype(float); a[M==0]=a[M==0]*.35+np.array([190,0,190])*.65; a[M==128]=a[M==128]*.5+np.array([0,200,255])*.5; t=np.hstack([I,a.astype(np.uint8)])[30:322]; cv2.putText(t,str(ids[j]),(3,20),0,.6,(0,255,255),2); A.append(cv2.resize(t,None,fx=.52,fy=.52,interpolation=cv2.INTER_AREA))
cv2.imwrite(f'blur_{c}.jpg',np.vstack([np.hstack(A[q:q+4]) for q in range(0,len(A)//4*4,4)])); print(c,len(ids),'done')

