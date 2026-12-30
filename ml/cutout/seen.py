"""same pictures, once with the net that never saw the clip, once with the nets that trained on it: python seen.py SUFFIX"""
import sys; from race import *
S=sys.argv[1]; C=['IMG_6768','IMG_6705','IMG_6664']; MS={c:load3(f'no_{c}{S}')[0] for c in STILL}; o={}
for n,c,I,G,h in tests():
    if c not in C: continue
    sq=sq_of(n,c,G)
    for k in MS:
        s=score(clean(pred3(MS[k],n,c,I,sq),h),G,h); o.setdefault((c,'unseen' if k==c else 'trained on'),[]).append((s['body'],s.get('racket',np.nan),s.get('found',np.nan),s['edge']))
for q in sorted(o): print(q,np.round(np.nanmean(o[q],0),3))

