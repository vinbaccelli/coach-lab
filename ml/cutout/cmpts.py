from near import *
rd=lambda e:(lambda n,c,i,I,h,sq:(np.fromfile(f'tsio/{n}.{e}',np.uint8).reshape(I.shape[:2])>0)|today(n,sq,'mobile'))
table({'today phone':METHODS['today phone'],'python':rd('py'),'typescript':rd('ts')})

