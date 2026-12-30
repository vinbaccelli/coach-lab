"""small weights: whole-number weights per channel (b bits), the rest float16. pack.py S in.pt out.npz bits ; writes also out.pt to test exactly what is handed in"""
import sys,torch,numpy as np
def pack(sd,b0):   # small layers (depthwise, first and last) keep 8 bits
    o={}
    for k,v in sd.items():
        a=v.numpy(); b=b0 if a.ndim==4 and a.shape[2]==1 and a.size>2000 else 8
        if a.ndim>1:
            f=a.reshape(len(a),-1); q=2**(b-1)-1; m=np.abs(f).max(1)+1e-9; best=np.full(len(f),1e18); sc=m/q
            for r in np.linspace(.35,1,27):
                s=(m*r/q)[:,None]; e=((np.clip(np.round(f/s),-q,q)*s-f)**2).sum(1); sc=np.where(e<best,s[:,0],sc); best=np.minimum(best,e)
            sc=sc.astype(np.float16).astype(np.float32); sc=np.maximum(sc,1e-7); o["q|"+k]=np.clip(np.round(f/sc[:,None]),-q,q).astype(np.int8).reshape(a.shape); o["s|"+k]=sc.astype(np.float32)
        else: o["f|"+k]=a.astype(np.float32) if a.dtype.kind=="f" else a
    return o
def unpack(z):
    sd={}
    for k in z:
        t,n=k.split("|",1)
        if t=="q": a=z[k].astype(np.float32); sd[n]=torch.from_numpy(a*z["s|"+n].reshape(-1,*[1]*(a.ndim-1)))
        elif t=="f": sd[n]=torch.from_numpy(np.array(z[k]))
    return sd
if __name__=="__main__":
    import gzip,io
    i,o,b=sys.argv[1],sys.argv[2],int(sys.argv[3]); c=torch.load(i); z=pack(c["ema"],b); f=io.BytesIO(); np.savez(f,**z); g=gzip.compress(f.getvalue(),9,mtime=0); open(o+".npz.gz","wb").write(g)
    torch.save(dict(ema=unpack(z),st=c["st"]),o+".pt"); print(o,b,"bits",len(g),"bytes ->",round(len(g)*4/3/24000,1),"pieces")
