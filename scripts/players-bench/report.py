#!/usr/bin/env python3
"""python3 report.py <data dir> <out name> [scene prefix]: per scene, against the known truth. A skeleton is the player when shoulders and hips are within 0.25 body
heights; 'wrong person' when they are nearer to the second person than to the player; 'off' on nobody. Seen = at least half of the player shows."""
import sys,json,glob,math,os
D=sys.argv[1].rstrip('/')+'/'; O=sys.argv[2]; pre=sys.argv[3] if len(sys.argv)>3 else ''; M=json.load(open(D+'meta.json'))
m=lambda k,n:tuple(sum(z[a] for z in k if z['name'].endswith(n))/2 for a in 'xy')
def far(a,b,h): return max(math.dist(m(a,n),m(b,n)) for n in('_shoulder','_hip'))/h
tot={}; H={}
print(f"{'scene':24s}{'host':>6s}{'kind':>8s} | pictures seen: right  wrong  off  lost | hidden/gone: right wrong+off none | swaps  strays s | found at hit | strokes right wrong unknown refused")
for f in sorted(glob.glob(D+f'out/{O}/{pre}*.json')):
    d=json.load(open(f)); s=json.load(open(D+f"scenes/{d['scene']}.truth.json")); k=s['scale']; R=s['rows']; c=dict(n=0,ok=0,wr=0,off=0,lost=0,hn=0,hok=0,hbad=0,hnone=0,swap=0,stray=0,hit=0,hits=0,r=0,w=0,u=0,no=0); last=None
    if s['host'] not in H: H[s['host']]={round(q['t']*30) for part in json.load(open(D+f"truth/{s['host']}.json"))['parts'] for q in part['poses'] if q['kps']}
    have,i0=H[s['host']],round(s['start']*30)
    for q in d['poses']:
        i=round(q['t']*30)
        if i>=len(R): continue
        t=R[i]; p=t['p']; seen=bool(p) and t['see']>=.5; what=None
        if q['kps']:
            z=[dict(v,x=v['x']/k,y=v['y']/k) for v in q['kps']]; ref=p or t['q']; b=max(30,2.9*math.dist(m(ref,'_shoulder'),m(ref,'_hip'))) if ref else 60; b=min(max(b,46),110)
            a=far(z,p,b) if p else 9; e=far(z,t['q'],b) if t['q'] else 9; what='ok' if a<.25 and a<=e+.1 else 'wr' if e<a and e<.45 else 'off'
        # No truth here (the full-size skeleton has a hole): only the moments at which the player was taken out on purpose count.
        if p is None and (not any(i0+i+z in have for z in range(-3,4)) or not (s['kind'].startswith('gone') and any(abs(t['t']-e)<(.25 if s['kind']=='gone05' else 1.) for e in s['events'][:2 if s['kind']=='gone05' else 1]))): continue
        if seen: c['n']+=1; c[what or 'lost']+=1
        else: c['hn']+=1; c['hok' if what=='ok' else 'hbad' if what else 'hnone']+=1
        if what in('wr','off'): c['stray']+=1/20
        if what=='wr' and last!='wr': c['swap']+=1
        if what: last=what
    T={**{round(u['t'],3):u['kind'] for u in json.load(open(D+f"truth/{s['host']}.json"))['strokes']},**{float(a):b for a,b in M[s['host']].get('sides',{}).items()}}
    for q in d['strokes']:
        c['hits']+=1; c['hit']+=any(v['kps'] and abs(v['t']-q['t'])<.06 and R[round(v['t']*30)]['p'] and far([dict(z,x=z['x']/k,y=z['y']/k) for z in v['kps']],R[round(v['t']*30)]['p'],60)<.35 for v in d['poses'] if round(v['t']*30)<len(R))
        w=next(v for a,v in T.items() if abs(a-s['start']-q['t'])<.02); a=q['kind'] if q['theirs'] else 'no'; c['r' if a==w else 'u' if a=='unknown' else 'no' if a=='no' else 'w']+=1
    row=lambda n,h,kd,c:f"{n:24s}{h:>6s}{kd:>8s} | {c['n']:4.0f} {100*c['ok']/max(1,c['n']):8.1f}% {c['wr']:5.0f} {c['off']:4.0f} {c['lost']:5.0f} | {c['hn']:4.0f} {c['hok']:12.0f} {c['hbad']:9.0f} {c['hnone']:5.0f} | {c['swap']:4.0f} {c['stray']:7.1f} | {c['hit']:4.0f} of {c['hits']:3.0f} | {c['r']:8.0f} {c['w']:5.0f} {c['u']:6.0f} {c['no']:6.0f}"
    print(row(d['scene'],s['host'],s['kind'],c))
    for key in(s['kind'],'ALL'):
        for a,b in c.items(): tot.setdefault(key,dict.fromkeys(c,0))[a]+=b
for a in sorted(tot): print(row('  '+a,'','',tot[a]))
