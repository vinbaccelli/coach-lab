"""CutNet3 -> app: batch-norm folded in, float16 base64, TensorFlow.js layout. python cut_export.py CK OUT.json|OUT.ts [fixture.json]"""
import sys,json,base64,torch,numpy as np; from net3 import CutNet3; from common import W
def fold(c,bn):
    w=c.weight.detach(); b=c.bias.detach() if c.bias is not None else torch.zeros(w.shape[0])
    if bn is not None: g=(bn.weight/torch.sqrt(bn.running_var+bn.eps)).detach(); w=w*g[:,None,None,None]; b=(b-bn.running_mean)*g+bn.bias.detach()
    return w.numpy(),b.numpy()
b64=lambda a:base64.b64encode(np.ascontiguousarray(a,'<f2').tobytes()).decode()
def lay(c,bn):
    w,b=fold(c,bn); dw=c.groups>1; return dict(dw=dw,k=w.shape[2],s=c.stride[0],d=c.dilation[0],cin=c.in_channels,cout=c.out_channels,w=b64(w.transpose(2,3,0,1) if dw else w.transpose(2,3,1,0)),b=b64(b))
def export(m):
    S={}
    for n in 's0 s1 s2 s3 s4 m u3 d3 u2 d2 u1 d1 u0 d0 o'.split():
        q=getattr(m,n); L=[]
        if isinstance(q,torch.nn.Conv2d): L=[[lay(q,None)]]
        else:
            it=list(q.children()); i=0
            while i<len(it):
                x=it[i]
                if hasattr(x,'dw'): L.append([lay(x.dw,x.b1),lay(x.pw,x.b2),int(x.r)]); i+=1
                elif isinstance(x,torch.nn.Conv2d): bn=i+1<len(it) and isinstance(it[i+1],torch.nn.BatchNorm2d); L.append([lay(x,it[i+1] if bn else None)]); i+=2 if bn else 1
                else: i+=1
        S[n]=L
    g=m.g; S['g']=[[dict(dw=False,k=1,s=1,d=1,cin=g.in_features,cout=g.out_features,w=b64(g.weight.detach().numpy().T),b=b64(g.bias.detach().numpy()))]]
    return dict(size=int(__import__("os").environ.get("CUTN","256")),stages=S)
if __name__=='__main__':
    k=torch.load(f'{W}/ck_{sys.argv[1]}.pt',weights_only=False); m=CutNet3(); m.load_state_dict(k['e']); m.eval(); J=json.dumps(export(m),separators=(',',':'))
    if sys.argv[2].endswith('.ts'): J='/**\n * Our own player + racket cut-out network: GENERATED (cut_export.py), do not edit. Own architecture, trained from zero only on our own\n * recordings and masks made from them. Batch-norm folded in; float16 base64.\n */\nimport type { CutModel } from \'@/lib/stroMotionDraft/cutNet\';\nexport const CUT_NET_MODEL = '+J+' as unknown as CutModel;\n'
    open(sys.argv[2],'w').write(J); print(sys.argv[1],k['s'],'steps',len(J),'characters')
    if len(sys.argv)>3:                                  # synthetic parity picture: nobody's footage
        r=np.random.default_rng(3); T=np.zeros((3,64,64,3),np.uint8); yy,xx=np.mgrid[:64,:64]
        for j,s in enumerate((0,-6,6)): a=np.full((64,64,3),(160,110,40),float); a[40:42]=235; a+=r.normal(0,4,a.shape); a[(abs(xx-30-s/3)<6)&(abs(yy-34)<18)]=(40,60,200); a[np.hypot(xx-44-s,yy-24)<6]=(30,30,30); T[j]=np.clip(a,0,255)
        x=np.concatenate(list(T),2)
        # the app keeps float16 numbers, so the reference uses the same rounding
        for p in m.parameters(): p.data=p.data
        with torch.no_grad(): z=m(torch.from_numpy(x)[None].permute(0,3,1,2).float().div(127.5).sub(1))[0,0].numpy()
        json.dump(dict(size=64,bgr=base64.b64encode(T.tobytes()).decode(),logits=[round(float(v),3) for v in z.ravel()]),open(sys.argv[3],'w')); print('fixture range',z.min(),z.max())

