import sys,cv2,numpy as np
# look.py out cols size names... : picture | ours on magenta | app's model on magenta
o,cols,z=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); T=[]
for n in sys.argv[4:]:
    I=cv2.imread(f'tc/{n}.png'); t=[cv2.resize(I,(z,z),interpolation=cv2.INTER_AREA)]
    for s in ('','.app'):
        m=cv2.imread(f'pr/{n}{s}.png',0)>0; a=I.copy().astype(float); a[~m]=a[~m]*.22+np.array([190,0,190])*.78; t.append(cv2.resize(a.astype(np.uint8),(z,z),interpolation=cv2.INTER_AREA))
    t=np.hstack(t); cv2.putText(t,n.replace('IMG_',''),(3,13),0,.42,(0,255,255),1); T.append(t)
while len(T)%cols:T.append(np.zeros_like(T[0]))
cv2.imwrite(o,np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]))

