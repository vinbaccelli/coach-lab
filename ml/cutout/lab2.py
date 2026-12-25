import sys,cv2,numpy as np
from common import *
# magnified view + outline of the free mask (green), unsure (orange). scale printed; coordinates are view pixels
SEL={'IMG_6768':[2,28,34,64,68,119,149,181,212,267],'IMG_6705':[2,26,34,56,92,123,153,184,240,302],'IMG_6664':[10,41,77,112,144,166,234,261,287,476],'IMG_3904':[4,12,51,84,112,150,185,215,223,241]}
def view(c,i):
    b=box_at(places(c),ftime(c,i),.6); h=b[3]-b[1]; s=int(h*1.62); x0=int((b[0]+b[2])/2-s/2); y0=int((b[1]+b[3])/2-.55*s); return x0,y0,s
if __name__=='__main__':
  Z=640
  for c in SEL:
    T=[]
    for i in SEL[c]:
        x0,y0,s=view(c,i); im=cv2.imread(f'fr/{c}/{i:05d}.jpg'); m=cv2.imread(f'mk/{c}/{i:05d}.png',0); q=500
        f=lambda a:cv2.copyMakeBorder(a,q,q,q,q,cv2.BORDER_CONSTANT,value=0)[y0+q:y0+q+s,x0+q:x0+q+s]
        a=cv2.resize(f(im),(Z,Z),interpolation=cv2.INTER_CUBIC)
        for v,col in ((255,(0,255,0)),(128,(0,140,255))):
            e=cv2.resize((f(m)==v).astype(np.uint8),(Z,Z),interpolation=cv2.INTER_NEAREST); cn,_=cv2.findContours(e,cv2.RETR_LIST,cv2.CHAIN_APPROX_NONE); cv2.drawContours(a,cn,-1,col,1)
        for u in range(100,Z,100):
            for w in range(0,Z,20):
                cv2.circle(a,(u,w),0,(255,255,0),-1); cv2.circle(a,(w,u),0,(255,255,0),-1)
            cv2.putText(a,str(u),(u+1,10),0,.35,(0,255,255),1); cv2.putText(a,str(u),(0,u-1),0,.35,(0,255,255),1)
        cv2.putText(a,f'{c[-4:]} {i}',(30,30),0,.6,(0,0,255),2); T.append(a)
    for k in (0,6): 
        U=T[k:k+6]; 
        while len(U)%3: U.append(np.zeros_like(U[0]))
        cv2.imwrite(f'v_{c}_{k}.jpg',np.vstack([np.hstack(U[j:j+3]) for j in range(0,len(U),3)]),[1,92])

