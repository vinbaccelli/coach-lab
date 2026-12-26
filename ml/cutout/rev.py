import sys,glob,cv2,numpy as np
from common import *
s=172; cols=11
for c in STILL:
    ids=[int(f[-9:-4]) for f in sorted(glob.glob(f'{W}/mk/{c}/*.png'))][::2]
    for p in range(0,len(ids),88):
        T=[]
        for i in ids[p:p+88]:
            im=cv2.imread(f'{W}/fr/{c}/{i:05d}.jpg'); m=cv2.imread(f'{W}/mk/{c}/{i:05d}.png',0); x,y,q=np.load(f'{W}/mk/{c}/{i:05d}.npy'); sq=(x+.1*q,y+.1*q,.8*q)
            I=crop(im,sq,s); M=crop(m,sq,s,cv2.INTER_NEAREST); J=I.astype(float); J[M<64]=J[M<64]*.35+np.array([190,0,190])*.65; J[M==128]=J[M==128]*.5+np.array([0,200,255])*.5
            J=J.astype(np.uint8); cv2.putText(J,str(i),(2,12),0,.42,(0,255,255),1); T.append(J)
        while len(T)%cols:T.append(np.zeros_like(T[0]))
        cv2.imwrite(f'rev_{c}_{p//88}.jpg',np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]),[1,90])

