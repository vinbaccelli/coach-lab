# Hand labels (architect-directed, labelled by Claude by visual inspection of lab_N.png). 1 = in-flight ball at the crop centre,
# 2 = ball lying/held still (a ball, but not the one in play), 0 = not a ball. Missing id = unlabelled.
L = {}
def put(ones=(), twos=(), zeros=()):
    for i in ones: L[i] = 1
    for i in twos: L[i] = 2
    for i in zeros: L[i] = 0
# sheet 0 (ids 0-31)
put(ones=[0,1,3,5,7,9,13,15,17,18,20,23,24,29], twos=[8,14,28,31], zeros=[2,4,6,10,11,12,16,19,21,22,25,26,27,30])
# sheet 1 (32-63)
put(ones=[35,37,39,40,42,46,48,50,54,56,60], twos=[38], zeros=[32,33,34,36,41,43,44,45,47,49,51,52,53,55,57,58,59,61,62,63])
# sheet 2 (64-95)
put(ones=[64,67,71,77,79,83,85,87,89,91,95], twos=[73], zeros=[65,66,68,69,70,72,74,75,76,78,80,81,82,84,86,88,90,92,93,94])
# sheet 3 (96-127)
put(ones=[99,106,114,122], twos=[98], zeros=[96,97,100,101,102,103,104,105,107,108,109,110,111,112,113,115,116,117,118,119,120,121,123,124,125,126,127])
# sheet 4 (128-159)
put(ones=[136,148,156], zeros=[i for i in range(128,160) if i not in (136,148,156)])
# sheet 5 (160-191)
ones5 = [164,167,170,172,177,180,184,186,188,190]
put(ones=ones5, zeros=[i for i in range(160,192) if i not in ones5])
# sheet 6 (192-223)
ones6 = [192,196,199,201,202,205,207]; twos6 = [210,211,213,215,217,218,219,221]
put(ones=ones6, twos=twos6, zeros=[i for i in range(192,224) if i not in ones6+twos6])
# sheet 7 (224-255)  (232,235,237,239,249,250 left unlabelled: ambiguous)
put(ones=[226,244], twos=[224,225,227,230,241,243,247,251,252,253,254,255], zeros=[228,229,231,233,234,236,238,240,242,245,246,248])
# sheet 8 (256-287)  (259 unlabelled)
twos8=[256,257,258,260,261,263,265,267,268]; ones8=[269,282]
put(ones=ones8, twos=twos8, zeros=[i for i in range(256,288) if i not in twos8+ones8+[259]])
# sheet 9 (288-316)  (288,290,291,295,298 unlabelled: yellow-green clothing or ball, ambiguous)
twos9=[302,308,311,313,314]
put(twos=twos9, zeros=[i for i in range(289,317) if i not in twos9+[290,291,295,298]])
if __name__ == '__main__':
    import json, collections
    print(collections.Counter(L.values()), len(L))
    json.dump(L, open('labels.json','w'))
