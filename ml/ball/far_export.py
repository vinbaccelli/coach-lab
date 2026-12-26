"""Export our far-ball model (far_train.py) to lib/analytics/ball/farBallWeights.ts: batch-norm folded into the convolutions,
weights as base64 little-endian float32. Also writes a parity fixture (inputs and outputs) for tests/farBall.test.ts.
usage: python far_export.py model.pt [threshold] [far.npz for the parity fixture]"""
import base64, json, sys
import numpy as np, torch
import importlib.util
spec = importlib.util.spec_from_file_location('far_net', __file__.replace('far_export.py', 'far_net.py')); fn = importlib.util.module_from_spec(spec); spec.loader.exec_module(fn)
sd = torch.load(sys.argv[1]); thr = float(sys.argv[2]) if len(sys.argv) > 2 else 0.7
ch = tuple(sd[f'f.{i}.0.weight'].shape[0] for i in range(4))
m = fn.Net(ch); m.load_state_dict(sd); m.eval()
b64 = lambda a: base64.b64encode(np.ascontiguousarray(a, dtype='<f4').tobytes()).decode()
convs = []
for i, st in enumerate(fn.STRIDES):
    conv, bn = m.f[i][0], m.f[i][1]
    g = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach()
    w = (conv.weight.detach() * g[:, None, None, None]).numpy()
    b = (bn.bias - bn.running_mean * g).detach().numpy()
    convs.append({'cin': w.shape[1], 'cout': w.shape[0], 'stride': st, 'w': b64(w), 'b': b64(b)})
fc_w = m.o.weight.detach().numpy()[0]; fc_b = float(m.o.bias.detach().numpy()[0])
lines = ['/**', ' * Our own far-ball model (ml/ball/far_train.py -> far_export.py): GENERATED, do not edit. Trained only on our own',
         ' * recordings plus synthetic balls we render on them (docs/BALL_MODEL_OWNERSHIP.md). Batch-norm folded in; float32 base64.', ' */',
         f'export const FAR_BALL_MODEL = {json.dumps({"ch": list(ch), "convs": convs, "fc": {"w": b64(fc_w), "b": fc_b}, "threshold": thr})};', '']
open('lib/analytics/ball/farBallWeights.ts', 'w').write('\n'.join(lines))
# Parity fixture: 6 random-ish patches (uint8), their probabilities from PyTorch.
# Real patches from the held-out test clip (balls and clutter), so the outputs are spread out, not saturated.
d = np.load(sys.argv[3]) if len(sys.argv) > 3 else None
if d is not None:
    Ty = d['Ty']; idx = list(np.where(Ty == 2)[0][:4]) + list(np.where(Ty == 0)[0][::997][:6])
    P = np.ascontiguousarray(d['TP'][idx][:, :, 2:22, 2:22, :])
else:
    P = np.random.default_rng(1).integers(0, 256, (6, 3, 20, 20, 3)).astype(np.uint8)
x = torch.from_numpy(P.astype(np.float32).transpose(0, 1, 4, 2, 3).reshape(len(P), 9, 20, 20) / 255.0)
with torch.no_grad():
    p = torch.sigmoid(m(x)).numpy()
json.dump({'patches': base64.b64encode(P.tobytes()).decode(), 'p': [float(v) for v in p]}, open('tests/fixtures/farBallParity.json', 'w'))
print('exported', ch, 'threshold', thr, 'parity', [round(float(v), 4) for v in p])
