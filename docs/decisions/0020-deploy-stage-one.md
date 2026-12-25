# ADR-0020: Production deploy, stage 1 (no domain yet)

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.7, 1.8a, 1.8b, 1.8c, 1.8d
- PRs: #42, #43, #44, #45, #47
- Docs affected: docs/architecture.md, docs/worker.md, YOUR_CHECKLIST.md

## Context
The owner chose to deploy before building more features (1.6g/1.6h), and before picking the product name and buying a domain. The stack is fixed: Vercel (web), Supabase (database and auth), Cloudflare R2 (photos) and Railway (worker), as set by ADR-0001, ADR-0006, ADR-0007 and ADR-0008. Several things turned out differently from the plan:
- Railway no longer offers `railway.toml` for new services.
- The R2 token is scoped to object read/write on one bucket, so it can't change bucket settings.
- Supabase's built-in email locks the email template until a custom SMTP provider is connected, so the email it sends has no 6-digit code.
- The new project used `sb_publishable_`/`sb_secret_` keys and 8-digit codes by default.

## Decision
- **Two stages.**
  - Stage 1, now: the site runs on its free `afters-beta.vercel.app` address, with Supabase's built-in email. Only the owner can sign in.
  - Stage 2 (1.8c), once the name is picked: domain, SMTP provider, Vercel domain, Supabase URLs, R2 CORS origin and `PUBLIC_APP_URL`.
- **Worker on Railway via `worker/Dockerfile`**, with the service's root directory set to `worker` and settings in Railway's variables.
  - The image is python:3.12-slim with uv pinned and `uv sync --frozen --no-dev`.
  - It runs as a non-root user that has a home directory (InsightFace caches models there later).
- **Vercel builds production only.** This is the Ignored Build Step "Only build production", set in the dashboard. PR previews would otherwise build without the production variables, or worse, against the production database. A `vercel.json` with `git.deploymentEnabled` didn't stop the previews, so it was removed.
- **Production commands load `.env.production` through `scripts/with_prod_env.py`.**
  - It never prints values, fills in `{NAME}` placeholders in arguments, and drops app settings inherited from the local `.env`, so a missing key fails instead of quietly pointing at local services.
  - Targets: `make deploy-db` (`supabase db push --remote=<url> --yes`, migrations only, no seed), `make r2-cors`, `make signin-code` and `make smoke`.
- **R2 CORS** allows `PUT`, `GET` and `HEAD` with `content-type` from `PUBLIC_APP_URL` only. `make r2-cors` tries `PutBucketCors`. With an object-scoped token it is refused, and the script prints the JSON for the owner to paste in Cloudflare. No admin key is requested.
- **Checksums only when required**, on both S3 clients:
  - boto3: `request_checksum_calculation="when_required"`;
  - AWS SDK v3: `requestChecksumCalculation: "WHEN_REQUIRED"`.
  Newer SDKs add checksums by default, and R2 doesn't accept every algorithm.
- **Stage 1 sign-in for the owner:**
  1. On the sign-in page, the owner types their email and taps **I already have a code**. This opens the code boxes without calling `signInWithOtp`, so no email is sent and the 2-per-hour built-in email limit doesn't matter. It also works right after an "email rate limit exceeded" error (task 1.8d).
  2. They run `make signin-code`. It uses the admin `generateLink` call and prints only the 6-digit code for `SMOKE_TEST_EMAIL`.
  3. They type that code. `verifyOtp` still checks it, so the button skips nothing but the email.
  The code verifies with `verifyOtp` type `email`, also for a new user; this was checked against local GoTrue. If "Send me a code" is used instead, the order matters: a page request made after the script runs cancels the printed code. Email OTP length is set to 6 in the dashboard to match the six boxes.
- **Smoke test (`make smoke`, `web/scripts/smoke.ts`)** runs against the live site:
  - It signs in with an admin-generated code and stores the session in the same cookie format the site's server client reads (`@supabase/ssr`).
  - In a throwaway group and event, it checks the event page, upload prepare, the browser's CORS preflight from the site, the direct upload, complete, the worker's thumbnail and the download. The downloaded bytes must hash to the upload's sha256.
  - It cleans up the storage objects, jobs, event and group.
  - It prints step names only.

- **Vercel functions run in London (`lhr1`)**, next to the database (eu-west-2). This is set in `web/vercel.json` and in the dashboard (task 1.8g). On Vercel's default region, signed-in group and event pages took 1.1–1.9 s, because each page makes about 10 sequential database calls. In London they take 0.34–0.57 s, about 3× faster. Running the independent calls in parallel is the next step if pages need to get faster.

## Alternatives considered
- **Accepting the magic link from the default email in stage 1:** rejected by the owner. It would add a second sign-in path that ADR-0007 deliberately avoids.
- **Brevo SMTP with a personal address as sender, before buying a domain:** likely to land in spam, and it's redone in stage 2 anyway.
- **An R2 admin token so the script can set CORS:** rejected. The owner keeps the token scoped to one bucket's objects.
- **Preview deployments with their own variables:** they would share the production database and storage.

## Consequences
- **Stage 1:**
  - Only the owner can sign in.
  - Built-in email allows about 2 sign-in requests per hour.
  - Friends wait for stage 2.
- **Stage 2 changes settings, not code:**
  - Supabase site URL and redirects;
  - R2 CORS origins (add the domain);
  - `PUBLIC_APP_URL`;
  - the SMTP sender and the email template with `{{ .Token }}` (`supabase/templates/otp.html`).
  Existing sign-ins on the `.vercel.app` address have to sign in again on the domain.
- `make deploy-db` passes the database URL in argv, so it shows in `ps` while it runs. That's accepted on the owner's own laptop.
- Railway's metrics are the only view of the worker's memory. The owner reads them, because the orchestrator has no Railway access and must never use the Railway or Vercel CLIs on the owner's accounts.
