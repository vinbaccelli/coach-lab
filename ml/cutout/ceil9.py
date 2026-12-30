"""how well do the training masks themselves agree with the hand-traced rackets?"""
from race import *
MM=f'{W}/mm'
for lab in('raw','cleaned','again'):
    o={}
    for n,c,I,G,h in tests():
        if c=='IMG_3904' or not c.startswith('IMG'): continue
        i=int(n[-5:]); ids=np.load(f'{W}/ds2_{c}.npz')['id']; j=np.where(ids==i)[0]
        if not len(j): o.setdefault(c,[]); continue
        H=[x for x in STILL if x not in(c,'IMG_3904')][0]
        M=np.load(f'{MM}/{c}_M.npy' if lab=='raw' else f'{MM}/no_{H}/{c}_'+('N' if lab=='again' else 'M')+'.npy',mmap_mode='r')[j[0]]
        sq0=np.load(f'{W}/mk/{c}/{i:05d}.npy')[:3]; sq=sq_of(n,c,G); a=sq0[2]/352; s=I.shape[0]; A=np.float32([[a,0,sq0[0]-sq[0]],[0,a,sq0[1]-sq[1]]])
        P=cv2.warpAffine((M==255).astype(np.float32),A,(s,s))>.5; u=cv2.warpAffine((M==128).astype(np.uint8),A,(s,s),flags=0)>0
        r=score(P,G,h); ro=G==2; r['uns']=(u&ro).sum()/max(1,ro.sum()) if ro.sum()>30 else np.nan; o.setdefault(c,[]).append(r)
    for c,v in o.items():
        if v: q=lambda k:np.nanmean([x.get(k,np.nan) for x in v]); print(lab,c,len(v),f"body {q('body'):.3f} racket {q('racket'):.3f} found {q('found'):.3f} unsure part {q('uns'):.3f}")

