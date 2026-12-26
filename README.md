# Event photo recap for a friend group

A web app where a friend group uploads the photos from a night out, keeps every one at full resolution, and gets them all back in one place. (The working name lives in `APP_NAME` in `web/lib/config.ts` and `worker/app/config.py`, so renaming it is a two-line change.)

<img src="docs/images/event-phone.png" alt="An event page at phone width: six generated test photos in a film-strip grid, with Upload photos and Download all buttons" width="280">

*An event page at phone width, with generated test images.*

## What it does

- Members of a group create events and upload photos straight from their phones. Originals are stored untouched; HEIC files get a JPEG preview.
- Exact duplicates are skipped, and near-duplicates are marked and kept out of the recap.
- Download one original, all of an event's photos as a zip, a selection, or one person's photos.
- Planned: automatic face grouping, so you can find every photo of one person, and a fun recap with awards.

Privacy: only members of a group can see its photos, and the database enforces that with row-level security, not just the UI. Face matching is planned as opt-in, and turning it off will delete a person's face data. See [docs/auth-and-privacy.md](docs/auth-and-privacy.md).

## How it fits together

```mermaid
flowchart LR
  Browser["Browser (phone or desktop)"]
  Web["Next.js on Vercel - server actions and pages"]
  DB[("Supabase Postgres and Auth - row-level security")]
  R2[("Cloudflare R2 - photo storage")]
  Worker["Python worker on Railway - polls the jobs table"]

  Browser -->|"pages, sign-in, server actions"| Web
  Web -->|"reads and writes, RLS applies"| DB
  Web -->|"presigned URLs"| Browser
  Browser -->|"presigned PUT and GET"| R2
  Worker -->|"claims jobs"| DB
  Worker -->|"originals in, thumbnails and zips out"| R2
```

Photos never pass through the web server: the browser uploads to and downloads from R2 with short-lived presigned URLs. The worker does all image work (thumbnails, EXIF, hashes, zips). Details are in [docs/architecture.md](docs/architecture.md) and [docs/worker.md](docs/worker.md).

## Run it locally

You need:

- Node 22 and npm
- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- Docker (for the local Supabase stack)
- the [Supabase CLI](https://supabase.com/docs/guides/cli)

Then:

```sh
make install   # web dependencies, the Playwright browser, worker dependencies
make env       # starts Supabase and writes a local .env (never committed)
make dev       # Supabase, the web app on http://localhost:3000, and the worker
make test      # database tests, web unit tests, Playwright e2e, worker tests
```

Sign-in uses an email and a 6-digit code. Locally no email is sent: open the Supabase mail catcher at http://127.0.0.1:54324 to read the code. `make stop` stops Supabase and `make db-reset` rebuilds the local database from the migrations and seed data.

## Repo layout

- `web/` — the Next.js app (App Router, TypeScript, Tailwind) and its tests.
- `worker/` — the Python worker (managed with uv) that does all image work.
- `supabase/` — migrations, seed data, database tests and the local Supabase config.
- `docs/` — architecture, data model, decision records, and design notes.

More: [architecture](docs/architecture.md), [decision log](docs/DECISIONS.md), [plan](PLAN.md).
