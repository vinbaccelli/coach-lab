"""racket-alone labels for training: sure player pixels that lie outside a simple stick-figure body and hang on a hand. python rlab.py CLIP -> rl_CLIP.npy (0 no, 1 racket, 2 unsure)"""
import sys
from near import joints,size
from common import *
def racket_label(M,P,h):
    """M 352 mask, P 21x3 joints in crop pixels, h player height in crop pixels"""
    A=np.zeros(M.shape,np.uint8); ok=lambda j:P[j,2]>.2; pt=lambda j:tuple(int(round(v)) for v in P[j,:2]); line=lambda a,b,w:cv2.line(A,a,b,1,max(1,int(round(w*h*2))))
    for a,b,w in((5,7,.05),(7,9,.04),(6,8,.05),(8,10,.04),(11,13,.07),(13,15,.055),(12,14,.07),(14,16,.055)):
        if ok(a) and ok(b): line(pt(a),pt(b),w)
    t=[pt(j) for j in(5,6,12,11) if ok(j)]
    if len(t)>2: H=cv2.convexHull(np.array(t)); cv2.fillPoly(A,[H],1); cv2.polylines(A,[H],True,1,int(.1*h))
    f=[P[j,:2] for j in range(5) if ok(j)]
    if f and ok(5) and ok(6):
        c=np.mean(f,0); n=(P[5,:2]+P[6,:2])/2; cv2.circle(A,tuple(int(v) for v in c),int(.075*h),1,-1); line(tuple(int(v) for v in c),tuple(int(v) for v in n),.05)
    ft=[P[j] for j in range(15,21) if ok(j)]
    for p in ft: cv2.circle(A,(int(p[0]),int(p[1])),int(.07*h),1,-1)
    hd=[]
    for w,e in((9,7),(10,8)):
        if ok(w): v=(P[w,:2]-P[e,:2]) if ok(e) else np.zeros(2); q=P[w,:2]+v/(np.linalg.norm(v)+1e-6)*.045*h; hd.append(q); cv2.circle(A,tuple(int(z) for z in q),int(.032*h),1,-1)
    O=np.zeros(M.shape,np.uint8)
    if not hd: return O
    yy,xx=np.mgrid[:M.shape[0],:M.shape[1]]; D=np.min([np.hypot(xx-q[0],yy-q[1]) for q in hd],0); fg=M==255
    out=((fg&(A==0)&(D<.75*h))).astype(np.uint8); n,l,st,_=cv2.connectedComponentsWithStats(out,connectivity=8); good=np.zeros(n,bool)
    order=sorted(range(1,n),key=lambda j:-st[j,4])
    for j in order:
        m=l==j; g=D[m].min()<.09*h and D[m].max()>.17*h; good[j]=g and st[j,4]>.0015*h*h
    big=good[l]&(out>0); d=cv2.distanceTransform((~big).astype(np.uint8),cv2.DIST_L2,5) if big.any() else np.full(M.shape,9e9)
    for j in range(1,n):
        if not good[j] and st[j,4]>8 and d[l==j].min()<.05*h and D[l==j].min()>.1*h: good[j]=True
    r=good[l]&(out>0); O[r]=1; O[(cv2.dilate(r.astype(np.uint8),np.ones((5,5)))>0)&fg&~r]=2
    return O
if __name__=='__main__':
    c=sys.argv[1]; z=np.load(f'{W}/ds2_{c}.npz'); I,M,ids=z['I'],z['M'],z['id']; O=[]
    for j,i in enumerate(ids):
        k=joints(c,int(i)).copy(); x,y,s=np.load(f'{W}/mk/{c}/{int(i):05d}.npy')[:3]; q=k[k[:,2]>.3]; h=size(c,int(i),q[:,1].max()-q[:,1].min())*352/s; k[:,0]=(k[:,0]-x)*352/s; k[:,1]=(k[:,1]-y)*352/s; O.append(racket_label(M[j],k,h))
    O=np.stack(O); np.save(f'{W}/rl_{c}.npy',O); a=(O==1).reshape(len(O),-1).sum(1); print(c,len(O),'with a racket',(a>250).sum(),'median px',np.median(a))
    if c!='IMG_3904':
        T=[]
        for j in np.linspace(0,len(O)-1,60).astype(int):
            a=I[j].astype(float); a[O[j]==1]=a[O[j]==1]*.4+np.array([0,0,255])*.6; a[O[j]==2]=[0,220,255]; T.append(cv2.resize(a[36:316,36:316].astype(np.uint8),(168,168),interpolation=cv2.INTER_AREA))
        cv2.imwrite(f'rl_{c}.jpg',np.vstack([np.hstack(T[q:q+10]) for q in range(0,60,10)]))

