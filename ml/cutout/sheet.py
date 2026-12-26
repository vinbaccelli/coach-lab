import cv2,sys,numpy as np
# sheet.py out cols w file...
o,c,w=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); T=[]
for f in sys.argv[4:]:
    im=cv2.imread(f); im=cv2.resize(im,(w,im.shape[0]*w//im.shape[1]),interpolation=cv2.INTER_AREA); T.append(im)
while len(T)%c:T.append(np.zeros_like(T[0]))
cv2.imwrite(o,np.vstack([np.hstack(T[i:i+c]) for i in range(0,len(T),c)]))

