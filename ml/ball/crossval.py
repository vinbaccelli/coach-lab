import json, sys, numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.metrics import roc_auc_score, precision_recall_curve
D=json.load(open(sys.argv[1])); X=np.array([d['f'] for d in D]); Y=np.array([d['y'] for d in D]); C=np.array([d['clip'] for d in D])
def pr_at(y,s,rec=0.8):
    p,r,_=precision_recall_curve(y,s); ok=r>=rec; return p[ok].max() if ok.any() else 0
def loco(mk):
    ps=np.zeros(len(Y))
    for c in set(C):
        te=C==c; m=mk(); m.fit(X[~te],Y[~te]); ps[te]=m.predict_proba(X[te])[:,1]
    return ps
cfgs={'gb d2 n120':dict(n_estimators=120,max_depth=2,learning_rate=0.08),'gb d2 n200':dict(n_estimators=200,max_depth=2,learning_rate=0.05),'gb d3 n100':dict(n_estimators=100,max_depth=3,learning_rate=0.06),'gb d2 n60':dict(n_estimators=60,max_depth=2,learning_rate=0.1),'gb d1 n200':dict(n_estimators=200,max_depth=1,learning_rate=0.1)}
res={}
for k,v in cfgs.items():
    ps=loco(lambda:GradientBoostingClassifier(subsample=0.8,random_state=0,**v)); res[k]=ps
    print(f'{k:12s} AUC {roc_auc_score(Y,ps):.3f} p@r.8 {pr_at(Y,ps):.2f} p@r.9 {pr_at(Y,ps,.9):.2f} | '+' '.join(f'{c}:{roc_auc_score(Y[C==c],ps[C==c]):.2f}' for c in sorted(set(C))))
lg=loco(lambda:make_pipeline(StandardScaler(),LogisticRegression(C=0.3,max_iter=3000)))
bl=(res['gb d2 n120']+lg)/2; print(f'blend gb+lr  AUC {roc_auc_score(Y,bl):.3f} p@r.8 {pr_at(Y,bl):.2f} p@r.9 {pr_at(Y,bl,.9):.2f}')
