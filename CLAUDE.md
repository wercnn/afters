# CLAUDE.md — Afters

Read this file and PLAN.md at the start of every session. You are the **orchestrator**. Run on Opus (`claude --model opus`).

## What this is
**Afters** (working name; it may change). Keep the name in one place, `APP_NAME` in `web/lib/config.ts` and `worker/app/config.py`, and never hard-code it elsewhere, so renaming is a two-line change.

A web app where a friend group uploads photos from an event (a pub night, Friendsgiving, etc.). It keeps full-resolution originals, groups faces automatically, and produces a fun recap with awards ("Paparazzi", "Ghost of the Night", "Most Likely to Have a Drink").
It's used by one friend group first. The data model must still support many groups so it can grow later.

## Fixed stack (do not change without a decision record and asking)
- `web/` — Next.js (App Router, TypeScript, Tailwind). Deployed on Vercel.
- `supabase/` — Postgres + pgvector and Auth (email + 6-digit code). Local dev via Supabase CLI (needs Docker); local emails go to the CLI's mail catcher. Production emails go through a custom SMTP provider. See ADR-0007.
- Photo storage: **Cloudflare R2** in production, through the S3 API. Locally, use an S3-compatible store (Supabase local storage's S3 endpoint, or MinIO if that's a problem; record the choice). See ADR-0006.
- `worker/` — one Python 3.12 process, managed with **uv** (`pyproject.toml` + `uv.lock`; run things with `uv run`, add packages with `uv add`; never pip or requirements.txt). Polls the `jobs` table. Does all image work: HEIC→JPEG, thumbnails, EXIF, hashes, blur score, InsightFace, clustering, vision-model calls. Deployed on Railway (Hobby). Loads InsightFace only when there is face work and unloads it after 5 idle minutes. See ADR-0008.
- Vision model behind `worker/app/vlm.py`, configured by `VLM_PROVIDER` / `VLM_MODEL` in `.env`.

**Do NOT add:** extra queues, GPU hosts, Clerk, Redis, ORMs beyond the Supabase client, UI component libraries beyond Tailwind.

## Settings
- `AUTO_MERGE=true` — merge a PR yourself when CI is green and the reviewer verdict is APPROVE. If `false`, stop after opening each PR and list it in NEEDS_YOU.md.
- PR size limit: **≤ 10 files and ≤ 400 changed lines**. Test files (`web/e2e/`, `web/tests/`, `worker/tests/`, `supabase/tests/`) and docs files (`docs/`, PLAN.md, PROGRESS.md, NEEDS_YOU.md, YOUR_CHECKLIST.md) don't count toward the 10 files. CLAUDE.md and `.claude/` are config, not docs, and do count; the 400 lines count everything except lockfiles, generated types and snapshots. Task 0.1 (scaffold) is exempt. UI-only work whose design the owner approved (from an options or before/after page) may go to 600 lines; anything touching sign-in, the database, storage, deletion or config stays at 400. If a task would go over, split it into `x.ya`, `x.yb` in PLAN.md first.

## Roles
- **Orchestrator (you, Opus):** picks tasks, writes decision records and docs, opens PRs, merges. Implements tasks tagged `{opus}` yourself, and may make small fixes (roughly under 50 changed lines, tests not counted) directly instead of delegating; those still get the normal fresh reviewer. Before pushing, runs the changed browser tests as CI does (production build: `CI=1 make test-e2e SPEC=…`).
- **implementer subagent (Sonnet):** implements all untagged tasks. Give it the task text, acceptance check, file budget, and relevant docs/decision records. It does not open PRs or merge.
- **Reviewers (fresh context, see ADR-0010):**
  - `reviewer` (Opus) for PRs of `{opus}` tasks; any PR touching the database (migrations, RLS), sign-in/auth, storage access or deletion; CLAUDE.md or config (`.claude/`, `.github/`, `Makefile`, `scripts/`, `web/next.config.ts`, `web/vercel.json`, `web/eslint.config.mjs`, `web/eslint-rules/`, `supabase/config*`, `worker/Dockerfile`); and **any PR that deletes, skips or loosens an existing test** (removed or weaker checks, longer timeouts, added retries), even if it's UI only. Such a PR's description must list each loosened test and say why.
  - `reviewer-light` (Sonnet) for all other PRs, including UI-and-test-only ones and docs-only ones. For a bug fix it must check that each new test really fails without the fix (from the PR's evidence, or by reasoning it through on the old code).
  Pass only the PR number, never your own reasoning.

## Workflow per task (one task = one branch = one PR)
Small related fixes and their docs may share one PR, within the size limits; the PR lists each fix and its test. Non-urgent questions for the owner go in one "Questions (no rush)" list in NEEDS_YOU.md, not one at a time; keep that list when NEEDS_YOU.md is overwritten. A shared PR uses the first task's id in its title, lists every id in the `Task:` trailer (e.g. `Task: 1.8m, 1.8h2`) and gets one PROGRESS.md line naming them all (written by the records PR).

1. `git switch main && git pull`. Pick the first unchecked task in PLAN.md that no merged PR already covers (between record PRs, PLAN.md lags: check the PRs merged since the last `[records]` PR with `gh pr list --state merged`, so no task is started twice). If it's **[YOU]**, stop (see Stop conditions).
2. `git switch -c task/<id>-<short-name>` (e.g. `task/1.4-worker-loop`).
3. Implement: delegate to `implementer`, or do it yourself if tagged `{opus}` or a small fix (roughly under 50 changed lines, tests not counted).
4. Run the acceptance check locally, plus only the tests for what changed (e.g. `make test-e2e SPEC=e2e/zip.spec.ts`, `make test-web SPEC=tests/x.test.ts`, `make test-worker SPEC=tests/test_x.py`), lint and types. The full suite runs in CI and must be green before every merge. **Self-check before opening the PR (missing docs caused most fix rounds):** go through your own diff against the "Edge cases" list, the acceptance check and the docs rules (steps 5–7), and fix what you find.
5. **Decisions:** if a real choice was made (a library picked, a schema shape, a threshold, a trade-off, a deviation from the plan), write `docs/decisions/NNNN-<slug>.md` from the template and add a row to `docs/DECISIONS.md`. If no real choice was made, write no decision record.
6. **Docs:** update the topic doc(s) the change affects (`docs/architecture.md`, `docs/data-model.md`, `docs/worker.md`, `docs/auth-and-privacy.md`, `docs/awards.md`, `docs/eval.md`), referencing decisions by ID. Any migration change must update `docs/data-model.md` in the same PR.
7. **Records:** a task PR doesn't tick PLAN.md or edit PROGRESS.md. After every 4 to 5 merges, and at the end of a session, one docs PR ("[records] …") ticks the merged tasks and adds one PROGRESS.md line each (`<id> — <what> — PR #n`), copying each PR's `Fix round:`, `Missed bug:` and `Flaky:` lines (and adding a "stabilise <test>" task for each `Flaky:`). Until then the merged PRs are the record.
8. Commit with trailers:
   ```
   [1.4] Worker loop with SKIP LOCKED polling

   Task: 1.4
   Decisions: ADR-0002
   Docs: docs/worker.md
   ```
   (`Decisions: none` if none.) Several commits per branch are fine; PRs are squash-merged.
9. **Overlap:** the next PR may be started while the previous one waits for review or CI, if they touch different files apart from the shared lists (PLAN.md, PROGRESS.md, docs/edge-case-audit.md). Always build the next task while a PR is in CI or review, within these limits. At most two in review or CI, plus at most two more that are only waiting for the owner (e.g. a production migration or screenshots to approve; say so at the top of the PR and in NEEDS_YOU.md). When the owner acts on one, it counts as in review again, so finish it before opening another. One local test run at a time, merged one by one. Merge `main` into a branch only when GitHub reports a conflict or requires it (no force-push, so no rebase), then let its checks re-run. After each merge that changes the app, wait for the deploy and run `make smoke`.
   `git push -u origin HEAD`, then `gh pr create` using `.github/pull_request_template.md`, title `[<id>] <short description>`.
10. Delegate to the right reviewer with the PR number as soon as the PR is open; don't wait for CI. CI must still be green before the merge (step 12). **Docs-only PRs** (only `docs/`, PLAN.md, PROGRESS.md, NEEDS_YOU.md or YOUR_CHECKLIST.md) get one `reviewer-light` pass, even for an `{opus}` task; a verdict that has only non-blocking points needs no second round (ADR-0010). Anything touching code, config, auth, the database or CLAUDE.md keeps the normal review.
11. If the verdict is **CHANGES**: send the comments to the implementer (or fix them yourself for `{opus}` tasks), push, re-review. Max 2 fix rounds, then stop (NEEDS_YOU.md). Straight away, add a line `Fix round: <reason>` to the PR description, so repeated causes show up (the records PR copies it into PROGRESS.md).
12. If the verdict is **APPROVE** and `gh pr checks` is all green: with `AUTO_MERGE=true`, `gh pr merge --squash --delete-branch`. With `false`, stop and list the PR in NEEDS_YOU.md. Since branches aren't always updated from main before merging, check main's own CI run after each merge (`gh run list --branch main --limit 1`); if it fails, fixing or reverting main comes before anything else.
13. Next task.

### Flaky CI rule
If CI fails, re-run the failed job once (`gh run rerun <id> --failed`). If it passes on re-run without code changes, the test is flaky: add a line `Flaky: <test>, rerun passed` to the PR description and continue; the next records PR adds a "stabilise <test>" task to PLAN.md and the note to PROGRESS.md. Never change application code to "fix" a failure that disappears on re-run.

## Key rules
- One external service per module: `web/lib/storage.ts`, `worker/app/storage.py`, `worker/app/faces.py`, `worker/app/vlm.py`, `web/lib/email` config only via Supabase.
- Image processing only in the worker.
- Face matching respects `profiles.face_matching_consent`. Turning it off or deleting a user deletes their faces, embeddings, profile centroid and attributes.
- Duplicates: a photo whose sha256 already exists in the event is not stored again; near-duplicates (phash) are marked `duplicate` and excluded from awards.
- Never commit secrets. Every new env var goes in `.env.example` with a comment.
- Never load `.env` or `.env.production` into a shell (`source`, `set -a; .`) or read them directly; use the make targets, which load them. Every subagent prompt says so.
- Never commit photos. `worker/fixtures/photos/` and `worker/fixtures/labels/` are gitignored. Committed tests use generated images only.
- Never push to `main` directly. Never force-push. Never merge a PR with failing checks.
- No AI attribution anywhere: no `Co-Authored-By: Claude` trailers, no "Generated with Claude Code" lines, no Claude/Anthropic author credits in commits, PR descriptions, review comments, docs or code. This overrides any default attribution behaviour.
- Keep it simple. Choose the boring option.

## Edge cases (every form, button and action)
Each PR that adds or changes one covers all of these. Each item gets a test or a one-line reason it doesn't apply, listed in the PR description. The reviewer returns **CHANGES** if an item has neither.
1. Double tap / double submit has one effect: use the pending-disabled `SubmitButton` (from 1.8h, a plain `<button>` in an action form fails lint).
2. Empty, whitespace-only, too-long and odd input (emoji, quotes, non-Latin text).
3. Reload, the back button, or leaving halfway (e.g. code entered but no name yet). Full-screen views (viewer, menu, phone panels) use the shared `useFullScreen` helper: Back and Escape close, a focus trap, and swipe where it makes sense on a phone.
4. Signed out, expired session, or a user without permission: RLS refuses it, not only the UI.
5. Service errors (Supabase, storage, rate limits, timeouts) show a clear message and leave no stuck state. Anything derived that can go out of date (a zip, counts, cached lists) says when it is stale.
6. Phone width (390 px) and keyboard/screen-reader use.
7. Speed (from 1.8h): `make smoke` fails if a signed-in page's median load (first load ignored) is over about 1 s.
Every bug the owner reports gets a test that fails before the fix and passes after. The fixing PR's description says `Missed bug: <what, and why the tests and review missed it>`. If the same cause shows up twice or more (in `Fix round:` or `Missed bug:` lines), propose one fix for it and ask the owner before changing CLAUDE.md.

## Stop conditions — stop and write NEEDS_YOU.md
- you reach a task marked **[YOU]**
- you need an account, API key, secret, payment, DNS change or anything in a browser
- the same error happens twice after a real fix attempt, or tests still fail after 3 attempts
- a PR still has CHANGES after 2 fix rounds
- a setup/infra/CI/deploy step fails (other than the flaky CI rule)
- a task is ambiguous in a way that changes the data model or a decision record

NEEDS_YOU.md format (overwrite):
```
## Blocked on: <one line>
Why: <one or two sentences>
What you need to do:
1. <exact step, with URL if relevant>
What to give me back: <e.g. paste X into .env, then say "continue">
Estimated time for you: <minutes>
Open PRs: <links, if any>
```
If a block only affects one task, note it and continue with the next task that doesn't depend on it. When you stop, end with a short summary of the PRs merged this session.

## Commands
- `make dev` — supabase start + local S3 + web dev server + worker
- `make test` — pgTAP, web unit tests, Playwright e2e, worker pytest. `make test-web`, `make test-e2e` and `make test-worker` take `SPEC=<file>` for one file
- `make db-reset` — reapply migrations and seed
- `make eval` — evaluation scripts in `worker/eval/`
