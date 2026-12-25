#!/usr/bin/env python3
"""Cuts for the question 'from which player height on does our racket model work?' (racket.mjs reads them).
  python3 racket_cuts.py <data dir> near     labelled near-player pictures of IMG_3904 (never trained on), made smaller to seven player heights
  python3 racket_cuts.py <data dir> far      the real far player around each far hit (no labels: the answers are drawn for reading by eye)"""
import sys,json,subprocess,os,numpy as np
from PIL import Image
D=sys.argv[1].rstrip('/')+'/'; what=sys.argv[2]; M=json.load(open(D+'meta.json')); FIVE=(-3,-1,0,1,3); HEIGHTS=(390,200,130,100,80,65,50); os.makedirs(D+'racket',exist_ok=True); items=[]; out=open(D+f'racket/{what}.rgb','wb'); at=0
def frames(c,want):
    w,h=M[c]['w'],M[c]['h']; want=sorted(set(want)); p=subprocess.Popen(['ffmpeg','-v','error','-i',D+f'clips/{c}.mp4','-f','rawvideo','-pix_fmt','rgb24','-vsync','0','-'],stdout=subprocess.PIPE); got={}; n=0
    while n<=want[-1]:
        b=p.stdout.read(w*h*3)
        if len(b)<w*h*3: break
        if n in want: got[n]=Image.frombytes('RGB',(w,h),b)
        n+=1
    p.kill(); return got
def put(im,cx,cy,side,px): # a square of the picture, black outside, made px wide
    q=im.crop((round(cx-side/2),round(cy-side/2),round(cx-side/2)+round(side),round(cy-side/2)+round(side))); return q.resize((px,px),Image.BOX if px<side else Image.BICUBIC).tobytes()
if what=='near':
    L=[l for l in json.load(open(os.path.dirname(os.path.abspath(__file__))+'/../../ml/racket/labels/labels.json')) if l['clip']=='3904'][::2]; F=frames('3904',[l['frame']+d for l in L for d in FIVE]); P=M['3904']['poses']; fps=59.94
    for l in L:
        k={z['name']:(z['x'],z['y']) for z in min(P,key=lambda p:abs(p['t']-l['frame']/fps-.017))['kps']}; cx=(k['left_hip'][0]+k['right_hip'][0]+k['left_shoulder'][0]+k['right_shoulder'][0])/4; cy=k['nose'][1]+.43*l['h']
        for H in HEIGHTS:
            side=3*l['h']; px=round(3*min(H,l['h'])); off=at
            for d in FIVE: b=put(F[max(0,min(max(F),l['frame']+d))] if l['frame']+d in F else F[l['frame']],cx,cy,side,px); out.write(b); at+=len(b)
            items.append(dict(clip='3904',frame=l['frame'],H=H,px=px,side=side,cx=round(cx-side/2)+side/2,cy=round(cy-side/2)+side/2,h=l['h'],off=off,truth=l['p'],f=l['f']))
else:
    for c in('6768','6705','6664','3904'):
        T=[p for q in json.load(open(D+f'truth/{c}.json'))['parts'] for p in q['poses'] if p['kps']]; fps=59.94 if c=='3904' else 60; W=[]
        for t in M[c]['far']:
            for dt in(-.13,-.03,.07):
                q=min(T,key=lambda p:abs(p['t']-t-dt))
                if abs(q['t']-t-dt)>.03: continue
                k={z['name']:(z['x'],z['y']) for z in q['kps']}; foot=max(k[n][1] for n in('left_ankle','right_ankle')); h=max((foot-k['nose'][1])/.88,.9*{'6768':60,'6705':56,'6664':50,'3904':95}[c]); W.append((round((t+dt)*fps),h,sum(k[n][0] for n in('left_hip','right_hip','left_shoulder','right_shoulder'))/4,k['nose'][1]+.43*h,round(dt,2)))
        F=frames(c,[w[0]+d for w in W for d in FIVE])
        for f,h,cx,cy,dt in W:
            side=3*h; px=round(side); off=at
            for d in FIVE: b=put(F.get(f+d,F[f]),cx,cy,side,px); out.write(b); at+=len(b)
            items.append(dict(clip=c,frame=f,H=round(h),px=px,side=side,cx=round(cx-side/2)+side/2,cy=round(cy-side/2)+side/2,h=h,off=off,dt=dt))
json.dump(items,open(D+f'racket/{what}.json','w')); print(what,len(items),'cuts',at//1e6,'MB')
