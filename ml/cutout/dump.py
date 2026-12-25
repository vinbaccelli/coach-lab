from near import *
import struct
os.makedirs('tsio',exist_ok=True); L=[]
for n,c,i,I,G,h,sq in cases():
    g=plate(c,i,11,10**6,False,sq).astype(np.uint8); p=today(n,sq,'none').astype(np.uint8); k=joints(c,i).copy(); k[:,0]-=sq[0]; k[:,1]-=sq[1]; H=size(c,i,h)
    I[...,::-1].tofile(f'tsio/{n}.i'); g[...,::-1].tofile(f'tsio/{n}.g'); p.tofile(f'tsio/{n}.p'); near(I,g.astype(np.float32),joints(c,i),H,sq,p>0).astype(np.uint8).tofile(f'tsio/{n}.py'); L.append(dict(n=n,s=I.shape[0],H=H,k=[dict(x=a,y=b,score=q) for a,b,q in k.tolist()]))
json.dump(L,open('tsio/l.json','w'))

