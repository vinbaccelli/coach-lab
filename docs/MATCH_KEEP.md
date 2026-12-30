# A match is not lost at a reload (2026-12-25)

Switch: **OFF** for the manual recorder (`MANUAL_KEEP_ON` in `lib/match/manualDraft.ts`); to try it: `/match-report?try=match`. The match page is behind `?try=match` as before.

## What was lost before
| | manual recorder (`/match-report`) | match page (`/match`) |
|---|---|---|
| score, points, half-entered point, notes, server, format, names | **everything**, at a reload, a closed tab, a crash: only React state (`components/ManualMatchRecorder.tsx:88-179`), nothing written until "Save to report" at the end | nothing: written after every tap (`lib/match/matchStore.ts` `saveMatch`) |
| statistics | with the points (computed from them) | nothing (computed) |
| strokes, places read from the pictures | does not exist there | the point being read at that moment; points already read are kept |
| time of each point | never recorded | in the video's time |
| where the user was in the video | - | lost |
| a full disk | not noticed | said, but nothing more was kept |
| a recorded video | **no video is recorded there** | **no video is recorded there**: a file is opened |

**The recorded video.** Neither page has a video recorder, so there was nothing to save in pieces and none was built. The app's screen recorder
(`components/ScreenRecorder.tsx:352` and `:504`, pieces every 250 ms) and the one in the analysis page (`app/analysis/page.tsx:2227`, no pieces) hold the recording in
memory only: a crash loses it. They are outside this job (analysis page untouched). Ball places and player positions exist only on the match page.

## Now
- `lib/match/keep.ts`: every change is written twice, to localStorage at once and to IndexedDB (much more room). Reading takes the newer copy. Only when both refuse,
  the page says that the match cannot be saved. Nothing is deleted unless the user asks.
- `lib/match/manualDraft.ts`: the recorder's state, format 1, everything optional. The score is counted again from the points. A point that cannot be read: the points before
  it are kept, the rest is reported; no score is invented. A newer format is refused with a line and a Delete button.
- Manual recorder: "Continue the match from 15:20?" with Continue / Delete, also in the middle of a point. Start time and the time of each point are kept.
- Match page: "Continue the match from 15:20?"; the same video opened again stands at the same point and moment.

## Not proven here
- **Safari on an iPhone.** Chromium in the shape of an iPhone 13 is not Safari. Safari may clear a site's storage after 7 days without a visit; in a private window everything goes when it is
  closed; it can close the database of a page in the background (the code opens it again, tried only with a pretend one).
- A phone that loses power: the browser decides when its storage reaches the disk.
- Two phones: a match lives on one device.
- With two tabs and a full localStorage the tabs do not follow each other: the later save counts.
