from post2 import *
import glob
R={'crumbs':[],'fill':[],'tie':[]}; tot=0; torch.set_num_threads(4)
gt={os.path.basename(f)[:-4] for f in glob.glob(f'{W}/gt/*.png')}
for c in ('IMG_6768','IMG_6705','IMG_6664'):
    F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg'))[3:-3:4]
    for f in F:
        i=int(os.path.basename(f)[:-4]); n=f'{c}_{i:05d}'
        if n in gt: continue
        b=box_at(places(c),ftime(c,i),.6)
        if b is None: continue
        sq=tuple(int(round(v)) for v in square(b,1.6)); I=boxed(cv2.imread(f),sq); h=b[3]-b[1]; p=clean(pred3(MS[c],n,c,I,sq),h); tot+=1; q=crumbs(p,h)
        if p.sum()<100: continue
        for k,(u,v) in {'crumbs':(p,q),'fill':(q,fill(q,I,h)),'tie':(q,tie(q,h))}.items():
            d=int((u^v).sum())
            if d>.0012*h*h*(1 if k!='crumbs' else .3): R[k].append((d/h/h,n,I,u,v))
print(tot,{k:len(v) for k,v in R.items()})
for k,v in R.items():
    v.sort(key=lambda t:-t[0]); v=v[::max(1,len(v)//12)][:12]; z=lambda I,P:cv2.resize(np.where(P[...,None],I,np.uint8([150,60,190])),(300,300)); T=[np.hstack([cv2.resize(I,(300,300)),z(I,a),z(I,b)]) for _,n,I,a,b in v]; T+=[T[0]*0]*(-len(T)%2)
    if T: cv2.imwrite(f'post3_{k}.jpg',np.vstack([np.hstack(T[i:i+2]) for i in range(0,len(T),2)]))

