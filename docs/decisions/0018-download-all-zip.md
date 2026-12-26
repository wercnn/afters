# ADR-0018: "Download all" is a worker-built zip in storage

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.5c1, 1.5c2, 1.6d1, 1.8h, 1.6g
- PRs: #19, #20, #21, #28, #58, #69
- Docs affected: docs/worker.md, docs/architecture.md

## Context
Friends want every original from an event in one go. An event can be hundreds of photos and a GB or more of originals, which is far beyond what a Vercel function should stream (ADR-0001, ADR-0006). The worker already has storage access and a job queue (ADR-0002).

## Decision
- The "Download all" button enqueues a `build_zip` job with payload `{event_id}`. A member requests it; the RLS check happens on the web side (1.5c2). The web side doesn't enqueue another one while a `build_zip` job for that event is queued or running.
- **Stuck zips (1.8h, PR #58):** a `build_zip` job that has been queued or running for more than 10 minutes counts as stuck. Its age comes from `created_at`, or from `locked_at` once running, the same 10 minutes after which the worker requeues a stuck job (ADR-0015). The page then shows "Taking a while. Your photos are fine." with Try again, and `requestZip` may enqueue a new job even though the old one is still pending. The older job then skips publishing when it finishes, because a newer job exists (see below), so only the newest zip is ever served. A job the worker requeues keeps its old `created_at`, so it can show "Taking a while" straight away; Try again then adds a redundant job, which is harmless.
- The worker builds `events/<event_id>/zips/<job_id>.zip` from the event's **`ready`** photos only. Duplicates (hidden in the grid, ADR-0016), failed and still-processing photos are left out.
- Entries are the originals, untouched, stored without compression (`ZIP_STORED`), because JPEG and HEIC are already compressed. Entry names are `original_filename`; clashes get " (2)", " (3)" and so on before the extension. Path separators and control characters are stripped.
- The zip is written to a temporary file on disk, not held in memory, then uploaded with a multipart upload. Peak memory stays roughly flat whatever the event's size (ADR-0008).
- The worker always deletes the event's older zips, even when there is nothing new to zip. Only the newest is kept, so a set of photos that were all deleted or failed can't keep being served from an old zip.
- No empty zip is ever published: an event with no ready photos, or one where every original is missing, gets no zip. The web side shows "Nothing to download yet".
- Entry names are made safe to extract on Windows too. The characters `: * ? " < > |` are stripped, trailing dots and spaces are removed, and reserved device names (`CON`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`) get a `_` prefix, also when spaces come before the first dot (`CON .jpg` becomes `_CON .jpg`). Names are capped at 255 bytes of UTF-8: the stem is truncated (never mid-character) and the extension kept, and the cap is applied again after adding " (n)".
- Downloading goes through an access-checked route that redirects to a 60 s presigned GET (as in ADR-0017), named after the event title.

- **Selection zips (1.6g).** "Download N photos" in Select mode enqueues a separate job type, `build_selection_zip`, with payload `{event_id, photo_ids, requested_by}`. No migration is needed: `jobs.type` is free text and the payload is JSON.
  - The web side keeps only ids that are ready photos of the event visible to the user (RLS). The worker checks each id again against the event and the `ready` status, so a forged id from another event is never zipped.
  - It is stored at `events/<event_id>/zips/selections/<job_id>.zip`, keyed by its job. **It is never served as the event's "Download all"**: that still reads only `build_zip` jobs, and `build_zip`'s pruning skips `selections/`.
  - It is served through the same access-checked route with `?job=<id>`: only to the person who asked (`requested_by`), only for that event, only once its job is done, and only for 24 hours. The worker deletes the event's selection zips older than that.
  - Because it sits inside `zips/`, deleting a photo (which clears `zips/`) removes every selection zip of the event too. A build already running can still upload after that clean-up, so after uploading the worker checks that every zipped photo is still a ready photo of the event. If one isn't, it rebuilds without it (up to 3 tries, then publishes nothing). A delete after that check runs its own clean-up after the upload. Either way, no selection zip keeps a deleted photo. Deleting an account (2.5) must delete the same `zips/` prefix, as it already must for "Download all".
  - Expired selection zips are pruned on the event's next selection build. Until then they sit unserved in storage, like a stale Download all zip.

## Alternatives considered
- Streaming the zip from a Vercel function. It hits time and memory limits and pays for egress twice.
- Zipping in the browser (for example with JSZip, fetching every original). It's slow and memory-hungry on phones, and adds a dependency.
- Including duplicates. People asked for "the photos", and near-identical extras are hidden in the grid too.

## Consequences
- **A zip is a copy of originals, so deleting must delete zips too.** Deleting a photo (task 1.6) deletes every zip under that event's `zips/` folder. Deleting an account or turning off face matching (task 2.5) deletes the zips of every event that contained that user's photos. Otherwise a deleted photo could still be downloaded from an old zip. The next "Download all" rebuilds the zip without it.
- A photo whose original has gone missing from storage is skipped and logged, so one missing file doesn't fail the whole zip.
- A zip is a snapshot: photos added later need a new zip, and the web side offers to rebuild. The worker needs temporary disk space about the size of the event's originals. Railway's ephemeral disk is enough at friend scale.
- **The web side serves only the latest `build_zip` job's zip, and only when that job is `done`.** This is a privacy rule: an older zip may still contain photos that were deleted since.
- A retried older job skips both publishing and pruning when a newer `build_zip` job (queued, running or done) exists for the event, so it can never delete a newer job's zip. It checks before building and again just before upload.
- A build that runs past the stuck timeout may still upload a stale zip that is never served. It stays in storage until the next successful build prunes it.

## Amendment (1.6k): rebuild after a delete
- Deleting a photo still removes every zip under `events/<id>/zips/` at once. If a zip existed (the latest `build_zip` job is `done` and its object exists, checked before clearing) or a build is queued or running, the delete also queues one `build_zip` with payload `{event_id, after_delete: true}` and `run_after` 60 s ahead. The owner chose this: rebuild automatically, and wait about a minute after the last delete so several deletes make one rebuild. With no zip and no build, nothing is queued.
- A further delete pushes that same job's `run_after` back, but only if it is the newest queued or running `build_zip` job of the event. If a later job exists (for example an in-flight build), a new delayed job is inserted instead, because the delayed one would skip as superseded.
- While the delayed job is queued and not yet due, "Download all" shows "Updating the zip after a photo was removed…" (state `updating`). The page keeps refreshing, and the download route serves nothing until the rebuild is done.
- The stuck rule for such a job counts from its `run_after` (when it was due), not `created_at`, so repeated push-backs never make it look stuck. Other jobs still count from `created_at` or `locked_at`.
- Selection zips never keep a deleted photo: `zips/` is cleared with the delete, and the worker re-checks its photos after uploading (`test_photo_deleted_mid_build_is_not_left_in_the_selection_zip`).
