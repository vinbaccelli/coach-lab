from post2 import *
import json,subprocess
L=[]
for n,c,I,G,h in tests():
    if c=='IMG_3904': continue
    sq=sq_of(n,c,G); p=clean(pred3(MS.get(c,MS['IMG_6768']),n,c,I,sq),h); p.astype(np.uint8).tofile(f'tidy/{n}.on'); cv2.cvtColor(I,cv2.COLOR_BGR2RGBA).tofile(f'tidy/{n}.rgba'); L.append(dict(n=n,c=c,w=I.shape[1],h=I.shape[0],t=float(h)))
json.dump(L,open('tidy/list.json','w'))
open('app/tidyrun.ts','w').write("""import {readFileSync,writeFileSync} from 'node:fs'; import {tidyPlayer} from '@/lib/stroMotionDraft/cutNetTidy'; const D='../tidy/',L=JSON.parse(readFileSync(D+'list.json','utf8')); const T:number[]=[];
for(const q of L){const a=new Uint8Array(readFileSync(D+q.n+'.on')),r=new Uint8Array(readFileSync(D+q.n+'.rgba')); const t=performance.now(); const o=tidyPlayer(a,q.w,q.h,r,q.t); T.push(performance.now()-t); writeFileSync(D+q.n+'.out',o);} T.sort((a,b)=>a-b); console.log('ms median',T[T.length>>1].toFixed(0),'worst',T[T.length-1].toFixed(0),'largest square',Math.max(...L.map((q:any)=>q.w)));""")
print(subprocess.run('npx tsx tidyrun.ts; rm tidyrun.ts',shell=True,cwd='app',capture_output=True,text=True).stdout)
o={};o0={}
for n,c,I,G,h in tests():
    if c=='IMG_3904': continue
    rd=lambda e:np.fromfile(f'tidy/{n}.{e}',np.uint8).reshape(I.shape[:2])>0
    a,b=rd('on'),rd('out'); py=V['all'](a,I,h); d=int((py^b).sum()); 
    if d>20: print(n,'TS vs Python differ',d,'TS right',int(((a^b)&(b==(G>0))).sum()),'wrong',int(((a^b)&(b!=(G>0))).sum()))
    o.setdefault(c,[]).append(score(b,G,h)); o0.setdefault(c,[]).append(score(a,G,h))
for k,z in(('before',o0),('after (TS)',o)):
    q=lambda c,m:np.nanmean([a[m] for a in z[c] if m in a]); print(k,' | '.join(f"{c[-5:]} {q(c,'body'):.3f} {q(c,'racket'):.3f}/{q(c,'found'):.3f}" for c in z))

