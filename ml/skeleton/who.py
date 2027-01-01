import sys,json,subprocess,numpy as np,cv2
A,B,out=sys.argv[1:4]; R=[]
for a in sys.argv[4:]:
    c,*T=a.split(','); Ja,Jb=json.load(open(f'{A}/{c}.json')),json.load(open(f'{B}/{c}.json')); w,h=Ja['w'],Ja['h']; row=[]
    for t in T:
        i=round((float(t)-Ja['start'])*Ja['fps']); b=subprocess.run(['ffmpeg','-nostdin','-v','error','-ss',str(Ja['start']+i/Ja['fps']),'-i',Ja['video'],'-vf',f'scale={w}:{h}','-frames:v','1','-pix_fmt','bgr24','-f','rawvideo','-'],stdout=subprocess.PIPE).stdout; im=np.frombuffer(b,np.uint8).reshape(h,w,3).copy()
        for J,col in((Ja,(0,255,255)),(Jb,(0,255,0))):
            q=[(J['xy'][i*34+2*k],J['xy'][i*34+2*k+1]) for k in range(17)]; q=np.array([p for p in q if p[0] is not None],float)
            if len(q): d=4 if col[0]==0 and col[2]==0 else 0; x0,y0=q.min(0)-6-d; x1,y1=q.max(0)+6+d; cv2.rectangle(im,(int(x0),int(y0)),(int(x1),int(y1)),col,3)
        k=300/h; row.append(cv2.resize(im,(int(w*k),300)))
    R.append(np.hstack(row))
W=max(r.shape[1] for r in R); cv2.imwrite(out,np.vstack([np.hstack([r,np.zeros((300,W-r.shape[1],3),np.uint8)]) for r in R]),[1,85])
