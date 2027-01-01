import json,sys,glob,numpy as np
A,B=sys.argv[1:3]
for f in sorted(glob.glob(B+'/*.json')):
    c=f.split('/')[-1]; 
    try: a,b=json.load(open(A+'/'+c)),json.load(open(f))
    except FileNotFoundError: continue
    n=min(a['n'],b['n']); g=lambda J,i:[np.array(J['xy'][i*34+2*k:i*34+2*k+2],float) for k in(5,6,11,12) if J['xy'][i*34+2*k] is not None]
    bad=[];tot=0
    for i in range(n):
        p,q=g(a,i),g(b,i)
        if len(p)<4 or len(q)<4: continue
        tot+=1; h=np.hypot(*(p[0]+p[1]-p[2]-p[3]))/2; d=np.hypot(*(np.mean(p,0)-np.mean(q,0)))
        if d>1.0*h: bad.append(i)
    r=[]; 
    for i in bad:
        if r and i-r[-1][1]<=3: r[-1][1]=i
        else: r.append([i,i])
    print(c,'compared',tot,'on another place',len(bad),[(round(a['start']+x/a['fps'],1),round(a['start']+y/a['fps'],1)) for x,y in r][:6])
