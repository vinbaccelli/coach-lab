"""neg.py clip [video-track dir] -> neg/clip.npz : windows of our training clips without the player; a place where round 6 is sure of a body is left out (it may be another person). S = how sure round 7 is there."""
import sys,json,os,subprocess,numpy as np,cv2,torch; from skel import Skel
torch.set_num_threads(1); c=sys.argv[1]; d=sys.argv[2] if len(sys.argv)>2 else 'tr'; out=sys.argv[3] if len(sys.argv)>3 else 'neg'; J=json.load(open(f'{d}/{c}.json')); w,h,n,lag=J['w'],J['h'],J['n'],J['lag']; L=max(w,h); r=np.random.default_rng(len(c)*7+ord(c[0])); H,W,PX=352,288,150.4
xy=np.array([np.nan if a is None else a for a in J['xy']],np.float32).reshape(-1,17,2); win=np.array(J['win']); K=np.linspace(lag,n-lag-1,int(os.environ.get('F','30'))).astype(int); need={g for f in K for g in(f-lag,f,f+lag)}; F={}
p=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-threads','1','-ss',str(J['start']),'-i',J['video'],'-vf',f'scale={w}:{h}','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
for f in range(max(need)+1):
    b=p.stdout.read(w*h*3)
    if len(b)<w*h*3: break
    if f in need: F[f]=np.frombuffer(b,np.uint8).reshape(h,w,3)
p.kill(); a=Skel().eval(); b=Skel(); b.load_state_dict(torch.load('s7.pt',weights_only=False)['ema']); b.eval()
def sure(m,x):
    with torch.no_grad(): z=m(x).flatten(2).softmax(-1).view(-1,17,64,48)[:,5:]
    q=torch.nn.functional.avg_pool2d(z,5,1,2)*25; return q.flatten(2).max(-1).values.mean(1).numpy()
X=[];A=[];B=[]
for f in K:
    if not win[f]>0 or any(g not in F for g in(f-lag,f,f+lag)): continue
    q=xy[f][np.isfinite(xy[f]).all(1)]; x=[]
    if len(q)<8: continue
    for _ in range(200):
        if len(x)==12: break
        hh=win[f]*r.uniform(.6,1.4) if r.random()<.6 else L*r.choice([.095,.16])*r.uniform(.85,1.2); cx,cy=r.uniform(0,w),r.uniform(.15*h,h)
        if r.random()<.5: cx,cy=q[:,0].mean()+r.choice([-1,1])*r.uniform(.6,2)*win[f],q[:,1].mean()+r.normal(0,.35)*win[f]   # near the player counts most
        bx=(cx-.42*hh,cy-.62*hh,cx+.42*hh,cy+.62*hh)
        if not(0<=cx<w and 0<=cy<h) or ((q[:,0]>bx[0]-.1*hh)&(q[:,0]<bx[2]+.1*hh)&(q[:,1]>bx[1])&(q[:,1]<bx[3])).any(): continue
        s=PX/hh; M=np.array([[s,0,W/2-cx*s],[0,s,H/2-cy*s]]); g=(lambda im:im) if s>=1 else (lambda im:cv2.GaussianBlur(im,(0,0),.5*max(.01,(1/s**2-1))**.5))
        x.append(np.stack([cv2.warpAffine(F[t],M,(W,H),flags=cv2.INTER_LINEAR) if s>=1 else g(cv2.warpAffine(F[t],M,(W,H),flags=cv2.INTER_AREA)) for t in(f-lag,f,f+lag)]))
    if not x: continue
    x=np.stack(x); t=torch.from_numpy(x[:,:,48:304,48:240].transpose(0,1,4,2,3).copy()).float().reshape(len(x),9,256,192)/255; X.append(x);A.append(sure(a,t));B.append(sure(b,t))
X=np.concatenate(X);A=np.concatenate(A);B=np.concatenate(B); k=A<.45; os.makedirs(out,exist_ok=True); np.savez(f'{out}/{c}.npz',X=X[k],S=B[k]); print(c,len(X),'kept',int(k.sum()),'round 6 sure (>.5) in',int((A>.5).sum()),'| of the kept, round 7 sure >.5',int((B[k]>.5).sum()),'>.3',int((B[k]>.3).sum()),flush=True)
i=np.argsort(-B[k])[:10]; cv2.imwrite(f'{out}/{c}.jpg',np.hstack([X[k][j][1][48:304,48:240,::-1] for j in i]))
