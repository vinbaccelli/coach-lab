"""cut.py trackdir clip step -> cuts/clip.npz : three pictures around every kept moment, player 150.4 px tall, 352 x 288; points from the joined skeleton (our own model, our own footage)"""
import sys,json,os,subprocess,numpy as np,cv2
H,W,PX=352,288,150.4; d,c,step=sys.argv[1],sys.argv[2],int(sys.argv[3]); J=json.load(open(f'{d}/{c}.json')); w,h,n,lag=J['w'],J['h'],J['n'],J['lag']
xy=np.array([np.nan if a is None else a for a in J['xy']],np.float32).reshape(-1,17,2); su=np.array(J['sure'],np.float32).reshape(-1,17); win=np.array(J['win']); raw=np.array(J['raw'])
def good(f):
    q=np.isfinite(xy[f]).all(1); return win[f]>0 and q[5:].sum()>=10 and q[11] and q[12]
# quick moments (a wrist moves) are kept twice as often
sp=np.zeros(n); 
for f in range(2,n-2): sp[f]=np.nanmax(np.r_[0,np.hypot(*(xy[f+2,9:11]-xy[f-2,9:11]).T)])/max(1,win[f])*J['fps']/4
K=[]; last=-99
for f in range(lag,n-lag):
    if good(f) and f-last>=(max(1,step//3) if sp[f]>1.2 else step): K.append(f); last=f
want={}
for i,f in enumerate(K):
    for j,g in enumerate((f-lag,f,f+lag)): want.setdefault(g,[]).append((i,j))
X=np.zeros((len(K),3,H,W,3),np.uint8); Y=np.full((len(K),17,2),np.nan,np.float32); V=np.zeros((len(K),17),np.float32)
p=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-threads','1','-ss',str(J['start']),'-i',J['video'],'-vf',f'scale={w}:{h}','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
for f in range(max(want)+1):
    b=p.stdout.read(w*h*3)
    if len(b)<w*h*3: break
    if f not in want: continue
    im=np.frombuffer(b,np.uint8).reshape(h,w,3)
    for i,j in want[f]:
        k=K[i]; s=PX/win[k]; m=(xy[k,11]+xy[k,12])/2; cx,cy=m[0],m[1]-.125*win[k]; M=np.array([[s,0,W/2-cx*s],[0,s,H/2-cy*s]]); z=im if s>=1 else cv2.GaussianBlur(im,(0,0),.5*max(.01,(1/s**2-1))**.5)
        X[i,j]=cv2.warpAffine(z,M,(W,H),flags=cv2.INTER_LINEAR)
        if j==1: Y[i]=(xy[k]-[cx,cy])*s+[W/2,H/2]; V[i]=np.where(np.isfinite(xy[k,:,0]),np.clip(su[k]*1.5,0,1),0)
p.kill(); os.makedirs('cuts',exist_ok=True); np.savez(f'cuts/{c}.npz',X=X,Y=Y,V=V,F=np.array(K)); print(c,len(K),'pictures, quick',int((sp[K]>1.2).sum()))
