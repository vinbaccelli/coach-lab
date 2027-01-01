"""Round 6 (31 Dec 2026): round 5's videos, plus the live model's own mistakes on them judged by eye (data/truth/round6_added.json), wrong places shown more often.
'six' = the light network the app runs. 'sixdeep' = the same with a coarse level that sees the surroundings (needs app work before it could ship).
python pc_round6.py <work folder>. Stop any time; it goes on where it was. Results: <work folder>/long6/results.txt."""
import os, sys
ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.'); sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pc_long as P
P.WORK = os.path.join(ROOT, 'long6'); os.makedirs(P.WORK, exist_ok=True); P.H.G = P.WORK + os.sep
NEW = {'gb': ('grass-ballmachine-1', 960, 540, 59), 'c2': ('clay-ballmachine-2players', 1280, 720, 59), 'cm': ('clay-match-1', 960, 540, 60),
       'sv': ('clay-serves', 1280, 720, 60), 'gf': ('grass-feeding-1by1', 1280, 720, 30)}
P.CLIPS.update(NEW); P.LAG['gf'] = 1; P.CLAY |= {'c2', 'cm', 'sv'}
P.RECIPES = [('six', 'lite', .5, .5, 0), ('sixdeep', 'deep', .5, .5, 0)]; P.TESTS = ['none', '6705', 'cb']
_J = P.J
def with_added(n):
    q = _J(n)
    if n == 'labels_by_picture.json':
        for name, v in _J('round6_added.json').items():
            if name != 'note': q[name] = {t: sorted(q[name][t] + v[t]) for t in ('ball', 'not')}
    return q
P.J = with_added
# main() sets NEG to .2; this round shows the judged wrong places more often
_batches = P.H.batches
def batches(*a, **k):
    os.environ['NEG'] = '.3'; yield from _batches(*a, **k)
P.H.batches = batches
if __name__ == '__main__': P.main()
