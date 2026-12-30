# Full-frame triples (t-2L, t-L, t) at every labelled ball moment, plus 160 px crops at known not-the-ball places. One process per clip.
import json, subprocess, sys, math, numpy as np
S='/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/'; RAW='/home/user/raw-footage/'; D='/home/user/w14/ml/ball/data/'
c=sys.argv[1]
V={'6664':(RAW+'IMG_6664.mp4',1280,720,60),'6705':(RAW+'IMG_6705.mp4',1280,720,60),'6768':(RAW+'IMG_6768.mp4',1280,720,60),'3904':(RAW+'IMG_3904.mp4',884,1280,60000/1001),'fh':(S+'real/fh.webm',960,540,60),'night':(S+'real/night.webm',960,540,60)}
v,w,h,fps=V[c]; L=3; pos={}; neg={}
if c in('6664','6705','6768'):
    for q in json.load(open(f'{S}gt/truth{c}.json')): pos[math.ceil(q['t']*fps-0.01)]=(q['x'],q['y'])
    for q in json.load(open(f'{S}gt/neg{c}.json')): neg.setdefault(math.ceil(q['t']*fps-0.01),[]).append((q['x'],q['y']))
elif c=='3904':
    t=[r for r in json.load(open(S+'v3904/truth.json')) if r['x'] is not None]
    for r in t[::2]: pos[r['f']]=(r['x'],r['y'])
    for q in json.load(open(S+'gt/add3904.json')): pos[round(q['t']*fps)]=(q['x'],q['y'])
    for q in json.load(open(S+'gt/neg3904.json')): neg.setdefault(round(q['t']*fps),[]).append((q['x'],q['y']))
else:
    lab=json.load(open(D+'labels_all3.json'))
    for s in json.load(open(D+'samples_all3.json')):
        if s['clip']==c and lab.get(str(s['id']))==1: pos[round(s['t']*fps)]=(s['x']*w/s['w'],s['y']*h/s['h'])
pos={f:p for f,p in pos.items() if f>=2*L}
ff=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-i',v,'-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
F=np.lib.format.open_memmap(f'{S}gt/hm_{c}.npy',mode='w+',dtype=np.uint8,shape=(len(pos),3,h,w,3)); P=[]; N=[]; buf=[]; f=0; k=0
while True:
    b=ff.stdout.read(w*h*3)
    if len(b)<w*h*3: break
    buf.append(np.frombuffer(b,np.uint8).reshape(h,w,3)); buf=buf[-(2*L+1):]
    if len(buf)==2*L+1:
        tr=(buf[0],buf[L],buf[2*L])
        if f in pos:
            for j in range(3): F[k,j]=tr[j]
            P.append((f,*pos[f])); k+=1
        for x,y in neg.get(f,[]):
            x0=int(min(max(x-80,0),w-160)); y0=int(min(max(y-80,0),h-160)); N.append(np.stack([z[y0:y0+160,x0:x0+160] for z in tr]))
    f+=1
F.flush(); np.savez(f'{S}gt/hm_{c}_meta.npz',P=np.array(P),n=k,N=np.array(N,dtype=np.uint8) if N else np.zeros((0,3,160,160,3),np.uint8)); print(c,'triples',k,'negatives',len(N))
