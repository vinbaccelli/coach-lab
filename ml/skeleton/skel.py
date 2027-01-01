"""Our own skeleton net (own design, own weights) rebuilt for training from the app's own files."""
import json,numpy as np,torch,torch.nn as nn,torch.nn.functional as F
D='/home/user/coach-lab/public/models/own-skeleton/skel_r6'
def unpack(spec,path):
    b=open(path,'rb').read(); p=spec['pack']; f,s,n=p['floats'],p['scales'],p['ints']; assert len(b)==2*(f+s)+n
    A=np.frombuffer(b,'<f2',f).astype('f4'); C=np.frombuffer(b,'<f2',s,2*f).astype('f4'); Q=np.frombuffer(b,'i1',n,2*(f+s)).astype('f4'); w=np.zeros(spec['numbers'],'f4'); i=c=q=0
    for o,n,k in p['parts']:
        if not k: w[o:o+n]=A[i:i+n]; i+=n
        else: w[o:o+n]=Q[q:q+n]*np.tile(C[c:c+k],n//k); q+=n; c+=k
    return w
class Skel(nn.Module):
    def __init__(s,spec=D+'.json',bin=D+'.bin'):
        super().__init__(); s.spec=json.load(open(spec)); w=unpack(s.spec,bin); s.m=nn.ModuleDict()
        for n,a in enumerate(s.spec['steps']):
            if 'w' not in a: continue
            d=a['op']=='dwconv'; c=nn.Conv2d(a['ci'],a['co'],a['k'],a['s'],a['p'],groups=a['co'] if d else 1); z=int(np.prod(a['k']))*(a['co'] if d else a['ci']*a['co'])
            t=torch.tensor(w[a['w']:a['w']+z]).view(*a['k'],*((a['co'],1) if d else (a['ci'],a['co']))); c.weight.data=t.permute(*((2,3,0,1) if d else (3,2,0,1))).contiguous(); c.bias.data=torch.tensor(w[a['b']:a['b']+a['co']]); s.m[str(n)]=c
    def forward(s,x):
        t={'x':x}
        for n,a in enumerate(s.spec['steps']):
            if 'w' in a: z=s.m[str(n)](t[a['i']]); t[a['o']]=F.relu(z) if a['relu'] else z
            elif a['op']=='nearest': t[a['o']]=F.interpolate(t[a['i']],size=tuple(a['size']),mode='nearest')
            else: v=[t[i] for i in a['i']]; t[a['o']]=v[0]+v[1] if a['op']=='add' else torch.cat(v,1)
        return t[s.spec['output']]
def export(net,out):
    """same file layout as the app's; whole numbers with one scale per output channel"""
    spec=net.spec; w=np.zeros(spec['numbers'],'f4')
    for n,a in enumerate(spec['steps']):
        if 'w' not in a: continue
        c=net.m[str(n)]; d=a['op']=='dwconv'; t=c.weight.detach().permute(*((2,3,0,1) if d else (2,3,1,0))).contiguous().numpy().ravel(); w[a['w']:a['w']+t.size]=t; w[a['b']:a['b']+a['co']]=c.bias.detach().numpy()
    A=[];C=[];Q=[]
    for o,n,k in spec['pack']['parts']:
        v=w[o:o+n]
        if not k: A.append(v)
        else: v=v.reshape(-1,k); s=np.abs(v).max(0)/127+1e-12; s=s.astype('<f2').astype('f4'); s[s==0]=6e-8; C.append(s); Q.append(np.clip(np.round(v/s),-127,127).ravel())
    open(out+'.bin','wb').write(np.concatenate(A).astype('<f2').tobytes()+np.concatenate(C).astype('<f2').tobytes()+np.concatenate(Q).astype('i1').tobytes()); json.dump(spec,open(out+'.json','w'))
if __name__=='__main__':
    n=Skel(); x=torch.from_numpy(np.fromfile('par_x.bin','f4').reshape(1,256,192,9)).permute(0,3,1,2); y=np.fromfile('par_y.bin','f4').reshape(1,64,48,17)
    with torch.no_grad(): print('biggest difference to the app',np.abs(n(x).permute(0,2,3,1).numpy()-y).max(),'of values up to',np.abs(y).max()); export(n,'t_same'); m=Skel('t_same.json','t_same.bin'); print('after packing again',(m(x)-n(x)).abs().max().item())
