import torch,time,sys; from net3 import CutNet3; from widen import CutNetW
for th in(1,4):
    torch.set_num_threads(th)
    for z in(192,224,256,288,320):
        x=torch.rand(1,9,z,z); m=CutNet3().eval(); T=[]
        with torch.no_grad():
            for q in range(25): t=time.time(); m(x); T.append(time.time()-t)
        print(th,'core(s)',z,'px',round(1000*sorted(T[5:])[10]),'ms')

