"""python score.py [suffix]  scores every held-out model + the app's current model on the 60 hand-checked pictures"""
import sys,json,glob,time,numpy as np,cv2,torch
from net import CutNet; from common import *; from crops import tests
torch.set_num_threads(int(os.environ.get('TH','1')))
def load(n): k=torch.load(f'{W}/ck_{n}.pt',weights_only=False); m=CutNet(); m.load_state_dict(k['e']); m.eval(); return m,k['s']
def pred(m,I):
    s=I.shape[0]; x=cv2.resize(I,(256,256),interpolation=cv2.INTER_AREA if s>256 else cv2.INTER_LINEAR)
    x=torch.from_numpy(x)[None].permute(0,3,1,2).float().div(127.5).sub(1)
    with torch.no_grad(): z=torch.sigmoid(m(x))[0,0].numpy()
    return cv2.resize(z,(s,s),interpolation=cv2.INTER_LINEAR)
def clean(p,h,thr=.5):
    b=(p>thr).astype(np.uint8); n,l,st,_=cv2.connectedComponentsWithStats(b,connectivity=8)
    if n<3: return b>0
    k=1+st[1:,4].argmax(); o=(l==k); d=cv2.distanceTransform((~o).astype(np.uint8),cv2.DIST_L2,5)
    for j in range(1,n):
        if j!=k and st[j,4]>15 and d[l==j].min()<.09*h: o=o|(l==j)
    return o
iou=lambda a,b: (a&b).sum()/max(1,(a|b).sum())
def edge(a,b,skip):
    ed=lambda m:(m&~(cv2.erode(m.astype(np.uint8),np.ones((3,3)),borderValue=1)>0))
    A,B=ed(a)&~skip,ed(b)&~skip
    if A.sum()<5 or B.sum()<5: return np.nan
    da=cv2.distanceTransform((~ed(a)).astype(np.uint8),cv2.DIST_L2,5); db=cv2.distanceTransform((~ed(b)).astype(np.uint8),cv2.DIST_L2,5)
    return (db[A].mean()+da[B].mean())/2
def score(P,G,h):
    body=(G==1)|(G==3); ro=G==2; r=int(max(2,.035*h)); k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,2*r+1))
    zone=(cv2.dilate(ro.astype(np.uint8),k)>0)&~body if ro.sum()>30 else np.zeros_like(body)
    o={'body':iou(P&~zone,body),'edge':edge(P&~zone,body,cv2.dilate(zone.astype(np.uint8),np.ones((3,3)))>0),'all':iou(P,G>0)}
    if ro.sum()>30: o['racket']=iou(P&zone,ro); o['found']=(P&ro).sum()/ro.sum()
    o['edgeh']=o['edge']/h*100
    return o
if __name__=='__main__':
    LAST='--final' in sys.argv; sys.argv=[a for a in sys.argv if a!='--final']   # IMG_3904 stays locked until the very end
    CL=[c for c in STILL if LAST or c!='IMG_3904']
    suf=sys.argv[1] if len(sys.argv)>1 else ''; ms={}
    for c in CL: ms[c],st=load(f'no_{c}{suf}')
    R={}; os.makedirs('pr',exist_ok=True)
    for n,c,I,G,h in tests():
        if c=='IMG_3904' and not LAST: continue
        if c in ms: p=pred(ms[c],I)
        else: ps=[pred(m,I) for m in ms.values()]; p=ps[0]      # one model, not an average; the other are listed as a spread below
        s=cv2.imread(f'selfie256/{n}.png')[...,2].astype(np.float32); s=cv2.resize(s,(I.shape[0],)*2)/255
        P=clean(p,h); S=clean(np.clip((s-.15)/.35,0,1),h); R[n]={'c':c,'ours':score(P,G,h),'app':score(S,G,h)}
        if c not in ms: R[n]['others']=[score(clean(q,h),G,h) for q in ps[1:]]
        cv2.imwrite(f'pr/{n}.png',(P*255).astype(np.uint8)); cv2.imwrite(f'pr/{n}.app.png',(S*255).astype(np.uint8))
    json.dump(R,open('scores.json','w'),default=float)
    print('steps',st); print(f"{'clip':10s} {'':5s} body  racket racket-found edge-px edge-%height")
    for c in ['CLAY_back','CLAY_side']+CL:
        for w in ('ours','app'):
            v=[r[w] for r in R.values() if r['c']==c]; q=lambda k:np.nanmean([a[k] for a in v if k in a]); print(f"{c:10s} {w:5s} {q('body'):.3f} {q('racket'):.3f}  {q('found'):.3f}        {q('edge'):.2f}    {q('edgeh'):.2f}")
        if c.startswith('CLAY'): print('           other models body:',[round(np.mean([r['others'][j]['body'] for r in R.values() if r['c']==c]),3) for j in range(len(CL)-1)])

