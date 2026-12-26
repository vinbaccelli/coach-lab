"""Score every small-ball candidate of a clip (dump_small.ts output) with our far-ball model (far_train.py), for the offline
tracker check. usage: python far_score.py model.pt video w h fps small.json out.json
Output: {"f": [p, ...]} with one probability per candidate, in the small.json order.
"""
import json, subprocess, sys
import numpy as np, torch
sys.argv, args = sys.argv[:1], sys.argv[1:]
model_p, video, w, h, fps, small_p, out_p = args[0], args[1], int(args[2]), int(args[3]), float(args[4]), args[5], args[6]
import importlib.util
spec = importlib.util.spec_from_file_location('ft', __file__.replace('far_score.py', 'far_net.py')); ft = importlib.util.module_from_spec(spec); spec.loader.exec_module(ft)
m = ft.Net(); m.load_state_dict(torch.load(model_p)); m.eval(); torch.set_num_threads(4)
L = max(1, min(6, round(fps * 0.05))); R = 12
small = json.load(open(small_p)); cand = {fr['f']: fr['c'] for fr in small['frames']}
ff = subprocess.Popen(['ffmpeg', '-nostdin', '-v', 'error', '-i', video, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
n = w * h * 3; buf = []; f = 0; out = {}; batch, keys = [], []


def cut(trip, cx, cy):
    o = []
    for fr in trip:
        x0, y0 = int(round(cx)) - R, int(round(cy)) - R
        xs = np.clip(np.arange(x0, x0 + 2 * R), 0, w - 1); ys = np.clip(np.arange(y0, y0 + 2 * R), 0, h - 1)
        o.append(fr[ys][:, xs])
    return np.stack(o)


def flush():
    global batch, keys
    if not batch:
        return
    x = torch.from_numpy(np.ascontiguousarray(np.array(batch, np.float32).transpose(0, 1, 4, 2, 3).reshape(len(batch), 9, 24, 24) / 255.0))[:, :, 2:22, 2:22]
    with torch.no_grad():
        p = torch.sigmoid(m(x)).numpy()
    for (fi, ci), v in zip(keys, p):
        out.setdefault(fi, [0.0] * len(cand[fi]))[ci] = round(float(v), 4)
    batch, keys = [], []


while True:
    b = ff.stdout.read(n)
    if len(b) < n:
        break
    buf.append(np.frombuffer(b, np.uint8).reshape(h, w, 3))
    if len(buf) > 2 * L + 1:
        buf.pop(0)
    if f in cand:
        trip = [buf[0], buf[len(buf) // 2], buf[-1]] if len(buf) == 2 * L + 1 else [buf[0], buf[0], buf[-1]]
        for ci, c in enumerate(cand[f]):
            batch.append(cut(trip, c[0], c[1])); keys.append((f, ci))
        if len(batch) >= 2048:
            flush()
    f += 1
flush(); ff.wait()
json.dump(out, open(out_p, 'w')); print(out_p, 'frames', len(out), 'scored', sum(len(v) for v in out.values()))
