# ADR-0015: The worker talks to Postgres directly with psycopg

- Status: accepted
- Date: 2026-12-25
- Tasks: 1.4a, 1.4c, 1.8
- PRs: #13
- Docs affected: docs/worker.md

## Context
ADR-0002 claims jobs with `SELECT … FOR UPDATE SKIP LOCKED`. PostgREST, which supabase-py uses, can't express row locks or a claim-and-update in one statement, so the Supabase client can't claim jobs safely. CLAUDE.md rules out ORMs beyond the Supabase client.

## Decision
The worker uses **psycopg 3** (`psycopg[binary]`), a plain driver rather than an ORM, with hand-written SQL in `worker/app/jobs.py`. It connects with `DATABASE_URL` as a privileged role, so RLS doesn't apply. That fits the rule that jobs and embeddings are service-role only (ADR-0013). The connection runs in autocommit, and each queue operation is one atomic statement. In production `DATABASE_URL` is the Supabase **session pooler** URL, because Railway may not reach the IPv6-only direct host (task 1.8).

Queue rules:
- Up to 3 attempts, counted when a job is claimed.
- Retry backoff of 30 s, then 60 s.
- A job left `running` for more than 10 minutes is requeued with no backoff (`run_after = now()`), or marked failed if it is out of attempts. The worker checks for these every 60 s.
- `complete` and `fail` match on `attempts` as well as `status`, so a worker that outlived a stuck requeue can't overwrite a newer claim's result.
- Error text is stored without NUL bytes and is cut from the front, so the last traceback frame survives. Any `psycopg.Error` in the loop is logged and followed by a reconnect, never a crash.
- The worker claims only the job types it has handlers for.

## Alternatives considered
- supabase-py with an RPC function for the claim. That adds a SQL function to keep in sync and still needs the service-role key. A driver is simpler.
- SQLAlchemy. It's an ORM, which CLAUDE.md rules out, and it isn't needed for five statements.

## Consequences
The worker needs `DATABASE_URL`, already in `.env.example`, in addition to S3 settings. Any schema change touching `jobs` must keep `jobs.py` in sync, and the tests in `worker/tests/test_jobs.py` run against the real local database.
