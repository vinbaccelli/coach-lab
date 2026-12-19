# Round 2 labels (ids 317+). Same coding as labels.py. See lab2_N.png (35 candidates per sheet, N = (id-317)//35).
L2 = {}
def put(ones=(), twos=(), zeros=(), lo=None, hi=None):
    for i in ones: L2[i] = 1
    for i in twos: L2[i] = 2
    for i in zeros: L2[i] = 0
def sheet(lo, ones=(), twos=(), skip=()):
    for i in range(lo, lo + 35):
        if i in skip: continue
        L2[i] = 1 if i in ones else 2 if i in twos else 0
sheet(317, ones=[317,318,319,320,322,323,324,325,327,328,329,330,334,339,340,341,342,343,344,346,348,349], twos=[332,333])
sheet(352, ones=[352,364,365,366,367,368,369,370,371,372,373,378,379,380,382,383,384,385], twos=[353,354,358], skip=[374,375])
sheet(387, ones=[387,388,389,390,392,394,404,405,406,418], skip=[393,415])
sheet(422, ones=[422,423,424,432,434,437,438,444,449,450], skip=[425,433])
sheet(457, ones=[457,458,459,460,467,468,469,478,479,485,487])
sheet(492, ones=[497,498,504,505,506,507,508,513,514,522,523,525], skip=[496])
sheet(527, ones=[527,528,538,539,542,547,550,551,555,558,559], skip=[529,535])
sheet(562, ones=[563,565,566,569,577,581,582,583,585,586,587,589,594])
sheet(597, twos=[598,603,604,605,606,607,614,617,618,619,620,621,622,623,628,629,630], skip=[597,599,600,608,609,610,611,613,616,624,627])
sheet(632, ones=[645,661], twos=[632,637,638,640,642,646,648,650,653,655,658,659,660,662,666], skip=[634,636,639,643,644,647,657,664])
sheet(667)
sheet(702, twos=[723,725,727,728,729,730,733,736], skip=[715,720])
if __name__ == '__main__':
    import json, collections
    json.dump(L2, open('labels2.json','w')); print(collections.Counter(L2.values()), len(L2))
    L1 = json.load(open('labels.json')); S1 = json.load(open('samples.json')); S2 = json.load(open('samples2.json'))
    allL = {**L1, **{str(k): v for k, v in L2.items()}}
    json.dump(allL, open('labels_all.json','w')); json.dump(S1 + S2, open('samples_all.json','w')); print('total', len(allL), collections.Counter(allL.values()))
