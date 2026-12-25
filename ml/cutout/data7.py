from data6 import *
class Data7(Data6):
    def __init__(s,clips,seed=0):
        super().__init__(clips,seed); H=[c for c in STILL if c not in clips]; assert len(H)==1
        for j,c in enumerate(clips):
            s.D[j]['M']=np.load(f'{MM}/no_{H[0]}/{c}_M.npy',mmap_mode='r')
            if j in s.B: s.B[j]['M']=np.load(f'{MM}/no_{H[0]}/{c}_Mb.npy',mmap_mode='r')

