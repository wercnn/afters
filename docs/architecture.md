# Architecture

Purpose: how the pieces of the app fit together and where each responsibility lives.

## Overview
Afters has three parts (ADR-0001):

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

## One external service per module
| Service | Module |
|---|---|
| Object storage | `web/lib/storage.ts`, `worker/app/storage.py` |
| Face model | `worker/app/faces.py` |
| Vision model | `worker/app/vlm.py` |
| Email | Supabase Auth SMTP settings only |

## Local development
`make env` writes `.env` from `supabase status`. `make dev` starts Supabase, which includes the local S3 endpoint, then the web dev server and the worker. `make test` runs Vitest, Playwright and pytest.

## CI
`.github/workflows/ci.yml` runs one job, `test`, on every PR and on every push to main. It starts Supabase (local S3 included), writes `.env` with `scripts/make-env.sh`, then runs `make install` and `make test`.

## Development workflow
Each task gets one PR. Sonnet implements most tasks, and Opus orchestrates and implements `{opus}` tasks (ADR-0005). Opus reviews risky PRs and Sonnet reviews the rest (ADR-0010). See CLAUDE.md.

## Related decisions
ADR-0001, ADR-0002, ADR-0005, ADR-0006, ADR-0008, ADR-0010, ADR-0011
