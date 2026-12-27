# ADR-0017: Viewing, downloading and retrying photos

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.5b, 1.6
- PRs: #18
- Docs affected: docs/architecture.md

## Context
The event grid shows thumbnails from private storage, lets members download originals, and must recover photos that failed or got stuck. Clients can't update `photos.status` or touch `jobs` (ADR-0013), and storage is private (ADR-0006).

## Decision
- **Who may retry:** any member of the event's group, not only the uploader. A retry only re-runs processing on bytes that are already stored. It can't change content or visibility, and a friend should be able to recover someone else's stuck photo. The server action first checks, as the user through RLS, that the photo is visible. Only then does it use the service role to reset `status` to `processing` and enqueue `process_photo`. It does that only for a `failed` photo, or a `processing` photo with no queued or running job.
- **Double retries:** two simultaneous clicks can each enqueue a job. That is harmless: the second job finds the photo no longer `processing` and does nothing (`docs/worker.md`).
- **The "Stuck? Retry" button** appears only on photos that have been `processing` for more than 2 minutes, measured from the `created_at` of the photo's latest `process_photo` job (a retry restarts the clock), falling back to the photo's `created_at` if none is found. The grid keeps "now" as `null` until mounted so the server and client renders match, and the Retry buttons are disabled while their form submits.
- **Link lifetimes:** presigned GETs for thumbnails are signed at the start of the hour (`signingDate` rounded down) and valid for 2 hours. So a thumbnail's URL stays the same for at least an hour and the browser can cache it, instead of downloading it again on every refresh. Original downloads go through `/api/photos/<id>/download`, which checks access on every request and redirects to a **60 s** presigned GET with the original filename.
- **Refresh:** while any photo in view is `processing`, the grid calls `router.refresh()` every **3 s**, which matches the worker's idle poll.

## Alternatives considered
- Only the uploader may retry. Stricter, but a stuck photo would stay stuck whenever its uploader isn't around, and retrying exposes nothing new.
- A public CDN for thumbnails. Photos are private to the group, so no.
- Fresh signatures on every render. Simpler, but every refresh would download every thumbnail again.

## Consequences
A thumbnail link stays usable for up to 2 hours after a member loads it, even if they leave the group in the meantime. That is acceptable for 1000 px previews, because originals always go through the access-checked route.

## Amendment (27 Dec 2026, 1.8qc): browser caching and the grid size
Thumbnail links now also set `response-cache-control: private, max-age=3600, immutable`, so the browser reuses a thumbnail without asking again for an hour. A link is signed at the start of its UTC hour and lives 2 hours, so a cached copy, fetched at any point in that hour, never outlives its link (7200 would have, by up to an hour). `private` keeps it out of shared caches; the link still expires, so a removed member's old links stop working as before. The grid shows a 400 px version next to the 1000 px one (key derived from `thumb_key`, no migration), falling back to the 1000 px one when it is missing.
