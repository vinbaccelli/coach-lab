"""three-picture nets on rackets and bodies. python race.py SUFFIX [--alone: neighbours replaced by the picture itself]"""
import sys
from racket import *; from net3 import CutNet3; from widen import CutNetW
suf=sys.argv[1]; NN=int(os.environ.get('CUTN','256')); AL='--alone' in sys.argv
def load3(n): k=torch.load(f'{W}/ck_{n}.pt',weights_only=False); m=(CutNetW if k['e']['s0.0.weight'].shape[0]==16 else CutNet3)(); m.load_state_dict(k['e']); m.eval(); return m,k['s']
def sq_of(n,c,G):
    b=box_at(places(c),ftime(c,int(n[-5:])),.6) if c.startswith('IMG') else None
    if b is None: g=cv2.imread(f'{W}/gt/{n}.png',0); ys,xs=np.where((g==1)|(g==3)); b=(xs.min(),ys.min(),xs.max(),ys.max())
    return tuple(int(round(v)) for v in square(b,1.6))
def pred3(m,n,c,I,sq,step=1,al=False):
    i=int(n[-5:]); X=[I]
    for q in(-step,step):
        a=None if al else cv2.imread(f'{W}/fr/{c}/{i+q:05d}.jpg'); X.append(I if a is None else boxed(a,sq))
    s=I.shape[0]; x=np.concatenate([cv2.resize(a,(NN,NN),interpolation=cv2.INTER_AREA if s>NN else cv2.INTER_LINEAR) for a in X],2)
    x=torch.from_numpy(x)[None].permute(0,3,1,2).float().div(127.5).sub(1)
    with torch.no_grad(): z=torch.sigmoid(m(x))[0,0].numpy()
    return cv2.resize(z,(s,s),interpolation=cv2.INTER_LINEAR)
if __name__=='__main__':
    MS={c:load3(f'no_{c}{suf}') for c in STILL if c!='IMG_3904'}; print('steps',[v[1] for v in MS.values()],'alone' if AL else 'with neighbours')
    B={}
    for n,c,I,G,h in tests():
        if c=='IMG_3904': continue
        P=clean(pred3(MS.get(c,MS['IMG_6768'])[0],n,c,I,sq_of(n,c,G),al=AL),h); B.setdefault(c,[]).append(score(P,G,h)); os.makedirs('pr3',exist_ok=True); AL or cv2.imwrite(f'pr3/{n}.png',(P*255).astype(np.uint8))
    for c,v in B.items(): q=lambda k:np.nanmean([a[k] for a in v if k in a]); print(f"{c:10s} body {q('body'):.3f} racket {q('racket'):.3f} found {q('found'):.3f} edge {q('edge'):.2f}")
    f=lambda n,c,i,I,h,sq:clean(pred3(MS[c][0],n,c,I,sq,al=AL),h)
    table({'net 3 pictures':f},verbose='-v' in sys.argv)

