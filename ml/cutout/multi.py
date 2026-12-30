import sys
from near import *
def fr(c,sq,n):
    N=len(glob.glob(f'{W}/fr/{c}/*.jpg')); return np.stack([boxed(frame(c,int((q+.5)*N/n)),sq) for q in range(n)])
med=lambda S:np.sort(S,0)[(len(S)-1)//2].astype(np.float32)
def best(I,Gs,h):
    A=I.astype(np.float32); D=[]
    for G in Gs:
        d0=np.abs(A-G).max(2); q=d0<14; g=np.median((A[q]+4)/(G[q]+4),0) if q.sum()>300 else 1
        D.append(cv2.GaussianBlur((A-G*g)**2,(0,0),.012*h).sum(2))
    k=np.argmin(np.stack(D),0); return np.take_along_axis(np.stack(Gs),k[None,...,None],0)[0]
def mode(n,parts,al=True):
    def f(nm,c,i,I,h,sq):
        S=fr(c,sq,n); Gs=[med(s) for s in np.array_split(S,parts)]+([med(S)] if al and parts>1 else []); G=best(I,Gs,h) if len(Gs)>1 else Gs[0]
        return near(I,G,joints(c,i),size(c,i,h),sq,today(nm,sq,'none'))|today(nm,sq,'mobile')
    return f
A={'a':{'one plate 11':mode(11,1),'one plate 21':mode(21,1),'2 parts of 11':mode(11,2)},'b':{'3 parts of 15':mode(15,3),'3 parts of 21':mode(21,3),'4 parts of 20':mode(20,4)}}
if __name__=="__main__": table(A[sys.argv[1]])

