import sys
from racket import *
suf=sys.argv[1] if len(sys.argv)>1 else ''
MS={c:load(f'no_{c}{suf}')[0] for c in STILL if c!='IMG_3904'}
net=lambda n,c,i,I,h,sq:clean(pred(MS[c],I),h)
table({'person only':METHODS['person only'],'today phone':METHODS['today phone'],'our net (unseen)':net,'person+net':lambda *a:net(*a)|today(a[0],a[5],'none')})

