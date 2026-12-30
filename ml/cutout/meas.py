import sys,glob,numpy as np,cv2
from common import *
c=sys.argv[1]; F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg')); n=len(F); P=places(c)
r=cv2.imread(F[n//2],0); h,w=r.shape
def msk(i):
    m=np.full((h,w),255,np.uint8); b=box_at(P,ftime(c,i),.6)
    if b is not None: q=(b[3]-b[1])*.5; m[int(max(0,b[1]-q)):int(b[3]+q*.5),int(max(0,b[0]-q)):int(b[2]+q)]=0
    m[:int(h*.0)]=0; return m
p=cv2.goodFeaturesToTrack(r,600,.01,12,mask=msk(n//2)); T=[]
for i in range(n):
    g=cv2.imread(F[i],0); q,s,e=cv2.calcOpticalFlowPyrLK(r,g,p,None,winSize=(21,21),maxLevel=3)
    ok=(s[:,0]==1)&(e[:,0]<20); M,_=cv2.estimateAffinePartial2D(p[ok],q[ok],ransacReprojThreshold=1.0); T.append(M)
T=np.array(T); np.save(f'{W}/T_{c}.npy',T)
cor=np.array([[M@[w*.5,h*.6,1]] for M in T])[:,0]-[w*.5,h*.6]
print(c,'shift px min/max',cor.min(0).round(2),cor.max(0).round(2),'step', [cor[i].round(1).tolist() for i in range(0,n,n//8)])

