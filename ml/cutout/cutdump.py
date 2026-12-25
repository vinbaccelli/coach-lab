"""CUTN=.. python cutdump.py SUFFIX : the 24 unseen results as arrays, for blind judging"""
import sys,random,pickle; from race import *
S=sys.argv[1]; MS={c:load3(f'no_{c}{S}')[0] for c in STILL if c!='IMG_3904'}; L=[]; al=list(tests()); random.seed(5)
for c,k in (('IMG_6768',6),('IMG_6705',6),('IMG_6664',6),('CLAY_back',3),('CLAY_side',3)): L+=sorted(random.sample([t for t in al if t[1]==c],k),key=lambda t:t[0])
O=[]
for n,c,I,G,h in L:
    sq=sq_of(n,c,G); P=clean(pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq),h); s=I.shape[0]; w=int(s*.8); o=(s-w)//2; O.append((n,I[o:o+w,o:o+w],P[o:o+w,o:o+w]))
pickle.dump(O,open(f'dump{S}.pkl','wb'))

