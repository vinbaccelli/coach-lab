import sys
from near import *
T=[]
for n,c,i,I,G,h,sq in cases():
    z=300; t=[]
    for P in (today(n,sq,'mobile'),boxed(cv2.imread(f'{W}/today/{n}.court.png',0),sq)>=128):
        a=I.astype(float); a[~P]=a[~P]*.3+np.array([190,0,190])*.7; t.append(cv2.resize(a.astype(np.uint8),(z,z),interpolation=cv2.INTER_AREA))
    t=np.hstack(t); cv2.putText(t,n[4:],(3,14),0,.45,(0,255,255),1); T.append(t)
for k in (0,15): 
    U=T[k:k+15]; cv2.imwrite(f'lc{k}.jpg',np.vstack([np.hstack(U[j:j+3]) for j in range(0,15,3)]))

