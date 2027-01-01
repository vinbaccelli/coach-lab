from base import *
p='/home/user/coach-lab/lib/stroMotionDraft/cutNetWeights.ts'; s=open(p).read(); mm=re.search(r'(CUT_NET_MODEL[^=]*=\s*)(\{.*\})',s,re.S); J=json.loads(mm.group(2))
m=model(); m.load_state_dict(torch.load('c2.pt',weights_only=False)['e']); m.eval()
enc=lambda t:base64.b64encode(t.contiguous().numpy().astype('<f2').tobytes()).decode()
def put(L,c): w=c.weight.data; L['w']=enc(w.permute(2,3,1,0).contiguous() if not L['dw'] else w.permute(2,3,0,1).contiguous()); L['b']=enc(c.bias.data)
for n,L in J['stages'].items():
    q=getattr(m,n)
    if n=='g': L[0][0]['w']=enc(q.weight.data.T); L[0][0]['b']=enc(q.bias.data); continue
    if isinstance(q,nn.Conv2d): put(L[0][0],q); continue
    mods=[x for x in q if not isinstance(x,nn.ReLU)]; assert len(mods)==len(L),(n,len(mods),len(L))
    for s0,x in zip(L,mods):
        if len(s0)==1: put(s0[0],x)
        else: put(s0[0],x.dw); put(s0[1],x.pw)
open('cutNetWeights.c2.ts','w').write(s[:mm.start(2)]+json.dumps(J,separators=(',',':'))+s[mm.end(2):])
