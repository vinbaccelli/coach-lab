"""Racket score per picture and part, all methods on the same hand-traced rackets. python racket.py [-v]"""
import sys,json
from score import *
def split(ro,h):
    """hand-traced racket -> frame (rim of the head), strings (inside of the head), handle (throat + grip)"""
    r=ro.astype(np.uint8); d=cv2.distanceTransform(r,cv2.DIST_L2,5); R=max(1,int(d.max()*.62)); K=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*R+1,)*2)
    head=(cv2.dilate(cv2.morphologyEx(r,cv2.MORPH_OPEN,K),np.ones((3,3)))>0)&ro; t=max(1.5,.014*h); return dict(frame=head&(d<=t),strings=head&(d>t),handle=ro&~head)
def boxed(m,sq):
    x,y,s=sq; p=600; return cv2.copyMakeBorder(m,p,p,p,p,cv2.BORDER_CONSTANT,value=0)[y+p:y+p+s,x+p:x+p+s]
def cases(final=False):
    for n,c,I,G,h in tests():
        if not c.startswith('IMG') or (c=='IMG_3904' and not final) or (G==2).sum()<=30: continue
        i=int(n[-5:]); yield n,c,i,I,G,h,tuple(int(round(v)) for v in square(box_at(places(c),ftime(c,i),.6),K_))
K_=1.6
def today(n,sq,kind):
    f=lambda s:(lambda a:None if a is None else boxed(a,sq))(cv2.imread(f'{W}/today/{n}.{s}.png',0))
    a=f('person-plate' if kind=='plate' else 'person'); b=f('racket-'+kind) if kind in('mobile','sam2') else None
    return (a if b is None else np.maximum(a,b))>=128
def one(P,G,h):
    s=score(P,G,h); q=split(G==2,h); r=int(.03*h); far=~(cv2.dilate((G>0).astype(np.uint8),np.ones((2*r+1,)*2))>0)
    return dict(junk=(P&far).sum()/(G==2).sum(),edge=s['edgeh'],iou=s['racket'],found=s['found'],**{k:(P&v).sum()/v.sum() if v.sum()>8 else np.nan for k,v in q.items()})
def table(M,final=False,verbose=False):
    R={}
    for n,c,i,I,G,h,sq in cases(final):
        R[n]={k:one(f(n,c,i,I,h,sq),G,h) for k,f in M.items()}
        if verbose: print(n[4:],' | '.join(f"{k} {v['iou']:.2f}/{v['found']:.2f}" for k,v in R[n].items()))
    print(f"{'':22s}  iou  found frame strings handle junk body-edge%  >20% missing  nothing(<10%)")
    for c in sorted({n[:8] for n in R})+['']:
        for k in M:
            v=[r[k] for n,r in R.items() if n.startswith(c)]; a=lambda q:np.nanmean([x[q] for x in v])
            print(f"{c or 'ALL':8s} {k:13s} "+' '.join(f'{a(q):.2f} ' for q in('iou','found','frame','strings','handle','junk','edge')),f"   {sum(x['found']<.8 for x in v)}/{len(v)}        {sum(x['found']<.1 for x in v)}/{len(v)}")
    return R
def court(n,c,i,I,h,sq): return boxed(cv2.imread(f'{W}/mk/{c}/{i:05d}.png',0),sq)>100
METHODS={'person only':lambda n,c,i,I,h,sq:today(n,sq,'none'),'today phone':lambda n,c,i,I,h,sq:today(n,sq,'mobile'),'app plate(off)':lambda n,c,i,I,h,sq:today(n,sq,'plate'),'empty court':court}
if __name__=='__main__': json.dump(table(METHODS,verbose='-v' in sys.argv),open('racket_scores.json','w'),default=float)

