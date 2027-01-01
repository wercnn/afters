# ADR-0024: One download button on computers

- Status: accepted
- Date: 2026-12-31
- Tasks: 1.8y (1.8ya, 1.8yb)
- PRs: 1.8ya, 1.8yb (open, waiting for the owner's look at laptop size)
- Docs affected: docs/design.md, docs/architecture.md, docs/auth-and-privacy.md
- Amends: ADR-0018 (zips), ADR-0023 (computers only; phones unchanged)

## Context
On a computer, downloading took several separate controls:
- "Download all N photos";
- a zip state machine shown in the action bar: "Zipping…", then "Save N photos (zip)" with "Made 14:05" and "Make a new zip", plus a stale warning;
- person zips and Select zips, kept in the address bar (`?selection=<job>`), each with "Choose again";
- a separate download button in the Select bar.

Each press made you wait, and then come back and press again. The owner chose the "One button" side of the mock-up (https://claude.ai/artifact/QgAFG6Lz5XdeuQXpDtPiSY), with one change: ticking a single photo must not make a zip (owner decision C, 27 Dec).

## Decision
**One button** in the action bar follows what is shown:
- the whole event: "Download 46 photos";
- one person: "Download Mia’s 12 photos" / "Download your 12 photos";
- the ticked photos in Select mode: "Download 3 photos";
- one photo: "Download photo". This covers a single ticked photo, a person with one photo, and the viewer's button.

**One press:**
- One photo: a plain link to `/api/photos/<id>/download` (the original, never a zip).
- Two or more:
  1. The press calls one server action, `requestDownload(eventId, scope)`, where scope is "all" or a list of photo ids.
  2. It returns either a ready URL, which the browser goes to straight away, or a job id.
  3. With a job id the button reads "Preparing 46 photos…". The page polls `downloadStatus(eventId, jobId)` every 2 s while it is open.
  4. When the zip is done, the browser goes to the zip URL by itself. The button keeps its label ("Download 46 photos") and swaps its download arrow for a ✓; if the browser blocked the automatic start, one more press gets the same file. Amended (1 Jan, owner): no "Ready" wording, the ✓ shows it; both buttons keep one fixed width on a computer, so the "Photos by" row never moves, and the buttons sit on that row, bottom edges lined up.

**Reuse, never stale, never a deleted photo:**
- "All" reuses the event's latest `build_zip` if it is done, stored, and includes every ready photo. Otherwise it enqueues a new one (or joins one already in flight) without asking.
- A list reuses this user's newest `build_selection_zip` for exactly the same photo set if it is done, stored and under 24 h old. Otherwise it enqueues one.
- Deleting a photo already removes every zip under the event (ADR-0018), so a zip that contains a deleted photo can't be reused.

**Closed page:** if the page was closed while preparing, the next press finds the finished zip through the same reuse lookup and downloads at once.

**Messages that stay:**
- failed: "The zip didn’t finish. Your photos are fine." The button stays, so pressing again retries.
- taking too long: after 10 minutes pending, "Taking a while. Your photos are fine."
- too many: over 500 for a person or a selection, a disabled "Too many to zip at once (500 max). Use Select." Everyone has no cap, as before.

**Removed:**
- "Make a new zip", "Save N photos (zip)", "Made HH:MM" and "Choose again";
- the Select bar's own download button. Amended (31 Dec, from the mock-up): on a computer the whole bottom Select bar goes; the top button follows the ticks (with nothing ticked, a disabled "Tick photos to download") and Cancel replaces Select above the grid. Select mode stays on after a download of ticked photos, so the button (with its ✓) can be pressed again (an exception to App rule 5). **Amendment (1 Jan, owner, from a mock-up): that exception is removed.** After the ✓ (3 s), the ticks clear and Select ends, on a computer as on a phone; a failure keeps the ticks. Phones keep their bottom bar;
- the `?selection=` address state.

**Always in view:** on a computer the action bar sticks to the top of the page while scrolling, so the button is there after ticking photos far down. Amended (1 Jan, owner): the bar no longer sticks. Stuck, it carried its page-coloured box over the photos. The owner picked "don't stick" over a full-width strip and over floating buttons, with the buttons staying where they are (1.8yf). Phones keep their bottom bar and Save to phone (decision D).

**Phones:** unchanged (ADR-0023, as amended by 1.8w).

## Alternatives considered
- Keep the address-bar selection state (`?selection=`). It made "Choose again" necessary, and it goes stale as soon as the ticks change. Asking the server by photo set covers the closed-page case without it.
- Let the worker serve single photos as zips too: simpler code, but the owner ruled it out.
- Server push (Realtime) instead of polling: one more moving part. A 2 s poll is enough, and it only runs while preparing.

## Consequences
- A zip may still take minutes for large events, and the wait is the same as before. The difference is that people don't have to come back and press again while the page stays open.
- Every press of a person or Select download for an unchanged set reuses the same zip for 24 h, so the worker's load goes down.
- Some browsers may block a download started without a press. The ✓ button covers that with one more press.

## Amendment (1 Jan, owner): the final button
This replaces the labels and states above where they differ. Options pages:
- https://claude.ai/artifact/FX6vnW2ghW2EeMgFu4PHfg (the button);
- https://claude.ai/artifact/J9pGQn6yPy31xrnh2K8TtX (phone and laptop);
- https://claude.ai/artifact/GW52obvGqtwX5mXju2eFj9 ("done", option B).

- **Label:** what it does and how many, with no names and no "photos" (so it still reads right once videos arrive): `Download (20)`, `Download (12)` in a person's filter, `Download (3)` for ticked photos, `Download (1)` for one photo (still the photo itself, never a zip). With nothing ticked, a greyed-out `Download (0)`. Screen readers get the full meaning ("Download Mia’s 12 photos").
- **Size:** the button is always sized for a 3-digit count, so it never changes width when the filter, the ticks or the state change.
- **Working:** the words stay the same. The button fills left to right on an estimate from the photo count. This is a guess, not the worker's real progress, so no database change is needed. It stops short of full until the zip is ready, then jumps to full.
- **Done:** the download starts by itself and the arrow becomes a ✓ for 3 seconds, then goes back to normal. Pressing again gets the same file at once.
- **Problems:** a short line next to Select, never inside the button.

**Phones** get the same standard in a follow-up (1.8yc): `Save (20)` on an iPhone or iPad, `Download (20)` on Android. The fill there is exact, because the phone fetches each photo itself. **Amended (1 Jan, owner): phones no longer remember saves.** There is no `Save (5)` and no "save them again?" question; pressing always saves what is shown or ticked, and the `saved-photos` localStorage memory is gone. Batches of 30 on an iPhone read `Save (31–60)`.
