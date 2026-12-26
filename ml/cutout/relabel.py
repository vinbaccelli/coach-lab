"""python relabel.py HELDOUT SUFFIX : for the three clips this fold trains on, masks where label and our own net of this fold disagree become 'do not count'; unsure spots the net is sure of are decided"""
import sys,torch; from common import *; from net3 import CutNet3
H,S=sys.argv[1:3]; torch.set_num_threads(1); m=CutNet3(); m.load_state_dict(torch.load(f'{W}/ck_no_{H}{S}.pt',weights_only=False)['e']); m.eval(); D=f'{W}/mm/no_{H}'; os.makedirs(D,exist_ok=True)
for c in STILL:
    if c==H: continue
    ids=[int(v) for v in np.load(f'{W}/ds2_{c}.npz')['id']]; pos={v:j for j,v in enumerate(ids)}; sq=np.array([np.load(f'{W}/mk/{c}/{v:05d}.npy')[:3] for v in ids],float); V=np.load(f'{W}/mm/{c}_V.npy',mmap_mode='r')
    for b in ('','b'):
        if not os.path.exists(f'{W}/mm/{c}_I{b}.npy'): continue
        I=np.load(f'{W}/mm/{c}_I{b}.npy',mmap_mode='r'); M=np.load(f'{W}/mm/{c}_M{b}.npy').copy(); n0=[(M==255).sum(),(M==128).sum()]; ch=[0,0,0]
        for j,v in enumerate(ids):
            X=[I[j]]
            for q in(-1,1):
                t=pos.get(v+q)
                if t is None: X.append(I[j]); continue
                a=sq[t][2]/sq[j][2]; X.append(cv2.warpAffine(np.asarray(I[t]),np.float32([[a,0,(sq[t][0]-sq[j][0])*352/sq[j][2]],[0,a,(sq[t][1]-sq[j][1])*352/sq[j][2]]]),(352,352)))
            x=torch.from_numpy(np.concatenate([cv2.resize(np.asarray(k),(320,320),interpolation=cv2.INTER_AREA) for k in X],2))[None].permute(0,3,1,2).float().div(127.5).sub(1)
            with torch.no_grad(): p=((torch.sigmoid(m(x))+torch.sigmoid(m(x.flip(3))).flip(3))/2)[0,0].numpy()
            p=cv2.resize(p,(352,352)); o=M[j].copy(); un=((o==255)&(p<.25))|((o==0)&(p>.75)); y=(o==128)&(p>.93); z=(o==128)&(p<.04); M[j][un]=128; M[j][y]=255; M[j][z]=0; ch[0]+=un.sum(); ch[1]+=y.sum(); ch[2]+=z.sum()
        np.save(f'{D}/{c}_M{b}.npy',M); print(H,c,b or '-','player px',n0[0],'unsure',n0[1],'| now unsure',ch[0],'unsure->player',ch[1],'unsure->court',ch[2],flush=True)

