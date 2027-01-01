# ADR-0022: Deleting an event, and the delayed storage purge

- Status: accepted
- Date: 2026-12-26
- Tasks: 1.6j (1.6ja worker purge job, 1.6jb web)
- PRs: #78, #81
- Docs affected: docs/worker.md, docs/architecture.md, docs/auth-and-privacy.md

## Context
The owner asked for "Delete event": group owners only, a confirmation that shows how many photos will go and needs the event name typed, and the originals, thumbnails and zips removed from storage too. RLS already lets only an owner delete an event ("events: owner deletes", ADR-0013), and photos, attendees and awards cascade, so no migration is needed. Storage is the hard part. At the moment of deletion other things may still be writing under `events/<id>/`: a browser finishing an upload with a presigned PUT (valid 10 minutes), `process_photo` writing a thumbnail, or a zip build uploading. Anything written after a one-off cleanup would be a stray copy of a deleted photo.

## Decision
- **The web action** deletes the event row as the signed-in user, so RLS is the check. Then, with the service role, it first queues one `purge_event` job with `run_after = now() + 15 minutes` and payload `{event_id, photo_ids}` (first, so it exists whatever fails next), then marks the event's queued jobs as failed ("event deleted") and clears `events/<id>/` at once. The photo ids are read before the delete, in pages of 1000 (the API's row limit), because photo jobs name only the photo.
- **`purge_event` (worker)** deletes every object under `events/<id>/`, but only if the event row no longer exists. If a job for the event (by `event_id`, or `process_photo` by one of those `photo_ids`) is still queued or running, it queues itself again 15 minutes later instead. Stuck jobs end as `failed` after their attempts (the stuck sweep), and after 8 postpones (about 2 hours) it purges anyway, so a job that never finishes (a type no worker handles) can't put it off forever.
- 15 minutes is longer than an upload link (10 minutes) and than the stuck-job limit (10 minutes).
- Objects are deleted one request each. Batch `DeleteObjects` is refused by the local Supabase S3 endpoint from boto3, and an event has at most a few thousand objects.

## Alternatives considered
- **Clean up only in the web action:** misses anything written after it (late uploads, a thumbnail or zip in flight).
- **A database trigger or `pg_cron`:** storage isn't reachable from Postgres here, and it would add a moving part.
- **Soft delete (a `deleted_at` column):** needs a migration and a filter on every read, for no gain the owner asked for.

## Consequences
- For up to about 15 minutes after a delete, stray objects written by in-flight work can exist in storage. Nobody can reach them: the rows are gone, so no page or download route serves them.
- The confirmation's photo count comes from the event page's photo read, which the API caps at 1000 rows, so an event with more than 1000 photos shows 1000 there. Everything is still deleted.
- `purge_event` jobs are kept in `jobs` like any other, with no event row behind them. `docs/worker.md` lists the job.

## Amendment (1.8yhd)
Delete group reuses this flow for each event in the group: the group row is deleted as the owner (RLS "groups: owner deletes"; events and photos cascade), then each event gets its own `purge_event` job and `events/<id>/` is cleared, through the shared `web/lib/purge-event.ts`. The worker is unchanged: it only checks that the event row is gone, which the cascade guarantees. The confirmation counts (events, photos) come from head/count queries, so the 1000-row cap does not apply to them.
