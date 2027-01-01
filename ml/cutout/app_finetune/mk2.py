"""Training pictures: our own net's outline, and on still cameras the shoes corrected from the empty court. python mk2.py CLIP COUNT FIX(0/1)"""
import sys; from base import *
sys.path.insert(0,S+'/rk/code')
from rnet import Net,Z,O as RO
from pack import unpack
torch.set_num_threads(1); c=sys.argv[1]; J=info(c); w,h,fps=J['w'],J['h'],J['fps']; n=int(sys.argv[2]); fix=sys.argv[3]=='1'; m=model().eval(); d=max(1,round(fps/12)); E=1.15; n2=int(N*E)//16*16
def rnet(f): q=Net(); q.load_state_dict(unpack(dict(np.load(S+'/rk/code/weights/'+f)))); return q.eval()
wide,zoom=rnet('wide.npz'),rnet('zoom.npz'); off=[int(np.sign(q)*min(abs(q),2)) for q in(-3,-1,0,1,3)] if fps<45 else [round(q*fps/60) for q in(-3,-1,0,1,3)]
def look(net,i,cx,cy,side):
    x=np.concatenate([cv2.resize(crop(F[i+q],(cx-side/2,cy-side/2,side),2*Z),(Z,Z),interpolation=cv2.INTER_AREA) for q in off],2)
    with torch.no_grad(): p=net(torch.from_numpy(x.astype(np.float32).transpose(2,0,1)[None]/64.-2))[0].softmax(2)[0].numpy()
    o=[]
    for q in p:
        g=q[:-1].reshape(RO,RO); v,u=np.unravel_index(g.argmax(),g.shape); o.append((cx-side/2+(u+.5)/RO*side,cy-side/2+(v+.5)/RO*side,float(g[max(0,v-3):v+4,max(0,u-3):u+4].sum())))
    return o
def racket(i,x,y,s,ht):
    if any(i+q not in F for q in off): return None
    a=look(wide,i,x+s/2,y+s/2+.04*s,2.2*ht)
    if min(q[2] for q in a)<.15: return None
    b=look(zoom,i,(a[0][0]+a[3][0])/2,(a[0][1]+a[3][1])/2,1.25*ht)
    return b if min(q[2] for q in b)>.5 else None
ok=[i for i in range(d,J['n']-d) if square(J,i)]; ids={ok[int((k+.5)*len(ok)/n)] for k in range(n)}; need={k for i in ids for k in (i-d,i,i+d,*[i+q for q in off])}
F={i:f.copy() for i,f in enumerate(read(J['video'],J['start'],J['n']/fps+.1,w,h)) if i in need}
if fix:
    dur=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',J['video']])); span=min(dur,J['start']+90); a0=max(0,J['start']-40)
    G=np.median(np.stack([next(iter(read(J['video'],a0+(k+.5)*(span-a0)/21,.2,w,h))) for k in range(21)]),0).astype(np.uint8)
X,Y,V,O=[],[],[],[]; hole=bgs=0; rk=[0,0]
for i in sorted(ids):
    if any(k not in F for k in (i-d,i,i+d)): continue
    x,y,s,ht=square(J,i); big=(x-s*(E-1)/2,y-s*(E-1)/2,s*E); A=[crop(F[k],big,n2) for k in (i,i-d,i+d)]; p=run(m,A); M=(p>.5).astype(np.uint8); W=np.ones_like(M); k=n2/big[2]; H=ht*k
    W[(p>.3)&(p<.7)]=0
    nl,l,st,_=cv2.connectedComponentsWithStats(M)                       # only the player and what is close to them
    if nl<2: continue
    j=1+st[1:,4].argmax(); near=cv2.dilate((l==j).astype(np.uint8),np.ones((3,3)),iterations=max(1,int(.09*H)))
    K=[((J['xy'][i*34+2*q]-big[0])*k,(J['xy'][i*34+2*q+1]-big[1])*k) if J['xy'][i*34+2*q] is not None else None for q in range(17)]
    mine=np.zeros_like(M); bg=0
    for q in K:
        if q: cv2.circle(mine,(int(q[0]),int(q[1])),int(.1*H),1,-1)
    R4=racket(i,x,y,s,ht)
    if R4: R4=[np.array([(q[0]-big[0])*k,(q[1]-big[1])*k]) for q in R4]; cap=np.zeros_like(M); P=[tuple(int(v) for v in q) for q in R4]; cv2.line(cap,P[1],P[3],1,max(3,int(.17*H))); cv2.line(cap,P[0],P[1],1,max(3,int(.07*H))); mine|=cap
    for t in range(1,nl):
        if t==j or (near&(l==t)).any(): continue
        z=(l==t); own=mine[z].any(); W[z]=0
        if not own: z2=cv2.dilate(z.astype(np.uint8),np.ones((5,5)))>0; M[z]=0; W[z2&(l!=j)]=1; bg+=1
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
    if all(K[q] for q in(5,6,11,12)):                                 # the trunk is always the player: no holes in a dark shirt
        q=np.array([K[v] for v in(5,6,11,12)]); q=q.mean(0)+.8*(q-q.mean(0)); tr=np.zeros_like(M); cv2.fillConvexPoly(tr,cv2.convexHull(q.astype(np.int32)),1); hole+=int(((tr>0)&(M==0)).sum()>30); M[tr>0]=1; W[tr>0]=1
    if R4:                                                            # the racket: seen whole = counts three times; missed = its long axis is the player, the rest is left open
        ax=np.zeros_like(M); cv2.line(ax,P[0],P[3],1,max(2,int(.018*H))); cov=M[ax>0].mean() if ax.any() else 1; rk[0]+=1
        if cov>=.75: W[(cap>0)&(W>0)]=3
        else: rk[1]+=1; W[(cap>0)&(M==0)]=0; M[ax>0]=1; W[ax>0]=2
    bgs+=bg>0
    X.append(np.stack(A)); Y.append(M); V.append(W); O.append((ch,len(X)-1))
np.savez(f'D2_{c}.npz',X=np.stack(X),Y=np.stack(Y),V=np.stack(V)); print(c,len(X),'rackets seen/missed by the cut',rk,'holes closed',hole,'background people',bgs,'shoe pixels added in',sum(q>20 for q,_ in O),'pictures',flush=True)
R=[]
for ch,j in (sorted(O,reverse=True)[:5]+O[len(O)//3::max(1,len(O)//5)][:3] if fix else O[::max(1,len(O)//8)][:8]):
    a=X[j][0].astype(float); a[Y[j]==0]=a[Y[j]==0]*.3+np.array([190,0,190])*.7; a[V[j]>1]=a[V[j]>1]*.6+np.array([0,255,0])*.4; a[V[j]==0]=a[V[j]==0]*.4+np.array([0,200,255])*.6; R.append(np.vstack([X[j][0],a.astype(np.uint8)])[:,40:-40])
cv2.imwrite(f'lab2_{c}.jpg',np.hstack(R),[1,85])
