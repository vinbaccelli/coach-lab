# The court finds itself (?try=court)

Switch: `tryFeature('court')` in `components/aiAnalytics/CourtMarkDialog.tsx`. **OFF.** To try it on one device: `/analysis?try=court`, then AI Analytics → Mark court and net. While off, the dialog is as before.

**What it does.** When the dialog opens with nothing marked (or on "Find the court"), the app proposes the marks of the court and the net. The coach checks the green lines, drags a dot that is off, saves. It says "Not sure" or "not found" rather than propose a wrong court.

**How** (`lib/analytics/calibration/findCourt.ts`, our own TypeScript, no model, no library):
1. White lines: thin, brighter than both sides, straight. Level and slanted lines have their own quota (stands are full of level ones).
2. Two lines across and two along give a floor map for every way of naming them; only maps a real camera could make are kept and scored by how much of the court's lines is seen.
3. The best are refined below a pixel, with the slight bend of the lens.
4. The net's white tape is looked for where the camera says the net stands. It is the best witness against a wrong court.
5. Doubts: too few lines, no net, a near service line that does not show, lines that run on past their end (a service line taken for the baseline), a white line across the near half that a court does not have, a second court that fits as well. A mark the lines do not hold in place (over 2.5 px uncertain) is left out.

`clipCourt.ts` takes the picture on screen (at most 960 px); when that is not enough, the middle value of 15 pictures of the clip. A guess that is not sure is shown only when its net was found, with the line "Not sure about this one".

**At the start of an analysis** (same switch), when nothing is marked: five pictures spread over the section must give the same court (at least three sure, all within 3 px), else nothing is marked. The row then says "found by the app, tap to check" and the placement map comes on. Still clips agree to 0.3 px; the hand-held CLAY_back differs by 90 px and more, so nothing is marked there. IMG_3904 is a borderline case (3.2 to 3.3 px: marked in one of two tries). These marks go away with the clip; the coach's own stay, as before.

**Measured** (marks set by eye twice, 0.3 px apart on average, 1.5 at most; error in pixels of the 1280 px clip; 21 single pictures per clip):

| Clip | sure | wrong while sure | error per mark | on the floor |
|---|---|---|---|---|
| IMG_6768 | 21 of 21 | 0 | mean 1.4, worst 4.6 | near half 1 to 6 cm, far baseline 2 to 17 cm (59 at a corner the tape hides, where the eye mark is a guess too) |
| IMG_6705 | 21 of 21 | 0 | mean 1.0, worst 2.1 | near half 1 to 6 cm, far baseline 9 to 23 cm |
| IMG_6664 | 21 of 21 | 0 | mean 1.1, worst 3.0 | near half 1 to 6 cm, far baseline 4 to 21 cm |
| CLAY_back (hand-held) | 21 of 21 | 0 | one picture measured: mean 1.1, worst 2.2; the other 20 looked at, all on the lines | near half 1 to 5 cm, far baseline 20 to 33 cm |
| IMG_3904, kept aside | **blind: 0 of 21**; now 18 of 21 | 0 | mean 1.3, worst 3.9 | near half 2 to 5 cm, far baseline 14 to 24 cm |
| CLAY_side, kept aside | 0 of 21, rightly: three lines show, no net | 0 | - | - |

On IMG_3904 the blind try had the marks right (mean 1.3 px) but said "not sure" every time: the clip is cropped, so the lens does not look at the picture's middle. The rule for that was then set on drawn cropped courts; 18 of 21 is therefore **not** a blind number.

Drawn courts never used for a choice, last version: 261 of 336 sure (camera behind, low, at the side, in a corner, close; ten surfaces, wear, shadow, people) and 108 of 168 cropped ones, no wrong court among them. An earlier version was sure of a wrong court on one real picture of CLAY_back, seen only by looking at every picture; that is why the net and the near service line now must show.

**Time.** 0.3 s per picture; in the app 0.5 s from the press to the marks, 2.0 to 2.2 s with the processor slowed down four times. Not measured on a phone.

**Still open.** Following the court from picture to picture in a hand-held clip: not built; the map and the net clearance use one camera for the whole clip, so they would need a camera per picture. Only one line across in sight (camera close to the baseline, looking low) ends in "not sure". The app's own calibration (`camera.ts`) does not know the bend of the lens: up to 9 cm on the near half of these clips.

## Checked again before joining, on clips the finder had never seen

- **The comparison video (another court, green, hard, 640x360, camera high behind the baseline):** 21 of 21 single pictures and the joined picture sure, none wrong. Mean 5 px, worst 16 px of 1280 from marks set by hand earlier; looked at enlarged, the two worst corners are the hand marks, set about 10 px inside the real corner. With the found court the landings measured on that video come out the same or slightly better than with the hand marks (typically 0.28 m in all, 0.05 m sideways instead of 0.08 m).
- **IMG_1460 and IMG_6490 (clay, low camera, only one or two lines in view):** 0 of 21 sure, rightly: there is no court to find.
