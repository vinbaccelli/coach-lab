"""Racket round 2 on the PC, one job after the other; stop any time, it goes on where it was.
usage: python pc_racket.py S CLIPS      S: work folder (data, labels, runs, log.txt, results.txt), CLIPS: folder with the videos
1. the two networks for the app, going on from today's weights, with the new side-view and clay marks (IMG_3904 stays out)
2. the exam of the same recipe: from zero without IMG_6664, to compare with results.txt (does it hurt the hard court?)"""
import os,sys,json,glob,subprocess,time
HERE=os.path.dirname(os.path.abspath(__file__)); S,CLIPS=map(os.path.abspath,sys.argv[1:3]); W=HERE+"/weights"; TEST=os.environ.get("TRY")  # TRY=steps: a quick trial of everything
VID={"6768":"IMG_6768","6705":"IMG_6705","6664":"IMG_6664","3904":"IMG_3904","CLAY":"CLAY_back","federer2024":"federer2024","clay-ballmachine-2players":"clay-ballmachine-2players","grass-feeding-1by1":"grass-feeding-1by1","CLAY_side":"CLAY_side","clay-serves":"clay-serves"}
JOBS=[("r2","3904",8000,W+"/wide.npz","1e-3"),("zr2","3904",8000,W+"/zoom.npz","1e-3"),("x2","6664",14000,"","2e-3"),("zx2","6664",14000,"","2e-3")]
for d in("data","labels","runs"): os.makedirs(f"{S}/{d}",exist_ok=True)
def log(*a):
    t=time.strftime("%d %b %H:%M  ")+" ".join(map(str,a)); print(t,flush=True); open(S+"/log.txt","a").write(t+"\n")
def run(args,env={},keep=None):
    p=subprocess.Popen([sys.executable,"-W","ignore",*args],env={**os.environ,**env},stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    last=[]
    for l in p.stdout:
        l=l.rstrip(); last=(last+[l])[-6:]; log(l)
        if keep and l.startswith(keep): open(S+"/results.txt","a").write(l+"\n")
    if p.wait(): log("STOPPED:"," ".join(args)," | ".join(last)); sys.exit(1)
if os.name=="nt": import ctypes; ctypes.windll.kernel32.SetThreadExecutionState(0x80000001); ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(),0x4000)  # no sleep while training; the PC stays usable
lab=[d for f in sorted(glob.glob(HERE+"/labels/labels*.json")) for d in json.load(open(f))]; json.dump(lab,open(S+"/labels/labels.json","w")); log("start,",len(lab),"marked pictures")
for c,v in VID.items():
    if not os.path.exists(f"{S}/data/{c}_t.npz") or not os.path.exists(f"{S}/data/{c}_x.npy"): run([HERE+"/prepare.py",S,c,f"{CLIPS}/{v}.mp4",f"{HERE}/labels/players/{c}.json"])
def exam(clips,a,b): run([HERE+"/exam.py",S,clips,a,b],{"TH":"4"},tuple(clips.split(",")))
def once(name,f):
    if os.path.exists(f"{S}/runs/{name}.ok"): return
    f(); open(f"{S}/runs/{name}.ok","w").write("ok")
if not TEST: once("before",lambda: exam("3904,federer2024,clay-ballmachine-2players",W+"/wide.npz",W+"/zoom.npz"))
for i,(tag,ho,steps,init,lr) in enumerate(JOBS):
    once(tag,lambda: run([HERE+"/train.py",S,ho,tag,TEST or str(steps),"2"],{"INIT":init,"LR":lr,"HELPERS":"3"}))
    if i==1: once("after",lambda: exam("3904" if TEST else "3904,6490,6705,6768,CLAY",f"{S}/runs/r2_3904.pt",f"{S}/runs/zr2_3904.pt"))
    if i==3: once("exam",lambda: exam("6664",f"{S}/runs/x2_6664.pt",f"{S}/runs/zx2_6664.pt"))
log("RACKET DONE")
