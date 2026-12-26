import torch,sys; from common import W,STILL
A=sys.argv[2:]
for c in STILL:
    k=[torch.load(f'{W}/ck_no_{c}{s}.pt',weights_only=False) for s in A]; e={n:(sum(q['e'][n].float() for q in k)/len(k)).to(v.dtype) for n,v in k[0]['e'].items()}; torch.save({'e':e,'s':k[-1]['s']},f'{W}/ck_no_{c}{sys.argv[1]}.pt')

