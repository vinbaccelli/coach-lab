"""sel.py trackname newname armweight a-b,a-b : keeps only the given pictures of a followed stretch, then cuts them"""
import sys,json
t,n,w,r=sys.argv[1:5]; w=float(w); R=[tuple(map(int,q.split('-'))) for q in r.split(',')]; J=json.load(open(f'tr/{t}.json')); J['win']=[v if any(a<=i<=b for a,b in R) else 0 for i,v in enumerate(J['win'])]
for i in range(J['n']):
    for j in range(7,11): J['sure'][i*17+j]=(J['sure'][i*17+j] or 0)*w
json.dump(J,open(f'sel/{n}.json','w'))
