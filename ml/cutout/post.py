"""clean-up variants on the held-out predictions of the 3-picture net (dev pictures only)"""
from race import *
import os
MS={c:load3(f'no_{c}{suf}')[0] for c in STILL if c!='IMG_3904'}; C={}
for n,c,I,G,h in tests():
    if c!='IMG_3904': C[n]=(c,G,h,pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq_of(n,c,G)))
def holes(P,p,h,t,mx):
    n,l,st,_=cv2.connectedComponentsWithStats((~P).astype(np.uint8),connectivity=4); P=P.copy()
    for j in range(1,n):
        x,y,w,hh,a=st[j]
        if x>0 and y>0 and x+w<P.shape[1] and y+hh<P.shape[0] and (a<mx*h*h or p[l==j].mean()>t): P[l==j]=True
    return P
def hyst(p,h,lo):
    P=clean(p,h); n,l=cv2.connectedComponents((p>lo).astype(np.uint8),connectivity=8); d=cv2.dilate((p>.75).astype(np.uint8),np.ones((3,3)))>0
    return P|((p>lo)&(cv2.dilate(P.astype(np.uint8),np.ones((3,3)))>0))
V={'as is':lambda p,h:clean(p,h),'thr .4':lambda p,h:clean(p,h,.4),'thr .3':lambda p,h:clean(p,h,.3),'thr .2':lambda p,h:clean(p,h,.2),'holes':lambda p,h:holes(clean(p,h),p,h,.2,.0015),'holes+':lambda p,h:holes(clean(p,h),p,h,.08,.004),'.35+holes':lambda p,h:holes(clean(p,h,.35),p,h,.1,.003)}
for k,f in V.items():
    o={}
    for n,(c,G,h,p) in C.items(): o.setdefault(c,[]).append(score(f(p,h),G,h))
    q=lambda c,m:np.nanmean([a[m] for a in o[c] if m in a]); print(f'{k:10s}',' | '.join(f"{c[-5:]} {q(c,'body'):.3f} {q(c,'racket'):.2f}/{q(c,'found'):.2f} {q(c,'edgeh'):.2f}" for c in o))

