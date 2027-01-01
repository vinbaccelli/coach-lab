import sys; from base import *
torch.set_num_threads(1); c=sys.argv[1]; J=info(c); w,h,fps=J['w'],J['h'],J['fps']; n=int(sys.argv[2]); m=model().eval()
F=[f.copy() for i,f in enumerate(read(J['video'],J['start'],min(10,J['n']/fps),w,h))]; d=max(1,round(fps/12))
ok=[i for i in range(d,min(len(F),J['n'])-d) if square(J,i)]; ids=[ok[int((k+.5)*len(ok)/n)] for k in range(n)]
dur=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',J['video']]))
B=np.stack([next(iter(read(J['video'],(k+.5)*dur/24,.2,w,h))) for k in range(24)]); G=np.median(B,0).astype(np.uint8); cv2.imwrite(f'G_{c}.jpg',G)
mv=[float(np.median(np.abs(b.astype(int)-G).max(2))) for b in B]; print(c,'picture against empty court, typical difference',np.round(np.percentile(mv,[10,50,90]),1))
O=[]
for i in ids:
    q=square(J,i); A=[crop(F[k],q) for k in (i,i-d,i+d)]; p=run(m,A)>.5; g=crop(G,q); df=np.abs(A[0].astype(int)-g).max(2)>28
    a=A[0].astype(float); a[~p]=a[~p]*.3+np.array([190,0,190])*.7; b=A[0].astype(float); b[~df]=b[~df]*.3+np.array([190,0,190])*.7; O.append(np.vstack([A[0],a,b]).astype(np.uint8))
cv2.imwrite(f'see_{c}.jpg',np.hstack(O),[1,85])
