# ADR-0014: Upload limits, trust boundaries and orphaned objects

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.3a, 1.3b, 1.6c1
- PRs: #11, #12, #26
- Docs affected: docs/architecture.md

## Context
The browser uploads originals straight to storage with presigned PUTs (ADR-0006), then asks the server to register them. So the server never sees the bytes, and the client could lie about a file's type, size or hash. Uploads can also be abandoned halfway. The web app needs an S3 client to presign URLs.

## Decision
- The web app uses the AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`), only through `web/lib/storage.ts`. That module imports `server-only`, so a browser import fails at build time. It speaks the same S3 API as R2 and local Supabase storage, so this adds no new service.
- Per-file cap: **50 MB**. Only common photo types are accepted: JPEG, PNG, WebP, GIF, HEIC/HEIF, AVIF and TIFF, plus an empty MIME type with a `.heic`/`.heif` name. Videos, SVG (which can carry script) and other types are rejected. The same rules (`web/lib/upload-rules.ts`) run in both `prepare` and `complete`.
- Presigned PUTs sign Content-Type and Content-Length and expire after 10 minutes. `complete` registers a photo only if a `HEAD` shows the object exists at exactly the declared size. It also checks the user can see the event before it touches storage.
- The browser's sha256 is used only for de-duplication, and the worker recomputes it from the stored bytes (task 1.4). If the hashes don't match, the photo is marked `failed` with an error. Until that check runs, a member could register an object under another photo's hash, and a later real upload of that photo would come back as "skipped". This is acceptable inside one friend group, and the recompute limits how long it lasts.
- `complete` reports a unique violation as "skipped" only when it is the `photos_event_id_sha256_key` constraint. A reused `storage_key` (`photos_storage_key_key`, which only a crafted client can hit) or any other unique violation returns 409 "Upload conflict. Please retry.". Both routes check `eventId` with a strict UUID regex (`isUuid`). Done in task 1.6c1.
- The uploader runs the shared `validateFile` (with a placeholder checksum) before reading or hashing a file, so oversized files, videos and unsupported types are rejected in the browser with the server's messages.
- If the server dies between the photo insert and the job insert, the photo is left `processing` with no job. The "retry" on failed or stuck photos (task 1.5) re-enqueues a job for such photos.
- An object that never gets a `photos` row is left in storage for now. That happens when `complete` never arrives, the upload is a duplicate, or a Retry has issued a new key. Deleting on a duplicate could remove another member's original if a client named someone else's key, so it is never done. A later cleanup job can delete objects under `events/*/originals/` that are older than a day and have no matching `photos.storage_key`.

## Alternatives considered
- Uploading through a Vercel function. That hits body-size limits and doubles the bandwidth (ADR-0006).
- Deleting the object on a 23505 duplicate. That is unsafe for the reason above.
- A lower cap such as 20 MB. Some phone RAW/ProRAW and large HEIC files exceed it, and storage is cheap at this scale.

## Consequences
Orphaned objects add a little storage cost until the cleanup job exists. That is acceptable at friend-group scale, so revisit it before a second group joins. Tightening the cap is a one-constant change.
