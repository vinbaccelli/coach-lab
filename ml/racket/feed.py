"""Practice pictures from helper processes: making them costs more than the learning step. Each helper writes its batches to a pipe.
Plain subprocesses, so nothing of the trainer runs twice on Windows."""
import sys,os,json,subprocess,numpy as np
from rnet import *
SHAPE=lambda n:((n,15,Z,Z),(n,4,O*O+1),(n,4),(n,O,O))
class Feed:
    def __init__(s,S,clips,lab,seed,zoom,bs,helpers):
        s.bs=bs; s.i=0; s.P=[subprocess.Popen([sys.executable,"-W","ignore",os.path.abspath(__file__),S,",".join(clips),str(seed+7919*k),str(int(zoom)),str(bs)],stdout=subprocess.PIPE) for k in range(helpers)]
    def batch(s,n):
        p=s.P[s.i%len(s.P)]; s.i+=1; out=[]
        for sh in SHAPE(n):
            b=bytearray(2*int(np.prod(sh))); v=memoryview(b); k=0
            while k<len(b):
                r=p.stdout.readinto(v[k:])
                if not r: raise RuntimeError("a helper stopped")
                k+=r
            out.append(np.frombuffer(b,np.float16).reshape(sh).astype(np.float32))
        return out
    def close(s): [p.kill() for p in s.P]
if __name__=="__main__":
    S,cl,seed,zoom,bs=sys.argv[1:6]; from data import Aug
    A=Aug(S,cl.split(","),json.load(open(S+"/labels/labels.json")),int(seed)%2**31,zoom=zoom=="1"); o=sys.stdout.buffer
    try:
        while True:
            for a in A.batch(int(bs)): o.write(a.astype(np.float16).tobytes())
            o.flush()
    except (BrokenPipeError,OSError): os._exit(0)
