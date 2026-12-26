"""round 10: masks decided by our own best net of the same fold, no loose balls (they cost clay in rounds 8 and 9)"""
from data7 import *
class Data10(Data7):
    def __init__(s,clips,seed=0):
        super().__init__(clips,seed); H=[c for c in STILL if c not in clips][0]
        for j,c in enumerate(clips):
            s.D[j]['M']=np.load(f'{MM}/no_{H}/{c}_N.npy',mmap_mode='r')
            if j in s.B: s.B[j]['M']=np.load(f'{MM}/no_{H}/{c}_Nb.npy',mmap_mode='r')

