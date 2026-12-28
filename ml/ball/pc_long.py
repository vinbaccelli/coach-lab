"""Two days of ball training for a home computer: start it, stop it any time, start it again and it goes on where it was.
python pc_long.py <work folder>      (<work folder>/clips holds the four IMG clips, CLAY_back.mp4, CLAY_side.mp4 and, if it is there, IMG_6490.mp4)
Since 24 Dec 2026: labels by picture number (labels_by_picture.json; time x 60 had put many one picture off, KNOWN_ISSUES 125), longer runs, first one
model on all clips, then the same with one clip left out.
Since 25 Dec 2026: the 24-hour run showed that more steps of the old recipe do not help. Now the answer belongs to the MIDDLE picture (one before, one after), a
quarter of the pieces is filmed "from closer", half are shrunk videos; first the model on all clips, then the check on clips it never saw. Folder long3.
Each run trains the detector (heatmap.py) from zero with one clip left out, on recoloured courts and shrunk video, then looks at the clip it
never saw and scores it. Recipes come one after the other over all five clips, so stopping early still leaves whole comparisons.
Everything goes in <work folder>/long3; the scores are in long3/results.txt. Nothing is sent anywhere.
"""
import json, math, os, subprocess, sys, time
import numpy as np, torch, torch.nn as nn
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
ROOT = os.path.abspath(sys.argv[1]); WORK = os.path.join(ROOT, 'long3'); os.makedirs(WORK, exist_ok=True)
# Videos of other courts, for exams only: never trained on (not our footage). name: (filter to a 1280 x 720 court picture, pictures between the three that go in)
EXAMS = {'exam_green': ('scale=1280:720:flags=lanczos', 2), 'exam_clay': ('crop=1024:576:128:0,scale=1280:720:flags=lanczos', 1)}
STEPS, SAVE_EVERY, Z = int(os.environ.get('STEPS', 20000)), 100, 320
CLIPS = {'6664': ('IMG_6664', 1280, 720, 60), '6705': ('IMG_6705', 1280, 720, 60), '6768': ('IMG_6768', 1280, 720, 60), '3904': ('IMG_3904', 884, 1280, 60000 / 1001),
         'cb': ('CLAY_back', 720, 1280, 60), 'cs': ('CLAY_side', 720, 1280, 60)}
if os.path.exists(os.path.join(ROOT, 'clips', 'IMG_6490.mp4')): CLIPS['6490'] = ('IMG_6490', 720, 1280, 30)
# Videos of 26 December 2026 the owner has permission to train on (docs/TRAINING_DATA.md); used when they are in clips/. 30 pictures a second.
for c, name in (('uso', 'usopen2013'), ('rg', 'rg2019')):
    if os.path.exists(os.path.join(ROOT, 'clips', name + '.mp4')): CLIPS[c] = (name, 1280, 720, 30)
CLAY = {'cs', 'rg'}  # left out together with cb, so that the clay test is a court never seen
LAG = {'6490': 1, 'uso': 1, 'rg': 1}  # pictures between the three that go in: 3 at 60 a second, 1 at 30
os.environ['CLIPS'] = ','.join(CLIPS); import heatmap as H; H.G = WORK + os.sep
# name, network, share of recoloured pictures, share of shrunk pictures, seed
RECIPES = [('mid', 'lite', .5, .5, 0), ('mid2', 'lite', .5, .5, 1)]
TESTS = ['none', '6705', '6768', 'cb']  # none = trained on every clip: the one for the app; the others say how good it is on a clip it never saw
TRUTH = os.path.join(HERE, 'data', 'truth'); J = lambda n: json.load(open(os.path.join(TRUTH, n)))
try: import imageio_ffmpeg; FF = imageio_ffmpeg.get_ffmpeg_exe()
except ImportError: FF = 'ffmpeg'
# every picture of the file exactly once; the option's name differs between ffmpeg versions
ONCE = ['-fps_mode', 'passthrough'] if 'fps_mode' in subprocess.run([FF, '-hide_banner', '-h', 'full'], capture_output=True, text=True, errors='ignore').stdout else ['-vsync', '0']


def say(*a):
    line = time.strftime('%d %b %H:%M  ') + ' '.join(str(x) for x in a); print(line, flush=True)
    with open(os.path.join(WORK, 'log.txt'), 'a') as f: f.write(line + '\n')


def pictures(c):
    name, w, h = CLIPS[c][:3]
    p = subprocess.Popen([FF, '-nostdin', '-v', 'error', '-i', os.path.join(ROOT, 'clips', name + '.mp4'), *ONCE, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
    while len(b := p.stdout.read(w * h * 3)) == w * h * 3: yield np.frombuffer(b, np.uint8).reshape(h, w, 3)


def labels(c):
    """{picture number: (x, y)} for the ball, {picture number: [(x, y)]} for known wrong spots."""
    q = J('labels_by_picture.json')[CLIPS[c][0]]; pos, neg = {f: (x, y) for f, x, y in q['ball']}, {}
    for f, x, y in q['not']: neg.setdefault(f, []).append((x, y))
    return {f: p for f, p in pos.items() if f >= LAG.get(c, 3)}, neg


def cut(c):
    """Of every labelled picture (and the ones 3 pictures before and after it) two 320 px pieces: around the ball, and anywhere; 160 px pieces at wrong spots."""
    done = H.G + f'hm_{c}_meta.npz'
    if os.path.exists(done): return
    name, w, h, fps = CLIPS[c]; pos, neg = labels(c); L, buf, P, N = LAG.get(c, 3), [], [], []; r = np.random.default_rng(2)
    if len(pos) > 450: pos = dict(sorted(pos.items())[::2])  # neighbours look alike: every second one is enough
    F = np.lib.format.open_memmap(H.G + f'hm_{c}.npy', mode='w+', dtype=np.uint8, shape=(2 * len(pos), 3, Z, Z, 3))
    for f, a in enumerate(pictures(c)):
        buf = (buf + [a])[-2 * L - 1:]
        if len(buf) < 2 * L + 1: continue
        tr = buf[::L]; f -= L  # the middle picture is the labelled one
        if f in pos:
            x, y = pos[f]
            for x0, y0 in ((x - r.uniform(50, Z - 50), y - r.uniform(50, Z - 50)), (r.uniform(0, w - Z), r.uniform(0, h - Z))):
                x0, y0 = int(np.clip(x0, 0, w - Z)), int(np.clip(y0, 0, h - Z))
                for j in range(3): F[len(P), j] = tr[j][y0:y0 + Z, x0:x0 + Z]
                P.append((f, x - x0, y - y0))
        for x, y in neg.get(f, []):
            x0, y0 = int(np.clip(x - 80, 0, w - 160)), int(np.clip(y - 80, 0, h - 160)); N.append(np.stack([z[y0:y0 + 160, x0:x0 + 160] for z in tr]))
    F.flush()
    if len(P) < 2 * len(pos) - 6: sys.exit(f'{name}: only {len(P)} of {2 * len(pos)} pieces cut, the video could not be read to its end. Nothing is trained on half a clip.')
    np.savez(done, P=np.array(P), N=np.array(N, dtype=np.uint8) if N else np.zeros((0, 3, 160, 160, 3), np.uint8)); say(name, 'pieces', len(P), 'of', 2 * len(pos), 'wrong spots', len(N))


def train(tag, held, seed):
    out, ck = os.path.join(WORK, f'{tag}_{held}.pt'), os.path.join(WORK, f'{tag}_{held}.part')
    if os.path.exists(out): return
    data = {c: H.load(c) for c in CLIPS if c != held and not (held == 'cb' and c in CLAY)}  # the clay test leaves out EVERY clay clip: a court never seen
    H.CLIPS = [c for c in data for _ in range(1 if c in ('cs', '6490') else 2)]; neg = np.concatenate([d[2] for d in data.values()]); pal = []
    for Fm, P, _ in data.values():
        for k in range(0, len(P), 2):
            x, y = int(P[k][1]), int(P[k][2]); q = np.asarray(Fm[k, 1, max(0, y - 2):y + 3, max(0, x - 2):x + 3]).reshape(-1, 3) / 255.
            if len(q): pal.append(q[np.argmax((q[:, 0] + q[:, 1]) / 2 - q[:, 2])])
    torch.manual_seed(seed); net = H.make(); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3); n, run = 0, 0.; slow = {k: v.clone() for k, v in net.state_dict().items()}
    if os.path.exists(ck): s = torch.load(ck); net.load_state_dict(s['net']); opt.load_state_dict(s['opt']); n, run, slow = s['n'], s['run'], s['slow']
    say(tag, held, 'left out: training from step', n, 'of', STEPS); it = H.batches(data, neg, np.array(pal), np.random.default_rng(1000 * seed + n)); t0, n0 = time.time(), n
    while n < STEPS:
        for g in opt.param_groups: g['lr'] = 2e-3 * min(1, n / 100 + .05) * (.5 + .5 * math.cos(math.pi * n / STEPS)) + 1e-5
        x, y = next(it); net.train(); loss = H.focal(net(x), y); opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); n += 1; run = .98 * run + .02 * loss.item()
        m = min(.999, n / (n + 10))
        for k, v in net.state_dict().items(): slow[k] = slow[k] * m + v * (1 - m) if v.is_floating_point() else v.clone()
        if n % SAVE_EVERY == 0:
            torch.save({'net': net.state_dict(), 'opt': opt.state_dict(), 'slow': slow, 'n': n, 'run': run}, ck + '.new'); os.replace(ck + '.new', ck)
            left = (STEPS - n) * (time.time() - t0) / (n - n0) / 60; say(f'{tag} {held}: step {n}/{STEPS}, loss {run:.3f}, about {left:.0f} min left for this one')
    torch.save(slow, out); os.remove(ck) if os.path.exists(ck) else None


def look(tag, held):
    """Every picture of the clip it never saw; share of known balls that are the strongest place, share found at all, and strong places at known wrong spots."""
    out = os.path.join(WORK, f'heat_{tag}_{held}.json')
    if os.path.exists(out): return
    net = H.make(); net.load_state_dict(torch.load(os.path.join(WORK, f'{tag}_{held}.pt'))); net.eval(); buf, R, t0 = [], [], time.time()
    for f, a in enumerate(pictures(held)):
        buf = (buf + [a])[-7:]; R.append([[round(x), round(y), round(p, 3)] for x, y, p in H.peaks(net, np.stack([buf[0], buf[3], buf[6]]), 5) if p >= .08] if len(buf) == 7 else [])
        if f % 300 == 299: say(f'{tag} {held}: looked at {f + 1} pictures, {(time.time() - t0) / (f + 1):.2f} s each')
    R = R[3:] + [[]] * 3  # the answer belongs to the middle picture
    json.dump(R, open(out + '.new', 'w')); os.replace(out + '.new', out); pos, neg = labels(held); near = lambda q, x, y: math.hypot(q[0] - x, q[1] - y) <= 12
    P = [(R[f], p) for f, p in pos.items() if f < len(R)]; W = [(R[f], p) for f, L in neg.items() if f < len(R) for p in L]
    line = f'{tag} {held}: strongest place is the ball {sum(bool(r) and r[0][2] >= .3 and near(r[0], *p) for r, p in P)}/{len(P)}, found at 0.3 {sum(any(q[2] >= .3 and near(q, *p) for q in r) for r, p in P)}/{len(P)}, fooled at {sum(any(q[2] >= .3 and near(q, *p) for q in r) for r, p in W)}/{len(W)} wrong spots, places shown per picture {sum(q[2] >= .3 for r in R for q in r) / len(R):.2f}'
    if held not in ('cb',):
        r = subprocess.run(['node', os.path.join(HERE, 'heat_score.mjs'), held, out], capture_output=True, text=True); line += ' | ' + (next((s for s in r.stdout.splitlines() if 'at 0.3' in s), '') or r.stderr[-200:])
    say(line)
    with open(os.path.join(WORK, 'results.txt'), 'a') as g: g.write(line + '\n')


def exam(tag, held):
    """The places the model sees in the videos of <work folder>/exam: saved, and judged later by eye and against known landings."""
    for name, (vf, L) in EXAMS.items():
        v, out = os.path.join(ROOT, 'exam', name + '.mp4'), os.path.join(WORK, f'exam_{tag}_{held}_{name}.json')
        if os.path.exists(out) or not os.path.exists(v): continue
        net = H.make(); net.load_state_dict(torch.load(os.path.join(WORK, f'{tag}_{held}.pt'))); net.eval(); buf, R = [], []
        p = subprocess.Popen([FF, '-nostdin', '-v', 'error', '-i', v, '-vf', vf, *ONCE, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
        while len(b := p.stdout.read(1280 * 720 * 3)) == 1280 * 720 * 3:
            buf = (buf + [np.frombuffer(b, np.uint8).reshape(720, 1280, 3)])[-2 * L - 1:]
            R.append([[round(x), round(y), round(q, 3)] for x, y, q in H.peaks(net, np.stack(buf[::L]), 5) if q >= .08] if len(buf) == 2 * L + 1 else [])
            if len(R) % 500 == 0: say(f'exam {name}, {tag}: {len(R)} pictures')
        if not R: say(f'exam {name}: the video could not be read'); continue
        R = R[L:] + [[]] * L; json.dump(R, open(out + '.new', 'w')); os.replace(out + '.new', out); say(f'exam {name}, {tag}: done, {len(R)} pictures')


def main():
    if os.name == 'nt':  # keep the computer awake while this window runs (ends with it)
        import ctypes; ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    for c in CLIPS: cut(c)
    for tag, heat, court, small, seed in RECIPES:
        os.environ.update(HEAT=heat, COURT=str(court), SMALL=str(small), NEG='.2', MID='1', CLOSER='.25')
        for held in TESTS:
            train(tag, held, seed)
            if held != 'none': look(tag, held)
            if held in ('none', 'cb'): exam(tag, held)  # neither has seen the two exam courts
        say('=== recipe', tag, 'done on all clips ===')
    say('ALL DONE')


if __name__ == '__main__':
    try: main()
    except BaseException as e: say('STOPPED:', type(e).__name__, e); raise
