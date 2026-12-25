"""24 unseen results side by side: picture | today phone | our net, cut out on grey"""
from race import *
import random
MS={c:load3(f'no_{c}_r3')[0] for c in STILL if c!='IMG_3904'}; L=[]
al=list(tests()); random.seed(5)
for c,k in (('IMG_6768',6),('IMG_6705',6),('IMG_6664',6),('CLAY_back',3),('CLAY_side',3)):
    v=[t for t in al if t[1]==c]; L+=sorted(random.sample(v,k),key=lambda t:t[0])
for q in range(0,24,6):
    rows=[]
    for n,c,I,G,h in L[q:q+6]:
        sq=sq_of(n,c,G); P=clean(pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq),h); s=I.shape[0]; g=np.full_like(I,(150,60,190)); m=I.copy(); a=np.where(P[...,None],I,g)
        w=int(s*.8); o=(s-w)//2; r=[cv2.resize(x[o:o+w,o:o+w],(420,420),interpolation=cv2.INTER_CUBIC) for x in (m,a)]; cv2.putText(r[0],n[-11:],(4,18),0,.55,(0,255,255),2); rows.append(np.hstack(r))
    cv2.imwrite(f'eye{q//6}.jpg',np.vstack([np.hstack(rows[:2]),np.hstack(rows[2:4]),np.hstack(rows[4:6])]))

