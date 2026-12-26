"""Cut small 3-frame picture patches around every labelled candidate (own recordings only).

Same frames the app sees: 640-wide detection picture, causal frames t, t-3, t-6 (60 fps).
Output: patches.npz with
  P   (N, 3, 48, 48, 3) uint8   frames [t-6, t-3, t], 48x48 around the candidate, edge-padded
  y   (N,) 0 not ball, 1 ball in flight, 2 ball lying/held
  clip(N,) clip name, id (N,) sample id
Tooling only (numpy). Nothing third-party is used.
"""
import json, subprocess, sys
import numpy as np

HERE = '/home/user/w14/ml/ball/data/'
OUT = sys.argv[1] if len(sys.argv) > 1 else 'patches.npz'
S = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/'
SRC = {'fh': S + 'real/fh.webm', 'night': S + 'real/night.webm', 'img3904': '/home/user/raw-footage/IMG_3904.mp4',
       'raw6664': '/home/user/raw-footage/IMG_6664.mp4', 'raw6705': '/home/user/raw-footage/IMG_6705.mp4',
       'raw6768': '/home/user/raw-footage/IMG_6768.mp4'}
LAG, DET, R = 3, 640, 24

samples = json.load(open(HERE + 'samples_all.json'))
L = json.load(open(HERE + 'labels_all.json'))
P, Y, C, I = [], [], [], []
for clip in SRC:
    mine = [s for s in samples if s['clip'] == clip and str(s['id']) in L]
    if not mine:
        continue
    s0 = mine[0]
    sc = min(1, DET / s0['w']); cw = round(s0['w'] * sc); ch = round(s0['h'] * sc)
    by = {}
    for s in mine:
        by.setdefault(round(s['t'] * 60), []).append(s)
    ff = subprocess.Popen(['ffmpeg', '-nostdin', '-v', 'error', '-i', SRC[clip], '-vf', f'scale={cw}:{ch}', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
    n = cw * ch * 3; buf = []; f = 0
    while True:
        b = ff.stdout.read(n)
        if len(b) < n:
            break
        fr = np.frombuffer(b, np.uint8).reshape(ch, cw, 3)
        buf.append(fr)
        if len(buf) > 2 * LAG + 1:
            buf.pop(0)
        for s in by.get(f, []):
            cx, cy = int(round(s['x'] * sc)), int(round(s['y'] * sc))
            frames = [buf[max(0, len(buf) - 1 - 2 * LAG)], buf[max(0, len(buf) - 1 - LAG)], buf[-1]]
            pad = [np.pad(x, ((R, R), (R, R), (0, 0)), mode='edge')[cy:cy + 2 * R, cx:cx + 2 * R] for x in frames]
            P.append(np.stack(pad)); Y.append(L[str(s['id'])]); C.append(clip); I.append(s['id'])
        f += 1
    ff.wait()
    print(clip, f, 'frames', len(by), 'sample frames', flush=True)
np.savez_compressed(OUT, P=np.array(P), y=np.array(Y), clip=np.array(C), id=np.array(I))
print('patches', len(P), 'positives', int(np.sum(np.array(Y) == 1)))
