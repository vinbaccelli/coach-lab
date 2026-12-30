import json, numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import roc_auc_score, precision_recall_curve
D=json.load(open(__import__('sys').argv[1])); X=np.array([d['f'] for d in D]); Y=np.array([d['y'] for d in D]); C=np.array([d['clip'] for d in D])
def pr_at(y,s,rec=0.8):
    p,r,_=precision_recall_curve(y,s); ok=r>=rec; return p[ok].max() if ok.any() else 0
for name,mk,cols in [('finder-score',None,None),('logreg C=0.3',lambda:make_pipeline(StandardScaler(),LogisticRegression(C=0.3,max_iter=3000)),None),('logreg C=1',lambda:make_pipeline(StandardScaler(),LogisticRegression(C=1,max_iter=3000)),None),('logreg no-score',lambda:make_pipeline(StandardScaler(),LogisticRegression(C=0.3,max_iter=3000)),list(range(19))),('gboost',lambda:GradientBoostingClassifier(n_estimators=120,max_depth=2,learning_rate=0.08,subsample=0.8,random_state=0),None)]:
    ps=np.zeros(len(Y))
    for c in set(C):
        te=C==c; tr=~te
        if mk is None: ps[te]=X[te,19]
        else:
            cc=cols or list(range(X.shape[1])); m=mk(); m.fit(X[tr][:,cc],Y[tr]); ps[te]=m.predict_proba(X[te][:,cc])[:,1]
    print(f'{name:16s} AUC {roc_auc_score(Y,ps):.3f}  prec@rec0.8 {pr_at(Y,ps):.2f}  prec@rec0.9 {pr_at(Y,ps,0.9):.2f} |', ' '.join(f'{c}:{roc_auc_score(Y[C==c],ps[C==c]):.2f}' if 0<Y[C==c].sum()<(C==c).sum() else f'{c}:n/a' for c in sorted(set(C))))
