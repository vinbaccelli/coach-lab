"""Empty-court masks against the hand-traced rackets. Body is NOT scored: the still-clip body truth started from these masks (circular)."""
import json
from score import *
def parts(P,G):
    ro=(G==2); 
    if ro.sum()<30: return None
    h=ro.astype(np.uint8); rim=ro&~(cv2.erode(h,np.ones((3,3)),iterations=max(1,int(.012*G.shape[0])))>0); return dict(found=(P&ro).sum()/ro.sum(),edge=(P&rim).sum()/rim.sum(),inside=(P&ro&~rim).sum()/max(1,(ro&~rim).sum()))
if __name__=='__main__':
    D=json.load(open('scores.json')); A={}
    for n,c,I,G,h in tests():
        if not c.startswith('IMG') or c=='IMG_3904' or (G==2).sum()<=30: continue
        i=n.rsplit('_',1)[1]; m=cv2.imread(f'mk/{c}/{i}.png',0); b=box_at(places(c),ftime(c,int(i)),.6); x,y,s=[int(round(v)) for v in square(b,1.6)]; p=600
        P=cv2.copyMakeBorder(m,p,p,p,p,cv2.BORDER_CONSTANT,value=0)[y+p:y+p+s,x+p:x+p+s]>100
        S=cv2.imread(f'selfie256/{n}.png')[...,2].astype(np.float32); S=clean(np.clip((cv2.resize(S,(s,s))/255-.15)/.35,0,1),h)
        a,q=score(P,G,h),score(S,G,h); A[n]=(a['racket'],parts(P,G),q['racket'],parts(S,G)); print(f"{n:16s} court iou {a['racket']:.2f} found {a['found']:.2f} | app iou {q['racket']:.2f} found {q['found']:.2f}")
    for c in STILL[:3]:
        v=[x for k,x in A.items() if k.startswith(c)]; print(c,'court',round(np.mean([x[0] for x in v]),3),{k:round(np.mean([x[1][k] for x in v]),2) for k in v[0][1]},'| app',round(np.mean([x[2] for x in v]),3),{k:round(np.mean([x[3][k] for x in v]),2) for k in v[0][3]},'missing >20%: court',sum(x[1]['found']<.8 for x in v),'app',sum(x[3]['found']<.8 for x in v),'of',len(v))

