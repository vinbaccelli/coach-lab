import sys,os,glob,numpy as np,cv2
from common import *
c=sys.argv[1]; P=places(c); F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg')); n=len(F)
T=np.load(f'{W}/T_{c}.npy'); REG=c=='IMG_3904'
def rd(i):
    a=cv2.imread(F[i]); return cv2.warpAffine(a,T[i],(a.shape[1],a.shape[0]),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE) if REG else a
B=[box_at(P,ftime(c,i)) for i in range(n)]; g=[box_at(P,ftime(c,i),0.6) for i in range(n)]
bb=np.array([x for x in g if x is not None]); H,Wd=cv2.imread(F[0]).shape[:2]; k=1 if c!='IMG_3904' else 1.6
mg=.5*(bb[:,3]-bb[:,1]).max(); Y0,Y1=int(max(0,bb[:,1].min()-mg)),int(min(H,bb[:,3].max()+mg*.6))
im=[rd(i)[Y0:Y1].copy() for i in range(n)]; HH=Y1-Y0
def ex(i,pad=.45,tight=False):
    b=g[i]
    if b is None: return None
    q=max(b[3]-b[1],60)
    if tight: return [int(max(0,v)) for v in (b[0]-.1*q,b[1]-.1*q-Y0,b[2]+.1*q,b[3]+.06*q-Y0)]
    pr=.9 if REG else pad
    return [int(max(0,v)) for v in (b[0]-pad*q-20,b[1]-pad*q-Y0,b[2]+pr*q+20,b[3]+.3*q-Y0)]
def med(ids,tight=False):
    ids=[i for i in ids if ex(i)]; V=np.ones((len(ids),HH,Wd),bool)
    for q,i in enumerate(ids): e=ex(i,tight=tight); V[q,e[1]:e[3],e[0]:e[2]]=0
    out=np.zeros((HH,Wd,3),np.float32); cnt=V.sum(0)
    for y in range(0,HH,64):
        S=np.stack([im[i][y:y+64] for i in ids]).astype(np.int16); S[~V[:,y:y+64]]=999; S.sort(0)
        q=np.maximum(((cnt[y:y+64]-1)*(.75 if tight else .5)).astype(int),0)[None,...,None]; out[y:y+64]=np.take_along_axis(S,np.broadcast_to(q,(1,)+S.shape[1:]),0)[0]
    return out,cnt
# most common colour over the whole clip, for places the player hardly ever left
wf=f'{W}/wide_{c}.npy'
if os.path.exists(wf): wide=np.load(wf); ys=[]
else:
    wide,cw=med(range(0,n,max(1,n//60))); w2,c2=med(range(0,n,max(1,n//60)),True); u=(cw<6)&(c2>=5); wide[u]=w2[u]; ys,xs=np.where((cw<6)&(c2<5))
    if len(ys):
        S=np.stack([im[i][ys,xs] for i in range(0,n,max(1,n//110))]).astype(np.float32)
        best=np.zeros(len(ys)); 
        for q in range(0,len(S),2):
            d=((S-S[q])**2).sum(2); sc=np.exp(-d/(2*49)).sum(0); u=sc>best; best[u]=sc[u]; wide[ys[u],xs[u]]=S[q][u]
    np.save(wf,wide)
print(c,'mode pixels',len(ys),flush=True)
od=f'{W}/mk/{c}'; os.makedirs(od,exist_ok=True)
from good import good
GOOD=set(good(c)) if os.environ.get('DUMP') else (); PL={}; DS=[]
step=24; ctr=0; cache={}
E8=lambda r:cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,2*r+1))
def bgat(i):
    q=i//step
    if q not in cache:
        cache.clear(); mid=q*step+step//2
        b,cn=med(range(max(0,mid-96),min(n,mid+96),7)); m=cn<4; b[m]=wide[m]; cache[q]=b
    return cache[q]
for i in range(n):
    b=B[i]
    if b is None or b[3]-b[1]<80*k: continue
    sq=square(b); x0,y0=int(max(0,sq[0])),int(max(0,sq[1])); x1,y1=int(min(Wd,sq[0]+sq[2])),int(min(H,sq[1]+sq[2]))
    y0=max(y0,Y0); y1=min(y1,Y1); BG=bgat(i)
    A=cv2.GaussianBlur(im[i][y0-Y0:y1-Y0,x0:x1].astype(np.float32),(0,0),.6*k); G=cv2.GaussianBlur(BG[y0-Y0:y1-Y0,x0:x1],(0,0),.6*k)
    # local light drift: gain on pixels that look like court
    d0=np.abs(A-G).max(2); q=d0<14
    if q.sum()>500: G=G*np.median((A[q]+4)/(G[q]+4),0)
    D=A-G; d=np.sqrt((D**2).sum(2)); grad=np.abs(cv2.Laplacian(G.mean(2),cv2.CV_32F))
    d=d-np.minimum(cv2.dilate(cv2.morphologyEx(G,cv2.MORPH_GRADIENT,np.ones((3,3))).max(2),np.ones((3,3)))*.35,40) # noise tolerance on strong background edges
    # shadow: every channel darker by nearly the same factor
    r=(A+3)/(G+3); rm=r.mean(2); spread=(r.max(2)-r.min(2))
    ground=np.arange(y0,y1)[:,None]>b[1]+.55*(b[3]-b[1])
    flat=cv2.blur(np.abs(A.mean(2)-cv2.blur(A.mean(2),(5,5))),(5,5))
    K=np.array([.62,.54,.12] if REG else [.6,.6,.6],np.float32); vv=G*(1-K)      # full shadow = K*court; anything between is a softer shadow
    al=((G-A)*vv).sum(2)/((vv**2).sum(2)+1); res=np.sqrt(((G-A-al[...,None]*vv)**2).sum(2))
    low_g=np.arange(y0,y1)[:,None]>b[1]+.68*(b[3]-b[1])
    sh=(res<(20 if REG else 13)+(8 if REG else 14)*np.clip(al,0,1))&(((al>0)&(al<1.2)&ground)|((al<=0)&(al>-.3)&low_g))
    if not REG:
        rs=np.abs(rm-cv2.blur(rm,(9,9))); sh&=cv2.blur((rs<.05).astype(np.float32),(3,3))>.6
        sh|=(res<16+14*np.clip(al,0,1))&(al>0)&(al<1.25)&(np.arange(y0,y1)[:,None]>b[1]+(.68 if c=='IMG_6664' else .8)*(b[3]-b[1]))&(cv2.blur((rs<.09).astype(np.float32),(3,3))>.6)
    sh=cv2.morphologyEx(sh.astype(np.uint8),cv2.MORPH_OPEN,E8(1)).astype(bool)
    hi=(d>36)&~sh; ds=np.sqrt((cv2.GaussianBlur(D,(0,0),1.3*k)**2).sum(2))-(np.sqrt((D**2).sum(2))-d)*.8; low=((d>16)|(ds>9.5))&~sh; low=cv2.morphologyEx(low.astype(np.uint8),cv2.MORPH_OPEN,np.ones((2,2),np.uint8))>0
    nl,lab=cv2.connectedComponents(low.astype(np.uint8),connectivity=8)
    keep=np.unique(lab[hi]); keep=keep[keep>0]; m=np.isin(lab,keep).astype(np.uint8)
    m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,E8(int(2*k)))
    # main body + pieces close to it (racket cut off by blur)
    nl,lab,st,ce=cv2.connectedComponentsWithStats(m,connectivity=8)
    bx=[int(v) for v in (b[0]-x0,b[1]-y0,b[2]-x0,b[3]-y0)]
    ins=np.bincount(lab[max(0,bx[1]):bx[3],max(0,bx[0]):bx[2]].ravel(),minlength=nl).astype(float); ins[0]=0
    if ins.max()<400: continue
    main=int(ins.argmax()); M=(lab==main).astype(np.uint8); hgt=b[3]-b[1]
    for _ in range(2):
        dist=cv2.distanceTransform(1-M,cv2.DIST_L2,5)
        for l in range(1,nl):
            if st[l,4]<25*k*k: continue
            L=lab==l
            if M[L].any(): continue
            compact=st[l,4]/(st[l,2]*st[l,3])>.6 and max(st[l,2:4])<16*k
            if dist[L].min()<.05*hgt and not compact: M[L]=1
    # small holes are noise; a hole with thin walls all around is a racket head
    cn,hi2=cv2.findContours(M,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_NONE)
    if hi2 is not None:
        thick=cv2.morphologyEx(M,cv2.MORPH_OPEN,E8(int(.05*hgt)))
        for u,h in zip(cn,hi2[0]):
            if h[3]<0: continue
            a=cv2.contourArea(u); fill=a<60*k*k
            if not fill and a<.05*hgt*hgt:
                hm=np.zeros_like(M); cv2.drawContours(hm,[u],-1,1,-1)
                rg=cv2.dilate(hm,E8(int(.045*hgt)))-cv2.dilate(hm,E8(int(.03*hgt))); tk=thick[rg>0].mean()
                (cx,cy),(rw,rh),_=cv2.minAreaRect(u); fit=a/(rw*rh+1); asp=max(rw,rh)/(min(rw,rh)+1)
                per=a/(cv2.contourArea(cv2.convexHull(u))+1)
                lowp=cy+y0>b[1]+.6*hgt
                nearbody=cv2.dilate(hm,E8(int(.03*hgt)))[thick>0].sum()/max(1,cv2.dilate(hm,E8(int(.03*hgt))).sum())
                fill=(tk<.4 and fit>.68 and per>.88 and nearbody<.12 and (not lowp or asp<1.9)) or (tk>.85 and a<.006*hgt*hgt and not lowp)
            if fill: cv2.drawContours(M,[u],-1,1,-1)
    core=cv2.erode(M,E8(int(round(4*k)))); lm=cv2.dilate(np.maximum(d,0)*M,E8(int(round(3.5*k))))
    M=((core>0)|((M>0)&(d>np.maximum(13,.42*lm)))).astype(np.uint8)
    nl,lab,st,_=cv2.connectedComponentsWithStats(M,connectivity=8)
    for l in range(1,nl):
        if st[l,4]<30*k*k: M[lab==l]=0
    cn,h3=cv2.findContours(M,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_NONE)
    if h3 is not None:
        for u,hq in zip(cn,h3[0]):
            if hq[3]>=0 and cv2.contourArea(u)<40*k*k: cv2.drawContours(M,[u],-1,1,-1)
    M=(cv2.GaussianBlur(M.astype(np.float32),(0,0),.8*k)>.5).astype(np.uint8)
    U=np.zeros_like(M)
    if not REG:
        yy=np.arange(y0,y1)[:,None]>b[1]+.87*hgt; near=cv2.dilate(M,E8(int(.035*hgt)))>0
        U[yy&near&(M==0)&sh&(d>22)]=1; U[yy&(M>0)&(res<18)&(al>0)&(al<1.3)]=1
        U=cv2.morphologyEx(U,cv2.MORPH_OPEN,E8(1)); U=cv2.dilate(U,E8(1))
    cn,h3=cv2.findContours(M,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_NONE); thick=cv2.morphologyEx(M,cv2.MORPH_OPEN,E8(int(.05*hgt)))
    if h3 is not None:
        for u,hq in zip(cn,h3[0]):
            if hq[3]<0: continue
            hm=np.zeros_like(M); cv2.drawContours(hm,[u],-1,1,-1); z=cv2.dilate(hm,E8(int(.03*hgt)))
            if thick[z>0].mean()<.3 and u[:,0,1].mean()+y0<b[1]+.7*hgt: U[hm>0]=1
    M=M*255; M[U>0]=128
    if os.environ.get('DUMP') and i in GOOD:
        gf=np.zeros((H,Wd,3),np.uint8); gf[y0:y1,x0:x1]=np.clip(G,0,255)
        if REG: gf=cv2.warpAffine(gf,T[i],(Wd,H),flags=cv2.INTER_LINEAR)
        PL[i]=gf
    full=np.zeros((H,Wd),np.uint8); full[y0:y1,x0:x1]=M
    if REG: full=cv2.warpAffine(full,T[i],(Wd,H),flags=cv2.INTER_NEAREST)
    if os.environ.get('DUMP'):
        if i in GOOD:
            N=352; raw=cv2.imread(F[i]); GI=crop(PL.pop(i),sq,N); I=crop(raw,sq,N)
            x,y,z=sq; xs=x+(np.arange(N)+.5)*z/N; ys=y+(np.arange(N)+.5)*z/N
            out=[I,GI,crop(full,sq,N,cv2.INTER_NEAREST)]
            val=((xs>0)&(xs<Wd))[None]&((ys>0)&(ys<H))[:,None]
            DS.append((i,*out,val))
        continue
    cv2.imwrite(f'{od}/{i:05d}.png',full)
    np.save(f'{od}/{i:05d}.npy',np.array(sq))
if os.environ.get('DUMP'): np.savez(f'{W}/ds_{c}.npz',id=[d[0] for d in DS],I=np.stack([d[1] for d in DS]),G=np.stack([d[2] for d in DS]),M=np.stack([d[3] for d in DS]),V=np.stack([d[4] for d in DS]))
print(c,len(glob.glob(od+'/*.png')),'of',n)

