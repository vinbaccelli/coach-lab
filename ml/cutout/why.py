import sys; sys.argv=['x','_aA7']; import race; from race import *; race.NN=320
m=load3('no_IMG_3904_aA7')[0]; S=[]
for n,c,i,I,G,h,sq in cases(True):
    if c!='IMG_3904': continue
    P=np.asarray(clean(pred3(m,n,c,I,sq),h))>0; T=(G==1)|(G==2); s=score(P,G,h); V=I//2; V[P&T]=V[P&T]//2+np.uint8([0,90,0]); V[T&~P]=(0,0,255); V[P&~T&(G!=3)]=(255,255,0); V[G==3]=(200,0,200)
    print(n,round(s['body'],3),'missing',int((T&~P).sum()),'extra',int((P&~T).sum()),'truth',int(T.sum()),'uncounted',int((G==3).sum())); S.append(cv2.resize(V,(480,480)))
cv2.imwrite('why.jpg',np.vstack([np.hstack(S[k:k+4]) for k in(0,4)]))

