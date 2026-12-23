"""Practice pictures without hand labels: where several of our own detectors, none trained on that clip, put the ball within 6 px of each
other (cons_<clip>.json), a 320 px piece of the three pictures around it, and 160 px pieces at what they wrongly liked at that moment.
python agreed.py <scratch folder> <clip> <video> [skip balls above this y]      writes hm_<clip>p.npy and hm_<clip>p_meta.npz for heatmap.py (CLIPS=...,<clip>p)"""
import json, subprocess, sys
import numpy as np
G, c, video = sys.argv[1] + '/', sys.argv[2], sys.argv[3]; top = float(sys.argv[4]) if len(sys.argv) > 4 else -1; Z, CAP = 320, 500
D = json.load(open(G + f'cons_{c}.json')); w, h = D['w'], D['h']; rng = np.random.default_rng(1)
pos = {q['f']: q for q in D['pos'] if q['y'] > top}; neg = {}
for i in rng.permutation(len(D['neg']))[:CAP]: neg.setdefault(D['neg'][i]['f'], []).append(D['neg'][i])
F = np.lib.format.open_memmap(G + f'hm_{c}p.npy', mode='w+', dtype=np.uint8, shape=(len(pos), 3, Z, Z, 3)); P, N, buf, f = [], [], [], 0
p = subprocess.Popen(['ffmpeg', '-nostdin', '-v', 'error', '-i', video, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
while len(b := p.stdout.read(w * h * 3)) == w * h * 3:
    buf = (buf + [np.frombuffer(b, np.uint8).reshape(h, w, 3)])[-7:]
    if len(buf) == 7:
        tr = (buf[0], buf[3], buf[6])
        if f in pos:
            q = pos[f]; x0 = int(np.clip(q['x'] - rng.uniform(60, Z - 60), 0, w - Z)); y0 = int(np.clip(q['y'] - rng.uniform(60, Z - 60), 0, h - Z))
            for j in range(3): F[len(P), j] = tr[j][y0:y0 + Z, x0:x0 + Z]
            P.append((f, q['x'] - x0, q['y'] - y0))
        for q in neg.get(f, []):
            x0, y0 = int(np.clip(q['x'] - 80, 0, w - 160)), int(np.clip(q['y'] - 80, 0, h - 160)); N.append(np.stack([z[y0:y0 + 160, x0:x0 + 160] for z in tr]))
    f += 1
F.flush(); np.savez(G + f'hm_{c}p_meta.npz', P=np.array(P), N=np.array(N, np.uint8)); print(c, 'agreed balls', len(P), 'of', len(pos), 'not a ball', len(N))
