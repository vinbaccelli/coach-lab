"""front.py in out : player faces the camera: each pair's right joint is put on the picture's left (arms follow the shoulders, legs the hips)"""
import sys,json,numpy as np
J=json.load(open(f'tr/{sys.argv[1]}.json')); k='xy'; P=np.array(J[k],float).reshape(-1,17,2); n=0
for p in P:
    for a,b,ch in ((5,6,((5,6),(7,8),(9,10))),(11,12,((11,12),(13,14),(15,16)))):
        if p[a][0]<p[b][0]:
            n+=1
            for i,j in ch: p[[i,j]]=p[[j,i]]
J[k]=P.ravel().tolist(); json.dump(J,open(f'tr/{sys.argv[2]}.json','w')); print(k,len(P),'chains turned',n)
