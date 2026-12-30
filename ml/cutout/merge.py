import sys
from race import *
suf=sys.argv[1]
MS={c:load3(f'no_{c}{suf}')[0] for c in STILL if c!='IMG_3904'}; C={}
def net(n,c,i,I,h,sq):
    if n not in C: C[n]=clean(pred3(MS[c],n,c,I,sq),h)
    return C[n]
crt=lambda *a:boxed(cv2.imread(f'{W}/today/{a[0]}.court.png',0),a[5])>=128
table({'today phone':METHODS['today phone'],'net alone':net,'person+net':lambda *a:net(*a)|today(a[0],a[5],'none'),'today+net':lambda *a:net(*a)|today(a[0],a[5],'mobile'),'today+court':crt,'net+court':lambda *a:net(*a)|crt(*a)})

