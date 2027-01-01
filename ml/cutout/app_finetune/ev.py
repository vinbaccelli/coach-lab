import sys; from base import *
torch.set_num_threads(1); c,n=sys.argv[1],int(sys.argv[2]); J=info(c); w,h,fps=J['w'],J['h'],J['fps']; d=max(1,round(fps/12)); a=model().eval(); b=model(); b.load_state_dict(torch.load(os.environ.get('M','c1.pt'),weights_only=False)['e']); b.eval()
ok=[i for i in range(d,J['n']-d) if square(J,i)]; ids=[ok[int((k+.5)*len(ok)/n)] for k in range(n)]; need={k for i in ids for k in (i-d,i,i+d)}; F={i:f.copy() for i,f in enumerate(read(J['video'],J['start'],J['n']/fps+.1,w,h)) if i in need}
O=[];I=[]; av=[]
for i in ids:
    if any(k not in F for k in(i-d,i,i+d)): continue
    A=[crop(F[k],square(J,i)) for k in(i,i-d,i+d)]; p,q=run(a,A)>.5,run(b,A)>.5; I.append((p&q).sum()/max(1,(p|q).sum())); av.append((int((q&~p).sum()),int((p&~q).sum())))
    f=lambda m:np.where(m[...,None],A[0],(A[0]*.3+np.array([190,0,190])*.7)).astype(np.uint8); O.append((I[-1],np.vstack([f(p),f(q)])[:,40:-40]))
print(c,'same as before',round(float(np.mean(I)),3),'pixels added/removed per picture',np.mean(av,0).round())
O=sorted(O,key=lambda v:v[0])[:5]+O[2::max(1,len(O)//3)][:3]; cv2.imwrite(f'ev2_{c}.jpg',np.hstack([o[1] for o in O]),[1,85])
