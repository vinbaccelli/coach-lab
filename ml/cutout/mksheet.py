import sys,glob,cv2,numpy as np
from common import *
# mksheet.py clip out cols size ids|start:stop:step
c,o,cols,s=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]); d=sys.argv[6] if len(sys.argv)>6 else 'mk'
ids=[int(f[-9:-4]) for f in sorted(glob.glob(f'{W}/{d}/{c}/*.png'))]
a=sys.argv[5]
ids=ids[slice(*[int(v) if v else None for v in a.split(':')])] if ':' in a else [int(v) for v in a.split(',')]
T=[]
for i in ids:
    im=cv2.imread(f'{W}/fr/{c}/{i:05d}.jpg'); m=cv2.imread(f'{W}/{d}/{c}/{i:05d}.png',0); sq=np.load(f'{W}/{d}/{c}/{i:05d}.npy')
    I=crop(im,sq,s); M=crop(m,sq,s)
    J=I.copy().astype(float); J[M<128]=J[M<128]*.25+np.array([190,0,190])*.75
    t=np.hstack([I,J.astype(np.uint8)]) ; cv2.putText(t,str(i),(3,14),0,.45,(0,255,255),1); T.append(t)
while len(T)%cols:T.append(np.zeros_like(T[0]))
cv2.imwrite(o,np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]))

