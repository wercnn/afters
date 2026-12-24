# ADR-0006: Photos in Cloudflare R2, database and auth in Supabase (free)

- Status: accepted (supersedes the storage part of ADR-0001)
- Date: 2026-12-19
- Tasks: 0.1, 1.3, 1.5, 1.8
- PRs:
- Docs affected: docs/architecture.md, docs/worker.md

## Context
Supabase's free plan includes 1 GB of file storage and 5 GB egress per month. One event of ~200 phone photos (3–5 MB each) nearly fills the storage, and friends downloading originals would use up the egress. Free projects also pause after a week of low database activity, and this app is used around events.

## Decision
- Store originals, thumbnails and zips in Cloudflare R2 through the S3 API (presigned PUT for uploads, short-lived presigned GET for downloads). Locally, use an S3-compatible store so the same code runs in dev and prod.
- Keep Postgres + pgvector + Auth on the Supabase free plan. The worker's 3-second polling keeps the project active.

## Alternatives considered
- Supabase Storage on the free plan — full after one event.
- Supabase Pro ($25/month) — simplest, but a monthly cost before anyone uses the app. Move here when real groups use it.

## Consequences
One more account (Cloudflare). R2 CORS must allow the web origin; it is set by script through the S3 API, not by hand. If the keep-alive ever stops working, the project pauses and must be resumed from the dashboard.
