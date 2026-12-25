s=open('masks.py').read()
a=s.index('im=[cv2.imread(f) for f in F]'); b=s.index("od=f'{W}/mk/{c}'")
s=s[:a]+'''T=np.load(f'{W}/T_{c}.npy'); REG=c=='IMG_3904'
def rd(i):
    a=cv2.imread(F[i]); return cv2.warpAffine(a,T[i],(a.shape[1],a.shape[0]),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE) if REG else a
B=[box_at(P,ftime(c,i)) for i in range(n)]; g=[box_at(P,ftime(c,i),0.6) for i in range(n)]
bb=np.array([x for x in g if x is not None]); H,Wd=cv2.imread(F[0]).shape[:2]; k=1 if c!='IMG_3904' else 1.6
mg=.5*(bb[:,3]-bb[:,1]).max(); Y0,Y1=int(max(0,bb[:,1].min()-mg)),int(min(H,bb[:,3].max()+mg*.6))
im=[rd(i)[Y0:Y1].copy() for i in range(n)]; h=Y1-Y0
def ex(i,pad=.45):
    b=g[i]
    if b is None: return None
    q=max(b[3]-b[1],60); pr=.9 if REG else pad
    return [int(max(0,v)) for v in (b[0]-pad*q-20,b[1]-pad*q-Y0,b[2]+pr*q+20,b[3]+.3*q-Y0)]
def med(ids):
    ids=[i for i in ids if ex(i)]; V=np.ones((len(ids),h,Wd),bool)
    for q,i in enumerate(ids): e=ex(i); V[q,e[1]:e[3],e[0]:e[2]]=0
    out=np.zeros((h,Wd,3),np.float32); cnt=V.sum(0)
    for y in range(0,h,64):
        S=np.stack([im[i][y:y+64] for i in ids]).astype(np.int16); S[~V[:,y:y+64]]=999; S.sort(0)
        q=np.maximum((cnt[y:y+64]-1)//2,0)[None,...,None]; out[y:y+64]=np.take_along_axis(S,np.broadcast_to(q,(1,)+S.shape[1:]),0)[0]
    return out,cnt
# most common colour over the whole clip, for places the player hardly ever left
wide,cw=med(range(0,n,max(1,n//60))); ys,xs=np.where(cw<6)
if len(ys):
    S=np.stack([im[i][ys,xs] for i in range(0,n,max(1,n//110))]).astype(np.float32)
    best=np.zeros(len(ys)); 
    for q in range(len(S)):
        d=((S-S[q])**2).sum(2); sc=np.exp(-d/(2*49)).sum(0); u=sc>best; best[u]=sc[u]; wide[ys[u],xs[u]]=S[q][u]
print(c,'mode pixels',len(ys),flush=True)
'''+s[b:]
s=s.replace("b=bg(range(max(0,mid-100),min(n,mid+100),7)); m=np.isnan(b); b[m]=wide[m]; cache[q]=b","b,cn=med(range(max(0,mid-96),min(n,mid+96),7)); m=cn<4; b[m]=wide[m]; cache[q]=b")
s=s.replace("    A=cv2.Gau","    y0=max(y0,Y0); y1=min(y1,Y1); BG=bgat(i)\n    A=cv2.Gau").replace("im[i][y0:y1,x0:x1]","im[i][y0-Y0:y1-Y0,x0:x1]").replace("bgat(i)[y0:y1,x0:x1]","BG[y0-Y0:y1-Y0,x0:x1]")
a=s.index("    lo=.25 if"); b=s.index("    sh=cv2.morphologyEx(sh")
s=s[:a]+'''    K=np.array([.62,.54,.12] if REG else [.6,.6,.6],np.float32); vv=G*(1-K)      # full shadow = K*court; anything between is a softer shadow
    al=((G-A)*vv).sum(2)/((vv**2).sum(2)+1); res=np.sqrt(((G-A-al[...,None]*vv)**2).sum(2))
    low_g=np.arange(y0,y1)[:,None]>b[1]+.68*(b[3]-b[1])
    sh=(res<(20 if REG else 13)+8*np.clip(al,0,1))&(((al>0)&(al<1.2)&ground)|((al<=0)&(al>-.8)&low_g))
'''+s[b:]
s=s.replace("hi=(d>38)&~sh; low=(d>19)&~sh","hi=(d>36)&~sh; low=(d>16)&~sh")
s=s.replace("full[y0:y1,x0:x1]=M*255","full[y0:y1,x0:x1]=M*255\n    if REG: full=cv2.warpAffine(full,T[i],(Wd,H),flags=cv2.INTER_LINEAR); full=(full>127).astype(np.uint8)*255")
open('masks.py','w').write(s)

