import sys,cv2,numpy as np
c,o,cols,w=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]); T=[]
for i in sys.argv[5:]:
    im=cv2.imread(f'fr/{c}/{int(i):05d}.jpg'); H,W=im.shape[:2]; k=w/W; a=cv2.resize(im,(w,int(H*k)),interpolation=cv2.INTER_AREA)
    for q in range(0,W,100): cv2.line(a,(int(q*k),0),(int(q*k),a.shape[0]),(255,255,255),1); cv2.putText(a,str(q),(int(q*k)+1,a.shape[0]-3),0,.32,(0,255,255),1)
    for q in range(0,H,100): cv2.line(a,(0,int(q*k)),(w,int(q*k)),(255,255,255),1); cv2.putText(a,str(q),(0,int(q*k)+10),0,.32,(0,255,255),1)
    cv2.putText(a,'#'+i,(30,24),0,.6,(0,0,255),2); T.append(a)
cv2.imwrite(o,np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]))

