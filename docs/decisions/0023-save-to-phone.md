# ADR-0023: Save to phone instead of a zip on phones

- Status: accepted
- Date: 2026-12-27
- Tasks: 1.6l, 1.6la, 1.6lb, 1.8w (amendment)
- PRs: #99 (device test page), #113
- Docs affected: docs/design.md, docs/architecture.md

## Context
On an iPhone a zip lands in Files, not Photos, and has to be unpacked by hand. The owner asked for photos to go straight into Photos, two taps at most, and noted that a phone has little room for buttons. The owner's iPhone test on `/lab/save-test` (1.6la) saved 5 and 30 test photos in one share sheet (about 2–3 MB each). No Android was available, so Android was not tested (owner: skip the test, fall back safely). A browser opens the share sheet only straight after a tap, and holds every shared file in memory.

## Decision
On a phone (below 1024 px) the bottom bar is one row: a square "+" for Upload and "Save N photos to your phone" (or "Save Mia’s N photos", or "Save N photos to your phone" for the ticked photos in Select mode). There is no zip on a phone. The originals are fetched through the existing access-checked download route and handed to `navigator.share({ files })` in batches of up to 150 MB and 30 photos (`web/lib/save-batches.ts`; a photo of unknown size counts as 8 MB). One tap fetches batch 1 and opens the share sheet straight after; if the fetch outlasted the tap (the browser refuses with NotAllowedError) the button asks for one more tap. Each further batch is one tap. (Owner pick 1, 27 Dec; considered: always two taps, fetching while ticking, small rounds.) Where the browser can't share files (`navigator.canShare` refuses a test JPEG), or refuses a real batch (checked with `canShare` before each share), or the share fails other than by cancelling, the photos download one by one instead, from that batch on. When everything is saved the button reads "✓ Saved all N · save again" (owner pick A: show it's done where it happened), remembered in this phone's localStorage by photo id; if only some are saved (a refresh halfway, or a later upload) the button offers "Save the other N photos", so nothing is saved twice. Select mode is the exception on purpose: it saves exactly the ticked photos (again, if they were saved before), then ends. Computers keep the zip unchanged.

## Alternatives considered
- Keep the zip on phones as a second button or a link — the owner wanted it gone: it takes room and a zip is awkward on a phone.
- A fixed batch of 20 photos — full-size digicam JPEGs vary a lot in size; a size cap keeps memory bounded with fewer taps for small photos.
- One share sheet for everything — hundreds of MB in memory; likely to fail on older phones.
- Proxy the files through our own server — Vercel response limits and bandwidth; the browser already may fetch from R2 (its CORS allows GET).
- Tick marks on saved photos and "Save 3 new" (option C) — the owner preferred the simpler button state (A).

## Consequences
- Two taps for up to ~150 MB, one more per further batch. Batch limits are untested on real Android and on very large digicam files; if a share sheet fails with many large files, lower `SAVE_BATCH_BYTES`.
- HEIC originals are shared as HEIC (fine on iPhone; an Android browser that refuses them falls back to downloads).
- "Saved" is per phone and per browser; clearing site data shows Save again. It is a convenience, not a record.
- The 500-photo zip cap applies on computers only; a phone saves any number in batches.

## Amendment (1.8w, 27 Dec): by device, not width
Owner decision A. Width was a guess at the device: a sideways iPad got the zip and a narrow laptop window got "Save to phone". The device now decides, in one place (`web/lib/device.ts`, used through `ByDevice` / `useSaveMethod` in `app/events/[id]/by-device.tsx` by the action bar, the Select bar and the viewer). Layout still follows width.
- iPhone and iPad: the share sheet into Photos, as above. iPadOS Safari reports a Mac, so a "Macintosh" with more than one touch point counts as an iPad (no Mac has a touch screen).
- Android: plain downloads from the first tap ("Download 6 photos", "Download photo"), no share sheet: its share sheet often has no plain save, while downloads land in the gallery. **Not tested on a real Android phone.**
- Computers, at any window width: the computer download (zip, or the original in the viewer).
- Before hydration the page can't know the device and falls back to width, as before; both sides stay mounted, so the correction remounts nothing.
- A download is never called "Saved": it ends on "Download started". When an iPhone or iPad falls back to downloading (no share sheet for files, refused files, a failed share), the button says "Download started (in Files)" and the status line says the photos went to Files, not Photos. Downloads aren't remembered as saved, so the button offers them again.

Alternatives: a server-side guess from the User-Agent header (can't see an iPad's touch screen, so it would still need the client check); `pointer: coarse` media queries (true on touch laptops too).

**Amended (1 Jan, ADR-0024):** the button wording above and the "remembered in localStorage" behaviour (`Saved all N`, offering only the rest) are gone; phones follow the computer's button and remember nothing.
