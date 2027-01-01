# AngleMotion's own skeleton: (25 December 2026, in AI Track behind `?try=skeleton`, OFF, EXPERIMENTAL)

**Checked by eye, 25 December.** The first joining lost the hitting arm in the forward swing of a forehand (IMG_3904). The repaired joining follows whole arms and legs: on 10 pictures of that swing the hitting arm is always there and the hand
is closer to the real hand than with today's detector. Still wrong: for a few pictures around the hit the hitting shoulder sits on the other shoulder. IMG_3904 is not an untouched test any more.
Labels made for the fast arm movements only (68 pictures, three clips left out of training and IMG_3904), wrists within 5% / 10%, ours against today's: 74/92 to 45/71, 61/80 to 39/65, 87/97 to 47/76, 86/100 to 57/93; swapped joints 2 to 35. These labels are ours.
**Steadier joining (25 December, evening).** Jumps on the four hard-court clips fell from 106 to 8 and the shake by a third, with the same accuracy; still 1.4 to 3 times the shake of today's detector. Tables: `BENCHMARKS_2026-12-26.md` 2.
**Calmer smoothing (29 December, `lib/ownSkeleton/smooth.ts`; weights unchanged).** Networks that never saw the clip, before -> now (today's detector). Shake of the wrists, calm / in a swing, % of the player's height:
IMG_6768 0.18/0.36 -> 0.10/0.20 (0.09/0.11), wrists within 5/10% 79.3/95.5 -> 78.9/96.3 (39.1/54.7), whole swings 7 -> 9 of 14; IMG_3904 0.15/0.30 -> 0.10/0.18 (0.10/0.19), wrists 88.9/98.6 -> 89.9/98.6 (57.7/76.4), whole swings 10 of 10. Cost: CLAY_back 12 -> 11 whole swings of 15.
**Two new trainings did not win (29 December).** Round 18 (43 more clay pictures) and round 17 (people pasted in behind the player) are not in the app: on IMG_6664, left out of training, both swap left and right more (26 and 24 against 16) and lose two whole swings (14 against 16 of 18). Round 17 is much better with a person behind the player (wrists 93/98 against 73/83 on IMG_3904): worth another try once the swaps are understood.
It gives no heel and toe points, so Foot Lines stay off.

**What it is.** A small net of our own design (854,905 numbers), trained from zero on our own clips. 1,096 pictures were labelled by eye; the 96 of IMG_3904 were kept out of training. No outside weights, data or labels. It follows the near player by itself and joins the pictures over time.
**In the app since 1 January 2027: round 8 (skel_r8)**, same network and size, trained on from round 6. On four clips it never saw: joints within 5% 68.8 (round 6: 63.7), within 10% 79.8 (74.7),
left and right swapped 19.9 (21.1). It follows the right player in all 13 test stretches and finds 7 of 8 serves (round 6: 2). Still wrong: left and right when the player faces the camera (`ml/skeleton/README.md`).

**The round before (round 6, skel_r6)** has SEEN IMG_6768, IMG_6705, IMG_6664, CLAY_back, CLAY_side. NEVER seen: IMG_3904, IMG_6490. Scores on the seen clips prove nothing; judge only on the unseen ones.

**The one final test: IMG_3904** (closed until the net was chosen; 96 labelled pictures, today's detector shows a skeleton in 83 of them; wrists etc. within 5% / 10% of the player's height; same 83 pictures):
| | wrists | elbows | shoulders | ankles | swapped joints |
|---|---|---|---|---|---|
| ours, crop given, joined | 90 / 99 | 90 / 98 | 95 / 100 | 100 / 100 | 1 of 484 |
| today | 67 / 88 | 77 / 90 | 75 / 98 | 77 / 98 | 19 of 484 |
This TypeScript follower alone with the packed weights, all 96 pictures: wrists 86 / 98, elbows 90 / 97, swaps 3 of 557, never lost in 1,320 pictures.
IMG_3904 shows the player much larger (368 px) than the other clips (150-270 px): it is an easy clip.

**Exam of the same recipe** (a separate net per clip that never saw it, one more round after round 3/4; joined; within 10%; same pictures as today's detector):
| | wrists ours / today | elbows | ankles | swapped joints ours / today |
|---|---|---|---|---|
| IMG_6768 | 96 / 78 | 98 / 83 | 99 / 94 | 7 / 64 of 731 |
| IMG_6705 | 94 / 81 | 93 / 79 | 99 / 99 | 14 / 63 of 746-747 |
| IMG_6664 | 97 / 80 | 98 / 84 | 99 / 97 | 5 / 49 of 874-875 |
| CLAY_back (all labelled pictures) | 52 / no result | 75 / - | 97 / - | 99 / - of 931 |
The labels are ours, so these are not independent marks. Mirroring was used at test in the exam, not in the TypeScript runs.

**Limits.** Serves filmed from the side with the arm up (almost none in training): wrists only about half right. Search from nothing on clay: 16 of 24 pictures; above 75% sureness never wrong there. In whole-clip runs with nets that never saw the clip: IMG_6768 never lost; CLAY_back 5 losses in 2,509 pictures, 96.9% on the player. Clips at other rates than 60/s, other phones, two near players: not tested. No iPhone was measured.
**Cost.** 303 million multiply-adds per picture; 105 ms per picture in Node on one free core including the picture cut (230-290 ms when the machine is busy); about 1.2 s in Chromium without a graphics chip. One search = about 100 pictures' worth. Graphics memory 0.6-0.75 GB at its highest in Chromium. Files 0.9 MB. A net half as heavy (157 million) was tried: same within 10% on IMG_6705, but 71 instead of 78-80 within 5%; a second round did not help it.
**Checks.** Joining equals join.py to 1e-11 px on 700 pictures with two cuts; net and cut equal the made-up picture; browser equals Node to 0.001 px on 55 pictures (before the search was cut in tiles); a browser run with a scene cut: 16 of 16 pictures, no loss; 12 tests (test/ownSkeleton.test.ts).

**In the app.** `lib/ownSkeleton/`, called by AI Track (`app/analysis/page.tsx`, `lib/ownSkeleton/pass.ts`) at 60 pictures a second. When it cannot run, is slower than 0.4 s per picture, does not find the player or follows somebody else than the locked player, today's skeleton does the section.
