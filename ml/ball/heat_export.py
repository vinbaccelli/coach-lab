"""Export our heatmap detector (heatmap.py) for the app: batch-norm folded into the convolutions, float32 base64, TensorFlow.js
layout. Writes lib/analytics/ball/heatBallWeights.ts and the parity fixture for tests/heatBall.test.ts.
usage: HEAT=lite [MID=1] python heat_export.py net.pt|net.q8 [threshold]   MID=1: the net was trained to answer for the middle picture"""
import base64, json, os, sys
import numpy as np, torch
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); import heatmap as H
net = H.load_net(sys.argv[1]); thr = float(sys.argv[2]) if len(sys.argv) > 2 else 0.3
b64 = lambda a: base64.b64encode(np.ascontiguousarray(a, dtype='<f4').tobytes()).decode()
conv = lambda m: isinstance(m, torch.nn.Conv2d)
stages = {}
for name in 'abcde':
    L = [m for m in getattr(net, name).modules() if conv(m) or isinstance(m, torch.nn.BatchNorm2d)]; out = []
    pairs = zip(L[::2], L[1::2]) if len(L) > 1 and not conv(L[1]) else ((c, None) for c in L)  # .q8: the batch norm is folded in already
    for c, bn in pairs:
        g = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach() if bn else torch.ones(c.out_channels); w = (c.weight.detach() * g[:, None, None, None]).numpy(); dw = c.groups > 1
        out.append({'dw': dw, 'k': w.shape[2], 's': c.stride[0], 'cin': c.in_channels, 'cout': c.out_channels, 'w': b64(w.transpose(2, 3, 0, 1) if dw else w.transpose(2, 3, 1, 0)), 'b': b64((bn.bias - bn.running_mean * g if bn else c.bias).detach().numpy())})
    stages[name] = out
w = net.o.weight.detach().numpy(); stages['o'] = [{'dw': False, 'k': 1, 's': 1, 'cin': w.shape[1], 'cout': 1, 'w': b64(w.transpose(2, 3, 1, 0)), 'b': b64(net.o.bias.detach().numpy())}]
open(os.path.join(HERE, '../../lib/analytics/ball/heatBallWeights.ts'), 'w').write('\n'.join(['/**', ' * Our own whole-picture ball detector (ml/ball/heatmap.py -> heat_export.py): GENERATED, do not edit. Own architecture, trained from',
    ' * zero only on our own recordings plus balls we render on them (docs/BALL_MODEL_OWNERSHIP.md). Batch-norm folded in; float32 base64.', ' */',
    "import type { HeatModel } from '@/lib/analytics/ball/heatBall';", f'export const HEAT_BALL_MODEL: HeatModel = {json.dumps({"threshold": thr, **({"middle": True} if os.environ.get("MID") == "1" else {}), "stages": stages})};', '']))
# Parity: a synthetic 64x48 court with a moving ball over three pictures (no footage of anyone in the repository).
rng = np.random.default_rng(3); T = np.zeros((3, 48, 64, 3), np.uint8)
for j in range(3):
    a = np.full((48, 64, 3), (40, 110, 160), float); a[20:22] = 235; a += rng.normal(0, 4, a.shape); yy, xx = np.mgrid[0:48, 0:64]; m = np.hypot(xx - (20 + 9 * j), yy - (34 - 5 * j)) < 2.6; a[m] = (205, 230, 60); T[j] = np.clip(a, 0, 255)
x = torch.from_numpy(T.astype(np.float32).transpose(0, 3, 1, 2).reshape(1, 9, 48, 64) / 255.)
with torch.no_grad(): z = net(x)[0].numpy()
json.dump({'w': 64, 'h': 48, 'rgb': base64.b64encode(T.tobytes()).decode(), 'logits': [round(float(v), 4) for v in z.ravel()]}, open(os.path.join(HERE, '../../tests/fixtures/heatBallParity.json'), 'w'))
print('exported', sum(p.numel() for p in net.parameters()), 'parameters, threshold', thr, '| fixture peak', np.unravel_index(z.argmax(), z.shape), float(z.max()))
