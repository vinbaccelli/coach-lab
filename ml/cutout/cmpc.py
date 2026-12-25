from near import *
import sys
table({'today phone':METHODS['today phone'],'in the browser':lambda n,c,i,I,h,sq:boxed(cv2.imread(f'{W}/today/{n}.court.png',0),sq)>=128},verbose='-v' in sys.argv)

