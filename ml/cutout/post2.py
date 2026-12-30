"""geometry after the net, on unseen pictures (never IMG_3904): drop crumbs, fill player-coloured holes, tie a loose racket head to the hand"""
from race import *
MS={c:load3(f'no_{c}{suf}')[0] for c in STILL if c!='IMG_3904'}
E=lambda r:cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,2*r+1))
def fill(P,I,h,big=.02,ratio=.6):
    """a closed hole whose colour is nearer to the player around it than to the court outside"""
    n,l,st,_=cv2.connectedComponentsWithStats((~P).astype(np.uint8),connectivity=4); P=P.copy(); A=cv2.GaussianBlur(I,(0,0),max(.6,.004*h)).astype(np.float32); O=P.copy()
    for j in range(1,n):
        x,y,w,hh,a=st[j]
        if x==0 or y==0 or x+w==P.shape[1] or y+hh==P.shape[0] or a>big*h*h: continue
        m=l==j; r=max(2,int(.02*h)); u=m.astype(np.uint8); ring=(cv2.dilate(u,E(r))>0)&O; R=int(.12*h); out=(cv2.dilate(u,E(R))>0)&~O&~m
        if out.sum()<20: out=~O&~m
        c=np.median(A[m],0); f=np.percentile(np.linalg.norm(A[ring]-c,axis=1),25); g=np.percentile(np.linalg.norm(A[out]-c,axis=1),25)
        if f<ratio*g: P[m]=True
    return P
def crumbs(P,h,small=.0012):
    n,l,st,_=cv2.connectedComponentsWithStats(P.astype(np.uint8),connectivity=8); P=P.copy(); k=1+st[1:,4].argmax() if n>1 else 0
    for j in range(1,n):
        if j!=k and st[j,4]<small*h*h: P[l==j]=False
    return P
def tie(P,h,least=.003,far=.09,wide=.013):
    n,l,st,_=cv2.connectedComponentsWithStats(P.astype(np.uint8),connectivity=8); 
    if n<3: return P
    k=1+st[1:,4].argmax(); q=P.astype(np.uint8).copy(); yy,xx=np.where(l==k); 
    for j in range(1,n):
        if j==k or st[j,4]<least*h*h: continue
        o=(l==k); d,lab=cv2.distanceTransformWithLabels((~o).astype(np.uint8),cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL); y,x=np.where(l==j); t=d[y,x].argmin()
        if d[y[t],x[t]]>far*h: continue
        by,bx=np.where(o); e=((bx-x[t])**2+(by-y[t])**2).argmin(); cv2.line(q,(int(x[t]),int(y[t])),(int(bx[e]),int(by[e])),1,max(2,int(round(wide*h))))
    return q>0
V={'as is':lambda P,I,h:P,'crumbs':lambda P,I,h:crumbs(P,h),'fill':lambda P,I,h:fill(P,I,h),'tie':lambda P,I,h:tie(P,h),'all':lambda P,I,h:tie(fill(crumbs(P,h),I,h),h)}
C={}
if __name__=='__main__':
    for n,c,I,G,h in tests():
        if c!='IMG_3904': C[n]=(c,I,G,h,clean(pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq_of(n,c,G)),h))
    for k,f in V.items():
        o={}
        for n,(c,I,G,h,p) in C.items(): o.setdefault(c,[]).append(score(f(p,I,h),G,h))
        q=lambda c,m:np.nanmean([a[m] for a in o[c] if m in a]); print(f'{k:8s}',' | '.join(f"{c[-5:]} {q(c,'body'):.3f} {q(c,'racket'):.3f}/{q(c,'found'):.3f} {q(c,'edgeh'):.2f}" for c in o))
    for n,(c,I,G,h,p) in C.items():
        s=[]; 
        for k in('crumbs','fill','tie'):
            q=V[k](p,I,h); d=q^p
            if d.any(): s.append(f"{k} right {int((d&(q==(G>0))).sum())} wrong {int((d&(q!=(G>0))).sum())}")
        if s: print(n,'; '.join(s))
    R=[]; 
    for n,(c,I,G,h,p) in C.items():
        q=V['all'](p,I,h)
        if (q^p).sum()>25: z=lambda P:cv2.resize(np.where(P[...,None],I,np.uint8([150,60,190])),(330,330)); R.append(np.hstack([cv2.resize(I,(330,330)),z(p),z(q)]))
    print(len(R),'changed'); R+= [R[-1]*0]*(-len(R)%2); cv2.imwrite('post2.jpg',np.vstack([np.hstack(R[i:i+2]) for i in range(0,len(R),2)]))

