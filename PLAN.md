# PLAN.md — build plan

Tasks marked **[YOU]** need a human: stop there and write NEEDS_YOU.md.
Tasks tagged **{opus}** are implemented by the orchestrator and reviewed by `reviewer` (Opus). Untagged tasks go to the Sonnet implementer and `reviewer-light`, unless they touch migrations, RLS, auth, storage access or deletion.
Each task has an acceptance check. A task is done only when its check passes. Every task ships as its own PR (see CLAUDE.md).

---

## Phase 0 — Local setup (no accounts needed except GitHub)

- [x] **0.0 Initial commit (only commit allowed directly on main).** Commit the planning files as they are and push to main.
  *Check:* `gh repo view` shows the files on main.
- [x] **0.1 Scaffold.** (size-limit exempt) Next.js app in `web/`, `supabase init`, local S3-compatible storage for dev (see CLAUDE.md), Python project in `worker/` with uv (`uv init`, `pyproject.toml`, `uv.lock`, Python 3.12), Makefile, `.gitignore` (incl. `.env`, `worker/fixtures/photos/`, `worker/fixtures/labels/`), `.env.example`.
  *Check:* `make dev` starts everything; homepage loads; `make test` runs (trivial tests pass); a script can put and get one object in local S3.
- [x] **0.2 Docs skeleton.** `docs/architecture.md` (mermaid diagram, linking ADR-0001/0002/0006), `docs/data-model.md`, `docs/worker.md`, `docs/auth-and-privacy.md`, `docs/awards.md`, `docs/eval.md`, each with a purpose line and a "Related decisions" section. Empty PROGRESS.md and NEEDS_YOU.md.
  *Check:* every ADR in docs/DECISIONS.md is referenced by at least one topic doc.
- [x] **0.3 CI.** GitHub Actions on every PR: Node, Python, Supabase CLI (`supabase/setup-cli`), `supabase start`, local S3, Playwright browsers, `make test`. Cache npm and pip.
  *Check:* the CI run on this PR itself is green.
- [x] **0.4 [YOU] Branch protection.** See YOUR_CHECKLIST.md, Session 1b.
- [x] **0.5a Schema: tables. {opus}** Migration with pgvector and:
  - `profiles` (id = auth.users.id, display_name, email, face_matching_consent bool default false, hidden_from_awards bool default false, created_at)
  - `groups` (id, name, invite_code unique, created_by)
  - `group_members` (group_id, user_id, role: owner|member, joined_at)
  - `events` (id, group_id, title, date, status: open|processing|ready, created_by)
  - `event_attendees` (event_id, user_id, created_at) — "I was there"
  - `photos` (id, event_id, uploader_id, storage_key, thumb_key, original_filename, mime_type, bytes, width, height, sha256, phash, taken_at_local, taken_at_offset nullable, blur_score, status: processing|ready|failed|duplicate, duplicate_of nullable, created_at); unique (event_id, sha256)
  - `face_clusters` (id, event_id, suggested_user_id, suggested_by, confirmed_user_id, status: unnamed|suggested|confirmed)
  - `faces` (id, photo_id, bbox jsonb, embedding vector(512), det_score, cluster_id, user_id nullable)
  - `user_face_profiles` (user_id, group_id, centroid vector(512), n_faces, updated_at)
  - `person_attributes` (face_id, holding_drink, drink_type, smiling, sunglasses, raw_json, model, prompt_version, created_at)
  - `jobs` (id, type, payload jsonb, status: queued|running|done|failed, attempts, error, run_after, locked_at, created_at, updated_at)
  - `awards` (id, event_id, title, user_id, value, detail, hidden bool default false, computed_at, algo_version)
  Seed: one group, one event, two users.
  *Check:* `make db-reset` is clean; `docs/data-model.md` describes every table.
- [x] **0.5b Schema: RLS. {opus}** Row-level security on every table: members read/write only their groups' data; only the uploader deletes their photo; only the owner changes events; `jobs` and embeddings are service-role only.
  *Check:* RLS tests show a non-member can't read another group's photos, faces or awards; `docs/data-model.md` lists every policy.

- [x] **0.5c RLS hardening. {opus}** (split from 0.5b for size) Trigger so a client can't demote or remove a group's last owner (group/user deletion cascades still work); `unique (storage_key)` on photos; indexes on FKs that cascade or set null (from the 0.5a review); anon tests for photos/faces/profiles/awards.
  *Check:* pgTAP tests for last-owner demote/leave, owner deleting a group, duplicate storage key, anon access; `make db-reset` clean.

## M1 — Album (goal: friends use it at a real event)

- [x] **1.1 Sign-in and joining. {opus}** `/join/<invite_code>` → enter email → 6-digit code (Supabase email OTP; not magic links) → display name on first sign-in → added to group. Locally, codes go to the Supabase CLI mail catcher. Split for size:
  - [x] **1.1a Sign-in. {opus}** `/signin?next=<path>`: email → 6-digit code (email template shows the code) → display name on first sign-in. Session cookies refreshed in `web/proxy.ts`.
    *Check:* e2e reads the code from the local mail catcher; a second sign-in with the same email reaches the same profile (no name prompt).
  - [x] **1.1b Joining. {opus}** `/join/<invite_code>` shows the group name, sends signed-out users through `/signin?next=…`, then a server route adds them as a member (service role, invite code checked) and lands on the group page listing members.
    *Check:* e2e: invite link → sign in with code from mail catcher → group page; invalid code shows an error; joining twice is harmless.
- [x] **1.2 Events + attendance.** Group page lists events; create event (title, date); "I was there" button.
  *Check:* e2e: create event, mark attendance.
- [x] **1.3 Upload.** Split for size:
  - [x] **1.3a Upload server side.** `web/lib/storage.ts` (presign PUT, HEAD), shared upload rules, `POST /api/uploads/prepare` and `/complete` (photo row as user, job via service role), ADR-0014.
    *Check:* `make test` passes; tsc/eslint clean; routes return 401 signed out and 400 for malformed input.
  - [x] **1.3b Upload UI + e2e.** Uploader on the event page (picker, hashing, XHR progress, retry), unit tests for the upload rules, the acceptance e2e below.
  Full task: Multi-file picker (images incl. HEIC; reject videos with a clear message). For each file: compute sha256 in the browser; skip if already in the event; get a presigned PUT URL for R2/local S3 from a server route; upload the original directly; insert `photos` row (status processing; key `events/<event_id>/originals/…`) and have a server route insert the `jobs` row (`process_photo`) with the service role (clients can't write `jobs`, ADR-0013). Per-file progress; retry failed files.
  *Check:* e2e: upload 3 generated images + 1 duplicate → 3 photo rows, 3 queued jobs, duplicate reported as skipped.
- [x] **1.4 Worker loop. {opus}** Poll `jobs` with `SELECT … FOR UPDATE SKIP LOCKED` where `run_after <= now()`; set `locked_at`; requeue jobs locked > 10 min; max 3 attempts with backoff; store error text. Idle sleep 3s (this also keeps the free Supabase project active). `process_photo`: download original, recompute sha256 and mark `failed` on mismatch with the client's value (ADR-0014), HEIC→JPEG for processing (original untouched), EXIF rotation, thumbnail 1000px WebP, `taken_at_local` + offset if present, phash (mark near-duplicates within the event as `duplicate`), Laplacian blur score, status ready/failed.
  *Check:* pytest with generated JPEGs (with/without EXIF, rotated, near-duplicate) and real files in `worker/fixtures/photos/` if present (skip if empty); stuck-job test.
  Split for size:
  - [x] **1.4a Job loop. {opus}** `worker/app/jobs.py` (claim with SKIP LOCKED, complete, fail with backoff, requeue stuck) and the loop in `main.py`; psycopg (ADR-0015).
    *Check:* pytest against local Postgres: claim/complete, SKIP LOCKED doesn't block or double-claim, backoff then failed after 3 attempts, stuck-job requeue.
  - [x] **1.4b Image functions. {opus}** Pure functions in `worker/app/images.py`: decode (incl. HEIC), EXIF rotation, 1000px WebP thumbnail, `taken_at_local` + offset, phash, Laplacian blur score.
    *Check:* pytest with generated JPEGs (with/without EXIF, rotated, near-duplicate); real fixtures if present, skipped if empty.
  - [x] **1.4c process_photo job. {opus}** Download original, recompute sha256 (fail on mismatch), run 1.4b, upload thumbnail, update the photo row, mark near-duplicates within the event as `duplicate`, status ready/failed.
    *Check:* pytest against local S3 + Postgres end to end (ready + thumbnail, near-duplicate, flat images, sha mismatch, unreadable, retry then fail, re-run). The browser-level "thumbnail appears" check is 1.5's e2e.
- [x] **1.5 Grid + download.** Event grid (hides duplicates; failed photos, and `processing` photos with no job, show a retry that sets status back to `processing` and re-enqueues `process_photo` (ADR-0014)), lightbox, "Download original" via short-lived presigned GET with the original filename. "Download all" is a worker job that builds a zip in storage and returns a link (not a Vercel function).
  *Check:* e2e: thumbnail appears; downloaded file's hash equals the uploaded file's hash. (The e2e needs the worker running; `upload.spec.ts` currently asserts photos stay `processing`, so adjust it when the worker runs during e2e.)
  Split for size:
  - [x] **1.5a Worker runs during e2e.** `make test-e2e` runs the worker in the background for the whole Playwright run and always stops it (and its child) afterwards; `upload.spec.ts` accepts photos the worker has already processed.
    *Check:* `make test` passes; no worker process is left running after `make test-e2e`.
  - [x] **1.5b Grid, lightbox, download original, retry.** Event grid of thumbnails (hides `duplicate`, refreshes while photos process), lightbox, "Download original" via short-lived presigned GET with the original filename, retry for `failed` / job-less `processing` photos.
    *Check:* e2e: upload → thumbnail appears in the grid; downloaded original's sha256 equals the uploaded file's; retry re-enqueues a failed photo; non-member gets 404 from the download route.
  - [x] **1.5c Download all.** "Download all" enqueues a worker job that builds a zip of the event's originals in storage and shows a short-lived link when ready (not a Vercel function). Split for size (ADR-0018):
    - [x] **1.5c1 Zip job.** Worker `build_zip` handler: ready photos' originals into `events/<event>/zips/<job_id>.zip` (stored, deduped names, temp file + multipart upload), delete older zips of the event.
      *Check:* pytest against local S3 + Postgres: zip has exactly the ready photos' bytes under their names; duplicates/failed excluded; name clashes deduped; older zip deleted; empty event makes no zip.
    - [x] **1.5c2 Download all button.** Event page button enqueues `build_zip` (member, RLS-checked; not while one is pending), shows "Preparing…", then a link via an access-checked route (60 s presigned GET named after the event).
      *Check:* e2e: click Download all → link appears → zip contains the uploaded files.
- [x] **1.5d Stabilise sign-in e2e status locator.** `signin.spec.ts` asserts on `getByRole("status")`, which can also match the Next dev "Compiling…" indicator (flaky in CI run 51709026875, passed on re-run). Assert on the exact "Signed in as …" text instead.
  *Check:* e2e passes; no `getByRole("status")` without a text filter in e2e specs.
- [x] **1.6 Basic polish.** Mobile layout at 390px; empty states; uploader name per photo; delete own photo; plus review follow-ups. Split for size:
  - [x] **1.6a Delete own photo.** Uploader deletes their photo (RLS): row, original, thumbnail, and every zip of the event (ADR-0018). Photos whose `duplicate_of` pointed at it are re-evaluated: the earliest becomes `ready`, the rest point at it (PR #15 review).
    *Check:* e2e: uploader deletes → photo gone from grid, original/thumb/zips gone from storage; a non-uploader member can't delete; a duplicate of the deleted photo becomes visible.
  - [x] **1.6b Mobile + UX.** Mobile layout at 390px; empty states; uploader name per photo; refresh the grid after an upload completes (moved out of 1.5b). Split for size:
    - [x] **1.6b1 Event page UX.** Event page/grid/uploader: 390px layout, empty states, "by <name>" per photo, grid refreshes after uploads (no reload in `grid.spec.ts`); `make test-e2e-ui`.
      *Check:* `make test` passes with `grid.spec.ts` no longer reloading after upload.
    - [x] **1.6b2 Other pages + mobile screenshot.** 390px layout and empty states for sign-in, join and group pages; `mobile.spec.ts` (no horizontal overflow at 390px, uploader names) writes the screenshot.
      *Check:* Playwright mobile screenshot (390px) of the event page attached to PROGRESS.md.
  - [x] **1.6c Upload + grid hardening.** Split for size:
    - [x] **1.6c1 Upload hardening.** Shared `isUuid` / `isValidDateString` helpers (unit-tested). `complete` returns "skipped" only for the `photos_event_id_sha256_key` conflict and 409 for a `storage_key` clash; strict UUID check on `eventId` in `prepare` (PR #12). Uploader rejects files over `MAX_BYTES` before hashing and reuses `validateFile` client-side (PR #12).
      *Check:* unit tests for the shared rules; e2e for 409 vs skipped and the bad-UUID 400; an oversized file is rejected before upload.
    - [x] **1.6c2 Grid hardening.** Event-create date check uses `isValidDateString`, so impossible dates like `2026-13-45` show an error instead of throwing (PR #10; e2e moved here from 1.6c1 for size). Retry guarded against double clicks (PR #12). "Stuck?" measured from when the photo entered processing (latest `process_photo` job), no server/client `Date.now()` hydration mismatch; unit-test the download filename header (non-ASCII, `"`, `;`) (PR #18).
      *Check:* unit test for the filename header; e2e still green; no hydration warning in the console on the event page.
  - [x] **1.6d Download all + zip hardening.** Review follow-ups. Split for size:
    - [x] **1.6d1 Zip worker.** build_zip names: `CON .jpg` (space before the dot), COM0/LPT0, cap entry names at 255 bytes (PR #20). build_zip skips publishing and pruning when a newer `build_zip` exists for the event, so a retried older job can't delete a newer zip (PR #23). ADR-0018 Consequences: "serve only the latest job's zip, and only when it's done", and a build running past the stuck timeout may leave an unserved stale zip in storage (PR #23). ADR-0016: re-pointed duplicates may be up to 2× the threshold from their new original (PR #23). DECISIONS.md ADR-0017 row lists 1.6c2 / #27 (PR #27).
      *Check:* pytest for the name cases and the newer-job skip; docs updated.
    - [x] **1.6d2 Download-all UX.** Error if enqueueing the zip fails; "Couldn't build the zip" when the latest `build_zip` failed; button disabled while a request is in flight; e2e for "not while one is pending" incl. the "Preparing zip…" state; zip spec deletes its storage objects in `finally` (PR #21/#22). `deletePrefix` guard moved to a pure module and unit-tested (PR #23). architecture.md Retry paragraph and "Stuck?" timing updated; misplaced embed comment in the event page moved (PR #27).
      *Check:* unit + e2e for each item.
    - [x] **1.6d3 Jobs indexes + constraint names + spec cleanup.** Migration: indexes on `jobs ((payload->>'event_id'))` and `((payload->>'photo_id'))`; the photos unique constraints already have the names `complete` maps 23505 by (PR #26), so a pgTAP test guards them instead of renaming. Mobile, delete and upload specs delete their storage objects in `finally` (PR #25/#26). build_zip `_fit`: strip trailing dots/spaces again after truncating an extension-less name, comment/test the dropped over-long extension, and comment why `run(event, newer - 1)` is safe in the test (PR #28 re-review).
      *Check:* `make db-reset` clean; data-model.md updated; e2e green.
- Later polish: `zipState` should log a failed jobs read instead of falling back silently; an e2e that forces `requestZip`'s insert failure (the `?error=zip` banner is tested, the redirect path is not); mention the ADR-0018 "failed" state in docs (PR #29 review). Move the e2e S3 cleanup (copied in delete/mobile/upload/zip specs) into `e2e/helpers.ts` and wrap it in try/catch so a cleanup error can't mask the real failure (PR #30 review).
- [x] **1.6e Contact-sheet design.** Build the chosen design in `docs/design.md` (reference images in `docs/design/`, ADR-0019) before deploying. Upload, retry, delete and zip behaviour stay as they are (ADR-0014, ADR-0017, ADR-0018). Tests change only where wording or layout changes on purpose, never weaker. Each PR adds a phone (390 px) and a desktop (1280 px) screenshot under `docs/screenshots/` (generated images only; screenshots don't count towards the file budget). Split for size:
  - [x] **1.6e1 Foundation.** Split for size:
    - [x] **1.6e1a Docs, tokens, type, buttons.** Commit `docs/design.md` + `docs/design/`, ADR-0019. Tokens under `@theme` in `globals.css` (no dark-mode block), Barlow Condensed + VT323 via `next/font/google` replacing Geist, base body type, button styles (primary, secondary, focus ring) as Tailwind utilities.
      *Check:* `make test` passes; the phone and desktop screenshots show the current event page in the new colours and type.
    - [x] **1.6e1b FilmStrip.** The `FilmStrip` component (sprocket holes as a CSS gradient hidden from screen readers, frame numbers, 3/4/5 per strip, tilted and blank-frame variants), frame numbering helper, `FILM_GRID` in `web/lib/config.ts`. No page uses the strip yet except where 1.6e4/1.6e7 add it.
      *Check:* unit test for frame numbering (oldest = 1, newest shown first, stable when a photo arrives); `make test` passes.
  - [x] **1.6e2 Navigation.** Desktop sidebar from 1024 px (group name, New event, events newest first with date and photo count, current one inverted, members + Invite friends pinned to the bottom); phone/tablet 56 px top bar, sideways event chips ("+" first, current scrolled into view), slide-in 312 px menu over an overlay (closes with its button, Escape, tap outside; focus returns).
    *Check:* e2e: switch events from the sidebar (desktop) and from chips and the menu (phone); Escape closes the menu and focus returns; no sideways page scroll at 360 px.
  - [x] **1.6e3 Event header + Who was there.** Title sizes (40 px on phone over 24 characters), VT323 date stamp with a readable label, "48 photos from 5 people", Who was there = uploaders ∪ attendees (ADR-0019), max 5 initials on phone then "+n", "+ I was there too" / "I wasn't there" text links, pinned phone bar with safe-area padding.
    *Check:* e2e: an uploader appears without marking; "+ I was there too" shows only for someone with no photos and not marked; "I wasn't there" removes the mark; pinned bar doesn't cover the last photos.
  - [x] **1.6e4 Photo grid + states.** Grid in film strips (3 / 4 / 5 per strip) or plain when `FILM_GRID` is false; frame numbers by upload order; Processing, Failed (pen circle + word), "Taking a while / Stuck?", empty event ("Nobody’s developed this one").
    *Check:* e2e: states render with their words; numbering stable when a new photo arrives; unit/e2e for the plain grid with `FILM_GRID=false`.
  - [x] **1.6e5 Photo viewer.** Black viewer with holes, "9 of 48", uploader and time taken, white "Download original", "Delete photo" → "Really delete?" + "Keep it", arrow keys and Escape.
    *Check:* e2e: arrows move between photos and the counter updates; Escape closes; delete flow still works; Keep it cancels.
  - [x] **1.6e6 Upload list + Download all.** Full-screen uploader on phone, 400 px bottom-right panel on desktop, overall progress, per-file rows with preview (grey fallback), "Done", "Skipped, already uploaded", "Failed" + "Retry", videos "Not added, photos only"; Download all states "Making zip" (disabled, "You can leave this page"), "Download all (zip)", failed "The zip didn’t finish. Your photos are fine." + "Try again".
    *Check:* upload, zip and delete specs pass with the new wording.
  - [x] **1.6e7 Invite, sign-in and group pages.** Split for size (the sign-in wording change touches every spec, so a shared `finishProfile` e2e helper comes first):
    - [x] **1.6e7a Invite + group pages.** Join page, group page (first night out / New event form, members, Copy invite link), `finishProfile` helper.
    - [x] **1.6e7b Sign-in page.** Email, code boxes, name steps; helper switched to the new wording.
    Tilted blank film strip, "Join The Regulars", "What’s your email?" / "Send me a code", "Check your email" with six code boxes (VT323), "Send a new code", "What should friends call you?" / "That’s me", group page with no events ("What was the first night out?", members list, New event + Copy invite link).
    *Check:* signin, join and mobile specs pass with the new wording; no group photos shown before joining.
- [x] **1.6f Smooth page changes + one event list on phone.** Owner feedback after trying 1.6e:
  - Switching events or pages blanks the screen to a white "Loading…" and feels slow. Replace every `Loading…` Suspense fallback with a skeleton shaped like the page: the sidebar/top bar stays in place, with grey blocks for the title and a blank film strip. The navigation chrome never disappears between pages, and event links are prefetched.
  - On phone the event list showed twice, as the chips row and as the ☰ menu. Keep only the menu: it already holds New event, members and Invite friends. The top bar shows the group name, and the event title is right below. Update ADR-0019 and docs/design.md (Layout).
  *Check:* no "Loading…" text left in `web/app`; e2e: while switching events, the sidebar (desktop) or top bar (phone) stays visible and the old page doesn't flash white (assert the nav element is never detached during navigation); nav.spec updated for the menu-only phone list; screenshots.
- Later polish (bug bash 2026-12-26, bug 11): small label issues (see `docs/bug-bash/2026-12-26.md`).
- Later polish (1.6e reviews, PRs #33–#39): the nav menu's focus trap skips disabled/hidden elements; a link back to the group page from the event page (the sidebar group name); "Who was there" reads one row per photo (fine now, group it later). Invite: show the link as text when the clipboard copy fails, read `invite_code` in the existing groups query, one shared `initials()` helper, and note in auth-and-privacy.md that every member can copy the invite link. Sign-in: "New code sent" feedback, titles 46–52 px and 14 px side padding, e2e for "Send a new code" and the digits-only code box. Uploader: reopen the list when a file fails after Close, don't count failed rows as progress, Escape/focus on the phone panel. Stabilise delete.spec (the "dialog hidden" check failed once locally during 1.6f, then passed twice unchanged). During a page change the sidebar shows grey placeholder rows, not the real list; keeping the real list needs the shell in a shared layout (routes like /groups/<id>/events/<id>). `make deploy-db` passes the database URL in argv (visible in `ps` while it runs; owner laptop only, ADR-0020). Viewer: focus trap, unit test `clockTime`, focus after delete, e2e for "Uploaded by <name>".
- [x] **1.7 [YOU] Accounts for deploy.** See YOUR_CHECKLIST.md, Session 2. Owner's choice: deploy before 1.6g/1.6h, in two stages. Stage 1 has no domain: R2, Supabase, Vercel on its free `.vercel.app` address and Railway; sign-in uses Supabase's built-in email, which only reaches the owner. Stage 2 comes once the product name is picked: domain, SMTP provider, Vercel domain (task 1.8c).
- [x] **1.8 Deploy. {opus}** Push migrations to hosted Supabase; set auth to email OTP; R2 bucket CORS set by script through the S3 API (`PutBucketCors`, allowing `PUBLIC_APP_URL`, the `.vercel.app` address in stage 1); deploy web to Vercel; worker to Railway (Dockerfile, lazy model loading). Write `scripts/smoke.ts` for sign-in (in stage 1 the test email must be the owner's Supabase account address, the only one built-in email reaches) → upload → thumbnail → download against production.
  *Check:* smoke test passes against production; worker idle memory under 250 MB.
  Split for size:
  - [x] **1.8a Deploy infra. {opus}** `worker/Dockerfile` for Railway (uv, no dev deps, settings from service variables); `scripts/with_prod_env.py` loads `.env.production` without printing values; `make deploy-db` (migrations via `supabase db push --remote=<url>`, no seed) and `make r2-cors` (PutBucketCors, or prints the JSON to paste when the object-scoped token is refused); boto3 checksums only when required, as the web side already does (R2).
    *Check:* migrations applied to the hosted project; `make test` passes; the Railway image builds once merged.
  - [x] **1.8b Smoke test. {opus}** `scripts/smoke.ts` against production (sign-in via an admin-generated code, upload, thumbnail, download, cleanup), ADR for the deploy, docs.
    *Check:* smoke test passes against production; worker idle memory under 250 MB.

- [x] **1.8d "I already have a code". {opus}** Owner request: the stage-1 built-in email allows about 2 emails per hour, so the sign-in page gets a quiet "I already have a code" button. It takes the typed email and opens the six boxes without calling `signInWithOtp`, also right after a rate-limit error. `verifyOtp` still checks the code. The `make signin-code` instructions are updated (ADR-0020).
  *Check:* e2e: no email is sent, a wrong code is refused and a valid one signs in; after a (mocked) 429 "email rate limit exceeded", the button clears the error and the code signs in.
- [x] **1.8e Home and "Start a group".** After trying the live site: plain `/signin` ended on "Signed in as …", `/` was the first placeholder, and nobody could create a group. Now:
  - After sign-in, and when opening `/signin` while already signed in, go to `/`. A same-origin `next` still wins, so `/signin?next=/join/<code>` still lands on the join page.
  - `/` is home. Signed out, it goes to `/signin`. In one group, it opens that group; in several, it shows a list; in none, it shows "Start a group" (design: joining-screens.jpg, the new group screen). One field, the group name; you become the owner and land on its page.
  - Owner's choice: anyone signed in may start a group for now. 1.8f restricts it before friends can sign up.
  *Check:* e2e: a new user starts a group and lands on its page; signing in again goes straight into the group; a member of two groups sees the list; `/signin` while signed in goes to `/`; `/signin?next=/join/<code>` still reaches the join page.
- [x] **1.8g No duplicate submits + faster pages.** Owner feedback on the live site:
  - Tapping "Create event" several times made duplicate events. "Create event", "Start the group" and the attendance link get the shared pending-disabled submit button (as Retry has, ADR-0017), so a second tap does nothing until the page moves on.
  - Group and event pages took 1.1–1.9 s on production. Vercel functions run in its default region while Supabase is in London, and each page makes about 10–12 sequential database round trips. Pin functions to London with `web/vercel.json` `regions: ["lhr1"]`, then measure again. If it's still over about 500 ms, cut round trips next (run independent queries in parallel).
  *Check:* e2e: a double-click on "Create event" makes exactly one event, and on "Start the group" exactly one group; signed-in page times on production measured before and after (owner's account, timings only).
- [x] **1.8f Only the owner creates groups. {opus}** It must be finished before 1.8c (domain and email), otherwise strangers could sign up and use the owner's storage. It's enforced in the database, not just by hiding the button: the `groups` insert policy only allows users on an allowlist (e.g. a `private.group_creators` table, seeded with the owner's user id by a script, never committed). Everyone else joins by invite. "Start a group" shows only to allowed users; others see "Ask a friend for an invite link". Update ADR-0013 and auth-and-privacy.md.
  *Check:* pgTAP: an allowed user can create a group (and becomes its owner), any other user gets an RLS error even through the API; e2e: a non-allowed user sees no "Start a group".
  Split for size:
  - [x] **1.8f1 Database. {opus}** Migration: `private.group_creators`, `private.can_create_groups()`, `public.can_create_groups()` (signed-in caller only), `public.allow_group_creator(uid)` (service role only), and the groups insert policy replaced (ADR-0021). The seed adds Alex. 10 pgTAP tests. e2e users who start groups are allowed first, and a not-allowed user's submit is refused.
  - [x] **1.8f2 UI and script. {opus}** "Start a group" only when `can_create_groups()`, otherwise "Ask a friend for an invite link". `make allow-group-creator` (adds SMOKE_TEST_EMAIL's user, prints only "added"). Push the migration to production and add the owner. Add "Amended by: ADR-0021" to ADR-0013. The not-allowed e2e switches to a direct API insert as that user (the form is hidden then), so the database refusal stays tested.
- [x] **1.8h Edge-case check of existing forms and buttons.** Go through every existing form, button and server action against CLAUDE.md's "Edge cases" list once, not only new ones. **First list the gaps** (a table: item, page, gap, planned fix) and show it to the owner, then fix them in small PRs, each with a test that fails before the fix. The same task adds the two guards:
  - an eslint rule that fails on a plain `<button>` inside a form with a server action, so `SubmitButton` is required;
  - a speed check in `make smoke`: each signed-in page is loaded several times, the first load is ignored, and the test fails if the median is over about 1 s.
  *Check:* the gap list is shown to the owner first; every gap is fixed or has a stated reason; lint fails on a plain action-form button (unit-tested rule); `make smoke` reports the median times and fails above the limit.
- [x] **1.8i Bug bash (live site). {opus}** Goals: join by invite, make an event, upload 10 generated photos, view and download one, delete one, Download all, switch events, two people uploading to the same event at once. Bug bash rules (owner's): a **fresh subagent** that hasn't seen the code or the orchestrator's reasoning gets only the site address and a list of goals (e.g. "join, make an event, upload 10 photos, delete one"). It tests at phone (390 px) and desktop size, on a slow connection (throttled), and as two people at once. It uses only a throwaway group and throwaway accounts made for it (the orchestrator creates them with the service role and gives it invite links and sign-in codes, so no email is ever sent), never touches the owner's group or photos, and everything it made is deleted afterwards. It **reports the bugs first**; fixes come after, each with a test that fails before the fix.
  *Check:* a bug report (steps, expected, actual, phone or desktop) comes first, then the fixes in small PRs, each with a failing-first test; the throwaway group, accounts and storage objects are gone afterwards.
- [x] **1.8h2 Stabilise zip states e2e test.** `zip.spec.ts` "zip states: not while pending, failed shows Try again" failed once in CI on PR #65 without an app change, then passed (flaky-CI rule). Find the race and fix the test, not the app. Moved into 1.8m (ticked here so it isn't picked first).
- [x] **1.8j Faster CI.** After 1.8f, 1.8h and 1.8i. CI takes about 3–4 minutes per PR. Cut it with caching (npm, uv, Playwright browsers, the Supabase CLI images) and/or parallel jobs (database, web unit and e2e, worker). **Every test must still run**: the same suites, counts and required checks (keep the required `test` check name, or update branch protection with the owner).
  *Check:* "before" is 3 CI runs on main before the change starts (test counts per suite and time); "after" is 3 runs on the branch. Every suite runs with the same counts; both medians go in PROGRESS.md.
- [x] **1.8j2 Split CI.** Owner: split the browser tests across two free runners beside a checks job; a final `test` job passes only if every part passed; every test once, no retries; drop it if it saves under ~1.5 min. Result: median 4:37 vs ~6.4 min.
- [ ] **1.8c Domain and email (stage 2). Needs [YOU] first, and 1.8f done.** Once the owner has bought the domain and set up SMTP: update Supabase auth site and redirect URLs, the R2 CORS origins and `PUBLIC_APP_URL`, then rerun the smoke test with a friend's address.
  *Check:* the smoke test passes on the domain; a code reaches a non-owner address.
- [x] **1.6g Select photos. {opus}** Split for the line budget into 1.6ga and 1.6gb (below). A "Select" mode on the event grid: tap photos to tick them (a clear tick and frame highlight), with a bar showing "N selected" and "Download N photos", a zip of just those. Download only; the owner chose no bulk delete and no share link. `build_zip` takes an optional list of photo ids, each still checked against the event and `ready` status. ADR-0018 update: a selection zip is keyed by its job and is never served as the event's "Download all". "Download all" stays as it is.
  *Check:* pytest: the selection zip has exactly the chosen ready photos, and ids from another event are ignored. e2e: select 2 of 3, and the zip holds those 2; leaving Select mode clears the ticks.
  - [x] **1.6ga Selection zip worker job.** `build_selection_zip`, ids re-checked against the event and `ready`, re-checked after upload, stored under `zips/selections/`, pytest, ADR-0018 update.
  - [x] **1.6gb Select mode UI.** Select mode, the bar, the server action, `?selection=` state, the download route `?job=`, e2e.
- [x] **1.6h Person albums (by uploader).** Owner's choice: "Photos I uploaded" now, and "Photos I'm in" once faces exist (2.4). A filter on the event page: Everyone · Mine · each uploader, showing only that person's photos (frame numbers stay the event's). "Download these" zips the shown photos through 1.6g's selection zip. Face-based "Photos with <name>" stays in 2.4 and reuses this filter UI.
  *Check:* e2e: two uploaders, "Mine" shows only yours and "Download these" holds only yours; the filter survives a reload (in the URL).
- [x] **1.9 README v1.** What it does, screenshot, architecture diagram (mermaid), run locally. Repo is public.
  *Check:* README renders on GitHub; no secrets in git history.

Owner's list of 2026-12-26 (work in this order; if one waits for the owner, carry on with the next that doesn't depend on it):
- [x] **1.8k Invite friends without leaving the page.** "Invite friends" (sidebar, phone menu) shares the invite link with the share sheet on phones and copies it on desktop, with "Invite link copied". If sharing isn't available or fails (other than the user cancelling), copy instead. Never navigates. The group page keeps its copy button.
  *Check:* e2e: clicking Invite friends stays on the page and the clipboard holds the invite link; with `navigator.share` stubbed, it is called with the link; a share error falls back to copy; a cancel does nothing.
- [x] **1.8l Loading placeholders that match the page.** The shell (sidebar, phone top bar) stays put while a page loads, and only the content area shows placeholders, built from the same components and sizes as the real page (FilmStrip blank frames, the same headings and spacing).
  *Check:* before/after screenshots at 390 px and desktop of the event, group and home pages, placeholder next to the loaded page, shown to the owner **before merging**.
- [x] **1.6i Photo delete: group owner or uploader. {opus}** Split:
  - [x] **1.6ia Database. {opus}** Migration: the photos delete policy allows the uploader or an owner of the photo's group, nobody else. pgTAP: uploader yes, owner yes, other member no, non-member no. docs/data-model.md, docs/auth-and-privacy.md, ADR-0013 amendment. **Needs a production migration: leave the PR open for the owner.**
  - [x] **1.6ib UI.** After 1.6ia is merged and deployed: the viewer shows Delete to the uploader and to group owners; the server action relies on RLS. e2e: an owner deletes a member's photo; a member can't delete someone else's.
- [x] **1.6j Event delete (owner only). {opus}** RLS already allows only owners to delete events (no migration). On the event page, owners get "Delete event": a confirmation shows how many photos will go and requires typing the event name. Deleting removes the row (photos cascade) and, with the service role after the delete, the event's originals, thumbnails and zips from storage (paged, every error checked and logged), then goes to the group page. Queued jobs for the event are cancelled.
  *Check:* e2e: owner deletes with the right name (storage prefix empty afterwards), a wrong name is refused, a member sees no button and a direct call is refused by RLS; pytest/unit for the cleanup where it lives.
  - [x] **1.6ja Storage purge job. {opus}** Worker `purge_event` (ADR-0022): deletes everything under `events/<id>/` once the row is gone and no job for the event is live, else puts itself off 15 min. pytest.
  - [x] **1.6jb Delete event (web). {opus}** The owner-only button and typed-name confirmation, the server action (row delete as the user, cancel queued jobs, clear the prefix, queue `purge_event`), e2e.
- [x] **1.8n Visible feedback for Invite friends.** After a copy, the sidebar/menu button itself shows "✓ Link copied" for about 2 s (today the only feedback is a screen-reader line, so nothing visible happens on desktop). The test checks the visible label, not only the status line. Phone and desktop screenshots of each state, looked at before the PR.
- [x] **1.8o Screenshot sweep of what shipped.** Phone and desktop screenshots of every state of the features merged since 25 Dec (Select, person albums, stale zip, upload pill and retry, invite, delete photo, delete event, loading), each checked for missing or invisible feedback, clipped text and states that look alike. One page for the owner with the shots and findings; fixes in small PRs.
  - [x] **1.8oa Sign out (first attempt).** #87, closed: the app-router redirect from the open phone menu left the old page on screen under /signin in CI. Replaced by 1.8oa2.
  - [x] **1.8oa2 Sign out.** Owner's option A: a plain form POST to `/api/signout` with a full page load, same-origin check, this device only, warning while uploads run.
  - [x] **1.8ob Invite sound.** The digicam sound and whole-menu flash on Invite friends copy.
  - [x] **1.8oc Photos by + one download button.** Owner picks 3A and 4A.
  - [x] **1.8od Date stamp.** "20 DEC ’26" (owner pick 5A).
- [x] **1.8p Lazy-load grid photos.** Thumbnails below the first screen load lazily; the first row loads with priority. Small PR.
- [x] **1.6k Rebuild the zip after a delete.** If an event zip existed (or a build was in flight), a photo delete removes the old zip at once (as now) and queues one `build_zip` with `run_after` about 60 s ahead; a later delete within that window pushes it back, so several deletes make one rebuild. "Download all" shows "Updating the zip after a photo was removed…" meanwhile. Selection zips never keep a deleted photo (already deleted with zips/ and re-checked after upload; add a test if one is missing). ADR-0018 amendment.
  *Check:* e2e/unit: delete with a zip → the zip is gone at once and one queued build exists with run_after ≈ now+60 s; two deletes → still one build, pushed back; no zip before → no build.
- [x] **1.6l Save to phone: device test first. {opus}** A small test page (dev or behind a hidden path, throwaway data only) that the owner opens on a real iPhone and Android: it fetches N generated photos (JPEG and HEIC, small and full size) and opens the share sheet with them, reporting what worked. Record file-count, size and HEIC limits in an ADR and set the batch size from them. If Android can't save from the share sheet, use normal downloads there. The real "Save to phone" (Select and person albums, two taps) comes after the owner's results; the zip stays for desktop and "everything". **Needs the owner to try it on both phones.**
  - [x] **1.6la Device test page.** `/lab/save-test` (#99): makes test JPEGs in the browser, opens the share sheet, logs canShare, the result, time and MB; HEIC is a type check only.
  - [x] **1.6lb Save to phone (real feature). {opus}** After the owner's phone results: two taps from Select and person albums, batch size from the results, normal downloads where the share sheet can't save; an ADR with the limits found. Then remove `/lab/save-test` and its spec.
  - [x] **1.6lc Remove `/lab/save-test`.** Split from 1.6lb for the size limit: delete the device test page and its spec now that Save to phone exists.
  - [x] **1.6ld Nothing moves while saving** (owner report, 27 Dec): the button carries the status, so the bar keeps its height.
  - [x] **1.6le One tap in Select mode** (owner pick 1, 27 Dec): nothing fetched while ticking, no "N selected" line, Select mode ends after saving.
  - [x] **1.6lf Viewer on a phone saves to Photos** (owner report, 27 Dec) instead of downloading a file.
- [x] **1.8m Small follow-ups.** 1.8h2 (find the real cause of the zip-states flake, fix the test, not the app) plus last night's three: a signed-out reload of `?by=` keeps the filter after sign-in; a long name with no spaces can't overflow the person filter at 390 px; someone whose only photos are near-duplicates isn't shown as an empty album.
- [x] **1.8q Photo speed.** Measure first: about 100 generated photos in a throwaway event, phone size on simulated 4G; record time to first photos, total MB and image requests. Then smaller grid thumbnails (about 400 px; the 1000 px ones stay for the viewer; avoid a migration if possible), a backfill for existing photos (ask the owner before running it on production), and longer browser caching while links stay private and still expire. Show the owner before/after numbers.
  - [x] **1.8qa Instant person filter.** A "Photos by" tap switches in the browser (history.pushState), no server round trip.
  - [x] **1.8qb Worker: 400 px grid thumbnails** for new photos, and a backfill command (`make backfill-grid-prod`, not run yet).
  - [x] **1.8qc Web: the grid uses the 400 px version** (falls back to 1000 px), thumbnails cached privately for an hour, delete removes both. Measured with 100 generated photos at phone size: slow 4G first screen 18.5 s → 3.5 s; whole event 11.4 MB → 1.0 MB.
  - [x] **1.8qd Backfill on production.** Owner OK 27 Dec (couldn't tell 400 px from 1000 px in a blind test, so no laptop variant): 195 grid copies made, 0 failed.
- [x] **1.8s Phone fixes from the owner's check (27 Dec).** The invite sound plays as the share sheet opens on a phone; a reload near the top starts at the top (Google app on iOS 26).
- [x] **1.8t Phone bottom bar in two rows** (owner pick A): Upload on top, download below, whatever is selected; the page leaves room for the bar's real height.
- [x] **1.8u Phone top bar pinned** (owner pick, 27 Dec): stays at the top while scrolling; the Google-app reload issue is fixed (owner confirmed on their phone). Replaces #101's reload-to-top.
- [x] **1.8v Select mode on a phone:** the Upload button no longer peeks above the Select bar.
- [x] **1.8w One device rule for saving (owner decision A, 27 Dec).** Decide save or download by device, not screen width, in one shared helper used by the action bar, the Select bar and the viewer (layout still follows width). iPhone and iPad, a sideways iPad too (its Safari can report a Mac, so check for touch): the share sheet into Photos. Android: plain downloads. Computers, at any window width: download. If sharing isn't available or fails, download with a clear message; a plain download never says "Saved", it says "Download started". Unit tests for iPhone, iPad (also one that reports a Mac), Android, a laptop and a narrow laptop window. Phones keep the one Save button and its wording (owner decision D: no zips on phones). **Android: not tested on a real phone.**
- [ ] **1.8x Shared building blocks, no visible changes (owner decision B, 27 Dec).** Before/after screenshots at phone and laptop size for each PR, compared; the only intended visible change is the invite page's plain error text taking the normal error style. Anything else found on the way goes into this plan, not into these PRs. Steps, each its own PR:
  - [x] **1.8xa One `Button` component** (`components/button.tsx`), used by the screens outside the event pages (sign-in, home, join, menu, sign out, invite link, not-here, error page). Done first because #119 held the event files.
  - [x] **1.8xb The event pages and the group page on `Button`**; `SubmitButton` takes a required kind.
  - [x] **1.8xb2 Lint rule** (`use-shared-button`): a plain `<button>` or a hand-written `btn` class outside the button files is an error.
  - [x] **1.8xc One status/error message component** (`components/message.tsx`) for the banners and page-level notes and errors: event, group, home, join (its plain check error takes the normal error style), sign-in, error page.
  - [x] **1.8xc2 The rest of the notes on `Message`**, after 1.8y: the action bar (`actions.tsx`) and the Select bar (`grid.tsx`), which 1.8y rewrites, plus `save-to-phone.tsx`, `uploader.tsx` and `components/invite-link.tsx`, kept with them so the remaining moves are one PR checked once.
  - [x] **1.8xd One confirmation component** for delete photo, delete event and the sign-out warning.
  - [x] **1.8xe App rules:** at most 10 short rules in `docs/design.md` that reviewers check each PR against (e.g. "Save means into Photos, Download means a file"; "every button uses `Button`").
  - [ ] **1.8xf Fewer button kinds (show the owner first: a visible change).** Matching today's looks exactly took 17 kinds; fold the near-duplicates (`onDark` vs `onDarkSave`, 2 px apart; `barLink` / `text` / `underlined`; `secondary` / `secondaryFilled`; `opacity-60` on disabled buttons duplicating `.btn:disabled`). Before/after page for the owner.
  - [x] **1.8xg Phone tests as a phone.** Some 390 px tests still use desktop Chrome's identity, so since 1.8w they test a narrow laptop window: `mobile.spec.ts` page-width checks, the uploader's phone panel and pill tests, the `UPDATE_SCREENSHOTS` doc shots. Move them to the `IPHONE` identity (`e2e/helpers.ts`); add a check that the computer bar's text fits at 390 px.
  - [x] **1.8xi Stabilise `e2e/zip.spec.ts:283`** (the 1280 alignment test, now :302; Flaky on #141 and on main after #140, rerun passed).
  - [x] **1.8xj Stabilise `e2e/zip.spec.ts:177`** (one press / double press / reload reuses it; Flaky on #145 and #146, rerun passed).
  - [x] **1.8xk Stabilise `e2e/edit.spec.ts:58`** (event edit; hit the 180 s timeout on main after #151 and #152, rerun passed both times).
  - [x] **1.8xh Stabilise CI "Start Supabase"** (from the Flaky lines on #124, #135 and main after #145, three times now): port 54324 (the mail catcher) was already in use on the runner despite #112's reservation; the rerun passed. Free or reserve the port reliably before `supabase start`.
  - [ ] **1.8xh2 Remove the Supabase start retry:** once a CI run logs what holds port 54324 (`scripts/ci-start-supabase.sh` prints it with a warning), fix that cause and drop the one restart.
  - [ ] **1.8xl Escape in the edit form from anywhere:** while an edit form is open, Escape could listen at the document level (the reviewer's suggestion on #156), not only inside the form. Small; show the owner if it changes behaviour.
- [x] **1.8y One download button on laptops (owner decision C, 27 Dec; mock-up https://claude.ai/artifact/QgAFG6Lz5XdeuQXpDtPiSY, the "One button" side).** (Labels and states below are superseded by the ADR-0024 amendment of 1 Jan: `Download (20)`, an estimated fill, a ✓ for 3 s.) One button that follows what is shown: "Download 46 photos", "Download Mia’s 12 photos", "Download 3 photos", "Download photo". One press: "Preparing 46 photos…", then the download starts by itself; if the browser blocks that, the button says the file is ready for one more press. One photo, opened or ticked, downloads as the picture itself (never a zip); two or more as one zip. Remove "Make a new zip", "Save N photos (zip)", "Choose again" and Select mode's separate download button. A stale zip is remade on the next press without asking, a current one reused, a deleted photo never included. The button stays in view while scrolling. If the page was closed while preparing, the next press uses the finished file. Clear messages stay for failed, taking too long and too many photos. **Show the owner on the real app at laptop size before merging.** Split into PRs as the size limit needs (server/zip reuse first, then the button). Split: **1.8ya** server side (#129), **1.8yb** the button (#135, replacing #130), both merged 1 Jan. Follow-ups after C: make `pendingTooLong`'s `now` required (a defaulted `now` caused #129's fix round); push queued jobs out of the e2e worker's reach before they can be claimed in `download-actions.spec.ts`; note in architecture.md that two presses at the same moment can each queue one zip (harmless); a narrow computer window shows the phone bar before hydration, then the top bar; known limit: a photo uploaded just before a press that finishes processing after the build is left out of a zip that still counts as current (photos have no "ready at" time). Also decide with the owner: on a phone, tapping "✓ Download started" again (Android, or an iPhone fallback) downloads every photo again without saying so.
- [x] **1.8yc Phones on the same button standard (owner, 1 Jan; ADR-0024 amendment).** `Save (20)` on an iPhone or iPad, `Download (20)` on Android: no names, no "photos". The words never change while it works; the button fills as each photo arrives (exact). When done, a ✓ for 3 seconds, then back. Problems show as a line next to Select, not in the button. (Changed after the owner's look, 1 Jan: nothing is remembered, so no `Save (5)` and no save-again question; after the ✓ the ticks clear and Select ends, on computers too.) iPhone batches of 30 read `Save (31–60)`. Android's Select hint becomes a greyed-out `Download (0)` / `Save (0)`. Show the owner phone screenshots before merging.
- [x] **1.8yf Laptop buttons don't stick (owner bug, 1 Jan; option C of https://claude.ai/artifact/CRBfpKHEABXfC8TkF9RRUM).** The stuck bar carried its page-coloured box over the photos; it now scrolls away with the header, in the same place.
- [x] **1.8yd Edit names and dates (owner, 1 Jan; options https://claude.ai/artifact/UwkXKTgkSjdZwqrcLv5fjo, pick A).** Nothing is editable in the app today, though the database already allows it (RLS: events `title`/`date` by the group owner; groups `name` by the owner; profiles `display_name` by self). Add a quiet underlined "Edit" link (like Select / Sign out) in three places:
  - the event page, after the date, for the group's owner only: the title and date turn into a form in place (Event name, 1–80 characters; Date), with Save and Cancel, then "✓ Saved";
  - the side menu, by the group name, for the owner only (1–60 characters);
  - the side menu, by "Signed in as …", for yourself (1–40 characters).
  Owner answers: only the group's owner edits an event (the event's creator doesn't, so no database change); renames happen quietly (no "Renamed by" line). Edge cases: empty or whitespace-only input, too long, emoji and non-Latin text, a double submit, Escape or Cancel, a signed-out or non-owner attempt refused by RLS, a service error, and phone width. The sidebar, the page title and the tab title update after a save. Show the owner screenshots before merging.
  - [x] **1.8yda The event's name and date** (the event page's Edit link, the shared form, `updateEvent`, page metadata). It writes to the database, so the limit is 400 lines.
  - [x] **1.8ydb The group name and your name** (the side menu's two Edit links, `updateGroupName`, `updateMyName`), after 1.8yda.
  - [x] **1.8ydc Edit form polish** (owner-approved fixes 2–4, https://claude.ai/artifact/KKTZUJNbX8x5Er5a3aNTMD): "✓ Saved" in Edit's place, a title-sized name field, the count only in the last 10 characters.
- [x] **1.8yg A you menu behind your initials (owner pick C, 1 Jan; https://claude.ai/artifact/SQmjKS2KTXfAobj5RUz6wH).** Profile settings (your name, email, Change name, Sign out) move into a panel behind your initials, top right on phone and laptop; the group menu's footer is one row. Later the face settings (2.5) go there too.
- [x] **1.8yh Group settings behind a gear (owner, 1 Jan; ADR-0025; mock-up https://claude.ai/artifact/Wwja2brPBwDDFh4tHCLzUx).** A gear beside the group name (sidebar and phone menu) opens `/groups/<id>/settings`: the name with Edit (owner), the members, the invite, then the new controls below. Photos stay when someone leaves or is removed; the owner can't leave; removing someone doesn't change the link by itself. Show the owner screenshots before each merges.
  - [x] **1.8yha The gear and the Group settings page:** the group name's Edit, the member list and the invite link move there from the menu and the old group page.
  - [x] **1.8yhb Remove a member (owner) and Leave group (everyone but the owner),** each asking first in its row. RLS already allows both ("leave or owner removes").
  - [x] **1.8yhc New invite link (owner):** the old link stops working. It needs a database function (only name is updatable today), so it is a migration: ask the owner before applying it to production.
  - [x] **1.8yhd Delete group (owner):** type the group's name to confirm, like Delete event. It deletes every event and photo (storage too, through the existing purge path).
  - [x] **1.8yhe The old group page becomes only the New event form:** done along the way by #151 (members and invite moved out). Opening New event in place was dropped (owner, 2 Jan): the page works as it is.
  - [ ] **1.8yhf Follow-ups from review:** the member list and the owner check read at most 1000 rows (PostgREST's cap): read the role directly and page or limit the list. Ask the owner before awards (M3): should a removed or leaving member's attendance rows go, and how should their earlier photos name them?
- [ ] **1.8r Polish follow-ups.** Done: (a) checked, nothing sticks (48 repeated runs); (b) removed (#109). Left: (c). (a) Check whether "Event deleted" and the error banners can get stuck in the address the way the sign-out note did (a server-action redirect writing the URL after the banner cleared it). (b) Remove the temporary `?debug=viewport` diagnostic (#92) once the Google-app reload issue is understood. (c) The sweep's low-priority items (findings in the 1.8o sweep page).
- [ ] **1.10 [YOU] Real use.** Test on your phone, then use it at a real event.
- [ ] **1.11 Videos (after real use; owner: not needed right now).** Owner, 27 Dec: friends will send videos with their photos (last year's events too), so they must go into the same event, not somewhere else. Today they are refused at upload ("Not added, photos only") and nothing is stored. Steps, each its own PR:
  - [ ] **1.11a Options page first. {opus}** Show at phone and desktop size: how a video looks in the grid (poster frame, a play mark, its length) and in the viewer; the size limit (phone videos are often 100–400 MB a minute in 4K); whether zips include videos. Write an ADR (amends ADR-0014) with the owner's picks, storage use against R2's free 10 GB, and the data-model change (a media type and duration on `photos`, or a separate table).
  - [ ] **1.11b Upload.** Accept common phone video types (MP4/MOV/HEVC) up to the agreed limit, straight to R2 like photos (`events/<id>/originals/`), with resumable or multipart upload if the limit needs it; sha256 duplicate skip as for photos.
  - [ ] **1.11c Worker.** A poster frame (and its 400 px grid copy) and the duration, with a video tool added to the worker image; no other processing.
  - [ ] **1.11d Grid and viewer.** The poster with a play mark and length in the grid; the viewer plays it (no autoplay with sound); Download original works.
  - [ ] **1.11e Zips, deletes, awards.** Zips follow the owner's pick; photo/event/account deletes remove the video and its poster; awards and faces ignore videos for now.

## M2 — Faces ("who is this?" instead of tagging)

- [ ] **2.1 Face detection. {opus}** `worker/app/faces.py` with InsightFace (`buffalo_l`, ONNX, CPU), loaded lazily and unloaded after 5 idle minutes. Detect faces with det_score ≥ 0.6 and width ≥ 40px; store bbox + normalized embedding. Skip `duplicate` photos.
  *Check:* pytest on fixture photos (skip if none); embeddings unit-length; README notes the non-commercial model licence (ADR-0003).
- [ ] **2.2 Clustering job. {opus}** "Process event" (owner) → `cluster_event` job: agglomerative clustering on cosine distance (threshold configurable, start 0.5) into `face_clusters`; match each cluster centroid to `user_face_profiles` of the group and set `suggested_user_id`.
  *Check:* unit test with synthetic embeddings (3 tight groups + noise → 3 clusters); suggestion test.
- [ ] **2.3 "Who's this?" screen.** One card per cluster with up to 6 face crops. Actions: "That's me" (sets consent, confirms cluster, updates `user_face_profiles`), "That's <friend>" (suggestion; that friend confirms on next visit), "Not the same person" on a single face, merge two clusters. Unconfirmed clusters never show a name publicly.
  *Check:* e2e with seeded faces.
- [ ] **2.4 Person filter.** "Photos with <name>" on event and group pages, as another option in 1.6h's filter, with "Download these".
  *Check:* e2e.
- [ ] **2.5 Privacy controls. {opus}** Settings: turn off face matching (unlinks faces, deletes your embeddings and profile centroid), hide me from awards, delete my account (also deletes the zips of every event containing your photos, ADR-0018; if you are a group's only owner, promote the longest-standing member or delete the group if it has none; ADR-0013).
  *Check:* test that deleting removes all rows for that user.
- [ ] **2.6 Labelling tool.** Dev-only `/label/<event>`: for each face pick the correct person or "unknown"; also holding_drink/smiling. Saves to `worker/fixtures/labels/<event>.json`, keyed by photo sha256 + bbox (so labels survive reprocessing).
  *Check:* works locally.
- [ ] **2.7 [YOU] Label one event.** ~20 minutes.
- [ ] **2.8 Face eval. {opus}** `worker/eval/faces_eval.py`: precision/recall of cluster→person, manual-fix rate; 3 thresholds; results table in `docs/eval.md`.
  *Check:* `make eval` prints the table.
- [ ] **2.9 Bug bash (M2).** As 1.8i, with goals for faces: process an event, confirm "That's me", turn face matching off, delete a test account.

## M3 — Awards + recap

- [ ] **3.1 [YOU] Vision-model API key** with a spending limit. See YOUR_CHECKLIST.md, Session 5.
- [ ] **3.2 Per-person attributes. {opus}** Per consenting user's face: crop bbox widened 1.6× and extended down 3× face height, resize ≤ 768px, one call via `vlm.py` returning JSON `{holding_drink, drink_type, smiling, sunglasses}`. Validate; cache by face + model + prompt_version; cap per event (`VLM_MAX_CALLS_PER_EVENT`, default 600).
  *Check:* pytest with mocked VLM; one live test skipped without a key.
- [ ] **3.3 Awards.** One function per award with a unit test on seeded data. Count each image once (exclude `duplicate`). Skip `hidden_from_awards`. Minimum 5 appearances for percentage awards. Attended = in `event_attendees`, uploaded, or appears.
  - Paparazzi, Ghost of the Night, Dynamic Duo, Night Owl / First Home (skip if < 50% of photos have a timestamp), Shakiest Hands (uploader, lowest median blur), Most Likely to Have a Drink, Biggest Smile, Sunglasses Indoors.
  *Check:* all award tests pass.
- [ ] **3.4 Recap page.** Award cards with the winner's best photo and a playful stats line. "That's wrong" sets `awards.hidden`.
  *Check:* e2e on seeded event.
- [ ] **3.5 Share card.** OG image route, story and WhatsApp sizes; only consenting, non-hidden people.
  *Check:* image renders; snapshot in `docs/`.
- [ ] **3.6 Drink/smile eval.** Accuracy vs labels, split dark vs bright photos, per prompt_version. Add to `docs/eval.md`.
  *Check:* `make eval` prints both tables.
- [ ] **3.7 [YOU] Run it on a real event.**
- [ ] **3.8 Bug bash (M3).** As 1.8i, with goals for the recap: open the recap, share a card, hide yourself from awards.

## M4 — Portfolio finish

- [ ] **4.1 README v2.** Problem, demo GIF (**[YOU]** supply photos you're allowed to show), architecture, evaluation results, privacy design, cost (about £5/month), what I'd change to scale.
- [ ] **4.2 Cleanup.** Remove dead code, fresh-clone check, LICENSE, pinned dependencies.
  *Check:* fresh clone → `make dev` → smoke test passes.

---

## Later (not now)
- Photo format (owner, 27 Dec): build nothing now. The owner's iPhone takes HEIF, but its uploads arrive as JPEG. Look again only if a HEIC original ever causes trouble on Windows or Android.

Delete unclaimed faces after an event (ADR-0009, before a second group joins), Supabase Pro when real groups use it, proper queue, GPU worker, commercially licensed face model, push notifications.

## Ideas from the owner (not scheduled yet)
- `getClaims()` for page reads (faster auth check than `getUser()`).
- An automatic photo-loading check (like the smoke speed check, for images).
Game-like features for the friend group. Each one becomes a task with its own acceptance check once it's scheduled.

- **Face-off voting ("who mogged who").** On a photo, someone picks two friends who appear in it. The page shows the photo, with the two faces cropped side by side underneath as **A** and **B**. The other members of the group vote, and the two friends shown can't vote on their own face-off. Results feed a scoreboard and/or the awards (M3), for example an all-time leaderboard per group, or "Mogger of the Night" per event.
  - **Needs first:** faces (M2: detection, grouping, "That's me", so we know who is in a photo and where their face is) and the consent rules (`face_matching_consent`: only people who have opted in can be put in a face-off).
  - **To decide when it's scheduled:**
    - who may start a face-off (anyone, or only people in the photo);
    - one vote per member, and whether votes are anonymous;
    - whether people can opt out of face-offs, or hide one they're in;
    - how results are ranked (simple win counts, or Elo-style);
    - the data model (`faceoffs`, `faceoff_votes` with RLS so voters only see their group);
    - keeping it friendly: no face-offs on photos someone hid from awards, and an easy way to delete one.
- More ideas like this will be added here as the owner thinks of them.

