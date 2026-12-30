"""Round 5 (28 Dec 2026): pc_long.py's recipe on every older clip plus the five indoor videos of 28 December (docs/TRAINING_DATA.md).
python pc_round5.py <work folder>      (<work folder>/clips holds the older clips and the new ones). Stop any time; it goes on where it was.
Results: <work folder>/long5/results.txt. 'none' = trained on everything (for the app); '6705' and 'cb' never see that clip (cb: no old clay at all
and no new clay either), so they compare directly with the same tests of the earlier rounds."""
import os, sys
ROOT = os.path.abspath(sys.argv[1]); sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pc_long as P
P.WORK = os.path.join(ROOT, 'long5'); os.makedirs(P.WORK, exist_ok=True); P.H.G = P.WORK + os.sep
NEW = {'gb': ('grass-ballmachine-1', 960, 540, 59), 'c2': ('clay-ballmachine-2players', 1280, 720, 59), 'cm': ('clay-match-1', 960, 540, 60),
       'sv': ('clay-serves', 1280, 720, 60), 'gf': ('grass-feeding-1by1', 1280, 720, 30)}
missing = [v[0] for v in NEW.values() if not os.path.exists(os.path.join(ROOT, 'clips', v[0] + '.mp4'))]
assert not missing and {'uso', 'rg'} <= set(P.CLIPS), f'videos missing in clips/: {missing or "usopen2013.mp4, rg2019.mp4"}'
P.CLIPS.update(NEW); P.LAG['gf'] = 1; P.CLAY |= {'c2', 'cm', 'sv'}
P.RECIPES = [('new', 'lite', .5, .5, 0), ('new2', 'lite', .5, .5, 1)]; P.TESTS = ['none', '6705', 'cb']
P.main()
