"""Our own whole-picture ball detector, first version (2026-12-22): three pictures in, a map of where the ball in play is out
(half resolution). Own architecture and weights, trained from zero only on our own footage and labels. PyTorch is tooling (BSD).
COURT=.6 SMALL=.4 train on recoloured courts and shrunk video (round 6). HEAT=lite selects the light version, HEAT=deep the light one with a coarse level. BG=1460,6490 adds clips with no ball in play, INIT=net.pt LR=6e-4 goes on from a trained one, CLIPS=6664,...,cb the clips to use. Leave-one-clip-out: python heatmap.py <held-out clip> <minutes> <out.pt> [threads]      (data: scratch gt/hm_<clip>.npy)
"""
import os, sys, time, json, math
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
G = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/gt/'
CLIPS = os.environ.get('CLIPS', '6664,6705,6768,3904,fh,night').split(','); CROP = int(os.environ.get('CROP', 128))


def blk(i, o, st=1): return nn.Sequential(nn.Conv2d(i, o, 3, st, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))


class HeatNet(nn.Module):
    """Small U-shape: details at 1/2 resolution (a far ball is 2-4 px), context down to 1/8."""
    def __init__(s):
        super().__init__()
        s.a = nn.Sequential(blk(15, 16, 2), blk(16, 24)); s.b = nn.Sequential(blk(24, 32, 2), blk(32, 32)); s.c = nn.Sequential(blk(32, 48, 2), blk(48, 48), blk(48, 48))
        s.d = blk(80, 32); s.e = blk(56, 24); s.o = nn.Conv2d(24, 1, 1); nn.init.constant_(s.o.bias, -5.0)
    def forward(s, x):
        x = torch.cat([x, x[:, 6:9] - x[:, 3:6], x[:, 3:6] - x[:, 0:3]], 1)
        a = s.a(x); b = s.b(a); c = s.c(b)
        up = lambda t, r: F.interpolate(t, size=r.shape[2:], mode='nearest')
        d = s.d(torch.cat([up(c, b), b], 1)); return s.o(s.e(torch.cat([up(d, a), a], 1))).squeeze(1)


def sep(i, o, st=1):
    """One 3x3 per channel, then 1x1: about a sixth of the multiplications of blk."""
    return nn.Sequential(nn.Conv2d(i, i, 3, st, 1, groups=i, bias=False), nn.BatchNorm2d(i), nn.ReLU(inplace=True), nn.Conv2d(i, o, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))


class HeatNetLite(HeatNet):
    """The same U-shape made for a phone: separable layers, wider in the middle where pixels are few."""
    def __init__(s):
        nn.Module.__init__(s)
        s.a = nn.Sequential(blk(15, 16, 2), sep(16, 24)); s.b = nn.Sequential(sep(24, 32, 2), sep(32, 32)); s.c = nn.Sequential(sep(32, 64, 2), sep(64, 64), sep(64, 64))
        s.d = sep(96, 32); s.e = sep(56, 24); s.o = nn.Conv2d(24, 1, 1); nn.init.constant_(s.o.bias, -5.0)


class HeatNetDeep(HeatNetLite):
    """HeatNetLite with one more, coarse level (1/16): sees the surroundings (stands, a player's hand) for few extra multiplications."""
    def __init__(s):
        super().__init__(); s.f = nn.Sequential(sep(64, 96, 2), sep(96, 96), sep(96, 96)); s.g = sep(160, 64)
    def forward(s, x):
        x = torch.cat([x, x[:, 6:9] - x[:, 3:6], x[:, 3:6] - x[:, 0:3]], 1)
        a = s.a(x); b = s.b(a); c = s.c(b); up = lambda t, r: F.interpolate(t, size=r.shape[2:], mode='nearest')
        c = s.g(torch.cat([up(s.f(c), c), c], 1)); d = s.d(torch.cat([up(c, b), b], 1)); return s.o(s.e(torch.cat([up(d, a), a], 1))).squeeze(1)


def make():
    return {'lite': HeatNetLite, 'deep': HeatNetDeep}.get(os.environ.get('HEAT'), HeatNet)()


def load_net(f):
    """A trained network ready to look: our .pt file, or the 8-bit file (.q8, batch norm folded in) that the training machines hand in."""
    if not f.endswith('.q8'): n = make(); n.load_state_dict(torch.load(f)); return n.eval()
    d = open(f, 'rb').read(); a = int.from_bytes(d[:4], 'little'); p, S = 4 + a, {}
    for h in json.loads(d[4:p]):
        k, i, o = h['k'], h['cin'], h['cout']; m = k * k * (i if h['dw'] else i * o)
        q = np.frombuffer(d, np.int8, m, p).astype('<f4'); p += m; g = np.frombuffer(d, '<f2', o, p).astype('<f4'); p += 2 * o; b = np.frombuffer(d, '<f2', o, p).astype('<f4'); p += 2 * o
        w = (q.reshape(k, k, i, 1) * g[None, None, :, None]).transpose(2, 3, 0, 1) if h['dw'] else (q.reshape(k, k, i, o) * g).transpose(3, 2, 0, 1); S.setdefault(h['stage'], []).append((w, b, h))
    assert p == len(d); n = make()
    def fold(mod, Q):
        for name, c in list(mod.named_children()):
            if isinstance(c, nn.BatchNorm2d): setattr(mod, name, nn.Identity())
            elif isinstance(c, nn.Conv2d):
                w, b, h = Q.pop(0); assert c.kernel_size[0] == h['k'] and c.stride[0] == h['s'] and (c.groups > 1) == h['dw']  # the widths come from the file
                n1 = nn.Conv2d(h['cin'], h['cout'], h['k'], h['s'], c.padding, groups=h['cin'] if h['dw'] else 1); n1.weight.data = torch.from_numpy(w.copy()); n1.bias.data = torch.from_numpy(b.copy()); setattr(mod, name, n1)
            else: fold(c, Q)
    for st in 'abcde': fold(getattr(n, st), S[st]); assert not S[st]
    w, b, h = S['o'][0]; n.o = nn.Conv2d(h['cin'], 1, 1); n.o.weight.data = torch.from_numpy(w.copy()); n.o.bias.data = torch.from_numpy(b.copy()); return n.eval()


def focal(z, y):
    p = torch.sigmoid(z).clamp(1e-5, 1 - 1e-5); pos = y > 0.99
    return -(torch.where(pos, (1 - p) ** 2 * torch.log(p), (1 - y) ** 4 * p ** 2 * torch.log(1 - p))).sum() / max(1, int(pos.sum()))


def target(balls, n=CROP // 2):
    yy, xx = np.mgrid[0:n, 0:n]; y = np.zeros((n, n), np.float32)
    for bx, by in balls:
        cx, cy = int(bx // 2), int(by // 2)
        if -2 <= cx < n + 2 and -2 <= cy < n + 2: y = np.maximum(y, np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * 1.2 ** 2)))
    return y.astype(np.float32)


def load(c):
    m = np.load(G + f'hm_{c}_meta.npz'); P, N = m['P'], m['N']
    clip, _, frame = os.environ.get('UNTIL', '').partition(':')  # UNTIL=cb:1250: only this clip's pictures before that one (the rest is for testing)
    if clip == c: k = int((P[:, 0] < int(frame)).sum()); N = N[:int(len(N) * k / len(P))]; P = P[:k]
    return np.load(G + f'hm_{c}.npy', mmap_mode='r'), P, N


COURTS = np.array([(.35, .52, .36), (.17, .33, .22), (.74, .43, .30), (.62, .36, .27), (.62, .63, .57), (.45, .47, .47), (.40, .34, .58), (.30, .45, .68), (.55, .60, .45)], np.float32)


def other_court(c, rng):
    """The same pictures on another court: blue ground (or red clay) takes a random court colour, keeping light, shadow and texture. Yellow balls stay."""
    x = torch.from_numpy(c.transpose(0, 3, 1, 2).copy()); r, g, b = x[:, :1], x[:, 1:2], x[:, 2:]
    d = torch.maximum((b - torch.maximum(r, .9 * g)), (r - 1.22 * g)).clamp(0, 1); top = F.max_pool2d(d, 9, 1, 4); w = d ** 4 + 1e-9
    ground = F.avg_pool2d(x * w, 9, 1, 4) / F.avg_pool2d(w, 9, 1, 4)  # the plain court colour around each pixel
    share = (d / (top + 1e-6)).clamp(0, 1) * ((top - .04) / .06).clamp(0, 1)  # how much of the pixel is court: an edge pixel of the ball is part court, part ball
    t = torch.tensor(np.clip(COURTS[rng.integers(len(COURTS))] * rng.uniform(.85, 1.15, 3), .05, 1), dtype=torch.float32).view(1, 3, 1, 1)
    new = ground.mean(1, keepdim=True) * t / t.mean() * rng.uniform(.8, 1.25)
    return (x + share * (new - ground)).clamp(0, 1).numpy().transpose(0, 2, 3, 1) * np.float32(rng.uniform(.55, 1.2))  # evening light to sun


def small_video(c, rng):
    """As if the video had been 1.4 to 2.6 times smaller (360p, messaging apps), or a little noisy."""
    n = c.shape[1]; x = torch.from_numpy(c.transpose(0, 3, 1, 2).copy()); k = max(24, int(n / rng.uniform(1.4, 2.6)))
    x = F.interpolate(F.interpolate(x, size=(k, k), mode='area'), size=(n, n), mode='bicubic', align_corners=False).numpy().transpose(0, 2, 3, 1)
    return np.clip(x + rng.normal(0, rng.uniform(0, .02), x.shape).astype(np.float32), 0, 1)


def closer(c, balls, rng):
    """The same piece filmed from closer (1.3 to 2.6 times): the network must know big, fast, smeared balls too. Around the ball when there is one."""
    n = c.shape[1]; k = int(n / rng.uniform(1.3, 2.6))
    q = balls[0] if balls else (rng.uniform(0, n), rng.uniform(0, n)); x0, y0 = (int(np.clip(v - rng.uniform(.15, .85) * k, 0, n - k)) for v in q)
    x = F.interpolate(torch.from_numpy(c[:, y0:y0 + k, x0:x0 + k].transpose(0, 3, 1, 2).copy()), size=(n, n), mode='bilinear', align_corners=False).numpy().transpose(0, 2, 3, 1)
    return x, [((bx - x0 + .5) * n / k - .5, (by - y0 + .5) * n / k - .5) for bx, by in balls if x0 <= bx < x0 + k and y0 <= by < y0 + k]


def batches(data, neg, pal, rng, n=32 * 128 ** 2 // CROP ** 2, idle=None):
    """idle: [(pictures n x 3 x h x w x 3, per picture the places the detector wrongly liked)] from clips with no ball in play."""
    yy, xx = np.mgrid[0:CROP, 0:CROP].astype(np.float32)
    at = 1 if os.environ.get('MID') else 2  # MID=1: the answer belongs to the middle picture (one before and one after are seen), else to the last
    names = [c for c in CLIPS if c in data]; share, negs = float(os.environ.get('IDLE', .3)), float(os.environ.get('NEG', .15))  # a clip named twice in CLIPS is shown twice as often
    while True:
        X, Y = [], []
        for _ in range(n):
            r = rng.random(); balls = []
            if idle and rng.random() < share:
                Fm, liked = idle[rng.integers(len(idle))]; k = rng.integers(len(Fm)); h, w = Fm.shape[2:4]
                if liked[k] and rng.random() < 0.6: q = liked[k][rng.integers(len(liked[k]))]; x0, y0 = q[0] - rng.uniform(8, CROP - 8), q[1] - rng.uniform(8, CROP - 8)
                else: x0, y0 = rng.uniform(0, w - CROP), rng.uniform(0, h - CROP)
                x0, y0 = int(np.clip(x0, 0, w - CROP)), int(np.clip(y0, 0, h - CROP)); c = np.asarray(Fm[k, :, y0:y0 + CROP, x0:x0 + CROP]).astype(np.float32)
            elif r < negs and len(neg):
                q = neg[rng.integers(len(neg))]; ox, oy = rng.integers(0, 161 - CROP, 2); c = q[:, oy:oy + CROP, ox:ox + CROP].astype(np.float32)
            else:
                Fm, P, _ = data[names[rng.integers(len(names))]]; k = rng.integers(len(P)); _, bx, by = P[k]; h, w = Fm.shape[2:4]
                if r < negs + 0.5: x0, y0 = bx - rng.uniform(8, CROP - 8), by - rng.uniform(8, CROP - 8)
                else: x0, y0 = rng.uniform(0, w - CROP), rng.uniform(0, h - CROP)
                x0, y0 = int(np.clip(x0, 0, w - CROP)), int(np.clip(y0, 0, h - CROP)); c = np.asarray(Fm[k, :, y0:y0 + CROP, x0:x0 + CROP]).astype(np.float32)
                if 0 <= bx - x0 < CROP and 0 <= by - y0 < CROP: balls.append((bx - x0, by - y0))
            c = c / 255.0
            if rng.random() < float(os.environ.get('COURT', 0)): c = other_court(c, rng).astype(np.float32)  # COURT=.6: share of pictures moved to another court
            if not balls and rng.random() < 0.5:  # a synthetic ball we render: far (small) to near, moving, blurred, washed out
                m = rng.uniform(1.5, 30); th = rng.uniform(0, 2 * math.pi); v = m * np.array([math.cos(th), math.sin(th)]); p = rng.uniform(10, CROP - 10, 2)
                rad = rng.choice([rng.uniform(.8, 2.4), rng.uniform(2.4, 6)]); bl = rng.uniform(0, min(8, .4 * m)); col = pal[rng.integers(len(pal))] * rng.uniform(.8, 1.15); wash = rng.uniform(0, .45); al = rng.uniform(.6, 1)
                for j in range(3):
                    q = p - (at - j) * v; a = 0
                    for u in (-.5, -.25, 0, .25, .5): a = a + np.clip(rad + .5 - np.hypot(xx - q[0] - u * bl * v[0] / m, yy - q[1] - u * bl * v[1] / m), 0, 1)
                    a = (a / 5 * al)[..., None]; bg = c[j, int(p[1]), int(p[0])]; c[j] = c[j] * (1 - a) + np.clip((1 - wash) * col + wash * bg, 0, 1) * a
                balls.append(tuple(p))
            if rng.random() < .5: c = c[:, :, ::-1]; balls = [(CROP - 1 - x, y) for x, y in balls]
            if rng.random() < float(os.environ.get('CLOSER', 0)): c, balls = closer(c.astype(np.float32), balls, rng)
            if rng.random() < float(os.environ.get('SMALL', 0)): c = small_video(c.astype(np.float32), rng)
            c = np.clip(c * rng.uniform(.7, 1.3) * rng.uniform(.93, 1.07, 3) + rng.uniform(-.06, .06), 0, 1)
            X.append(c.transpose(0, 3, 1, 2).reshape(9, CROP, CROP)); Y.append(target(balls))
        yield torch.from_numpy(np.ascontiguousarray(np.array(X, np.float32))), torch.from_numpy(np.array(Y))


def peaks(net, trip, k=5):
    """The k strongest places in a full picture: (x, y, probability)."""
    x = torch.from_numpy(np.asarray(trip).astype(np.float32).transpose(0, 3, 1, 2).reshape(1, 9, *trip.shape[1:3]) / 255.0)
    H, W = x.shape[2:]; x = F.pad(x, (0, -W % 16, 0, -H % 16))
    with torch.no_grad(): p = torch.sigmoid(net(x))[0]
    p = p * (F.max_pool2d(p[None, None], 9, 1, 4)[0, 0] == p); v, i = p.flatten().topk(k)
    return [(float(j % p.shape[1]) * 2 + 1, float(j // p.shape[1]) * 2 + 1, float(q)) for q, j in zip(v, i)]


if __name__ == '__main__':
    held, minutes, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]; torch.set_num_threads(int(sys.argv[4]) if len(sys.argv) > 4 else 4)
    torch.manual_seed(0); rng = np.random.default_rng(0); data = {c: load(c) for c in CLIPS if c != held}
    neg = np.concatenate([d[2] for d in data.values()]); pal = []
    for Fm, P, _ in data.values():
        for k in range(len(P)):
            x, y = int(P[k][1]), int(P[k][2]); q = np.asarray(Fm[k, 2, max(0, y - 2):y + 3, max(0, x - 2):x + 3]).reshape(-1, 3) / 255.0
            if len(q): pal.append(q[np.argmax((q[:, 0] + q[:, 1]) / 2 - q[:, 2])])
    net = make(); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3); idle = [(np.load(G + f'bg_{c}.npy', mmap_mode='r'), json.load(open(G + f'bg_{c}.json'))) for c in os.environ.get('BG', '').split(',') if c]
    if os.environ.get('INIT'): net.load_state_dict(torch.load(os.environ['INIT']))
    ema = float(os.environ.get('EMA', 0)); slow = {k: v.clone() for k, v in net.state_dict().items()}  # EMA=0.998: keep the running average of the weights, not the last step's
    top = float(os.environ.get('LR', 2e-3)); it = batches(data, neg, np.array(pal), rng, idle=idle); t0 = time.time(); n = 0; run = 0
    print('held out', held, '| parameters', sum(p.numel() for p in net.parameters()), '| labelled frames', sum(len(d[1]) for d in data.values()), '| wrong spots', len(neg), flush=True)
    part = out + '.part'  # saved every 200 steps: the same command goes on from there after a restart
    if os.path.exists(part): k = torch.load(part); net.load_state_dict(k['net']); opt.load_state_dict(k['opt']); slow, n, run = k['slow'], k['n'], k['run']; t0 -= k['el'] * 60; rng = np.random.default_rng(n); it = batches(data, neg, np.array(pal), rng, idle=idle); print('going on from step', n, flush=True)
    while (el := (time.time() - t0) / 60) < minutes:
        for g in opt.param_groups: g['lr'] = top * min(1, n / 100 + .05) * (0.5 + 0.5 * math.cos(math.pi * el / minutes)) + 1e-5
        x, y = next(it); net.train(); loss = focal(net(x), y); opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); n += 1; run = .98 * run + .02 * float(loss)
        if ema:
            m = min(ema, n / (n + 10))
            for k, v in net.state_dict().items(): slow[k] = slow[k] * m + v * (1 - m) if v.is_floating_point() else v.clone()
        if n % 200 == 0:
            print(f'step {n} loss {run:.3f} {el:.1f} min', flush=True)
            torch.save({'net': net.state_dict(), 'opt': opt.state_dict(), 'slow': slow, 'n': n, 'run': run, 'el': el}, part + '.new'); os.replace(part + '.new', part)
    if ema: net.load_state_dict(slow)
    torch.save(net.state_dict(), out); net.eval()
    if os.path.exists(part): os.remove(part)
    if held in CLIPS:
        Fm, P, _ = load(held); ks = range(0, len(P), max(1, len(P) // 70)); h1 = h3 = 0
        for k in ks:
            pk = peaks(net, Fm[k], 3); d = [math.hypot(a - P[k][1], b - P[k][2]) <= 12 for a, b, _ in pk]; h1 += d[0]; h3 += any(d)
        print(f'RESULT held-out {held}: strongest place is the ball in {h1}/{len(ks)}, ball among the 3 strongest in {h3}/{len(ks)}; steps {n}', flush=True)
