# Round 3 labels (ids 737-946, 2026-12-21): IMG_1460 (737-841, behind the player) and IMG_6490 (842-946, side/front, from the
# stands). Same coding as labels.py (1 ball in flight, 2 ball lying/held, 0 not a ball). Sheets: lab3_N.png, N = (id-737)//35.
# Almost every candidate here is background: moving spectators, trees, a security camera, building edges shaken by the hand-held
# phone, and a child's giant souvenir tennis ball (a hard negative). The real ball was offered only twice.
L3 = {i: 0 for i in range(737, 947)}
for i in (800, 839):
    L3[i] = 1
if __name__ == '__main__':
    import json, collections
    json.dump({str(k): v for k, v in L3.items()}, open('labels3.json', 'w'))
    S3 = json.load(open('samples3.json'))
    L = json.load(open('labels_all.json')); S = json.load(open('samples_all.json'))
    assert len(S) == 737 and S3[0]['id'] == 737
    L.update({str(k): v for k, v in L3.items()})
    json.dump(L, open('labels_all3.json', 'w')); json.dump(S + S3, open('samples_all3.json', 'w'))
    print('round 3', collections.Counter(L3.values()), '| total', len(L), collections.Counter(L.values()))
