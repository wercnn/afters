# Worker

Purpose: what the Python worker does, how it picks up jobs, and how it talks to storage and models.

## Runtime
One Python 3.12 process managed with uv (`worker/`). It runs on Railway Hobby in production (ADR-0008). Locally it starts with `make dev` (`uv run python -m app.main`). The loop is in `worker/app/main.py`: it claims one job at a time, sleeps 3 s when idle (which also keeps the free Supabase project awake, ADR-0006), checks for stuck jobs every 60 s, and reconnects if the database drops.

## Jobs
The `jobs` table is the queue (ADR-0002). `worker/app/jobs.py` drives it with psycopg and plain SQL (ADR-0015):

| Step | What happens |
|---|---|
| claim | The oldest `queued` job with `run_after <= now()` whose type has a handler, taken with `FOR UPDATE SKIP LOCKED`. Sets `status = running`, `locked_at = now()`, `attempts + 1`. |
| complete | `status = done`, error cleared. |
| fail | The error text is stored: traceback included, NUL bytes removed, last 4000 chars kept. If `attempts < 3` the job is requeued with backoff (30 s, then 60 s), otherwise `status = failed`. |
| requeue_stuck | Jobs `running` with `locked_at` older than 10 minutes go back to `queued`, or to `failed` if out of attempts, with a note added to `error`. |

Handlers are registered in `HANDLERS` in `main.py` (`process_photo` arrives in 1.4c). Tests: `worker/tests/test_jobs.py` runs against the local database and covers SKIP LOCKED, backoff, max attempts and stuck jobs.

Handlers must be safe to run twice: if `complete()` fails after a handler succeeded, the job runs again once the stuck sweep requeues it.

## Image functions
`worker/app/images.py` has pure functions that take bytes and return values, with no storage or database access (ADR-0016). `process(data)` returns:

| Field | How |
|---|---|
| width, height | After EXIF rotation, i.e. as displayed |
| thumb_webp | Upright, RGB, longest side 1000 px, WebP quality 80 |
| taken_at_local, taken_at_offset | EXIF DateTimeOriginal (or Digitized), and OffsetTimeOriginal converted to minutes east of UTC. Null if missing or malformed. |
| phash | 64-bit DCT perceptual hash as 16 hex characters. `hamming(a, b) <= 6` counts as a near-duplicate. |
| blur_score | Variance of the Laplacian at a 1000 px scale. Higher is sharper. |

HEIC/HEIF is decoded through pillow-heif. Unreadable bytes raise `ImageError`. Tests in `worker/tests/test_images.py` use generated JPEG, PNG and HEIC images, with and without EXIF, rotated, near-duplicate and blurred. A parametrized test also runs on every file in `worker/fixtures/photos/`, and is skipped if the folder is empty.

## Storage
`worker/app/storage.py` is the only S3 client. It uses boto3 with `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_BUCKET`, which point at R2 in production (ADR-0006) and at Supabase local storage's S3 endpoint in dev (ADR-0011). `make s3-check` runs a put/get round-trip.

## Faces
InsightFace `buffalo_l` on CPU, only through `worker/app/faces.py` (ADR-0003). It loads only when there is face work and unloads after 5 idle minutes (ADR-0008). Task 2.1.

## Vision model
Only through `worker/app/vlm.py`, configured by `VLM_PROVIDER` / `VLM_MODEL`. It makes one call per consenting person's crop (ADR-0004). Task 3.2.

## Related decisions
ADR-0002, ADR-0003, ADR-0004, ADR-0006, ADR-0008, ADR-0011, ADR-0015, ADR-0016
