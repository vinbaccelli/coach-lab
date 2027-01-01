"""exam.py r6|file.pt ... : our own hand marks on clips the nets never saw. Share of joints within 5% / 10% of the player's height; swapped = lands on the other side's joint."""
import sys,glob,numpy as np,torch; from skel import Skel; torch.set_num_threads(1)
FL=[0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15]; G={'arms':range(7,11),'legs':range(13,17),'trunk':[5,6,11,12]}; E={f[5:-4]:np.load(f) for f in sorted(glob.glob('exam_*.npz'))}
def points(m):
    m=m.numpy(); o=np.zeros((17,2))
    for j in range(17):
        r,c=np.unravel_index(m[j].argmax(),(64,48)); a,b=max(0,r-2),max(0,c-2); w=m[j,a:r+3,b:c+3]; w=np.exp(w-w.max()); yy,xx=np.mgrid[a:a+w.shape[0],b:b+w.shape[1]]; o[j]=[(w*xx).sum()/w.sum()*4+1.5,(w*yy).sum()/w.sum()*4+1.5]
    return o
for n in sys.argv[1:]:
    net=Skel()
    if n!='r6': z=torch.load(n,weights_only=False); net.load_state_dict(z['ema']); print('step',z['st'])
    net.eval(); A=[]
    for c,z in E.items():
        R=[]
        with torch.no_grad():
            for X,y,v in zip(z['X'],z['Y'],z['V']):
                x=torch.from_numpy(X[:,48:304,48:240].transpose(0,3,1,2).copy()).float().reshape(1,9,256,192)/255; p=points(net(x)[0]); t=y-[48,48]
                for j in range(17):
                    if v[j]>0 and (t[j]>0).all() and t[j][0]<192 and t[j][1]<256:
                        e=np.hypot(*(p[j]-t[j]))/150.4; o=np.hypot(*(p[j]-t[FL[j]]))/150.4 if v[FL[j]]>0 else 9; R.append((j,e,o<.1 and o<e and np.hypot(*(t[j]-t[FL[j]]))/150.4>.08))
        A+=R; s=lambda R:f"{len(R):4d} joints  5% {100*np.mean([r[1]<.05 for r in R]):5.1f}  10% {100*np.mean([r[1]<.1 for r in R]):5.1f}  swapped {100*np.mean([r[2] for r in R]):4.1f}"; print(f'{n:8s} {c:7s}',s(R),' '.join(f"{g} {100*np.mean([r[1]<.1 for r in R if r[0] in q]):.0f}" for g,q in G.items() if any(r[0] in q for r in R)))
    print(f'{n:8s} ALL    ',s(A),' '.join(f"{g} {100*np.mean([r[1]<.1 for r in A if r[0] in q]):.0f}" for g,q in G.items()),flush=True)
