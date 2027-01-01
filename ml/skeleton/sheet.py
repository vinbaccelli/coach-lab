"""sheet.py out.png n_cols px  clip:frame ...  : enlarged pictures of the tracked player with a ruler (0..100) for marking; 'over' shows the joined skeleton"""
import sys,json,cv2,numpy as np
BO=[(5,7),(7,9),(6,8),(8,10),(5,6),(5,11),(6,12),(11,12),(11,13),(13,15),(12,14),(14,16)]
def load(d,c): return json.load(open(f'{d}/{c}.json'))
def frame(J,f):
    v=cv2.VideoCapture(J['video']); t=J['start']+(f+.5)/J['fps']; import subprocess
    b=subprocess.run(['ffmpeg','-nostdin','-v','error','-ss',str(J['start']),'-t',str((f+3)/J['fps']),'-i',J['video'],'-vf',f"select=eq(n\\,{f}),scale={J['w']}:{J['h']}",'-frames:v','1','-pix_fmt','bgr24','-f','rawvideo','-'],capture_output=True).stdout
    return np.frombuffer(b,np.uint8).reshape(J['h'],J['w'],3).copy()
def box(J,f):
    xy=np.array([np.nan if a is None else a for a in J['xy']],float).reshape(-1,17,2)[f]; h=J['win'][f]; 
    raw=np.array(J['raw'][f]); q=np.where(np.isfinite(xy),xy,raw); c=(q[11]+q[12])/2; s=1.5*h; return c[0]-s/2,c[1]-.58*s,s,xy,raw
def crop(img,x0,y0,s,px):
    M=np.array([[px/s,0,-x0*px/s],[0,px/s,-y0*px/s]],float); return cv2.warpAffine(img,M,(px,px),flags=cv2.INTER_CUBIC if px>s else cv2.INTER_AREA)
if __name__=='__main__':
    out,cols,px,mode,d=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4],sys.argv[5]; T=[]
    for a in sys.argv[6:]:
        c,f=a.split(':'); f=int(f); J=load(d,c); x0,y0,s,xy,raw=box(J,f); im=crop(frame(J,f),x0,y0,s,px)
        if mode=='over':
            p=(xy-[x0,y0])*px/s
            for i,j in BO:
                if np.isfinite(p[[i,j]]).all(): cv2.line(im,tuple(p[i].astype(int)),tuple(p[j].astype(int)),(0,0,255) if i%2 else (255,120,0),2)
        else:
            for k in range(1,10):
                z=k*px//10; col=(255,255,255) if k!=5 else (0,255,255)
                ov=im.copy(); cv2.line(ov,(z,0),(z,px),col,1); cv2.line(ov,(0,z),(px,z),col,1); im=cv2.addWeighted(ov,.35,im,.65,0)
                cv2.putText(im,str(k*10),(z-8,10),0,.36,(0,255,255),1); cv2.putText(im,str(k*10),(0,z+4),0,.36,(0,255,255),1)
        cv2.putText(im,a,(4,px-6),0,.45,(0,255,0),1); T.append(im)
    while len(T)%cols: T.append(np.zeros_like(T[0]))
    cv2.imwrite(out,np.vstack([np.hstack(T[i:i+cols]) for i in range(0,len(T),cols)]))
