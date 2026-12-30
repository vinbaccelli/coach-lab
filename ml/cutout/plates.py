import sys
from near import *
def low(fn,w=640):
    def g(n,c,i,I,h,sq):
        G=fn(c,i,sq); k=w/1280; s=I.shape[0]; z=max(8,round(s*k)); G=cv2.resize(cv2.resize(G,(z,z),interpolation=cv2.INTER_AREA),(s,s),interpolation=cv2.INTER_LINEAR)
        return near(I,G,joints(c,i),size(c,i,h),sq,today(n,sq,'none'))|today(n,sq,'mobile')
    return g
def full(fn): return lambda n,c,i,I,h,sq: near(I,fn(c,i,sq),joints(c,i),size(c,i,h),sq,today(n,sq,'none'))|today(n,sq,'mobile')
A={'a':{'excl 24 +-8s':full(lambda c,i,q:plate(c,i,24,100,True,q)),'plain 24 +-8s':full(lambda c,i,q:plate(c,i,24,100,False,q)),'plain 11 3s':full(lambda c,i,q:plate(c,i,11,18,False,q))},
   'b':{'plain 24 clip':full(lambda c,i,q:plate(c,i,24,10**6,False,q)),'plain 11 clip':full(lambda c,i,q:plate(c,i,11,10**6,False,q)),'plain24clip 640':low(lambda c,i,q:plate(c,i,24,10**6,False,q)),'app 11 3s 640':low(lambda c,i,q:plate(c,i,11,18,False,q))}}
table(A[sys.argv[1]])

