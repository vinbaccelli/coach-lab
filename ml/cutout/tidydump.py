"""the 24 unseen results with the tidy step; frames as in cutdump"""
import pickle; from post2 import *; import random
from race import *
S=sys.argv[1]; MS={c:load3(f'no_{c}{S}')[0] for c in STILL if c!='IMG_3904'}; L=[]; al=list(tests()); random.seed(5)
for c,k in (('IMG_6768',6),('IMG_6705',6),('IMG_6664',6),('CLAY_back',3),('CLAY_side',3)): L+=sorted(random.sample([t for t in al if t[1]==c],k),key=lambda t:t[0])
R=[]
for j,(n,c,I,G,h) in enumerate(L):
    sq=sq_of(n,c,G); P=clean(pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq),h); P=tie(fill(crumbs(P,h),I,h),h); s=I.shape[0]; w=int(s*.8); o=(s-w)//2; A=I[o:o+w,o:o+w]; B=np.where(P[o:o+w,o:o+w,None].astype(bool),A,np.uint8([150,60,190])); q=np.hstack([cv2.resize(A,(460,460),interpolation=cv2.INTER_CUBIC),cv2.resize(B,(460,460),interpolation=cv2.INTER_CUBIC)]); cv2.putText(q,str(j),(5,26),0,.9,(0,255,255),2); R.append(q)
for q in range(4): cv2.imwrite(f'tidy24_{q}.jpg',np.vstack([np.hstack(R[q*6+k:q*6+k+2]) for k in(0,2,4)]),[1,90])

