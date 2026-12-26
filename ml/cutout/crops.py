"""the 60 test crops, one square per picture, same square for every model"""
import glob,cv2,numpy as np
from common import *
K=1.6
def tests():
    for f in sorted(glob.glob(W+'/gt/*.png')):
        n=f.split('/')[-1][:-4]; c,i=n.rsplit('_',1); g=cv2.imread(f,0); im=cv2.imread(f'{W}/fr/{c}/{i}.jpg')
        b=box_at(places(c),ftime(c,int(i)),.6) if c.startswith('IMG') else None
        if b is None: ys,xs=np.where((g==1)|(g==3)); b=(xs.min(),ys.min(),xs.max(),ys.max())
        sq=square(b,K); x,y,s=[int(round(v)) for v in sq]; p=600
        w=lambda A:cv2.copyMakeBorder(A,p,p,p,p,cv2.BORDER_CONSTANT,value=0)[y+p:y+p+s,x+p:x+p+s]
        yield n,c,w(im),w(g),b[3]-b[1]
if __name__=='__main__':
    os.makedirs('tc',exist_ok=True)
    for n,c,I,G,h in tests(): cv2.imwrite(f'tc/{n}.png',I); cv2.imwrite(f'tc/{n}.gt.png',G); print(n,I.shape[0],round(h),int((G==2).sum()),end=' | ')

