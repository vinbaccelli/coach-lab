"""exam marks against the skeleton as the app shows it (joined over time). joined.py dir ..."""
import sys,json,numpy as np
FL=[0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15]
for d in sys.argv[1:]:
    T=[]
    for c in ('x3904','x6490','xclay2','xfeed2'):
        z=np.load(f'exam_{c}.npz'); J=json.load(open(f'{d}/{c}.json')); xy=np.array([np.nan if a is None else a for a in J['xy']],float).reshape(-1,17,2); R=[];sw=[]
        for y,v,f,(cx,cy,k) in zip(z['Y'],z['V'],z['F'],z['C']):
            if f>=len(xy): continue
            q=(xy[f]-[cx,cy])*k+[144,176]; n=s=0
            for j in range(5,17):
                if v[j]<=0: continue
                if not np.isfinite(q[j]).all(): R.append((0,0,0,1)); continue
                e=np.hypot(*(q[j]-y[j]))/150.4; o=np.hypot(*(q[j]-y[FL[j]]))/150.4 if v[FL[j]]>0 else 9; w=o<.1 and o<e and np.hypot(*(y[j]-y[FL[j]]))/150.4>.08; n+=1; s+=w; R.append((e<.1,w,e>.3,0))
            sw.append(f'{f}:{s}/{n}')
        T+=R; print(d,c,len(R),'within10 %.0f swapped %.0f far off %.0f hidden %.0f'%tuple(100*np.mean(R,0)),' '.join(sw))
    print(d,'ALL',len(T),'within10 %.0f swapped %.0f far off %.0f hidden %.0f'%tuple(100*np.mean(T,0)))
