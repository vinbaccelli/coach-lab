"""round 6: Data5 + the really longer exposures of mkblur.py; pictures are memory-mapped, shared by the four runs"""
from data5 import *
MM=f'{W}/mm'
def build(c):
    os.makedirs(MM,exist_ok=True); z=np.load(f'{W}/ds2_{c}.npz'); q=lambda k,a:np.save(f'{MM}/{c}_{k}.npy',a)
    for k in 'IGMV': q(k,z[k])
    q('R',np.stack([thin_parts(a,g,m) for a,g,m in zip(z['I'],z['G'],z['M'])]))
    if os.path.exists(f'{W}/dsb_{c}.npz'):
        b=np.load(f'{W}/dsb_{c}.npz'); q('Ib',b['I']); q('Mb',b['M']); q('Rb',np.stack([thin_parts(a,g,m)|((r)&(m==255)) for a,g,m,r in zip(b['I'],z['G'],b['M'],b['R'])]))
class Data6(Data5):
    def __init__(s,clips,seed=0):
        s.r=np.random.default_rng(seed); s.D=[]; s.st=[]; s.B={}; s.pick=None; s.pb=.4; s.w=[.35 if c=='IMG_6768' else 1. for c in clips]
        for c in clips:
            L=lambda k:np.load(f'{MM}/{c}_{k}.npy',mmap_mode='r'); d={k:L(k) for k in 'IGMVR'}; z=np.load(f'{W}/ds2_{c}.npz')['id']
            d['pos']={int(v):j for j,v in enumerate(z)}; d['ids']=z; d['sq']=np.array([np.load(f'{W}/mk/{c}/{int(v):05d}.npy')[:3] for v in z],float); a=d['R'].reshape(len(z),-1).sum(1); d['big']=np.where(a>np.percentile(a,45))[0]
            if os.path.exists(f'{MM}/{c}_Ib.npy'): b=dict(d,I=L('Ib'),M=L('Mb'),R=L('Rb')); a=b['R'].reshape(len(z),-1).sum(1); b['big']=np.where(a>np.percentile(a,45))[0]; s.B[len(s.D)]=b
            s.D.append(d); F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg'))
            for f in F[::max(1,len(F)//5)]: a=cv2.imread(f); s.st.append(a[:int(a.shape[0]*.42)])
    def choose(s):
        j=int(s.r.integers(len(s.D))); d=s.B[j] if j in s.B and s.r.random()<s.pb*s.w[j] else s.D[j]
        i=d['big'][s.r.integers(len(d['big']))] if s.r.random()<.65 else s.r.integers(len(d['I'])); return d,int(i)
    def comp(s,B,I,G,M,tint=True):                    # unsure spots (feet, their shadow) are pasted along, else legs end in the air; they still do not count in the loss
        if s.r.random()<.8: return Data.comp(s,B,I,G,np.where(M==128,255,M),tint)
        return Data5.comp(s,B,I,G,M,tint)
if __name__=='__main__':
    import sys,time
    if sys.argv[1]=='build': [build(c) for c in ('IMG_6768','IMG_6705','IMG_6664','IMG_3904')]
    D=Data6(['IMG_6768','IMG_6664'],5); D.pb=1.; t=time.time(); A=[D.one() for _ in range(18)]; print((time.time()-t)/18,'s each'); R=[]
    for X,T,_ in A: l=X[...,:3].copy(); l[T[0]>0]=l[T[0]>0]//2+np.uint8([0,90,0]); R.append(np.hstack([X[...,:3],l]))
    cv2.imwrite('aug6.jpg',cv2.resize(np.vstack([np.hstack(R[q:q+3]) for q in range(0,18,3)]),None,fx=.6,fy=.6,interpolation=cv2.INTER_AREA))

