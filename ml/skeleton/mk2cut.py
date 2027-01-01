"""mk2cut.py dir clip [check.png] : marks (0..100 of the sheet's box) -> cuts/hand_<clip>.npz (or exam_<clip>.npz for x clips)"""
import sys,numpy as np,cv2; from sheet import load,frame,box
H,W,PX=352,288,150.4; J=dict(N=0,LS=5,RS=6,LE=7,RE=8,LW=9,RW=10,LH=11,RH=12,LK=13,RK=14,LA=15,RA=16); d,c=sys.argv[1:3]; T=load(d,c); A=[];Y=[];V=[];F=[];C=[]
for l in open(f'marks_{c}.txt'):
    f,r=l.strip().split(' ',1); f=int(f); x0,y0,s,_,_=box(T,f); p={}
    for q in r.split(';'): q=q.split(); p[q[0]]=(x0+float(q[1])*s/100,y0+float(q[2])*s/100,dict(s=1,b=.8,h=.4)[q[3] if len(q)>3 else 's'])
    h=T['win'][f]; z=PX/h; hh=[p[k][:2] for k in ('LH','RH') if k in p]; m=np.mean(hh,0) if hh else (x0+.5*s,y0+.58*s); cx,cy=m[0],m[1]-.125*h; M=np.array([[z,0,W/2-cx*z],[0,z,H/2-cy*z]]); X=[]
    for g in (f-T['lag'],f,f+T['lag']):
        im=frame(T,g)[:,:,::-1].copy(); X.append(cv2.warpAffine(im if z>=1 else cv2.GaussianBlur(im,(0,0),.5*max(.01,1/z**2-1)**.5),M,(W,H),flags=cv2.INTER_LINEAR))
    y=np.full((17,2),np.nan,np.float32); v=np.zeros(17,np.float32)
    for k,(a,b,w) in p.items(): y[J[k]]=((a-cx)*z+W/2,(b-cy)*z+H/2); v[J[k]]=w
    A.append(np.stack(X));Y.append(y);V.append(v);F.append(f);C.append([cx,cy,z])
np.savez(('exam_' if c[0]=='x' else 'cuts/hand_')+c+'.npz',X=np.stack(A),Y=np.stack(Y),V=np.stack(V),F=np.array(F),C=np.array(C)); print(c,len(A))
if len(sys.argv)>3:
    o=[]
    for X,y in zip(A,Y):
        im=cv2.resize(X[1][20:300,40:248,::-1],None,fx=1.15,fy=1.15)
        q=(y-[40,20])*1.15
        for i,j in [(5,7),(7,9),(6,8),(8,10),(5,6),(11,13),(13,15),(12,14),(14,16)]:
            if np.isfinite(q[[i,j]]).all(): cv2.line(im,tuple(int(a) for a in q[i]),tuple(int(a) for a in q[j]),(0,0,255) if i%2 else (255,120,0),2)
        o.append(im)
    while len(o)%8: o.append(o[0]*0)
    cv2.imwrite(sys.argv[3],np.vstack([np.hstack(o[i:i+8]) for i in range(0,len(o),8)]))
