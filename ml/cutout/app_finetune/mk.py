"""Training pictures: our own net's outline, and on still cameras the shoes corrected from the empty court. python mk.py CLIP COUNT FIX(0/1)"""
import sys; from base import *
torch.set_num_threads(1); c=sys.argv[1]; J=info(c); w,h,fps=J['w'],J['h'],J['fps']; n=int(sys.argv[2]); fix=sys.argv[3]=='1'; m=model().eval(); d=max(1,round(fps/12)); E=1.15; n2=int(N*E)//16*16
ok=[i for i in range(d,J['n']-d) if square(J,i)]; ids={ok[int((k+.5)*len(ok)/n)] for k in range(n)}; need={k for i in ids for k in (i-d,i,i+d)}
F={i:f.copy() for i,f in enumerate(read(J['video'],J['start'],J['n']/fps+.1,w,h)) if i in need}
if fix:
    dur=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',J['video']])); span=min(dur,J['start']+90); a0=max(0,J['start']-40)
    G=np.median(np.stack([next(iter(read(J['video'],a0+(k+.5)*(span-a0)/21,.2,w,h))) for k in range(21)]),0).astype(np.uint8)
X,Y,V,O=[],[],[],[]
for i in sorted(ids):
    if any(k not in F for k in (i-d,i,i+d)): continue
    x,y,s,ht=square(J,i); big=(x-s*(E-1)/2,y-s*(E-1)/2,s*E); A=[crop(F[k],big,n2) for k in (i,i-d,i+d)]; p=run(m,A); M=(p>.5).astype(np.uint8); W=np.ones_like(M); k=n2/big[2]; H=ht*k
    W[(p>.3)&(p<.7)]=0
    nl,l,st,_=cv2.connectedComponentsWithStats(M)                       # only the player and what is close to them
    if nl<2: continue
    j=1+st[1:,4].argmax(); near=cv2.dilate((l==j).astype(np.uint8),np.ones((3,3)),iterations=max(1,int(.09*H)))
    for t in range(1,nl):
        if t!=j and not (near&(l==t)).any(): W[l==t]=0
    ch=0
    if fix:
        g=crop(G,big,n2).astype(np.float32); a=A[0].astype(np.float32); df=np.abs(a-g).max(2); far=cv2.GaussianBlur(df,(0,0),1)
        if float(np.median(df))<7:
            rt=(a+6)/(g+6); mr=rt.mean(2); shade=(mr<1.02)&(mr>.3)&(rt.max(2)-rt.min(2)<.16+.2*(1-mr))
            xy=J['xy'][i*34:i*34+34]; feet=np.zeros_like(M)
            for q in (15,16):
                if xy[2*q] is None: continue
                u,v=(xy[2*q]-big[0])*k,(xy[2*q+1]-big[1])*k; cv2.ellipse(feet,(int(u),int(v+.02*H)),(int(.085*H),int(.065*H)),0,0,360,1,-1)
            add=(feet>0)&(far>26)&~shade; add=cv2.morphologyEx(add.astype(np.uint8),cv2.MORPH_OPEN,np.ones((3,3)))>0
            unsure=(feet>0)&(far>14)&~add&(M==0); new=add&(M==0); M[add]=1; W[add]=1; W[unsure]=0
            bright=cv2.erode(((g.mean(2)>150)&(far<12)&(M==1)).astype(np.uint8),np.ones((2,2)))>0; M[bright]=0; W[bright]=1   # a bright window that looks just like the empty court is not the player
            out=(feet>0)&(M==1)&(far<9)&~add; W[out]=0; ch=int(new.sum())
    X.append(np.stack(A)); Y.append(M); V.append(W); O.append((ch,len(X)-1))
np.savez(f'd_{c}.npz',X=np.stack(X),Y=np.stack(Y),V=np.stack(V)); print(c,len(X),'shoe pixels added in',sum(q>20 for q,_ in O),'pictures',flush=True)
R=[]
for ch,j in (sorted(O,reverse=True)[:5]+O[len(O)//3::max(1,len(O)//5)][:3] if fix else O[::max(1,len(O)//8)][:8]):
    a=X[j][0].astype(float); a[Y[j]==0]=a[Y[j]==0]*.3+np.array([190,0,190])*.7; a[V[j]==0]=a[V[j]==0]*.4+np.array([0,200,255])*.6; R.append(np.vstack([X[j][0],a.astype(np.uint8)])[:,40:-40])
cv2.imwrite(f'lab_{c}.jpg',np.hstack(R),[1,85])
