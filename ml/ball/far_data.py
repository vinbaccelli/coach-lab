"""Far-ball training data from our own recordings only (2026-12-21).

For every clip: 3-frame patches (t-2L, t-L, t; L = the app's detection lag) at FULL resolution, 24x24 px, around
  - the small-ball finder's candidates (lib/analytics/ball/smallBall.ts, dumped by dump_small.ts), kept as negatives unless they
    are near the tracked ball (tracker pieces) or a labelled ball: mostly the clutter the far-ball model must reject;
  - our hand-labelled candidates (labels 0/1/2, rounds 1-3);
  - random background places (for pasting synthetic balls on, and as easy negatives).
The test clip (IMG_6664 15-25 s, c.webm) is cut the same way around its candidates in the 16 hand-marked far-ball frames.
Tooling only (numpy); nothing third-party. usage: python far_data.py <out.npz>
"""
import json, subprocess, sys
import numpy as np

S = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/'
RAW = '/home/user/raw-footage/'
DATA = '/home/user/w14/ml/ball/data/'
R = 12
rng = np.random.default_rng(0)

# clip -> (video, w, h, fps, small-candidates json or None, tracker run json or None)
CLIPS = {
    'img3904': (RAW + 'IMG_3904.mp4', 884, 1280, 60, S + 'small/img3904.json', S + 'audit/D_img3904.json'),
    'raw6705': (RAW + 'IMG_6705.mp4', 1280, 720, 60, S + 'small/raw6705.json', S + 'audit/D_raw6705.json'),
    'raw6768': (RAW + 'IMG_6768.mp4', 1280, 720, 60, S + 'small/raw6768.json', S + 'audit/D_raw6768.json'),
    'raw6664': (RAW + 'IMG_6664.mp4', 1280, 720, 60, S + 'small/raw6664.json', S + 'audit/D_raw6664.json'),
    'fh': (S + 'real/fh.webm', 960, 540, 60, S + 'small/fh.json', S + 'audit/D_fh.json'),
    'night': (S + 'real/night.webm', 960, 540, 60, S + 'small/night.json', S + 'audit/D_night.json'),
    'img1460': (RAW + 'IMG_1460.mp4', 720, 1280, 60, S + 'small/img1460.json', S + 'newclips/img1460.json'),
    'img6490': (RAW + 'IMG_6490.mp4', 720, 1280, 30, S + 'small/img6490.json', S + 'newclips/img6490.json'),
}
TEST = ('c6664far', S + 'far/c.webm', 1280, 720, 60, S + 'small/c6664far.json', S + 'far/truth.json')
lag_of = lambda fps: max(1, min(6, round(fps * 0.05)))


def load(p):
    try:
        return json.load(open(p))
    except Exception:
        return None


def cut(buf, cx, cy):
    """3 frames (t-2L, t-L, t) x 24 x 24 x 3 around (cx, cy), edge-padded."""
    out = []
    for fr in buf:
        h, w = fr.shape[:2]
        x0, y0 = int(round(cx)) - R, int(round(cy)) - R
        xs = np.clip(np.arange(x0, x0 + 2 * R), 0, w - 1); ys = np.clip(np.arange(y0, y0 + 2 * R), 0, h - 1)
        out.append(fr[ys][:, xs])
    return np.stack(out)


def frames(video, w, h):
    ff = subprocess.Popen(['ffmpeg', '-nostdin', '-v', 'error', '-i', video, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
    n = w * h * 3
    while True:
        b = ff.stdout.read(n)
        if len(b) < n:
            break
        yield np.frombuffer(b, np.uint8).reshape(h, w, 3)
    ff.wait()


samples = json.load(open(DATA + 'samples_all3.json')); labels = json.load(open(DATA + 'labels_all3.json'))
P, Y, KIND, CLIP = [], [], [], []   # KIND: 0 small-candidate negative, 1 labelled, 2 background
for clip, (video, w, h, fps, small_p, track_p) in CLIPS.items():
    L = lag_of(fps); small = load(small_p); track = load(track_p)
    cand = {fr['f']: fr['c'] for fr in small['frames']} if small else {}
    # Tracked ball positions (video px) by frame: candidates near them are not used as negatives (they may be the ball).
    near_ball = {}
    if track:
        sc = w / track['w'] if track.get('w') else 1
        for g in track['segments']:
            for p in g['points']:
                near_ball.setdefault(round(p['t'] * fps), []).append((p['x'] * sc, p['y'] * sc))
    lab = {}
    for s in samples:
        if s['clip'] == clip and str(s['id']) in labels:
            k = w / s['w']
            lab.setdefault(round(s['t'] * fps), []).append((s['x'] * k, s['y'] * k, labels[str(s['id'])]))
    for f0, pts in lab.items():
        for (x, y, _) in pts:
            if _ == 1:
                for df in range(-2, 3):
                    near_ball.setdefault(f0 + df, []).append((x, y))
    buf = []; nneg = nbg = 0
    for f, fr in enumerate(frames(video, w, h)):
        buf.append(fr)
        if len(buf) > 2 * L + 1:
            buf.pop(0)
        if len(buf) < 2 * L + 1:
            continue
        trip = [buf[0], buf[L], buf[2 * L]]
        for (x, y, l) in lab.get(f, []):
            P.append(cut(trip, x, y)); Y.append(1 if l == 1 else 0); KIND.append(1); CLIP.append(clip)
        balls = [b for df in (-1, 0, 1) for b in near_ball.get(f + df, [])]
        cs = cand.get(f, [])
        if cs and nneg < 5000:
            for c in (cs if len(cs) <= 6 else [cs[i] for i in rng.choice(len(cs), 6, replace=False)]):
                if any((c[0] - bx) ** 2 + (c[1] - by) ** 2 < 15 ** 2 for bx, by in balls):
                    continue
                P.append(cut(trip, c[0], c[1])); Y.append(0); KIND.append(0); CLIP.append(clip); nneg += 1
        if f % 5 == 0 and nbg < 2500:
            for _ in range(3):
                x, y = rng.uniform(R, w - R), rng.uniform(R, h - R)
                if any((x - bx) ** 2 + (y - by) ** 2 < 20 ** 2 for bx, by in balls):
                    continue
                P.append(cut(trip, x, y)); Y.append(0); KIND.append(2); CLIP.append(clip); nbg += 1
    print(clip, 'frames', f + 1, 'small negatives', nneg, 'backgrounds', nbg, 'labelled', sum(len(v) for v in lab.values()), flush=True)

# Test: candidates in the 16 hand-marked far-ball frames of IMG_6664 15-25 s (c.webm), and every candidate of the clip.
name, video, w, h, fps, small_p, truth_p = TEST
L = lag_of(fps); small = load(small_p); truth = json.load(open(truth_p))
tf = {round((1 + 0.4 * i) * fps): (x, y) for i, x, y in truth}
cand = {fr['f']: fr['c'] for fr in small['frames']}
TP, TY, TF, TALL, TS = [], [], [], [], []
buf = []
for f, fr in enumerate(frames(video, w, h)):
    buf.append(fr)
    if len(buf) > 2 * L + 1:
        buf.pop(0)
    if len(buf) < 2 * L + 1:
        continue
    trip = [buf[0], buf[L], buf[2 * L]]
    for c in cand.get(f, []):
        on = f in tf and (c[0] - tf[f][0]) ** 2 + (c[1] - tf[f][1]) ** 2 <= 6 ** 2
        if f in tf or f % 3 == 0:
            TP.append(cut(trip, c[0], c[1])); TY.append(1 if on else 0); TF.append(f); TALL.append(1 if f in tf else 0); TS.append(c[2])
    if f in tf:   # the true ball itself, even when the finder did not offer it (to see what the model makes of it)
        TP.append(cut(trip, *tf[f])); TY.append(2); TF.append(f); TALL.append(1); TS.append(-1)
print('test patches', len(TP), 'in truth frames', sum(TALL), 'offered true ball', sum(1 for y in TY if y == 1))
np.savez_compressed(sys.argv[1], P=np.array(P), y=np.array(Y), kind=np.array(KIND), clip=np.array(CLIP),
                    TP=np.array(TP), Ty=np.array(TY), Tf=np.array(TF), Tin=np.array(TALL), Ts=np.array(TS))
print('saved', len(P), 'patches; labelled balls', int(np.sum((np.array(KIND) == 1) & (np.array(Y) == 1))))
