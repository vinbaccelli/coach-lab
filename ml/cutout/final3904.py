"""the one and only test on IMG_3904, as frozen in the log"""
import race; from race import *; import importlib,pickle
from score import clean
def net(s,z):
    m=load3(f'no_IMG_3904{s}')[0]
    def f(n,c,i,I,h,sq): race.NN=z; return clean(pred3(m,n,c,I,sq),h)
    return f
ns={}; t=open('post2.py').read(); a=t.index('E=lambda'); b=t.index("if __name__") if "if __name__" in t else len(t); exec('import cv2,numpy as np\n'+t[a:t.index('def tie')]+t[t.index('def tie'):].split('return q>0')[0]+'return q>0\n',ns)
main=net('_aA7',320)
def tidy(n,c,i,I,h,sq): P=main(n,c,i,I,h,sq); return ns['tie'](ns['fill'](ns['crumbs'](P,h),I,h),h)
def br(n,c,i,I,h,sq): return boxed(cv2.imread(f'{W}/today/{n}.cut.png',0),sq)>=128
M={'app person':METHODS['person only'],'today phone':METHODS['today phone'],'empty court':court,'aA7 320':main,'aA7 320 tidy MAIN':tidy,'MAIN in browser':br,'aA7 288':net('_aA7',288),'p224 224':net('_p224',224)}
C=[t for t in cases(True) if t[1]=='IMG_3904']; print(len(C),'pictures with a racket'); R={k:[] for k in M}; B={k:[] for k in M}; S=[]
for n,c,i,I,G,h,sq in C:
    row=[I]; q=[]
    for k,f in M.items():
        try: P=f(n,c,i,I,h,sq)
        except Exception as e: print(n,k,'FAILED',e); continue
        P=np.asarray(P)>0; o=one(P,G,h); R[k].append(o); B[k].append(score(P,G,h)); q.append(f"{o['iou']:.2f}")
        if k in('today phone','aA7 320 tidy MAIN'): row.append(np.where(P[...,None],I,np.uint8([150,60,190])))
    print(n[4:],' '.join(q)); S.append(np.hstack([cv2.resize(x,(300,300)) for x in row]))
for k in M:
    a=lambda q:np.nanmean([x[q] for x in R[k]]); b=lambda q:np.nanmean([x[q] for x in B[k]])
    if R[k]: print(f"{k:20s} body {b('body'):.3f} edge {b('edge'):.2f}px | racket {a('iou'):.2f} found {a('found'):.2f} frame {a('frame'):.2f} strings {a('strings'):.2f} handle {a('handle'):.2f} junk {a('junk'):.2f} | >20% missing {sum(x['found']<.8 for x in R[k])}/{len(R[k])} lost {sum(x['found']<.1 for x in R[k])}")
S+=[S[0]*0]*(len(S)%2); cv2.imwrite('final3904.jpg',np.vstack([np.hstack(S[i:i+2]) for i in range(0,len(S),2)]),[1,90])

