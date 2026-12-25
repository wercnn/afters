# ADR-0014: Upload limits, trust boundaries and orphaned objects

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.3a, 1.3b
- PRs: #11
- Docs affected: docs/architecture.md

## Context
The browser uploads originals straight to storage with presigned PUTs (ADR-0006), then asks the server to register them. So the server never sees the bytes, and the client could lie about a file's type, size or hash. Uploads can also be abandoned halfway. The web app needs an S3 client to presign URLs.

## Decision
- The web app uses the AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`), only through `web/lib/storage.ts`. It speaks the same S3 API as R2 and local Supabase storage, so this adds no new service.
- Per-file cap: **50 MB**. Only images are accepted: `image/*`, or an empty MIME type with a `.heic`/`.heif` name. Videos are rejected. The same rules (`web/lib/upload-rules.ts`) run in both `prepare` and `complete`.
- Presigned PUTs sign Content-Type and Content-Length and expire after 10 minutes. `complete` registers a photo only if a `HEAD` shows the object exists at exactly the declared size. It also checks the user can see the event before it touches storage.
- The browser's sha256 is used only for de-duplication. The worker recomputes the hash from the stored bytes (task 1.4), so a false hash can't corrupt anything except that one uploader's own dedupe.
- An object that never gets a `photos` row is left in storage for now. That happens when `complete` never arrives, the upload is a duplicate, or a Retry has issued a new key. Deleting on a duplicate could remove another member's original if a client named someone else's key, so it is never done. A later cleanup job can delete objects under `events/*/originals/` that are older than a day and have no matching `photos.storage_key`.

## Alternatives considered
- Uploading through a Vercel function. That hits body-size limits and doubles the bandwidth (ADR-0006).
- Deleting the object on a 23505 duplicate. That is unsafe for the reason above.
- A lower cap such as 20 MB. Some phone RAW/ProRAW and large HEIC files exceed it, and storage is cheap at this scale.

## Consequences
Orphaned objects add a little storage cost until the cleanup job exists. That is acceptable at friend-group scale, so revisit it before a second group joins. Tightening the cap is a one-constant change.
