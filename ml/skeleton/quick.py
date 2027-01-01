"""quick.py out cols px stepsec dir clip... : the followed player, one picture per step, with the sides drawn (left red, right blue)"""
import sys,json,subprocess,numpy as np,cv2
BO=[(5,7),(7,9),(6,8),(8,10),(11,13),(13,15),(12,14),(14,16)]
out,cols,px,st,d=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),float(sys.argv[4]),sys.argv[5]; T=[]
for c in sys.argv[6:]:
    J=json.load(open(f'{d}/{c}.json')); w,h,n=J['w'],J['h'],J['n']; xy=np.array([np.nan if a is None else a for a in J['xy']],float).reshape(-1,17,2); k=max(1,round(st*J['fps'])); want=set(range(k//2,n,k))
    p=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-ss',str(J['start']),'-i',J['video'],'-vf',f'scale={w}:{h}','-fps_mode','passthrough','-pix_fmt','bgr24','-f','rawvideo','-'],stdout=subprocess.PIPE)
    for f in range(max(want)+1):
        b=p.stdout.read(w*h*3)
        if len(b)<w*h*3: break
        if f not in want or not J['win'][f]>0: continue
        q=xy[f]; 
        if not np.isfinite(q[11:13]).all(): continue
        s=1.25*J['win'][f]; m=q[11:13].mean(0); x0,y0=m[0]-s/2,m[1]-.56*s; M=np.array([[px/s,0,-x0*px/s],[0,px/s,-y0*px/s]]); im=cv2.warpAffine(np.frombuffer(b,np.uint8).reshape(h,w,3),M,(px,px),flags=cv2.INTER_AREA if px<s else cv2.INTER_CUBIC); im=cv2.convertScaleAbs(im,alpha=1.5,beta=15); r=(q-[x0,y0])*px/s
        for i,j in BO:
            if np.isfinite(r[[i,j]]).all(): cv2.line(im,tuple(r[i].astype(int)),tuple(r[j].astype(int)),(0,0,255) if i%2 else (255,120,0),1)
        cv2.putText(im,f'{c}:{f}',(2,px-4),0,.36,(0,255,0),1); T.append(im)
    p.kill()
while len(T)%cols: T.append(np.zeros_like(T[0]))
cv2.imwrite(out,np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]),[1,88]); print(out,len(T))
