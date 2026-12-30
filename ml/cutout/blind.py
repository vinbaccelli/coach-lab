"""python blind.py SUF1 SUF2 : picture | A | B, sides shuffled, key kept in blindkey.json"""
import sys,pickle,json,cv2,numpy as np,os
a,b=[pickle.load(open(f'dump{s}.pkl','rb')) for s in sys.argv[1:3]]; r=np.random.default_rng(int.from_bytes(os.urandom(4),'little')); K={}
g=lambda I,P:cv2.resize(np.where(P[...,None],I,np.uint8([150,60,190])),(440,440),interpolation=cv2.INTER_CUBIC); R=[]
for i,(x,y) in enumerate(zip(a,b)):
    assert x[0]==y[0]; f=int(r.integers(2)); K[i]=[sys.argv[1+f],sys.argv[2-f]]; I=cv2.resize(x[1],(440,440),interpolation=cv2.INTER_CUBIC); cv2.putText(I,str(i),(5,26),0,.9,(0,255,255),2); q=(x[2],y[2]) if not f else (y[2],x[2]); R.append(np.hstack([I,g(x[1],q[0]),g(x[1],q[1])]))
json.dump(K,open('blindkey.json','w'))
for q in range(0,24,3): cv2.imwrite(f'blind{q//3}.jpg',np.vstack(R[q:q+3]),[1,90])

