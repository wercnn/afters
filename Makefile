.PHONY: install env dev stop test test-checks test-db test-web test-e2e test-e2e-ui test-worker db-reset eval s3-check deploy-db r2-cors signin-code smoke allow-group-creator bugbash-setup bugbash-code bugbash-cleanup

# Export .env (if present) to child processes
ifneq (,$(wildcard .env))
include .env
export
endif

install:
	cd web && npm ci && npx playwright install $(if $(CI),--with-deps) chromium
	cd worker && uv sync

env:
	supabase start
	./scripts/make-env.sh

dev:
	supabase start
	@test -f .env || ./scripts/make-env.sh
	cd worker && uv run python -m app.s3_smoke
	@trap 'kill 0' INT TERM EXIT; \
	(cd web && NEXT_PUBLIC_SUPABASE_URL=$(SUPABASE_URL) NEXT_PUBLIC_SUPABASE_ANON_KEY=$(SUPABASE_ANON_KEY) npm run dev) & \
	(cd worker && uv run python -m app.main) & \
	wait

stop:
	supabase stop

test: test-db test-web test-e2e test-worker

# CI runs these in one job and the browser tests in two shards (SHARD=1/2, SHARD=2/2), see .github/workflows/ci.yml.
test-checks: test-db test-web test-worker

test-db:
	supabase test db

# SPEC=<file> runs one test file (e.g. SPEC=tests/selection.test.ts); empty runs them all.
test-web:
	cd web && npm test -- $(SPEC)

# The worker runs for the whole Playwright run (it makes the thumbnails) and is always stopped afterwards.
test-e2e:
	@(cd worker && exec uv run python -m app.main) & pid=$$!; \
	trap 'pkill -P $$pid 2>/dev/null; kill $$pid 2>/dev/null' EXIT; \
	cd web && npm run e2e -- $(SPEC) $(if $(SHARD),--shard=$(SHARD))

# Same as test-e2e, but opens the Playwright UI so you can watch the tests.
test-e2e-ui:
	@(cd worker && exec uv run python -m app.main) & pid=$$!; \
	trap 'pkill -P $$pid 2>/dev/null; kill $$pid 2>/dev/null' EXIT; \
	cd web && npx playwright test --ui

test-worker:
	cd worker && uv run pytest $(SPEC)

db-reset:
	supabase db reset

eval:
	@if [ -d worker/eval ]; then cd worker && uv run python -m eval; else echo "Nothing to eval yet (worker/eval does not exist)."; fi

s3-check:
	cd worker && uv run python -m app.s3_smoke

# Make the 400 px grid thumbnails for older photos (task 1.8qb). Safe to rerun. ARGS="--dry-run --event <uuid>"
backfill-grid:
	cd worker && uv run python -m app.backfill_grid $(ARGS)

# Make the 400 px grid thumbnails for older photos (task 1.8qb). Safe to rerun. ARGS="--dry-run --event <uuid>"
backfill-grid:
	cd worker && uv run python -m app.backfill_grid $(ARGS)

# ---- Production (task 1.8). Values come from .env.production and are never printed. ----
PROD = cd worker && uv run python ../scripts/with_prod_env.py --

# Apply supabase/migrations to the hosted database (no seed data).
deploy-db:
	$(PROD) supabase db push --remote={DATABASE_URL} --yes

# Same, against production. Needs the owner's OK first. Try ARGS=--dry-run before the real run.
backfill-grid-prod:
	$(PROD) uv run python -m app.backfill_grid $(ARGS)

# Same, against production. Needs the owner's OK first. Try ARGS=--dry-run before the real run.
backfill-grid-prod:
	$(PROD) uv run python -m app.backfill_grid $(ARGS)

# Allow browser uploads to R2 from PUBLIC_APP_URL. Prints the JSON to paste in Cloudflare if refused.
r2-cors:
	$(PROD) python scripts/r2_cors.py

# Stage 1 sign-in: on the sign-in page, type your email and tap "I already have a code" (sends no email),
# then run this and type the printed code. Prints only the 6 digits.
# (If you use "Send me a code" instead, request on the page FIRST: a later page request cancels this code.)
signin-code:
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/signin-code.ts

# Live smoke test against PUBLIC_APP_URL: sign in → upload → thumbnail → download, then clean up.
smoke:
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/smoke.ts

# Let the owner (SMOKE_TEST_EMAIL) start groups in production (ADR-0021). Sign in once on the site first.
allow-group-creator:
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/allow-group-creator.ts

# Bug bash on the live site (docs/bug-bash.md). Acts only on bugbash-a/b@example.com and their throwaway group; sends no email.
bugbash-setup:
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/bugbash.ts setup

# make bugbash-code WHO=a   (or b): prints a fresh 6-digit sign-in code.
bugbash-code:
	@test -n "$(WHO)" || { echo "usage: make bugbash-code WHO=a|b"; exit 2; }
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/bugbash.ts code $(WHO)

# Deletes the throwaway group, its photos and storage objects, and both accounts.
bugbash-cleanup:
	@$(PROD) node --experimental-strip-types --no-warnings web/scripts/bugbash.ts cleanup
