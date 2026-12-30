from racket import *
f=lambda k:lambda *a:boxed(cv2.imread(f'{W}/today/{a[0]}.{k}.png',0),a[5])>=128
def merged(*a):
    p=cv2.imread(f'{W}/today/{a[0]}.person.png',0)>=128; r=cv2.imread(f'{W}/today/{a[0]}.racket-mobile.png',0); p=p if r is None else p|(r>=128); c=cv2.imread(f'{W}/today/{a[0]}.cut.png',0)>=128
    s=(p&c).sum()/(p|c).sum(); 
    if s<.6: print(a[0],'kept today, agreement',round(s,2))
    return boxed(((c if s>=.6 else p)*255).astype(np.uint8),a[5])>=128
R=table({'today phone':METHODS['today phone'],'browser net':f('cut'),'browser merged':merged},verbose=False)

