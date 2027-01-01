"""Shared: the app's net as a torch model (batch norm folded in, so plain convolutions with a bias), pictures, player squares, empty court."""
import json,base64,re,subprocess,os,sys,numpy as np,cv2,torch,torch.nn as nn
from net3 import CutNet3
cv2.setNumThreads(1); S='/tmp/claude-0/s/397902406132/scratchpad'; N=320
def model():
    J=json.loads(re.search(r'CUT_NET_MODEL[^=]*=\s*(\{.*\})',open('/home/user/coach-lab/lib/stroMotionDraft/cutNetWeights.ts').read(),re.S).group(1)); m=CutNet3(); I=nn.Identity
    f=lambda b:torch.from_numpy(np.frombuffer(base64.b64decode(b),'<f2').astype(np.float32).copy())
    def conv(L):
        c=nn.Conv2d(L['cin'],L['cout'],L['k'],L['s'],L['d']*(L['k']//2),L['d'],groups=L['cin'] if L['dw'] else 1); w=f(L['w'])
        c.weight.data=(w.view(L['k'],L['k'],L['cin'],1).permute(2,3,0,1) if L['dw'] else w.view(L['k'],L['k'],L['cin'],L['cout']).permute(3,2,0,1)).contiguous(); c.bias.data=f(L['b']); return c
    for n,L in J['stages'].items():
        q=getattr(m,n)
        if n=='g': w=f(L[0][0]['w']).view(L[0][0]['cin'],L[0][0]['cout']).T; q.weight.data=w.contiguous(); q.bias.data=f(L[0][0]['b']); continue
        if isinstance(q,nn.Conv2d): setattr(m,n,conv(L[0][0])); continue
        out=[]
        for s in L:
            if len(s)==1: out+=[conv(s[0]),nn.ReLU()]
            else:
                i=[type(x).__name__ for x in q].count('Sep'); sep=[x for x in q if type(x).__name__=='Sep'][sum(type(x).__name__=='Sep' for x in out)]; sep.dw=conv(s[0]); sep.b1=I(); sep.pw=conv(s[1]); sep.b2=I(); sep.r=bool(s[2]); out.append(sep)
        if n=='m': out=out[:-1]
        setattr(m,n,nn.Sequential(*out))
    return m
def info(c): return json.load(open(f'{S}/sk/tr/{c}.json'))
def square(J,i):
    a=[v for v in J['xy'][i*34:i*34+34]]; x=[a[k] for k in range(0,34,2) if a[k] is not None]; y=[a[k] for k in range(1,34,2) if a[k] is not None]
    if len(x)<10 or not J['win'][i]>0: return None
    h=max(y)-min(y); s=max(h,max(x)-min(x))*1.6; return (min(x)+max(x))/2-s/2,(min(y)+max(y))/2-.04*s-s/2,s,h
def read(video,start,secs,w,h,fps=None):
    v=f'scale={w}:{h}'+(f',fps={fps}' if fps else ''); p=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-threads','2','-ss',str(start),'-t',str(secs),'-i',video,'-vf',v,'-fps_mode','passthrough','-pix_fmt','bgr24','-f','rawvideo','-'],stdout=subprocess.PIPE)
    while True:
        b=p.stdout.read(w*h*3)
        if len(b)<w*h*3: break
        yield np.frombuffer(b,np.uint8).reshape(h,w,3)
def crop(im,q,n=N,inter=None):
    x,y,s=q[:3]; k=n/s; M=np.float32([[k,0,-x*k],[0,k,-y*k]])
    if k<.7 and inter is None: im=cv2.GaussianBlur(im,(0,0),.35/k)
    return cv2.warpAffine(im,M,(n,n),flags=cv2.INTER_LINEAR if inter is None else inter)
def run(m,A):
    x=np.concatenate(A,2)
    with torch.no_grad(): return torch.sigmoid(m(torch.from_numpy(x)[None].permute(0,3,1,2).float().div(127.5).sub(1)))[0,0].numpy()
