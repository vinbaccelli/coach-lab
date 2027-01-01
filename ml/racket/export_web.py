"""Export the racket model for the app: both networks in one file, batch norm folded in, whole-number weights kept (TensorFlow.js order).
usage: python export_web.py            -> public/models/racket/racket-v1.bin (numpy only)
       python export_web.py fixture    -> also tests/fixtures/racketParity.json (needs torch and cv2; a made-up picture, no person)
File: uint32 length of the JSON head, the head, then per layer: int8 weights, (padding to 4), float32 scale per channel, float32 bias per channel."""
import json, os, sys, struct, base64, io, gzip
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '../..'); sys.path.insert(0, HERE)

def ratio(lab):   # join.fit_ratio on the clips the handed-in weights were trained on (all but 3904)
    r = []
    for d in lab:
        if d['clip'] != '3904' and 'p' in d and d['f'][1] != 'h' and d['f'][3] != 'h':
            p = np.array(d['p']); e = p[3] - p[0]; l = e @ e
            if l > (.25 * d['h']) ** 2: r.append([(p[j] - p[0]) @ e / l for j in range(4)])
    return np.round(np.median(r, 0), 3).tolist()

def layers(z):
    """conv layers in running order: (name, batch norm after it or None)"""
    ds = lambda n: [(n + '.a', n + '.b'), (n + '.c', None), (n + '.d', n + '.e')]
    o = [('s.0', 's.1')]
    for d in ('d1', 'd2', 'd3', 'd4'): o += [(d + '.0.0', None), (d + '.0.1', d + '.0.2')] + ds(d + '.1') + ds(d + '.2')
    return o + [('u3', None)] + ds('r3') + [('u2', None)] + ds('r2') + [('u1', None)] + ds('r1.0') + ds('r1.1') + [('h', None), ('n', None)]

def pack(z, body):
    out = []
    for name, bn in layers(z):
        q = z['q|' + name + '.weight']; s = z['s|' + name + '.weight'].astype(np.float64); f = lambda k: z['f|' + k].astype(np.float64)
        b = f(name + '.bias') if 'f|' + name + '.bias' in z else np.zeros(len(q))
        if bn: g = f(bn + '.weight') / np.sqrt(f(bn + '.running_var') + 1e-5); s = s * g; b = b * g + f(bn + '.bias') - f(bn + '.running_mean') * g
        if q.ndim == 2: q = q[:, :, None, None]
        dw = q.shape[1] == 1 and q.shape[2] > 1
        a = q.transpose(2, 3, 0, 1) if dw else q.transpose(2, 3, 1, 0)   # k,k,channel,1 | k,k,in,out
        w = np.ascontiguousarray(a, np.int8).tobytes(); body.write(w + b'\0' * (-len(w) % 4) + s.astype('<f4').tobytes() + b.astype('<f4').tobytes())
        out.append([name, int(q.shape[2]), int(q.shape[1]), int(q.shape[0]), int(dw)])
    return out

if __name__ == '__main__':
    body = io.BytesIO(); nets = {n: pack(dict(np.load(f'{HERE}/weights/{n}.npz')), body) for n in ('wide', 'zoom')}
    rat = ratio(json.load(open(HERE + '/labels/labels.json'))); head = json.dumps({'ratio': rat, 'nets': nets}, separators=(',', ':')).encode(); head += b' ' * (-len(head) % 4)
    p = ROOT + '/public/models/racket/racket-v1.bin'; os.makedirs(os.path.dirname(p), exist_ok=True); open(p, 'wb').write(struct.pack('<I', len(head)) + head + body.getvalue())
    print('ratio', rat, 'bytes', os.path.getsize(p))
    if sys.argv[1:] != ['fixture']: sys.exit()
    import torch, cv2, join as J, ev, data as D, pack as K
    from rnet import *
    J.RAT = tuple(rat); ev.MAPS = np.float32
    def net(n): m = Net(); m.load_state_dict(K.unpack(dict(np.load(f'{HERE}/weights/{n}.npz')))); return m.eval()
    A, B = net('wide'), net('zoom')
    # a made-up film: plain court with two lines, a grey stick man that stands still and our own drawn racket turning around his hand
    S, H, N = 160, 80., 9; rng = np.random.default_rng(5); yy, xx = np.mgrid[0:S, 0:S]; bg = np.stack([60 + yy // 8, 120 + xx // 10, 90 - yy // 9], 2).astype(np.float32); bg[128:131] = 230; bg[:, 20:22] = 225
    class Clip: pass
    C = Clip(); C.N = N; C.h = np.full(N, H); C.C = np.stack([[78 + .7 * n, 82 - .3 * n] for n in range(N)]); X = []
    for n in range(N):
        g = np.clip(bg, 0, 255).astype(np.uint8).copy(); c = C.C[n]; P = lambda *v: tuple(int(round(x)) for x in c + np.array(v) * H); hand = c + np.array([.22, -.06]) * H
        for a, b, w in ((P(0, -.3), P(0, .1), 14), (P(0, .1), P(-.1, .48), 7), (P(0, .1), P(.1, .48), 7), (P(0, -.25), tuple(int(round(v)) for v in hand), 5)): cv2.line(g, a, b, (190, 185, 180), w, 16)
        cv2.circle(g, P(0, -.42), 7, (150, 170, 200), -1, 16); th = -1.2 + .16 * n; e = np.array([np.cos(th), np.sin(th)])
        q = lambda r: tuple(int(round(v)) for v in hand + e * r * H); cv2.line(g, q(-.04), q(.13), (30, 30, 30), 3, 16); cv2.ellipse(g, q(.245), (int(.115 * H), int(.07 * H)), float(np.degrees(th)), 0, 360, (20, 20, 200), 2, 16); X.append(g)
    C.warp = lambda n, M, big: cv2.warpAffine(X[min(max(n, 0), N - 1)].astype(np.float32), M[:2], (big, big), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    # exact bilinear sampling (cv2.warpAffine rounds places to 1/32 pixel): so the numbers can be compared closely
    def warp(n, M, big):
        g = X[min(max(n, 0), N - 1)].astype(np.float64); I = np.linalg.inv(M); u = np.arange(big); xs = I[0, 0] * u + I[0, 2]; ys = I[1, 1] * u + I[1, 2]
        def ax(v): i = np.clip(np.floor(v).astype(int), 0, S - 2); return i, np.clip(v - i, 0, 1), (v >= 0) & (v <= S - 1)
        i, a, oi = ax(xs); j, b, oj = ax(ys); a = a[None, :, None]; b = b[:, None, None]
        r = (1 - b) * ((1 - a) * g[j][:, i] + a * g[j][:, i + 1]) + b * ((1 - a) * g[j + 1][:, i] + a * g[j + 1][:, i + 1]); return (r * (oi[None, :, None] & oj[:, None, None])).astype(np.float32)
    C.warp = warp; C.off = lambda o: o
    fr = list(range(N)); inf = lambda m, f, **k: ev.infer(m, C, f, maps=True, **k)
    raw = {}
    with torch.no_grad():
        M = D.window(C, 4); x = torch.from_numpy(D.stack(C, 4, M).transpose(2, 0, 1)[None].astype(np.float32) / 64. - 2)
        for n, m in (('wide', A), ('zoom', B)): z = m(x)[0][0].numpy(); raw[n] = {'max': z.max(1).tolist(), 'argmax': z.argmax(1).tolist(), 'none': z[:, -1].tolist(), 'every97': z.ravel()[::97].tolist()}
    P, Q = inf(A, fr); cc = [J.centres(q.astype(np.float32), D.window(C, n), H, mid=C.C[n]) or [C.C[n]] for n, q in zip(fr, Q)]; cs = []; first = []
    for n, q in zip(fr, Q):
        ws = []
        for c in cc[n]: _, m = inf(B, [n], view=ZOOM, ctr={n: c}); ws.append((m[0].astype(np.float32), D.mat(*c, ZOOM * H, 2 * Z)))
        s = J.low(J.merge(ws, H, 40, (q.astype(np.float32), D.window(C, n)), .15), C.C[n], H); cs.append(s); first.append([s[0][0], *np.ravel(s[0][1]).tolist(), *s[0][2].tolist()] if s else None)
    out = J.join(None, None, [H] * N, fr, cs=cs, none=-9 * 1.15)
    # the joining alone, on a made-up path with a jump to a shoe, an empty picture and a longer hole
    js = []; hf = []
    for i in range(40):
        t = -1.5 + .09 * i; hd = np.array([100 + 1.5 * i, 90 + 8 * np.sin(i / 6)]); e = np.array([np.cos(t), np.sin(t)]) * 30; pts = np.stack([hd + e * r for r in rat]) + rng.normal(0, .5, (4, 2)); one = []
        if i % 9 != 4 and not 20 <= i < 29: one.append((float(-1 - rng.random()), pts, rng.uniform(.5, .95, 4)))
        if i % 5 == 0: one.append((float(-.6 - rng.random()), pts + np.array([-25, 60]), rng.uniform(.3, .8, 4)))
        js.append(one); hf.append(i)
    jo = J.join(None, None, [H] * 40, hf, cs=js, none=-9 * 1.15); r = lambda a: [[[None if not np.isfinite(v) else round(float(v), 5) for v in p] for p in f] for f in a]
    json.dump({'made': 'export_web.py fixture', 'size': S, 'h': H, 'n': N, 'centres': C.C.tolist(), 'bgrGz': base64.b64encode(gzip.compress(np.stack(X).tobytes(), 9, mtime=0)).decode(), 'raw': raw, 'places': [[list(map(float, c)) for c in k] for k in cc], 'first': first, 'joined': r(out),
               'path': {'cs': [[[u, q.tolist(), v.tolist()] for u, q, v in c] for c in js], 'out': r(jo)}}, open(ROOT + '/tests/fixtures/racketParity.json', 'w'))
    print('fixture tip', out[:, 3].round(2).tolist(), os.path.getsize(ROOT + '/tests/fixtures/racketParity.json'))
