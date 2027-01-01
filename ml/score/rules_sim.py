"""Simulated best-of-3 matches: how many wrongly proposed points do the rules of tennis repair? (no real video)"""
import random,sys
from collections import defaultdict
def step(s,w):                       # s=(sets a,b, games a,b, points a,b, games finished); None-set winner -> 'end'
    S,G,P,t=list(s[0:2]),list(s[2:4]),list(s[4:6]),s[6]; tb=G==[6,6]; P[w]+=1; o=1-w
    if not(P[w]>=(7 if tb else 4) and P[w]-P[o]>=2):
        if not tb and P[w]>=4 and P[o]>=4: P=[3,3]                      # deuce again
        if tb and min(P)>=8: P=[P[0]-2,P[1]-2]
        return (*S,*G,*P,t)
    G[w]+=1; t+=1
    if tb or (G[w]>=6 and G[w]-G[o]>=2): S[w]+=1; G=[0,0]
    return (*S,*G,0,0,t%2)
def sees(s):                         # who serves, from which side
    n=s[4]+s[5]; v=s[6]%2
    if s[2:4]==(6,6) and (n+1)//2%2: v=1-v
    return v,n%2
def run(rng,miss,see,use):
    while 1:
        s=(0,)*7; T=[]
        pa=rng.uniform(.56,.66); pb=rng.uniform(.56,.66)
        while max(s[:2])<2: v=sees(s)[0]; w=v if rng.random()<(pa,pb)[v] else 1-v; T.append((s,w)); s=step(s,w)
        if len(T)<220: break
    O=[]
    for s,w in T:
        if rng.random()<miss: continue
        e=.05 if rng.random()<.8 else .35; v,d=sees(s)
        O.append((w,w if rng.random()>e else 1-w,e,v if rng.random()<see else 1-v,d if rng.random()<see else 1-d))
    W=[w for s,w in T if step(s,w)[2:4]!=s[2:4]]; SC=[]; c=[0,0]      # who won each game; the set scores
    for s0,w in T:
        n=step(s0,w)
        if n[2:4]!=s0[2:4]: c[w]+=1
        if n[:2]!=s0[:2]: SC.append(tuple(c)); c=[0,0]
    def okay(s,w,n):                  # does it agree with the scores the player typed in?
        if use<2 or n[2:4]==s[2:4]: return 1
        k=s[0]+s[1]
        if k>=len(SC): return 0
        g=(s[2]+(w==0),s[3]+(w==1))
        if g[0]>SC[k][0] or g[1]>SC[k][1] or (n[:2]!=s[:2])!=(g==SC[k]): return 0
        return use<3 or W[sum(map(sum,SC[:k]))+s[2]+s[3]]==w
    def ps(s,o): 
        if not use: return 1
        v,d=sees(s); return (see if v==o[3] else 1-see)*(see if d==o[4] else 1-see)
    m=max(miss,1e-9)
    def gap(F):                      # a point the app did not see may sit between two
        R=defaultdict(float)
        for s,p in F.items():
            R[s]+=p*(1-m)
            if max(s[:2])<2:
                for w in(0,1):
                    n=step(s,w)
                    if okay(s,w,n): R[n]+=p*m*.5
        return R
    F=[gap({(0,)*7:1.})]
    for o in O:
        N=defaultdict(float)
        for s,p in F[-1].items():
            if max(s[:2])>=2: continue
            q=p*ps(s,o)
            for w in(0,1):
                n=step(s,w)
                if okay(s,w,n): N[n]+=q*((1-o[2]) if w==o[1] else o[2])
        N=gap(N); z=sum(N.values()); top=max(N.values())
        F.append({s:p/z for s,p in N.items() if p>top*1e-6})
    B={s:1. for s in F[-1] if max(s[:2])>=2}
    out=[]
    for i in range(len(O)-1,-1,-1):
        o=O[i]; C={}; c=[0,0]
        def g(s): 
            x=B.get(s,0)*(1-m)
            if max(s[:2])<2: x+=m*.5*sum(B.get(step(s,w),0)*okay(s,w,step(s,w)) for w in(0,1))
            return x
        for s,p in F[i].items():
            if max(s[:2])>=2: continue
            q=ps(s,o); a=[q*((1-o[2]) if w==o[1] else o[2])*g(step(s,w))*okay(s,w,step(s,w)) for w in(0,1)]; C[s]=a[0]+a[1]
            c[0]+=p*a[0]; c[1]+=p*a[1]
        z=max(C.values()) or 1; B={s:x/z for s,x in C.items()}; t=sum(c)
        if not t: out.append((o[0],o[1],o[1],.5)); continue
        w=int(c[1]>c[0]); out.append((o[0],o[1],w,c[w]/t))
    return out
def T_end(T): s,w=T[-1]; return step(s,w)[:2]
if __name__=='__main__':
    name,miss,see,use=sys.argv[1],*map(float,sys.argv[2:4]),int(sys.argv[4]); rng=random.Random(int(sys.argv[5])); K=int(sys.argv[6]); n=b=a=ask=left=0
    for _ in range(K):
        for t,pr,w,c in run(rng,miss,see,use): n+=1; b+=pr!=t; a+=w!=t; ask+=c<.9; left+=c>=.9 and w!=t
    print(f'{name}: per match {n/K:.0f} points, wrong before {b/K:.1f}, after {a/K:.1f}; asks about {ask/K:.1f}, wrong left without asking {left/K:.1f}')
