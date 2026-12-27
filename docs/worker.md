# Worker

Purpose: what the Python worker does, how it picks up jobs, and how it talks to storage and models.

## Runtime
One Python 3.12 process managed with uv (`worker/`). It runs on Railway in production (ADR-0008), built from `worker/Dockerfile` with the service root `worker`: python:3.12-slim, uv pinned, `uv sync --frozen --no-dev`, a non-root user with a home directory, and settings from Railway variables (ADR-0020). Locally it starts with `make dev` (`uv run python -m app.main`). The loop is in `worker/app/main.py`: it claims one job at a time, sleeps 3 s when idle (which also keeps the free Supabase project awake, ADR-0006), checks for stuck jobs every 60 s, and reconnects if the database drops.

## Jobs
The `jobs` table is the queue (ADR-0002). `worker/app/jobs.py` drives it with psycopg and plain SQL (ADR-0015):

| Step | What happens |
|---|---|
| claim | The oldest `queued` job with `run_after <= now()` whose type has a handler, taken with `FOR UPDATE SKIP LOCKED`. Sets `status = running`, `locked_at = now()`, `attempts + 1`. |
| complete | `status = done`, error cleared. |
| fail | The error text is stored: traceback included, NUL bytes removed, last 4000 chars kept. If `attempts < 3` the job is requeued with backoff (30 s, then 60 s), otherwise `status = failed`. |
| requeue_stuck | Jobs `running` with `locked_at` older than 10 minutes go back to `queued`, or to `failed` if out of attempts, with a note added to `error`. |

Handlers are registered in `HANDLERS` in `main.py` and receive the whole job (payload and attempts). Tests: `worker/tests/test_jobs.py` runs against the local database and covers SKIP LOCKED, backoff, max attempts and stuck jobs.

Handlers must be safe to run twice: if `complete()` fails after a handler succeeded, the job runs again once the stuck sweep requeues it.

## process_photo
`worker/app/process_photo.py`, registered in `HANDLERS` (task 1.4c):
1. Loads the photo row and only works on photos in `processing`. A missing, `ready`, `duplicate` or `failed` photo is skipped, which makes re-runs harmless. The 1.5 retry must set the status back to `processing` before it re-enqueues.
2. Downloads the original. Any unexpected error (storage, database, ...) raises so the job retries. On the last attempt the photo is also marked `failed`, so it never stays stuck in `processing`.
3. Recomputes the sha256. If it doesn't match the browser's value, the photo is marked `failed` (ADR-0014).
4. Runs `images.process`. An unreadable or oversized file marks the photo `failed` straight away, because retrying can't fix it.
5. Uploads the thumbnail to `events/<event_id>/thumbs/<photo_id>.webp`. If the row was deleted meanwhile, the thumbnail is deleted again.
   Next to it goes a 400 px grid thumbnail at `events/<event_id>/grid/<photo_id>.webp` (WebP quality 80; the event grid shows ~120 px squares, the 1000 px thumbnail stays for the viewer). It has no column: the web derives its key from `thumb_key` by replacing `/thumbs/` with `/grid/`, and falls back to the 1000 px thumbnail if it is missing. A failed grid write is logged and does not fail the photo. It is deleted with the thumbnail if the row vanished, and `purge_event` removes it with the rest of the event prefix.
6. Near-duplicates: if another `ready` photo in the event is within pHash distance 6, the new photo becomes `duplicate` with `duplicate_of` pointing at the earliest such photo. Low-detail hashes, such as flat or black frames, never match.
7. Updates the row: thumb_key, width, height, taken_at_local, taken_at_offset, phash, blur_score, and status `ready` or `duplicate`.

There is one worker, so near-duplicate marking runs one photo at a time. If two workers ever ran, two near-identical photos processed at the same moment could both end up `ready` (ADR-0016). Tests: `worker/tests/test_process_photo.py` runs against local Postgres and S3.

### Grid thumbnail backfill (1.8qb)
Photos processed before the grid thumbnail existed get one with `make backfill-grid` (local) or `make backfill-grid-prod` (production; **needs the owner's OK before it runs**). Pass `ARGS="--dry-run"` to count only, `ARGS="--event <uuid>"` for one event. For each `ready` or `duplicate` photo with a `thumb_key` and no grid object it reads the existing 1000 px thumbnail (never the original) and writes the 400 px copy. Idempotent and safe to stop and rerun; one failing photo is counted and skipped. It prints `checked / made / skipped / failed`. If a photo is deleted while it runs, the grid object it just wrote is removed again. **Deploy order:** the web half (1.8qc, PR #105), which deletes the grid copy when a photo is deleted, must be live before this worker is deployed and before any backfill runs; otherwise deleted photos can leave grid objects behind (only `purge_event` would clear them when the whole event goes). Tests: `worker/tests/test_backfill_grid.py`.

## build_zip
`worker/app/build_zip.py`, registered in `HANDLERS` (task 1.5c1, ADR-0018). Payload `{event_id}`, plus `after_delete: true` when the web queues it 60 s after a photo delete (1.6k):
1. Selects the event's `ready` photos, ordered by `created_at, id`. Duplicate, failed and processing photos are left out. No ready photos means no zip and a normal return.
2. Writes the originals, untouched, into a temp file on disk with `ZIP_STORED`, then removes the temp file whatever happens. An original missing from storage (`NoSuchKey`/404) is skipped and logged, not fatal; any other storage error raises so the job retries. Each entry is dated `taken_at_local`, else `created_at`.
3. Entry names are `original_filename`, or `photo-<id>.<ext>` if missing. `/`, `\`, control characters and leading dots are stripped, so nothing extracts as a hidden file. Case-insensitive clashes get " (2)", " (3)" before the extension. Names are capped at 255 UTF-8 bytes (stem truncated, extension kept, re-capped after the " (n)" suffix).
4. Uploads to `events/<event_id>/zips/<job_id>.zip` (multipart through `storage.put_file`), then deletes the event's other zips, except selection zips under `zips/selections/`, which have their own expiry. Re-running a job rewrites the same key, so it is safe to run twice. If a newer `build_zip` job (queued, running or done) exists for the event, the job skips publishing and pruning, checked before building and again before upload, so a retried older job never deletes a newer zip.
5. Zips are full copies of originals, so deleting a photo or an account must also delete the event's zips under `events/<event_id>/zips/` (ADR-0018). After a photo delete the web queues a delayed rebuild itself if a zip existed (1.6k).

## build_selection_zip
`build_zip.handle_selection`, registered in `HANDLERS` (task 1.6g, ADR-0018). Payload `{event_id, photo_ids, requested_by}`: a zip of the photos someone ticked in Select mode.
1. Each id is checked again here. Strings that aren't uuids are dropped, at most 500 are kept, and only photos that are `ready` **and in this event** are zipped. Ids from another event, duplicates and failed or deleted photos are left out. Upper-case ids are lower-cased first. If none qualify, nothing is published.
2. It is written exactly like `build_zip` (same names, dates, `ZIP_STORED`, temp file) to `events/<event_id>/zips/selections/<job_id>.zip`. Re-running rewrites the same key.
3. After uploading, it reads the zipped photos again. If one was deleted or stopped being ready meanwhile (its delete may have cleared `zips/` before this upload), it rebuilds without it, up to 3 times, else it deletes the zip.
4. Selection zips of the same event whose job is over 24 hours old are deleted on this build (the web side stops serving them at 24 hours). Selection zips sit inside `zips/`, so deleting a photo, which clears `zips/`, removes them too. `build_zip`'s pruning leaves them alone.

Tests: `worker/tests/test_build_zip.py` uses a throwaway event in the seeded group.

Edge cases: the event's old zips are always pruned, even when there are no ready photos to zip, so a deleted or failed set can't keep serving an old zip. If every original is missing, no empty zip is published. Entry names also lose `: * ? " < > |` and trailing dots and spaces, and reserved device names (`CON`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, also `CON .jpg`) get a `_` prefix, so Windows can extract them.

## purge_event
`purge_event.handle`, registered in `HANDLERS` (task 1.6j, ADR-0022). Payload `{event_id, photo_ids}`, queued by the web's "Delete event" about 15 minutes after the delete, so it removes whatever in-flight work wrote after the first cleanup.
1. A payload without a valid uuid does nothing. If the event row still exists, it refuses and deletes nothing.
2. If any other job for the event is still `queued` or `running` (`payload.event_id`, or `process_photo` for one of `photo_ids`), it queues a new `purge_event` 15 minutes later and stops (`postponed` counts these). After 8 postpones (about 2 hours) it purges anyway, so a job that never finishes can't hold it up for ever. `photo_ids` must be a list; entries that aren't uuids are dropped.
3. Otherwise it deletes every object under `events/<event_id>/` (originals, thumbnails, zips, selection zips), one request each (`storage.delete_keys`).

Tests: `worker/tests/test_purge_event.py` (another event's objects are kept; a live event is refused; queued or running zip jobs and running photo jobs postpone it by 15 minutes; finished jobs don't; bad ids do nothing; after 8 postpones it purges anyway; bad `photo_ids` are dropped, never split into characters).

## Image functions
`worker/app/images.py` has pure functions that take bytes and return values, with no storage or database access (ADR-0016). `process(data)` returns:

| Field | How |
|---|---|
| width, height | After EXIF rotation, i.e. as displayed |
| thumb_webp | Upright, RGB, longest side 1000 px, WebP quality 80 |
| grid_webp | Same, longest side 400 px |
| taken_at_local, taken_at_offset | EXIF DateTimeOriginal (or Digitized), and OffsetTimeOriginal converted to minutes east of UTC. Null if missing or malformed. |
| phash | 64-bit DCT perceptual hash as 16 hex characters. `hamming(a, b) <= 6` counts as a near-duplicate. |
| blur_score | Variance of the Laplacian at a 1000 px scale. Higher is sharper. |

HEIC/HEIF is decoded through pillow-heif. Unreadable bytes raise `ImageError`. Tests in `worker/tests/test_images.py` use generated JPEG, PNG and HEIC images, with and without EXIF, rotated, near-duplicate and blurred. A parametrized test also runs on every file in `worker/fixtures/photos/`, and is skipped if the folder is empty.

## Storage
`worker/app/storage.py` is the only S3 client. It uses boto3 with `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_BUCKET`, which point at R2 in production (ADR-0006) and at Supabase local storage's S3 endpoint in dev (ADR-0011). `make s3-check` runs a put/get round-trip. Checksums are sent only when the API requires them (`when_required`), because R2 doesn't accept every algorithm newer SDKs add by default (ADR-0020).

## Faces
InsightFace `buffalo_l` on CPU, only through `worker/app/faces.py` (ADR-0003). It loads only when there is face work and unloads after 5 idle minutes (ADR-0008). Task 2.1.

## Vision model
Only through `worker/app/vlm.py`, configured by `VLM_PROVIDER` / `VLM_MODEL`. It makes one call per consenting person's crop (ADR-0004). Task 3.2.

## Related decisions
ADR-0002, ADR-0003, ADR-0004, ADR-0006, ADR-0008, ADR-0011, ADR-0015, ADR-0016, ADR-0022
