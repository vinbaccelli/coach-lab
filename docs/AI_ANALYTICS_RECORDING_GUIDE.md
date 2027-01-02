# AI Analytics: recording guide and consent (plan item B2)

For recording our own training and test footage. Adults only for the first dataset (legal review, 2026-12-07).
Nothing from coaches' uploads is used (owner decision). **The consent form below is a draft for your Italian
privacy lawyer; do not use it before they approve it.**

## 1. What to record (first set: about 40 clips, 10 to 20 seconds each)

| Dimension | Target |
|---|---|
| Players | 8 or more adults, mix of levels, left- and right-handed |
| Courts | at least 4: hard indoor, hard outdoor, clay, artificial grass (or the nearest you have) |
| Camera positions | side view 40%, behind the baseline 40%, elevated 20% |
| Frame rate | at least 8 clips each at 30, 60, 120 and 240 fps (use slow-motion mode for 120/240) |
| Resolution | 1080p (also some 720p; 4K is not needed) |
| Strokes | forehand, backhand (one- and two-handed), serve, volley, overhead, plus some shadow swings without a ball |
| Lighting | daylight, overcast, indoor light |

## 2. Per-clip rules

1. Phone on a tripod or fixed support, **not zoomed during the clip**, stabilisation off if the phone allows it.
2. Landscape. Keep the whole court side visible, or at least both baseline corners.
3. Start each session with a **court frame**: 3 seconds of a still shot where the court lines are clearly visible
   (we use it for the court taps).
4. Start each session with a **gravity test**: drop or lightly toss a ball straight up and let it fall, side-on, in
   view. We use it to check the speed math without a radar. Two drops are enough.
5. Use new, bright yellow balls where possible, and also a few clips with worn balls.
6. Do not film other people; if someone else walks into frame, redo the clip.
7. Name files `YYYYMMDD_court_view_fps_player-id_stroke_number.mp4`. Player ID is a code (P01...), never a name.
8. Keep the original files. Never edit, compress or filter them.

## 3. Radar clips (when the radar gun arrives, about two months)

On at least 10 side-view clips at 60 fps or more, note the radar reading for each shot in a sheet: file name,
shot number, km/h. Place the radar behind the player along the shot line. This is the validation step R1.

## 4. What gets labelled (our annotation tool, plan item B1)

Per frame: ball position and visibility. Per clip: hit frames, bounce frames, stroke type. On a subset: racket
keypoints. Ten percent of frames are labelled by two people to measure agreement.

## 5. Records and withdrawal (needed because of GDPR)

Keep a spreadsheet: player ID, signed form version and date, which clip files belong to that player, any
withdrawal date. If a player withdraws, we can find and delete or anonymise their clips, extracted frames and
annotations, and stop using them for training. Whether a model already trained may be kept is a question for
your lawyer (see the form, clause 5). Record the dataset version each model was trained on in
`legal/DATASET_PROVENANCE.md`, so we know what is affected.

## 6. Consent form (draft for lawyer review)

Based on the draft in the legal opinion, with these changes: adults only; each purpose is a separate tick box
(not bundled); marketing is separate and optional.

**ANGLEMOTION: PLAYER VIDEO RECORDING AND AI DEVELOPMENT CONSENT**

Data controller: [legal entity, address, privacy contact email]. A separate privacy notice (GDPR) accompanies this form.

Participant: full name ____________  date of birth ____________ (**must be 18 or older**)  email ____________  date of recording ____________

**1. What we record.** Video of me playing tennis (strokes, serves, rallies, footwork, body, racket and ball movement).

**2. Tick each use you agree to. Each is optional and independent.**
- [ ] A. Recording for AngleMotion's technical analysis (compulsory to take part).
- [ ] B. Using the recordings to **train and fine-tune** AngleMotion's own AI and computer-vision models (ball, racket and stroke detection, biomechanics). This involves extracting frames, analysing my body movement and joint positions, annotating strokes, and creating training datasets.
- [ ] C. Using the recordings to **test and validate** AngleMotion's AI models.
- [ ] D. (Separate) Using clips in advertising, social media, demonstrations or public educational material. Not included in B or C.

**3. Resulting software.** The models may become part of AngleMotion's commercial software. Taking part gives me no ownership, royalty or financial right in the software, datasets or models, unless agreed separately in writing.

**4. Storage.** Recordings, frames and annotations are stored with restricted access and appropriate security, and kept only as long as needed for the purposes I ticked.

**5. Withdrawal.** I may withdraw at any time, as easily as I gave consent, by contacting [email]. AngleMotion then stops processing based on my consent, and deletes or anonymises my identifiable recordings, frames and annotations where the law requires. AngleMotion will assess whether a trained model still contains personal data about me. A model may be kept only if it is genuinely anonymous; this is not guaranteed. Withdrawal does not affect processing done lawfully before it.

**6. Voluntary.** I can refuse without any effect on coaching or on any other AngleMotion service.

**7. Declaration.** I have read and understood this form and had the chance to ask questions. I consent to the uses I ticked above.

Signature ____________________  Date ____________

Questions for the lawyer: the wording of clause 5 against Article 17 GDPR and the research exceptions; whether
joint-position data counts as biometric data in this use; the privacy notice; whether we need a data protection
impact assessment; retention periods.
