"""python tr.py NAME STEPS THREADS ; fine-tunes the app's cut-out net; resumes by itself"""
import sys,time; from base import *; import torch.nn.functional as F
name,steps=sys.argv[1],int(sys.argv[2]); torch.set_num_threads(int(sys.argv[3])); B=6; torch.manual_seed(0)
C={'serves_a':.17,'serves_c':.08,'cball_a':.12,'cback_a':.08,'gfeed_a':.12,'6664_a':.06,'6705_a':.06,'6768_a':.06,'gball_a':.06,'match_b':.07,'cside_b':.06,'rg_a':.03,'fed_a':.03}; D={}
for c in C: z=np.load(f'D2_{c}.npz'); D[c]=(z['X'],z['Y'],z['V'])
m=model(); e=model(); o=torch.optim.AdamW([p for n,p in m.named_parameters() if not n.startswith('o2')],lr=1e-4,weight_decay=.01); st=0; ck=f'{name}.pt'
if os.path.exists(ck): k=torch.load(ck,weights_only=False); m.load_state_dict(k['n']); e.load_state_dict(k['e']); o.load_state_dict(k['o']); st=k['s']
r=np.random.default_rng(7+st); names=list(C); pr=np.array([C[c] for c in names]); pr/=pr.sum()
def one():
    X,Y,V=D[names[r.choice(len(names),p=pr)]]; j=r.integers(len(X)); n=X.shape[2]; s=N*r.uniform(.86,1.14); cx,cy=n/2+r.uniform(-14,14),n/2+r.uniform(-14,14); a=np.deg2rad(r.uniform(-5,5)); f=-1 if r.random()<.5 else 1; k=N/s
    R=np.array([[k*np.cos(a)*f,-k*np.sin(a)],[k*np.sin(a)*f,k*np.cos(a)]]); M=np.float32(np.c_[R,N/2-R@np.array([cx,cy])]); w=lambda im,i:cv2.warpAffine(im,M,(N,N),flags=i)
    A=[w(q,cv2.INTER_LINEAR).astype(np.float32) for q in X[j]]
    if r.random()<.5: A[1],A[2]=A[2],A[1]
    g=r.uniform(.8,1.2,3)*r.uniform(.75,1.25); b=r.uniform(-15,15); z=r.uniform(0,4); A=[np.clip(q*g+b+r.normal(0,z,q.shape),0,255) for q in A]
    return np.concatenate(A,2)/127.5-1,w(Y[j],cv2.INTER_NEAREST),w(V[j],cv2.INTER_NEAREST)
t0=time.time(); L=[]
for s in range(st,steps):
    for g in o.param_groups: g['lr']=2e-4*min(1,(s+1)/100)*(.5+.5*np.cos(np.pi*s/steps))+2e-6
    b=[one() for _ in range(B)]; x=torch.from_numpy(np.stack([q[0] for q in b])).permute(0,3,1,2).float().contiguous(memory_format=torch.channels_last); t=torch.from_numpy(np.stack([q[1] for q in b]))[:,None].float(); w=torch.from_numpy(np.stack([q[2] for q in b]))[:,None].float()
    m.train(); z=m(x)[0]; p=torch.sigmoid(z); i=(p*t*w).sum((2,3)); l=(F.binary_cross_entropy_with_logits(z,t,reduction='none')*w).sum()/w.sum()+.7*(1-(2*i+30)/(((p+t)*w).sum((2,3))+30)).mean()
    o.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(m.parameters(),1.); o.step(); L.append(l.item())
    with torch.no_grad():
        d=min(.995,(s+1)/(s+20))
        for a,c in zip(e.state_dict().values(),m.state_dict().values()): a.lerp_(c,1-d) if a.is_floating_point() else a.copy_(c)
    if (s+1)%50==0: print(time.strftime('%H:%M'),name,s+1,round(float(np.mean(L[-50:])),4),round((time.time()-t0)/(s+1-st),2),'s/step',flush=True)
    if (s+1)%100==0 or s+1==steps: torch.save({'n':m.state_dict(),'e':e.state_dict(),'o':o.state_dict(),'s':s+1},ck+'.t'); os.replace(ck+'.t',ck)
