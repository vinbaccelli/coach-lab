import json,shutil,glob
from common import *; import common
common.places('IMG_3904'); L=[]; D=W+'/app/public/bench'
NM=common._P['3904']['names']
for f in sorted(glob.glob(W+'/gt/IMG_*.png')):
    n=f.split('/')[-1][:-4]; c,i=n.rsplit('_',1); i=int(i)
    if c!='IMG_3904': continue
    im=cv2.imread(f'{W}/fr/{c}/{i:05d}.jpg'); H,Wd=im.shape[:2]; cv2.imwrite(f'{D}/{n}.png',im)
    a=np.array(common._P[c[-4:]]['people'],float); t=ftime(c,i); j=np.argmin(abs(a[:,0]-t)); k=a[j,1:].reshape(21,3)
    kp=[dict(x=k[q,0]/Wd,y=k[q,1]/H,score=k[q,2],name=NM[q]) for q in range(21)]
    near=a[abs(a[:,0]-t)<1.5]; u=np.median(near[:,3]*0+[max(np.hypot(*(p[5,:2]-p[6,:2])),np.hypot(*(p[5:7,:2].mean(0)-p[11:13,:2].mean(0)))*.62) for p in near[:,1:].reshape(-1,21,3)])/Wd
    # the app's plate: 640 px wide, median of 11 pictures over a 3 s section
    ids=[int(np.clip(round(i-18+36*(q+.5)/11),0,len(glob.glob(f'{W}/fr/{c}/*'))-1)) for q in range(11)]
    pl=np.median(np.stack([cv2.resize(cv2.imread(f'{W}/fr/{c}/{q:05d}.jpg'),(640,round(640*H/Wd)),interpolation=cv2.INTER_AREA) for q in ids]),0).astype(np.uint8); cv2.imwrite(f'{D}/{n}.plate.png',pl)
    L.append(dict(n=n,k=kp,floor=float(u),dt=float(abs(a[j,0]-t))))
json.dump(L,open(W+'/bench3904.json','w')); print(len(L),'max pose time gap',max(l['dt'] for l in L),'unit px',[round(l['floor']*884) for l in L[::6]])

