from near import *
for n,c,i,I,G,h,sq in cases():
    if n[4:] not in ('6664_00144','6664_00234','6664_00476','6664_00287','6705_00184','6705_00240','6768_00068'): continue
    g=plate(c,i,24,100,True,sq); k=joints(c,i); ro=G==2; P=k[:,:2]-np.array(sq[:2]); s=I.shape[0]; yy,xx=np.mgrid[:s,:s]
    A=I.astype(np.float32); d=np.sqrt((cv2.GaussianBlur(A-g,(0,0),1)**2).sum(2)); p=today(n,sq,'none')
    dist=cv2.distanceTransform((~ro).astype(np.uint8),cv2.DIST_L2,5)
    b=[]
    for w,e in ((9,7),(10,8)):
        v=P[w]-P[e]; q=P[w]+v/np.linalg.norm(v)*.045*h; x,y=[int(np.clip(z,0,s-1)) for z in q]; b.append((round(float(k[w,2]),2),round(float(dist[y,x]/h),3)))
    sol=cv2.distanceTransform(ro.astype(np.uint8),cv2.DIST_L2,5); far=max(np.hypot(xx[ro]-P[w][0],yy[ro]-P[w][1]).max()/h for w in (9,10))
    q=(~cv2.dilate(p.astype(np.uint8),np.ones((25,25))).astype(bool)); nd=np.percentile(d[q],[50,90,98])
    print(n[4:],'hand(score, gap to racket/h)',b,'tip',round(far,2),'d on racket pct',np.percentile(d[ro],[10,50,90]).round(1),'noise 50/90/98',nd.round(1),'person covers',round(float(p[ro].mean()),2),'h',round(h))

