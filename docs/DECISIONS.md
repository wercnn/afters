# Decision log

One row per decision record in `docs/decisions/`. A decision record is written only when a real choice is made, not for every commit.
Links go both ways: each record lists the tasks and PRs it affected, and each PR lists the decision IDs it created or followed.

| ID | Decision | Status | Tasks | PRs | Docs |
|---|---|---|---|---|---|
| ADR-0001 | Stack: Next.js + Supabase + one Python worker | accepted; storage part superseded by ADR-0006 | 0.1 | #1 | architecture.md |
| ADR-0002 | Background jobs via a Postgres `jobs` table, not a queue service | accepted | 0.5a, 1.4 | #5, #13 | worker.md, data-model.md |
| ADR-0003 | InsightFace (buffalo_l, CPU) behind `faces.py`; non-commercial licence accepted for now | accepted | 2.1 | | worker.md, auth-and-privacy.md |
| ADR-0004 | Per-person crops for vision-model attributes | accepted | 3.2 | | worker.md, awards.md |
| ADR-0005 | Workflow: one task per PR, Sonnet implements, Opus orchestrates, auto-merge | accepted; review part amended by ADR-0010; size limit and small fixes amended 2026-12-26 (#89) | all | #89 | CLAUDE.md |
| ADR-0006 | Photos in Cloudflare R2; database and auth on Supabase free | accepted | 0.1, 1.3, 1.5, 1.8 | #1 | architecture.md, worker.md |
| ADR-0007 | Email + 6-digit code sign-in via custom SMTP | accepted | 1.1, 1.7, 1.8 | #8, #9 | auth-and-privacy.md |
| ADR-0008 | Worker on Railway Hobby with lazy model loading | accepted | 1.4, 1.8, 2.1 | | worker.md |
| ADR-0009 | Keep all face data for now; revisit before a second group | accepted | 2.1, 2.2 | | auth-and-privacy.md |
| ADR-0010 | Opus reviews risky PRs, Sonnet reviews small ones; docs-only and UI/test-only PRs get the light review; loosening a test needs the full review | accepted (amended twice) | all | #50, #61 | CLAUDE.md |
| ADR-0011 | Local dev S3 = Supabase local storage S3 endpoint (not MinIO) | accepted | 0.1 | #1 | architecture.md, worker.md |
| ADR-0012 | Schema conventions: uuid keys, text+CHECK statuses, cascade/null delete rules, RLS on from the start | accepted | 0.5a, 2.5 | #5 | data-model.md |
| ADR-0013 | RLS design: SECURITY DEFINER membership helpers in `private`, column grants hide emails/embeddings, group owner controls events; photos deleted by uploader or group owner (1.6ia) | accepted | 0.5b, 0.5c, 1.1, 1.6ia | #6, #7, #9, #76 | data-model.md, auth-and-privacy.md |
| ADR-0014 | Upload limits (50 MB; JPEG/PNG/WebP/GIF/HEIC/AVIF/TIFF only, no SVG/video), presigned PUT + HEAD check, client hash untrusted, orphaned objects left for a later cleanup | accepted | 1.3a, 1.3b, 1.6 | #11, #12 | architecture.md |
| ADR-0015 | Worker uses psycopg + plain SQL for the job queue (SKIP LOCKED); 3 attempts, 30s/60s backoff, 10-min stuck requeue | accepted | 1.4a, 1.4c, 1.8 | #13 | worker.md |
| ADR-0016 | Image pipeline: Pillow + pillow-heif + numpy; own pHash (near-dup ≤ 6 bits) and Laplacian blur; 1000px WebP thumbs | accepted | 1.4b, 1.4c, 3.3, 1.6d1 | #14, #15, #28 | worker.md |
| ADR-0017 | Viewing/retry: any member may retry (RLS check, then service role); thumbs signed per hour, cached privately for the link life (1.8qc), 400 px grid version; 60s original downloads via access-checked route; 3s refresh while processing | accepted | 1.5b, 1.6, 1.6c2, 1.8qc | #18, #27, #105 | architecture.md |
| ADR-0018 | Download all = worker `build_zip` job: ready photos only, stored (no compression), temp file + multipart upload, keep newest zip only, 60s access-checked link; a job pending >10 min is stuck and may be retried; selection zips (1.6g) are a separate per-job zip under zips/selections/, requester only, 24 h | accepted | 1.5c1, 1.5c2, 1.6d1, 1.8h, 1.6g, 1.6k | #19, #20, #21, #28, #58, #69 | worker.md, architecture.md |
| ADR-0019 | Contact-sheet design (docs/design.md); FilmStrip + `FILM_GRID` switch; Who was there = uploaders ∪ attendees, quiet "+ I was there too" link | accepted | 1.6e | (1.6e PRs) | design.md, architecture.md, awards.md |
| ADR-0020 | Deploy stage 1: `.vercel.app` + built-in email (owner signs in via `make signin-code`), worker Dockerfile on Railway, Vercel builds production only, `with_prod_env` runner, R2 CORS paste fallback, checksums when required, `make smoke` | accepted | 1.7, 1.8a, 1.8b, 1.8c, 1.8d | #42, #43, #44, #45 | architecture.md, worker.md |
| ADR-0021 | Only users on `private.group_creators` may create groups (RLS insert policy); `can_create_groups()` for the UI, `allow_group_creator()` service role only | accepted | 1.8f | #49 | data-model.md, auth-and-privacy.md |
| ADR-0022 | Event delete: owner only through RLS, typed name; web clears `events/<id>/` at once and queues `purge_event` 15 min later, which deletes again once no job for the event is live | accepted | 1.6ja, 1.6jb | #78, #81 | worker.md, architecture.md, auth-and-privacy.md |
| ADR-0023 | Save to phone: no zip on phones; share sheet in batches of ≤150 MB / 30 photos; downloads where files can't be shared; amended: by device, not width (iPhone/iPad share, Android downloads, computers download); amended 1 Jan: nothing is remembered per phone (no "Saved all N") | accepted | 1.6l, 1.6lb, 1.8w, 1.8yc | #99, #113, #137 | design.md, architecture.md |
| ADR-0024 | One download button on computers: one press, a zip reused when current (same photo set, stored, under 24 h for selections), prepared in the background and downloaded by itself; one photo is never a zip; amends ADR-0018 and ADR-0023; amended 1 Jan: phones use the same button and remember nothing, and after the ✓ the ticks clear and Select ends on both devices | accepted | 1.8ya, 1.8yb, 1.8yc | #129, #135, #137 | design.md, architecture.md, auth-and-privacy.md |
| ADR-0025 | Each thing's settings live in one place: an event's on the event page, yours behind your initials, the group's on a Group settings page behind a gear; the menu is for getting around | accepted | 1.8yg, 1.8yh | #148 | design.md, architecture.md |

Status values: proposed, accepted, superseded by ADR-XXXX.
