# Architecture

Purpose: how the pieces of the app fit together and where each responsibility lives.

## Overview
Afters has three parts (ADR-0001):

- **Home** (`/`) sends a signed-in user into their group (one group: the newest event with photos, else the group page; `web/lib/landing.ts`), a list of groups (several), or "Start a group" (none); signed-out visitors go to `/signin`.
- **Web** (`web/`, Next.js on Vercel). Handles the UI, sign-in, and short server routes such as issuing presigned URLs. It never processes images.
- **Supabase** (Postgres + pgvector + Auth). Holds all data, including the `jobs` table that runs background work (ADR-0002).
- **Worker** (`worker/`, Python on Railway). Does all image and ML work: thumbnails, EXIF, hashes, faces and vision-model calls. It polls `jobs` (ADR-0008).

Photos live in object storage reached through the S3 API: Cloudflare R2 in production (ADR-0006), and Supabase local storage's S3 endpoint in dev (ADR-0011). Browsers upload and download directly with presigned URLs, so photo bytes never pass through Vercel.

```mermaid
flowchart LR
  B[Browser] -- pages, API --> W[Next.js on Vercel]
  B -- presigned PUT/GET --> S[(R2 / local S3)]
  W -- auth, rows, presign --> DB[(Supabase Postgres + pgvector)]
  W -- insert job --> DB
  K[Python worker on Railway] -- poll jobs SKIP LOCKED --> DB
  K -- originals, thumbs, zips --> S
  K -- per-person crops --> V[Vision model API]
```

## Uploading photos
Originals go from the browser straight to storage (ADR-0006, ADR-0011, ADR-0014):
1. Before reading a file, the browser runs the same `validateFile` rules (type, size, and a filename of at most 255 characters with control characters stripped) and rejects bad files locally. It then hashes each file (sha256) and calls `POST /api/uploads/prepare`. As the user (RLS), the route checks the event is visible, accepts only JPEG, PNG, WebP, GIF, HEIC/HEIF, AVIF and TIFF (or an empty type with a `.heic`/`.heif` name), rejects videos, SVG, other types and files over 50 MB (rules in `web/lib/upload-rules.ts`, shared by both routes and unit-tested), skips sha256s the event already has, and returns a presigned PUT URL for `events/<event_id>/originals/<uuid>.<ext>` (valid 10 minutes).
2. The browser PUTs the file with the same Content-Type, showing progress. Three files upload at a time. The uploader (`web/app/events/[id]/uploader.tsx`) shows done / skipped / failed per file, with Retry.
3. The browser calls `POST /api/uploads/complete`. The route checks with `HEAD` that the object exists and has the stated size, inserts the `photos` row as the user (status `processing`), then inserts the `process_photo` job with the service role. A unique violation on `(event_id, sha256)` is reported as skipped; any other unique violation (such as a reused `storage_key`) is a 409 (ADR-0014). If the job insert fails, the photo row is deleted so a retry starts clean.
Failure handling (1.8h fix PR 3):
- **No endless uploads:** a PUT is aborted when it makes no progress for 60 s (a slow connection that keeps moving is never cut off), and once the whole file is sent, when storage gives no reply within 30 s. The prepare and complete calls time out after 30 s. A timed-out row shows "Failed, the upload timed out" with Retry.
- **Expired session:** a 401 shows "Failed, signed out" with a **Sign in again** link to `/signin?next=/events/<id>`, instead of a Retry that can't work.
- **Server errors:** storage faults and transient database errors return JSON 503 "Storage is busy. Please retry." An RLS refusal is a 403. Data and constraint errors (Postgres classes 22 and 23) are 400 and 409, because retrying won't help. A failed job insert is a 503.
- **While uploading:** leaving the page asks first (`beforeunload`). Closing the panel keeps uploads going, and a small pill stays at the bottom right and reopens it: "Uploading N…" while files are still going, or "N need a retry" once any failed (failures take precedence).
- **Offline (1.8i):** when the browser fires `online`, rows that failed with a network error, a timeout or a busy server (503) retry by themselves (3 at a time; a row already queued is never started twice). Signed-out rows (401) and rejected files are left alone. With 2 or more failed rows that can be retried (the same kinds; not 4xx refusals), a **Retry all** button appears. The heading says "N didn’t upload" when rows failed (not "Upload finished"), and the overall bar counts only done and skipped rows (failed rows are 0%; rejected files are left out). Once the whole file has been sent, the stall timer is replaced by a 30 s reply timer, so a slow reply isn't reported as a stall but a reply that never comes still ends as a timeout. On phones the full-screen panel is a dialog that keeps focus, and its summary is announced politely.

An object whose `complete` never arrives, that turns out to be a duplicate, or that a Retry replaced stays in storage with nothing pointing to it. A cleanup job is planned (ADR-0014).

## Viewing and downloading
- The event and group pages run their independent Supabase reads together with `Promise.all` (event page: event, attendees, uploaders, photos; group page: the group with its invite code, members, events), so a load costs one round trip instead of four to six; error handling and `notFound()` are unchanged. The event page (`web/app/events/[id]/page.tsx`) reads photos as the user (RLS, ADR-0013), hides `duplicate` ones, and presigns a GET for each `ready` thumbnail through `web/lib/storage.ts` (ADR-0006). Thumbnail links are signed at the start of the UTC hour and valid for 2 hours, so the URL is stable within the hour and the browser caches it (ADR-0017). `grid.tsx` shows the grid in film strips, and `viewer.tsx` the full-screen photo viewer (ADR-0019). Opening the viewer pushes one history entry so Back closes it (Close, Escape and a delete pop that entry again; moving between photos adds none), and a mostly horizontal swipe of 50 px or more on the photo moves to the next or previous one (no pinch-to-zoom). The group name in the sidebar, the phone top bar and the menu links to the group page. While any photo is `processing` (or a zip is being made), it refreshes the page every 3 s so thumbnails appear. The refresh pauses while the tab is hidden and catches up as soon as it is shown again. The uploader also calls `router.refresh()` (debounced, once per burst) after a file finishes, so new photos show up without a reload.
- "Download original" links to `GET /api/photos/<id>/download`. People tap this link, so the route never returns JSON. Signed out, it redirects to `/signin?next=/api/photos/<id>/download` without looking anything up, so a stranger can't learn whether a photo exists; after signing in, the same link runs again under RLS. When RLS hides the photo or it is deleted, it redirects to `/events/<eventId>?error=download` (the event id is read with the service role only to build that redirect), or to `/` if the photo no longer exists (a non-member sees the event's 404 page and never gets a storage URL). A presign error redirects the same way. Otherwise it redirects to a 60-second presigned GET signed now (ADR-0017). The event page shows "That download isn’t available any more. Try again, or reload the page." for `?error=download`. The URL carries the original filename as `Content-Disposition: attachment`.
- Retry is a server action on the event page. It checks the user can see the photo, then, with the service role, resets a `failed` photo (or a `processing` photo with no queued or running `process_photo` job) to `processing` and enqueues a new job. Anything else is a no-op. Double clicks are guarded in the grid with `useFormStatus`, which disables the button while its request is in flight; a second job would be harmless anyway, since the worker skips it. "Stuck? Retry" shows only after the latest `process_photo` job for the photo has been `processing` for 2 minutes (ADR-0017). Any group member may retry (ADR-0017). A signed-out or expired session is sent to `/signin?next=/events/<id>`, not a 404. Only a failed job insert rolls the photo back to `failed` (so Retry shows again), and the rollback is conditional on the photo still being `processing`, so it can't overwrite a concurrent retry. A failed status reset leaves the old status as it was. Both redirect to `?error=retry`, as does a database error on the visibility read (a real "not found" is still a 404). The page shows "Couldn’t retry that photo. Please try again." Each failed tile's Retry button and each "Stuck? Retry" button carries the filename in its accessible name (a visually hidden suffix), so several tiles can be told apart.

### Deleting a photo
- `deletePhoto` is a server action on the event page, shown as a two-step "Delete photo" → "Really delete?" button in the photo viewer (with "Keep it" to cancel), and only to the uploader. The row is deleted as the user, so the RLS policy `photos: uploader deletes` is the authoritative check (ADR-0013). If no row was deleted (already gone, or refused), the user goes quietly back to the event and nothing else happens. If the delete itself returns an error, the action redirects to `?error=delete` and the page shows "Couldn’t delete that photo. Please try again."
- Photos that were near-duplicates of it (`status = 'duplicate'`, `duplicate_of` = this photo) are re-evaluated with the service role. They are found after the delete as photos in the event with `status = 'duplicate'` and `duplicate_of` null, because the FK has just nulled the pointer (so a duplicate marked mid-delete can't be stranded). The earliest by `created_at, id` becomes `ready`, and the others point at it (ADR-0016).
- If a `build_zip` job for the event is queued or running, a fresh `build_zip` is enqueued (without `requestZip`'s pending check). An in-flight build may already have read the deleted photo and will upload a zip containing it; the fresh job runs after it, sees only the remaining photos, and its cleanup deletes the stale zip. Until the fresh job is done, nothing is served (see Download all).
- Then the original, the thumbnail and everything under `events/<id>/zips/` are deleted from storage (ADR-0018). `deletePrefix` in `web/lib/storage.ts` refuses any prefix that isn't an event's zips folder. Storage errors are logged and don't undo the row delete; orphaned objects are acceptable (ADR-0014). If the photo row vanished while the worker was processing it, the worker deletes the thumbnail it just uploaded (`worker/app/process_photo.py`), so a mid-processing delete leaves no orphaned thumbnail.

### Download all
The zip is built by the worker, never by a Vercel function (ADR-0018).
- `requestZip` is a server action on the event page. It first checks the user is signed in (otherwise it redirects to `/signin?next=/events/<id>`), then, as the user through RLS, that the event is visible. Then, with the service role, it enqueues `build_zip` `{event_id}`, unless a `build_zip` job for the event is already queued or running and under 10 minutes old (a job older than that is stuck, see below). A database error on the visibility read redirects to `?error=zip`; a real "not found" is a 404. The check and the insert are separate steps, so a double request could still enqueue two jobs. The Download all, Make a new zip and Try again buttons are disabled while their request is in flight, which prevents most double clicks. A double request that gets through is harmless, because the second run just rebuilds the zip and only the newest zip is kept. If the job insert fails, `requestZip` redirects to `?error=zip` and the page shows "Couldn't start the zip. Please try again."
- `zipState`, read on the server after the RLS check, looks at the latest `build_zip` job for the event, of any status. Only that job decides:
  - queued or running → **preparing**. The actions bar shows a disabled "Making zip" button and "You can leave this page." The page refreshes every 3 s (not while the tab is hidden).
  - done, and `events/<id>/zips/<job_id>.zip` exists in storage → **ready**. The bar shows "Download all (zip)" and "Make a new zip". `zipState` also counts the event's `ready` photos created after that job's `created_at` (`newer`). The jobs table has no result field, and a zip is never rebuilt on its own, so this count is the honest signal; deleted photos remove every zip (ADR-0018), so only additions matter. It is counted from the photos the page already reads as the user, so it needs no extra query. It is approximate both ways: a photo still processing when the zip was requested but ready later is not counted, and a photo uploaded just after the request can already be in the zip yet still be counted (the worker reads ready photos when the job runs). Either way the zip is never wrong about what it contains.
  - ready with `newer > 0` → **stale** (a display of the ready state). The bar says "This zip is missing N newer photos." and **Make a new zip** becomes the main (red) button, Upload photos turns secondary, and "Download all (zip)" stays as a quiet underlined link (an older zip is still useful). Nothing is rebuilt automatically.
  - Phone layout (390 px): the note line comes first, the buttons never wrap (`whitespace-nowrap`, tighter padding), and the quiet links ("Make a new zip" when fresh, "Download all (zip)" when stale) sit on their own full-width 44 px row.
  - queued or running for over 10 minutes (`created_at`, or `locked_at` once running) → **stuck**. The bar shows "Taking a while. Your photos are fine." and a "Try again" button that calls `requestZip`, which then enqueues a new job. The page stops refreshing in this state.
  - failed → **failed**. The bar shows "The zip didn’t finish. Your photos are fine." and a "Try again" button that calls `requestZip`.
  - anything else → **none**. The bar shows the "Download all" button, or "Nothing to download yet" if the event has no ready photos.
- `GET /api/events/<id>/zip` never returns JSON. Signed out, it redirects to `/signin?next=/events/<id>`; when RLS hides the event (a real null), to `/`; when the event read itself errors, to `/events/<id>?error=download`; when the latest `build_zip` job (any status) is not `done` with its zip present, or storage errors, to `/events/<id>?error=download`. An older finished zip is never served while a newer job is pending, because it may still contain a deleted photo. Otherwise it redirects to a 60 s presigned GET named after the event title.

### Select photos (1.6g)
A zip of just the photos someone ticks, built by the worker like Download all but kept apart from it (ADR-0018, docs/worker.md "build_selection_zip").
- **Select mode:** "Select" above the grid (`grid.tsx`) turns tapping a ready photo into ticking it (`aria-pressed`, a tick badge and a red frame) instead of opening the viewer. A bar fixed at the bottom shows "N selected", **Download N photos** (a `SubmitButton`) and Cancel. Cancel, Escape and a successful request leave Select mode and clear the ticks. A ticked photo that is deleted or stops being ready drops out.
- **`requestSelectionZip`** (server action, `page.tsx`) reads the ids from the form (`web/lib/selection.ts` `parseSelection`: uuids only, deduplicated, at most 500). It keeps only ready photos of this event that the user can see (RLS), then enqueues `build_selection_zip` `{event_id, photo_ids, requested_by}` with the service role and redirects to `?selection=<job id>`. Any failure redirects to `?error=selection` ("Couldn’t start that download").
- **`?selection=<job id>`** shows that job's state above the grid, but only if the job is this user's and this event's: "Zipping your N photos…" (the page refreshes every 3 s), then "Your N photos are ready" with **Download N photos (zip)**, or failed, "aren’t available any more" (none qualified, or a photo was deleted, which clears `zips/`), or "expired" after 24 hours.
- **Download:** `/api/events/<id>/zip?job=<id>` serves it only to the requester, for that event, once done, while under 24 hours old, and while the object exists, as a 60 s presigned GET named "<event> (N photos).zip". Anything else redirects to `?error=download`. Without `?job` the route is Download all, unchanged.

## Look and navigation
The web app follows the contact-sheet design in `docs/design.md` (ADR-0019). Colours and type are Tailwind `@theme` tokens in `web/app/globals.css`. All film-strip drawing is in one `FilmStrip` component, and `FILM_GRID` in `web/lib/config.ts` switches the event grid between film strips and a plain grid. "Who was there" on an event is everyone with a photo in it plus everyone in `event_attendees`. The "+ I was there too" link is only for people with neither (ADR-0019).

### Full-screen views (one shared helper)
The photo viewer, the phone upload panel and the slide-in menu all use the `useFullScreen` hook (`web/components/use-full-screen.ts`), so they behave the same: opening pushes one history entry and Back closes the view; a programmatic close goes back once, and a second close while that is still going back is ignored (a double tap or double Escape never leaves the page); Escape closes; focus moves in on open, Tab and Shift+Tab stay inside, and focus returns to the opener (or, if that is gone, such as the tile of a photo just deleted, to a fallback: the first remaining tile, or Upload photos); Tab skips elements hidden by CSS; the page behind does not scroll. A link in the menu closes it through history first and then navigates, so no stale entry is left. The viewer's arrows and swipes add no history entries. The desktop upload panel is a non-modal corner panel and does not use the hook; while the Upload photos and Download all buttons are in view beside it, its height is capped so it stops below them (bug-bash bug 10). In the viewer, "Really delete?" takes focus when it appears and Keep it returns focus to "Delete photo". The menu button has `aria-expanded`. "Copy invite link" shows the link in a selected read-only field when the clipboard is refused, and "Send a new code" announces "New code sent to {email}" (`role="status"`). The sign-in code box is focused when the code step opens. Closing the phone upload panel only hides it; uploads carry on and the pill shows.

### Read errors and error banners (1.8h)
- Pages that read as the user (`/groups/<id>`, `/events/<id>`, the group shell) use `web/lib/read.ts`: a real read error throws, so it reaches `web/app/error.tsx`, which shows "Couldn’t load this page just now." with Try again and a link home. It never shows the raw error and only logs the digest. `notFound()` is kept for a real null and for Postgres invalid input (`22P02`, such as a non-uuid id in the URL). A read error is never shown as a 404 or as an empty list.
- `?error=` messages are rendered by `web/components/error-banner.tsx`, which removes the `error` param from the URL on every render where it is present (path and other params kept), so a reload or Back doesn't show the message again. It stays on screen until the next navigation.

## One external service per module
| Service | Module |
|---|---|
| Object storage | `web/lib/storage.ts`, `worker/app/storage.py` |
| Face model | `worker/app/faces.py` |
| Vision model | `worker/app/vlm.py` |
| Email | Supabase Auth SMTP settings only |

## Local development
`make env` writes `.env` from `supabase status`. `make dev` starts Supabase, which includes the local S3 endpoint, then the web dev server and the worker. `make test` runs Vitest, Playwright and pytest.

## Production
Stage 1 (ADR-0020): the site is on `https://afters-beta.vercel.app` (Vercel, root `web`, production builds only), the database and auth are on hosted Supabase (London), photos are in the R2 bucket `afters-photo`, and the worker runs on Railway from `worker/Dockerfile`. Stage 2 (1.8c) adds the domain and an SMTP provider. Production commands read `.env.production` through `scripts/with_prod_env.py` and never print values:
- `make deploy-db` pushes `supabase/migrations` (no seed).
- `make r2-cors` sets upload CORS for `PUBLIC_APP_URL`, or prints the JSON to paste in Cloudflare.
- `make smoke` signs in with an admin-generated code, uploads a generated PNG, waits for the worker's thumbnail, downloads it and checks the sha256, then times the signed-in pages (`/`, the group page, the event page): 6 full loads each, the first ignored, and the run fails if any median is over `SMOKE_SPEED_LIMIT_MS` (default 1000 ms). Then it cleans up.
- `make allow-group-creator` puts SMOKE_TEST_EMAIL's existing account on the group-creator allow-list (ADR-0021).
- `make signin-code` prints a 6-digit code for the owner in stage 1. On the sign-in page, tap "I already have a code" (no email is sent), then run it and type the code.

## CI
`.github/workflows/ci.yml` runs one job, `test`, on every PR and on every push to main. It starts Supabase (local S3 included), writes `.env` with `scripts/make-env.sh`, then runs `make install` and `make test`.

## Development workflow
Each task gets one PR. Sonnet implements most tasks, and Opus orchestrates and implements `{opus}` tasks (ADR-0005). Opus reviews risky PRs and Sonnet reviews the rest (ADR-0010). See CLAUDE.md.

## Related decisions
ADR-0001, ADR-0002, ADR-0005, ADR-0006, ADR-0008, ADR-0010, ADR-0011, ADR-0013, ADR-0014, ADR-0017, ADR-0018
