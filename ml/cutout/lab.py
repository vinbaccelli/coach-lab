import sys,cv2,numpy as np
# lab.py out  clip:id:cx:cy:size ... -> magnified crops with a coordinate grid in SOURCE pixels
o=sys.argv[1]; Z=int(sys.argv[2]); T=[]
for a in sys.argv[3:]:
    c,i,x,y,s=a.split(':'); x,y,s=int(x)-int(s)//2,int(y)-int(s)//2,int(s)
    im=cv2.imread(f'fr/{c}/{int(i):05d}.jpg'); H,W=im.shape[:2]; im=cv2.copyMakeBorder(im,400,400,400,400,0); t=im[y+400:y+400+s,x+400:x+400+s]; k=Z/s; t=cv2.resize(t,(Z,Z),interpolation=cv2.INTER_CUBIC)
    st=10 if s<=260 else 20
    for v in range((x//st+1)*st,x+s,st):
        b=v%50==0 if st==10 else v%100==0; q=int((v-x)*k); cv2.line(t,(q,0),(q,Z),(0,255,255) if b else (200,200,200),1) if b else [cv2.circle(t,(q,int((u-y)*k)),1,(255,255,255),-1) for u in range((y//st+1)*st,y+s,st)]
        if b or st==20: cv2.putText(t,str(v),(q+1,Z-4),0,.38,(0,255,0),1)
    for v in range((y//st+1)*st,y+s,st):
        b=v%50==0 if st==10 else v%100==0; q=int((v-y)*k)
        if b: cv2.line(t,(0,q),(Z,q),(0,255,255),1)
        if b or st==20: cv2.putText(t,str(v),(1,q-1),0,.38,(0,255,0),1)
    cv2.putText(t,f'{c[-4:]} {i}',(40,16),0,.5,(0,0,255),2); T.append(t)
cv2.imwrite(o,np.hstack(T))

