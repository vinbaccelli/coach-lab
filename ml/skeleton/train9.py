"""train.py name steps threads [leave,out] : goes on from our own round-6 weights. Our own marks count most; the rest learns from our own skeleton after joining over time."""
import sys,os,glob,time,math,numpy as np,torch,torch.nn.functional as F
sys.path.insert(0,'../arm'); from arm import recourt,hue; from skel import Skel,export
name,steps,th=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); out=set(sys.argv[4].split(',')) if len(sys.argv)>4 else set(); torch.set_num_threads(th); torch.manual_seed(1); rng=np.random.default_rng(1); LR=float(os.environ.get('LR','6e-4')); B=int(os.environ.get('B','12'))
IH,IW,OH,OW=256,192,64,48; H,W=352,288; FL=[0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15]
D={}; 
for f in sorted(glob.glob('cuts/*.npz')):
    c=os.path.basename(f)[:-4]
    if c.split('_')[0] in out or c.startswith('x'): continue
    z=np.load(f); D[c]=(z['X'],z['Y'],z['V'])
soft=[c for c in D if not c.startswith('hand')]; hand=[c for c in D if c.startswith('hand')]; PH=float(os.environ.get('PHAND','.35')) if hand else 0
print(name,{c:len(D[c][0]) for c in D},flush=True)
NEG=[(z['X'],z['S']) for z in (np.load(f) for f in sorted(glob.glob('neg/*.npz')))]; PN=.2   # windows without a player: every place equally likely = not sure
FR={c:np.flatnonzero((Y[:,5,0]-Y[:,6,0]>8)|((Y[:,11,0]-Y[:,12,0]>8)&~(Y[:,5,0]-Y[:,6,0]<-8))) for c,(X,Y,V) in D.items()}; FR={c:i for c,i in FR.items() if len(i)}; FW=np.array([len(i)**.5*(2 if c.startswith('hand') else 1) for c,i in FR.items()]); FW/=FW.sum(); PF=float(os.environ.get('PFRONT','.35')); print('facing',{c:len(i) for c,i in FR.items()},flush=True)
def one():
    no=rng.random()<PN
    c=(hand if rng.random()<PH else soft); nn=np.array([len(D[q][0])**.5 for q in c]); c=c[rng.choice(len(c),p=nn/nn.sum())]; X,Y,V=D[c]; i=rng.integers(len(X))
    if rng.random()<PF: c=list(FR)[rng.choice(len(FR),p=FW)]; X,Y,V=D[c]; i=rng.choice(FR[c])   # the player faces the camera (left shoulder on the picture's right)
    if no: X,q=NEG[rng.integers(len(NEG))]; p=(q+.05)**1.5; i=rng.choice(len(X),p=p/p.sum()); Y=V=None
    y0=np.zeros((17,2),np.float32);  x=torch.from_numpy(X[i].transpose(0,3,1,2).copy()).float()/255; y=y0 if no else Y[i].copy(); v=np.full(17,-1.,np.float32) if no else V[i].copy()
    k=1/math.exp(rng.normal(0,.13)); a=rng.normal(0,.10); fl=rng.random()<.5; cx=W/2+rng.normal(0,10); cy=H/2+rng.normal(0,10); R=np.array([[math.cos(a),-math.sin(a)],[math.sin(a),math.cos(a)]])*k
    if fl: R[:,0]*=-1
    g=torch.stack(torch.meshgrid(torch.arange(IW).float()-IW/2,torch.arange(IH).float()-IH/2,indexing='xy'),-1)@torch.tensor(R.T,dtype=torch.float32)+torch.tensor([cx,cy]).float(); g=(g+.5)/torch.tensor([W,H]).float()*2-1
    x=F.grid_sample(x,g.expand(3,IH,IW,2),mode='bilinear',align_corners=False); y=(y-[cx,cy])@np.linalg.inv(R).T+[IW/2,IH/2]
    if fl: y,v=y[FL],v[FL]
    if rng.random()<.35: x=recourt(x,rng)
    if rng.random()<.3: x=hue(x,rng.uniform(-math.pi,math.pi))
    if rng.random()<.08: x=x.mean(1,keepdim=True).expand(3,3,IH,IW).clone()
    if rng.random()<.3: r=rng.uniform(1.2,2.4); x=F.interpolate(F.interpolate(x,size=(int(IH/r),int(IW/r)),mode='area'),size=(IH,IW),mode='bilinear',align_corners=False)
    if rng.random()<.25: n=int(rng.integers(3,9)); ker=torch.zeros(1,1,n,n); t=rng.uniform(0,math.pi); u=np.linspace(-(n-1)/2,(n-1)/2,2*n); ker[0,0,np.round((n-1)/2+u*math.sin(t)).astype(int),np.round((n-1)/2+u*math.cos(t)).astype(int)]=1; x=F.conv2d(x.reshape(9,1,IH,IW),ker/ker.sum(),padding='same').view(3,3,IH,IW)
    if rng.random()<.25: w,h=rng.integers(12,45,2); px,py=rng.integers(0,IW-45),rng.integers(0,IH-45); x[:,:,py:py+h,px:px+w]=torch.tensor(rng.random(3)).float().view(1,3,1,1)
    if rng.random()<.1: x=x[[1,1,1]]
    elif rng.random()<.15: x=x.flip(0)
    x=(((x-.5)*rng.uniform(.7,1.3)+.5)*rng.uniform(.6,1.4)*torch.tensor(rng.uniform(.9,1.1,3)).float().view(1,3,1,1)+rng.uniform(-.06,.06)+torch.randn_like(x)*rng.uniform(0,.03)).clamp(0,1)
    return x.reshape(9,IH,IW),torch.from_numpy(y).float(),torch.from_numpy(v).float()
yy,xx=torch.meshgrid(torch.arange(OH).float(),torch.arange(OW).float(),indexing='ij')
def target(y,v):
    e=(v<0)[...,None,None]; q=(y-1.5)/4; ok=torch.isfinite(q).all(-1)&(q>-.5).all(-1)&(q[...,0]<OW-.5)&(q[...,1]<OH-.5)&(v>0); q=torch.nan_to_num(q); g=torch.exp(-((xx-q[...,0,None,None])**2+(yy-q[...,1,None,None])**2)/2); g=g/g.sum((-1,-2),keepdim=True).clamp(min=1e-6); return torch.where(e,torch.full_like(g,1/(OH*OW)),g),torch.where(v<0,torch.full_like(v,.5),ok*v)
JW=torch.tensor([.5,.3,.3,.3,.3,1.5,1.5,1.6,1.6,2,2,1,1,1,1,1,1])
if __name__=='__main__':
    net=Skel(); ema=Skel(); z0=torch.load(os.environ['FROM'],weights_only=False)['ema']; net.load_state_dict(z0); ema.load_state_dict(z0); opt=torch.optim.AdamW(net.parameters(),LR,weight_decay=1e-3); st=0; f=f'{name}.pt'; L=0; t0=time.time()
    if os.path.exists(f): z=torch.load(f,weights_only=False); net.load_state_dict(z['net']); ema.load_state_dict(z['ema']); opt.load_state_dict(z['opt']); st=z['st']; rng=np.random.default_rng(st)
    b0=st
    while st<steps:
        for g in opt.param_groups: g['lr']=LR*min(1,(st+1)/200)*(.02+.98*.5*(1+math.cos(math.pi*st/steps)))
        b=[one() for _ in range(B)]; x=torch.stack([q[0] for q in b]); g,m=target(torch.stack([q[1] for q in b]),torch.stack([q[2] for q in b])); m=m*JW
        z=net(x).flatten(2).log_softmax(-1); g=g.flatten(2); l=(-(g*z).sum(-1)+(g*(g+1e-9).log()).sum(-1)); l=(l*m).sum()/m.sum(); opt.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),1.); opt.step(); st+=1; L+=l.item()
        with torch.no_grad():
            d=min(.998,(st+1)/(st+20))
            for a,q in zip(ema.parameters(),net.parameters()): a.mul_(d).add_(q,alpha=1-d)
        if st%100==0: print(time.strftime('%H:%M'),name,st,f'loss {L/100:.3f}',f'{(time.time()-t0)/(st-b0):.2f} s/step',flush=True); L=0
        if st%250==0 or st==steps: torch.save(dict(net=net.state_dict(),ema=ema.state_dict(),opt=opt.state_dict(),st=st),f+'.tmp'); os.replace(f+'.tmp',f)
    export(ema,name); print('DONE',name,flush=True)
