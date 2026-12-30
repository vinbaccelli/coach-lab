"""steadiness: 60 pictures a second, stretches of 12 on unseen clips. A point flickers when it differs from the picture
before AND after while those two agree and the picture itself hardly changed there. python flick.py SUFFIX"""
import glob
from race import *; from score import clean
torch.set_num_threads(2); CL=glob.glob(f'{W}/clips/*')
def stretch(c,a,k=12):
    v=cv2.VideoCapture([f for f in CL if c in f][0]); v.set(cv2.CAP_PROP_POS_FRAMES,a-5); F=[]
    for _ in range(k+10):
        ok,f=v.read(); 
        if not ok: break
        F.append(f)
    return F
def run(suf,smooth=(0,1)):
    out={s:[] for s in smooth}; blob={s:[] for s in smooth}
    for c in('IMG_6768','IMG_6705','IMG_6664'):
        m,_=load3(f'no_{c}{suf}'); P=places(c); n=len(os.listdir(f'{W}/fr/{c}'))
        for i in np.linspace(12,n-12,6).astype(int):
            b=box_at(P,ftime(c,i),.6)
            if b is None: continue
            sq=tuple(int(round(v)) for v in square(b,1.6)); h=b[3]-b[1]; F=[boxed(f,sq) for f in stretch(c,i*5+1)]
            if len(F)<22: continue
            Z=[]
            for j in range(5,17):
                x=np.concatenate([cv2.resize(F[q],(NN,NN),interpolation=cv2.INTER_AREA if sq[2]>NN else cv2.INTER_LINEAR) for q in(j,j-5,j+5)],2)
                with torch.no_grad(): z=torch.sigmoid(m(torch.from_numpy(x)[None].permute(0,3,1,2).float().div(127.5).sub(1)))[0,0].numpy()
                Z.append(cv2.resize(z,(sq[2],)*2))
            I=[cv2.GaussianBlur(F[j],(3,3),0).astype(np.int16) for j in range(5,17)]; same=lambda a,b:np.abs(I[a]-I[b]).max(2)<14
            for s in smooth:
                Y=Z if not s else [Z[0]]+[np.where(same(j,j-1)&same(j,j+1),(Z[j-1]+2*Z[j]+Z[j+1])/4,Z[j]) for j in range(1,11)]+[Z[11]]
                M=[clean(y,h).astype(bool) for y in Y]
                for j in range(1,11):
                    f=(M[j]!=M[j-1])&(M[j]!=M[j+1])&same(j,j-1)&same(j,j+1); out[s].append(f.sum()/M[j].sum())
                    k,_,st,_=cv2.connectedComponentsWithStats(f.astype(np.uint8)); blob[s].append(max([0]+list(st[1:,4]))/h/h)
    for s in smooth: o=np.array(out[s]); q=np.array(blob[s]); print(suf,'eased with neighbours' if s else 'as it is',f'pictures {len(o)} flicker mean {100*o.mean():.2f}% worst {100*o.max():.1f}% of the player; pictures with a visible patch popping (>.0015 h2): {(q>.0015).sum()}',flush=True)
if __name__=='__main__': [run(s) for s in sys.argv[1:]]

