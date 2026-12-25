# ADR-0011: Local S3 is Supabase local storage's S3 endpoint

- Status: accepted
- Date: 2026-12-25
- Tasks: 0.1
- PRs: #1
- Docs affected: docs/architecture.md, docs/worker.md

## Context
ADR-0006 puts photos in Cloudflare R2 through the S3 API and asks for an S3-compatible store in dev, so the same code runs in both places. Later tasks need four things from it: a presigned PUT from the browser (so CORS must allow it), a presigned GET that can set `Content-Disposition` with the original filename, bucket creation over the S3 API, and boto3 access from the worker. CLAUDE.md prefers Supabase local storage's S3 endpoint, with MinIO as the fallback.

## Decision
In dev, use the S3 endpoint that `supabase start` already runs: `http://127.0.0.1:54321/storage/v1/s3`, region `local`, path-style, SigV4, bucket `afters-photos`. Locally and on R2 the code reads the same variables: `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_BUCKET`. `make env` copies the local keys from `supabase status -o env` into `.env`. Committed files hold placeholders only.

## Alternatives considered
- MinIO in docker-compose. It works, but it is one more container and port to manage, and it wasn't needed. It stays the fallback if Supabase's S3 endpoint stops supporting presigning.

## Consequences
- No extra service in dev, CI or the Makefile.
- I checked with boto3 that presigned PUT (with Content-Type) returns 200, presigned GET with `ResponseContentDisposition` returns 200 with the header set, and the CORS preflight is allowed.
- Local CORS is wide open (Kong sends `*`), so a CORS mistake that would break on R2 won't show up in dev. R2 CORS is set by script in task 1.8 and checked by the production smoke test.
- If behaviour differs from R2, switch to MinIO and supersede this record.
