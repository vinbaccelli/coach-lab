import json,numpy as np,cv2,os
W=os.path.expanduser('~/cutout_work'); cv2.setNumThreads(1)
STILL=['IMG_6768','IMG_6705','IMG_6664','IMG_3904']
FPS={'IMG_3904':60000/1001}
_P=None
def places(c):
    """time-sorted (t, x0,y0,x1,y1) box around the joints; only used to know where to crop"""
    global _P
    if _P is None:_P=json.load(open(W+'/places.json'))
    a=np.array(_P[c[-4:]]['people'],float); t=a[:,0]; j=a[:,1:].reshape(len(a),21,3)
    ok=j[...,2]>0.3; x=np.where(ok,j[...,0],np.nan); y=np.where(ok,j[...,1],np.nan)
    return np.c_[t,np.nanmin(x,1),np.nanmin(y,1),np.nanmax(x,1),np.nanmax(y,1)]
def box_at(P,t,tol=0.06):
    i=np.argmin(abs(P[:,0]-t)); return P[i,1:] if abs(P[i,0]-t)<tol else None
def ftime(c,i): return (i*5+1)/FPS.get(c,60)
def square(b,k=1.75):
    cx,cy=(b[0]+b[2])/2,(b[1]+b[3])/2; s=max(b[3]-b[1],b[2]-b[0])*k
    cy-=0.04*s   # room for a racket overhead
    return cx-s/2,cy-s/2,s
def crop(im,sq,n,interp=None,border=0):
    x,y,s=sq; k=n/s
    if interp is None: interp=cv2.INTER_AREA if k<1 else cv2.INTER_LINEAR
    if k<1 and interp==cv2.INTER_AREA:   # exact crop then area resize
        x0,y0,x1,y1=[int(round(v)) for v in (x,y,x+s,y+s)]
        p=max(0,-x0,-y0,x1-im.shape[1],y1-im.shape[0])
        if p: im=cv2.copyMakeBorder(im,p,p,p,p,cv2.BORDER_CONSTANT,value=(border,)*3)
        return cv2.resize(im[y0+p:y1+p,x0+p:x1+p],(n,n),interpolation=interp)
    M=np.float32([[k,0,-x*k],[0,k,-y*k]]); return cv2.warpAffine(im,M,(n,n),flags=interp)

