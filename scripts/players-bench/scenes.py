#!/usr/bin/env python3
"""Scenes for the 'both players' benchmark (?try=players), made from our own clips: the REAL far player of one clip and a REAL second player of another,
cut out picture by picture (still camera: what differs from the empty court, plus the body of the known skeleton), laid over the empty court along a path.
Every picture's truth is known: the skeletons that were cut out, moved the same way.
  python3 scenes.py <data dir> <width> <name:host clip:other clip:kind:start s:length s:other's start s> ...
<data dir> needs clips/<clip>.mp4, meta.json (size, court, near skeletons, hit times: prep) and truth/<clip>.json (far skeletons at full size). See README.md."""
import sys,json,math,subprocess,os,numpy as np
from PIL import Image,ImageDraw,ImageFilter
D=sys.argv[1].rstrip('/')+'/'; OW=int(sys.argv[2]); META=json.load(open(D+'meta.json')); FPS=30; L_COURT=23.77
KINDS=('cross','side','hide','net','back','gone05','gone2')
def H(m,x,y): d=m[6]*x+m[7]*y+m[8]; return (m[0]*x+m[1]*y+m[2])/d,(m[3]*x+m[4]*y+m[5])/d
def pictures(c,a,n):
    w,h=META[c]['w'],META[c]['h']; p=subprocess.Popen(['ffmpeg','-v','error','-ss',f'{a:.3f}','-i',D+f'clips/{c}.mp4','-vf',f'fps={FPS}','-frames:v',str(n),'-f','rawvideo','-pix_fmt','rgb24','-'],stdout=subprocess.PIPE)
    while True:
        b=p.stdout.read(w*h*3)
        if len(b)<w*h*3: return
        yield np.frombuffer(b,np.uint8).reshape(h,w,3).copy()
EMPTY={}
def empty(c):
    if c not in EMPTY:
        w,h=META[c]['w'],META[c]['h']; y1=int(.62*h); f=np.stack([next(pictures(c,t,1))[:y1] for t in np.linspace(.5,META[c]['end']-.5,31)]); EMPTY[c]=np.median(f,0).astype(np.uint8)
    return EMPTY[c]
def truth(c):
    P={}
    for part in json.load(open(D+f'truth/{c}.json'))['parts']:
        for q in part['poses']:
            if q['kps']: P[round(q['t']*FPS)]=q['kps']
    return P
def at(P,i): # the skeleton at a picture, bridged over at most three
    for d in(0,1,-1,2,-2,3,-3):
        if i+d in P: return P[i+d]
    return None
FEET=('left_heel','right_heel','left_foot_index','right_foot_index','left_ankle','right_ankle')
g=lambda k,n:next((z['x'],z['y']) for z in k if z['name']==n)
def mid(k,*n): q=[g(k,i) for i in n]; return sum(a[0] for a in q)/len(q),sum(a[1] for a in q)/len(q)
def foot(k): return mid(k,'left_hip','right_hip')[0],max(g(k,n)[1] for n in FEET)
def tall(c,x,y): m=META[c]['cal']; X,Y=H(m['toCourt'],x,y); a=H(m['toImage'],X-.5,Y); b=H(m['toImage'],X+.5,Y); return 1.75*math.dist(a,b)
def cut(c,f,k):
    """The person of skeleton k in picture f: colours, share of cover, and the cut's corner."""
    x,y=foot(k); b=tall(c,x,y); x0,x1,y0,y1=int(x-1.15*b),int(x+1.15*b),int(y-1.35*b),int(y+.12*b); E=empty(c); y0=max(0,y0); x0=max(0,x0); y1=min(E.shape[0],y1)
    r=f[y0:y1,x0:x1].astype(float); d=np.abs(r-E[y0:y1,x0:x1]).max(2); m=Image.new('L',(r.shape[1]*2,r.shape[0]*2),0); dr=ImageDraw.Draw(m); q=lambda n:tuple(2*(v-o) for v,o in zip(g(k,n),(x0,y0)))
    dr.polygon([q('left_shoulder'),q('right_shoulder'),q('right_hip'),q('left_hip')],fill=255)
    for a,e,w in(('left_shoulder','left_elbow',.07),('left_elbow','left_wrist',.05),('right_shoulder','right_elbow',.07),('right_elbow','right_wrist',.05),('left_hip','left_knee',.13),('left_knee','left_ankle',.08),('right_hip','right_knee',.13),('right_knee','right_ankle',.08),('left_shoulder','left_hip',.09),('right_shoulder','right_hip',.09),('left_ankle','left_foot_index',.05),('right_ankle','right_foot_index',.05)): dr.line([q(a),q(e)],fill=255,width=max(1,int(2*w*b)))
    n=q('nose'); rr=.16*b; dr.ellipse([n[0]-rr,n[1]-1.4*rr,n[0]+rr,n[1]+.9*rr],fill=255); body=np.asarray(m.resize((r.shape[1],r.shape[0]),1))/255.
    near=np.asarray(Image.fromarray((body*255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2*int(.32*b)//2*2+1)))/255. # arms and racket reach this far from the body
    a=np.clip((d-14)/18,0,1)*near; a=np.asarray(Image.fromarray((a*255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3)))/255.
    return r,np.maximum(a,body*np.clip(d/10,.55,1)),(x0,y0),b
def lay(f,col,al,corner,ft,to,s):
    """Lays a cut with its foot at `to`, made `s` times as large. Gives the cover in the picture."""
    h,w=al.shape; W2,H2=max(2,round(w*s)),max(2,round(h*s)); sm=lambda z:np.asarray(Image.fromarray(z.astype('f4')).resize((W2,H2),Image.BICUBIC if s>1 else Image.BOX))
    A=np.clip(sm(al),0,1); C=np.stack([sm(col[...,i]*al)/np.maximum(sm(al),.02) for i in range(3)],2); x0=round(to[0]-(ft[0]-corner[0])*s); y0=round(to[1]-(ft[1]-corner[1])*s)
    X0,Y0=max(0,x0),max(0,y0); X1,Y1=min(f.shape[1],x0+W2),min(f.shape[0],y0+H2); cov=np.zeros(f.shape[:2],np.float32)
    if X1<=X0 or Y1<=Y0: return cov
    a=A[Y0-y0:Y1-y0,X0-x0:X1-x0]; f[Y0:Y1,X0:X1]=np.clip(f[Y0:Y1,X0:X1]*(1-a[...,None])+C[Y0-y0:Y1-y0,X0-x0:X1-x0]*a[...,None],0,255).astype(np.uint8); cov[Y0:Y1,X0:X1]=a; return cov
def moved(k,ft,to,s): return [dict(z,x=to[0]+(z['x']-ft[0])*s,y=to[1]+(z['y']-ft[1])*s) for z in k]
ease=lambda u:(lambda v:v*v*(3-2*v))(min(1,max(0,u)))
def ground(P,i): # a jump is not a step to the back: the lowest foot of a third of a second
    v=[foot(k)[1] for k in(at(P,j) for j in range(i-5,i+6)) if k]; return max(v)
def make(name,host,other,kind,a,n,b0):
    P,Q=truth(host),truth(other); hw,hh=META[host]['w'],META[host]['h']; m=META[host]['cal']; OH=round(OW*hh/hw/2)*2; crf='27' if OW<=700 else '23'
    out=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{hw}x{hh}','-r',str(FPS),'-i','-','-vf',f'scale={OW}:{OH}:flags=area','-c:v','libx264','-crf',crf,'-pix_fmt','yuv420p',D+f'scenes/{name}.mp4'],stdin=subprocess.PIPE)
    T=[]; N=int(n*FPS); i0,j0=round(a*FPS),round(b0*FPS); E=empty(host)
    hits=[t-a for t in META[host]['far'] if a+.3<t<a+n-.3]; ev=[(u+v)/2 for u,v in zip(hits,hits[1:])] or [n/2] # half way between two hits; a crossing also at the second hit
    # Both swinging at the same instant cannot be told apart in the picture: the other one's part starts where their own swings are furthest from these hits.
    apart=lambda b:min([abs(u-b-h) for u in META[other]['far'] for h in hits]+[9]); b0=max((round(b0+.1*z,1) for z in range(30) if b0+.1*z+n<META[other]['end']),key=apart); j0=round(b0*FPS)
    if kind in('cross','hide') and len(hits)>1: ev=[hits[1]+.1]+ev[1:]
    for i,(f,fo) in enumerate(zip(pictures(host,a,N),pictures(other,b0,N))):
        t=i/FPS; k,q=at(P,i0+i),at(Q,j0+i); row=dict(t=round(t,4),p=None,q=None,see=0); clean=f.copy()
        if k:
            ft=foot(k); gy=ground(P,i0+i); col,al,cor,b=cut(host,f,k); x0,y0=cor; hh2,ww2=al.shape; big=np.asarray(Image.fromarray((np.clip(al*3,0,1)*255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7)))[...,None]/255.
            # Whoever is nearer than the far court (the near player) stays in front.
            nk=min(META[host]['poses'],key=lambda z:abs(z['t']-a-t))['kps']; xs=[z['x'] for z in nk if z['score']>.3]; ys=[z['y'] for z in nk if z['score']>.3]
            hidden=np.zeros(f.shape[:2],bool)
            if xs: e=.1*(max(ys)-min(ys)); X0,X1,Y0,Y1=[max(0,int(v)) for v in(min(xs)-e,max(xs)+e,min(ys)-e,max(ys))]; sub=f[Y0:min(Y1,E.shape[0]),X0:X1].astype(int); hidden[Y0:min(Y1,E.shape[0]),X0:X1]=np.abs(sub-E[Y0:min(Y1,E.shape[0]),X0:X1]).max(2)>16
            f[y0:y0+hh2,x0:x0+ww2]=np.clip(f[y0:y0+hh2,x0:x0+ww2]*(1-big)+E[y0:y0+hh2,x0:x0+ww2]*big,0,255).astype(np.uint8)
            to,s=ft,1.; X,Y=H(m['toCourt'],ft[0],gy)
            if kind in('net','back'):
                u=ease((t-ev[0]+.9)/2.2); y2=(Y+(15.6-Y)*u) if kind=='net' else (15.6+(Y+1.2-15.6)*u); px=H(m['toImage'],X,y2); s=tall(host,*px)/tall(host,ft[0],gy); to=(px[0],px[1]+(ft[1]-gy)*s)
            gone=any(abs(t-e)<(.25 if kind=='gone05' else 1.) for e in ev[:2 if kind=='gone05' else 1]) if kind.startswith('gone') else False
            layers=[]
            if not gone: layers.append(('p',col,al,cor,ft,to,s))
            if q:
                fq=foot(q); gq=ground(Q,j0+i); cq,aq,coq,_=cut(other,fo,q); e=min(ev,key=lambda v:abs(v-t)); dt=t-e
                off={'cross':lambda:4.6*max(-1.1,min(1.1,dt/.9)),'side':lambda:1.15+.25*math.sin(1.7*t),'hide':lambda:1.9*(0 if abs(dt)<.3 else math.copysign(ease((abs(dt)-.3)/.7),dt)) }.get(kind,lambda:2.3)()
                front=kind=='hide' or(kind=='cross' and ev.index(e)%2==0); Xq=X+off; Yq=Y+(-.7 if front else 1.3 if kind!='side' else .3); px=H(m['toImage'],Xq,Yq); sq=tall(host,*px)/tall(other,fq[0],gq); tq=(px[0],px[1]+(fq[1]-gq)*sq)
                layers.append(('q',cq,aq,coq,fq,tq,sq)); row['q']=moved(q,fq,tq,sq)
            layers.sort(key=lambda z:z[5][1]-(0 if z[0]=='p' else .01)); cov={}
            for z in layers:
                c=lay(f,*z[1:]); 
                for o in cov: cov[o]=cov[o]*(1-c)
                cov[z[0]]=c
            f[hidden]=clean[hidden]
            if not gone:
                row['p']=moved(k,ft,to,s); full=al.sum()*s*s; row['see']=round(float(cov['p'][~hidden].sum()/max(1,full)),3)
        T.append(row); out.stdin.write(f.tobytes())
    out.stdin.close(); out.wait(); json.dump(dict(host=host,other=other,kind=kind,start=a,other_start=b0,apart=round(apart(b0),2),length=len(T)/FPS,w=OW,h=OH,scale=OW/hw,events=ev,hits=[round(h,3) for h in hits],rows=T),open(D+f'scenes/{name}.truth.json','w')); print(name,len(T),'pictures, swings apart',round(apart(b0),2),'s, hits',[round(h,1) for h in hits],'events',[round(e,1) for e in ev],flush=True)
if __name__=='__main__':
    os.makedirs(D+'scenes',exist_ok=True)
    for s in sys.argv[3:]:
        nm,h,o,k,a,n,b0=s.split(':'); assert k in KINDS; make(nm,h,o,k,float(a),float(n),float(b0))
