# ADR-0023: Save to phone instead of a zip on phones

- Status: accepted
- Date: 2026-12-27
- Tasks: 1.6l, 1.6la, 1.6lb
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
