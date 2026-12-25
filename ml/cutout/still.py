from common import *; import glob
for c in ['IMG_6768','IMG_6705','IMG_6664','CLAY_back','CLAY_side']:
    F=sorted(glob.glob(f'{W}/fr/{c}/*.jpg')); N=len(F); S=np.stack([cv2.resize(cv2.imread(F[int((q+.5)*N/24)]),None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA) for q in range(24)]).astype(np.int16)
    m=np.median(S,0); d=np.abs(S-m).max(3); d=np.stack([cv2.GaussianBlur(x.astype(np.float32),(0,0),1) for x in d]); sh=(d>14).mean((1,2)); print(c,'share of picture that differs from the plate: median',round(float(np.median(sh)),3),'worst',round(float(sh.max()),3))

