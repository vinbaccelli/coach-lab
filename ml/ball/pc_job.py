"""One long training job for a home computer: start it, stop it any time, start it again and it goes on where it was.
python pc_job.py <work folder>      (<work folder>/clips holds IMG_3904.mp4, IMG_6664.mp4, IMG_6705.mp4, IMG_6768.mp4)
Leave-one-clip-out: for each clip, train the detector (heatmap.py) on the other three, run it over the unseen clip, and score it
through the app's own tracker (heat_score.mjs). Everything it makes goes in <work folder>/work; the scores are in work/results.txt.
"""
import json, math, os, subprocess, sys, time
import numpy as np, torch, torch.nn as nn
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); import heatmap as H
ROOT = os.path.abspath(sys.argv[1]); WORK = os.path.join(ROOT, 'work'); os.makedirs(WORK, exist_ok=True); H.G = WORK + os.sep
STEPS, SAVE_EVERY = int(os.environ.get('STEPS', 5000)), 100
CLIPS = {'6664': (1280, 720, 60), '6705': (1280, 720, 60), '6768': (1280, 720, 60), '3904': (884, 1280, 60000 / 1001)}
TRUTH = os.path.join(HERE, 'data', 'truth')
try: import imageio_ffmpeg; FF = imageio_ffmpeg.get_ffmpeg_exe()
except ImportError: FF = 'ffmpeg'


def say(*a):
    line = time.strftime('%d %b %H:%M  ') + ' '.join(str(x) for x in a); print(line, flush=True)
    with open(os.path.join(WORK, 'log.txt'), 'a') as f: f.write(line + '\n')


def pictures(c):
    w, h, _ = CLIPS[c]
    p = subprocess.Popen([FF, '-nostdin', '-v', 'error', '-i', os.path.join(ROOT, 'clips', f'IMG_{c}.mp4'), '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
    while len(b := p.stdout.read(w * h * 3)) == w * h * 3: yield np.frombuffer(b, np.uint8).reshape(h, w, 3)


def cut(c):
    """The labelled pictures (with the two before them, 3 pictures apart) and 160 px pieces around known wrong spots."""
    done = H.G + f'hm_{c}_meta.npz'
    if os.path.exists(done): return
    w, h, fps = CLIPS[c]; J = lambda n: json.load(open(os.path.join(TRUTH, n))); pos, neg = {}, {}
    if c == '3904':
        for q in J('IMG_3904_colour.json')[::2]: pos[q['f']] = (q['x'], q['y'])
        for q in J('IMG_3904_eye.json'): pos[round(q['t'] * fps)] = (q['x'], q['y'])
    else:
        for q in J(f'IMG_{c}.json'): pos[math.ceil(q['t'] * fps - .01)] = (q['x'], q['y'])
    for q in J(f'IMG_{c}_not_ball.json'): neg.setdefault(math.ceil(q['t'] * fps - .01), []).append((q['x'], q['y']))
    pos = {f: p for f, p in pos.items() if f >= 6}; buf, P, N = [], [], []
    F = np.lib.format.open_memmap(H.G + f'hm_{c}.npy', mode='w+', dtype=np.uint8, shape=(len(pos), 3, h, w, 3))
    for f, a in enumerate(pictures(c)):
        buf = (buf + [a])[-7:]
        if len(buf) < 7: continue
        tr = (buf[0], buf[3], buf[6])
        if f in pos:
            for j in range(3): F[len(P), j] = tr[j]
            P.append((f, *pos[f]))
        for x, y in neg.get(f, []):
            x0, y0 = int(min(max(x - 80, 0), w - 160)), int(min(max(y - 80, 0), h - 160)); N.append(np.stack([z[y0:y0 + 160, x0:x0 + 160] for z in tr]))
    F.flush(); np.savez(done, P=np.array(P), N=np.array(N, dtype=np.uint8) if N else np.zeros((0, 3, 160, 160, 3), np.uint8)); say(c, 'labelled pictures', len(P), 'wrong spots', len(N))


def train(held):
    out, ck = os.path.join(WORK, f'net_{held}.pt'), os.path.join(WORK, f'part_{held}.pt')
    if os.path.exists(out): return
    data = {c: H.load(c) for c in CLIPS if c != held}; neg = np.concatenate([d[2] for d in data.values()]); pal = []
    for Fm, P, _ in data.values():
        for k in range(len(P)):
            x, y = int(P[k][1]), int(P[k][2]); q = np.asarray(Fm[k, 2, max(0, y - 2):y + 3, max(0, x - 2):x + 3]).reshape(-1, 3) / 255.
            if len(q): pal.append(q[np.argmax((q[:, 0] + q[:, 1]) / 2 - q[:, 2])])
    torch.manual_seed(0); net = H.make(); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3); n, run = 0, 0.
    if os.path.exists(ck): s = torch.load(ck); net.load_state_dict(s['net']); opt.load_state_dict(s['opt']); n, run = s['n'], s['run']
    say('clip', held, 'left out: training from step', n, 'of', STEPS); it = H.batches(data, neg, np.array(pal), np.random.default_rng(n)); t0, n0 = time.time(), n
    while n < STEPS:
        for g in opt.param_groups: g['lr'] = 2e-3 * min(1, n / 100 + .05) * (.5 + .5 * math.cos(math.pi * n / STEPS)) + 1e-5
        x, y = next(it); net.train(); loss = H.focal(net(x), y); opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); n += 1; run = .98 * run + .02 * loss.item()
        if n % SAVE_EVERY == 0:
            torch.save({'net': net.state_dict(), 'opt': opt.state_dict(), 'n': n, 'run': run}, ck + '.new'); os.replace(ck + '.new', ck)
            left = (STEPS - n) * (time.time() - t0) / (n - n0) / 60; say(f'clip {held}: step {n}/{STEPS}, loss {run:.3f}, about {left:.0f} min left for this one')
    torch.save(net.state_dict(), out); os.remove(ck) if os.path.exists(ck) else None


def look(held):
    out = os.path.join(WORK, f'heat_{held}.json')
    if os.path.exists(out): return
    net = H.make(); net.load_state_dict(torch.load(os.path.join(WORK, f'net_{held}.pt'))); net.eval(); buf, R, t0 = [], [], time.time()
    for f, a in enumerate(pictures(held)):
        buf = (buf + [a])[-7:]; R.append([[round(x), round(y), round(p, 3)] for x, y, p in H.peaks(net, np.stack([buf[0], buf[3], buf[6]]), 5) if p >= .08] if len(buf) == 7 else [])
        if f % 300 == 299: say(f'clip {held}: looked at {f + 1} pictures, {(time.time() - t0) / (f + 1):.2f} s each')
    json.dump(R, open(out + '.new', 'w')); os.replace(out + '.new', out)
    r = subprocess.run(['node', os.path.join(HERE, 'heat_score.mjs'), held, out], capture_output=True, text=True); line = r.stdout.strip() or r.stderr[-800:]; say(line)
    with open(os.path.join(WORK, 'results.txt'), 'a') as g: g.write(line + '\n')


if __name__ == '__main__':
    if os.name == 'nt':  # keep the computer awake while this window runs (ends with it)
        import ctypes; ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    for c in CLIPS: cut(c)
    for c in os.environ.get('HELD', '6664,6768,6705,3904').split(','): train(c); look(c)
    say('ALL DONE')
