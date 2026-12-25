# Worker

Purpose: what the Python worker does, how it picks up jobs, and how it talks to storage and models.

## Runtime
One Python 3.12 process managed with uv (`worker/`). It runs on Railway Hobby in production (ADR-0008). Locally it starts with `make dev` (`uv run python -m app.main`). For now it is a placeholder loop; the job loop comes in task 1.4.

## Jobs
The worker polls the `jobs` table with `SELECT … FOR UPDATE SKIP LOCKED`. Each job gets at most 3 attempts, and errors are stored on the row (ADR-0002). Details come in task 1.4.

## Storage
`worker/app/storage.py` is the only S3 client. It uses boto3 with `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_BUCKET`, which point at R2 in production (ADR-0006) and at Supabase local storage's S3 endpoint in dev (ADR-0011). `make s3-check` runs a put/get round-trip.

## Faces
InsightFace `buffalo_l` on CPU, only through `worker/app/faces.py` (ADR-0003). It loads only when there is face work and unloads after 5 idle minutes (ADR-0008). Task 2.1.

## Vision model
Only through `worker/app/vlm.py`, configured by `VLM_PROVIDER` / `VLM_MODEL`. It makes one call per consenting person's crop (ADR-0004). Task 3.2.

## Related decisions
ADR-0002, ADR-0003, ADR-0004, ADR-0006, ADR-0008, ADR-0011
