# The held-out detector over a whole clip: up to 5 strongest places per picture (same 3-picture spacing as in training).
import sys, json, time, subprocess, numpy as np, torch
sys.path.insert(0,'/home/user/w14/ml/ball'); import heatmap as H
torch.set_num_threads(1); c,net,v,w,h,out=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),int(sys.argv[5]),sys.argv[6]
n=H.make(); n.load_state_dict(torch.load(net)); n.eval()
ff=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-threads','1','-i',v,'-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE); buf=[]; R=[]; f=0; t0=time.time()
while len(b:=ff.stdout.read(w*h*3))==w*h*3:
    buf=(buf+[np.frombuffer(b,np.uint8).reshape(h,w,3)])[-7:]
    R.append([[round(x),round(y),round(p,3)] for x,y,p in H.peaks(n,np.stack([buf[0],buf[3],buf[6]]),5) if p>=.08] if len(buf)==7 else [])
    f+=1
    if f%200==0: print(c,f,round((time.time()-t0)/f,3),'s/frame',flush=True)
json.dump(R,open(out,'w')); print(c,'done',f)
