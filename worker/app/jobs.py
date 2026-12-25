"""The `jobs` table as a queue (ADR-0002). Plain SQL through psycopg (ADR-0015).

Lifecycle: queued -> running (claim: attempts += 1, locked_at = now) -> done
                           \\-> queued again with backoff, or failed after MAX_ATTEMPTS
A job left `running` for longer than STUCK_AFTER (worker crashed) is requeued, or failed if out of attempts.
"""
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import env

MAX_ATTEMPTS = 3
STUCK_AFTER = "10 minutes"
BACKOFF_BASE_SECONDS = 30  # retry after 30s, then 60s
MAX_ERROR_CHARS = 4000


@dataclass(frozen=True)
class Job:
    id: int
    type: str
    payload: dict[str, Any]
    attempts: int


def connect() -> psycopg.Connection:
    """Autocommit: every queue operation below is a single atomic statement."""
    return psycopg.connect(env("DATABASE_URL"), autocommit=True, row_factory=dict_row)


def enqueue(conn: psycopg.Connection, type_: str, payload: dict[str, Any]) -> int:
    row = conn.execute(
        "insert into public.jobs (type, payload) values (%s, %s) returning id", (type_, Jsonb(payload))
    ).fetchone()
    return row["id"]


def claim(conn: psycopg.Connection, types: list[str]) -> Job | None:
    """Take the oldest due job of the given types. SKIP LOCKED: concurrent workers never block or double-claim."""
    row = conn.execute(
        """
        with next as (
          select id from public.jobs
          where status = 'queued' and run_after <= now() and type = any(%s)
          order by run_after, id
          for update skip locked
          limit 1
        )
        update public.jobs j
        set status = 'running', locked_at = now(), attempts = j.attempts + 1
        from next where j.id = next.id
        returning j.id, j.type, j.payload, j.attempts
        """,
        (types,),
    ).fetchone()
    return Job(**row) if row else None


def complete(conn: psycopg.Connection, job: Job) -> None:
    conn.execute(
        "update public.jobs set status = 'done', locked_at = null, error = null where id = %s and status = 'running'",
        (job.id,),
    )


def fail(conn: psycopg.Connection, job: Job, error: str) -> None:
    """Requeue with exponential backoff, or mark failed once MAX_ATTEMPTS is reached."""
    conn.execute(
        """
        update public.jobs
        set status = case when attempts >= %(max)s then 'failed' else 'queued' end,
            run_after = now() + make_interval(secs => %(base)s * power(2, greatest(attempts - 1, 0))),
            locked_at = null,
            error = %(error)s
        where id = %(id)s and status = 'running'
        """,
        {"max": MAX_ATTEMPTS, "base": BACKOFF_BASE_SECONDS, "error": error[:MAX_ERROR_CHARS], "id": job.id},
    )


def requeue_stuck(conn: psycopg.Connection) -> int:
    """Recover jobs whose worker died mid-run. Returns how many rows changed."""
    cur = conn.execute(
        f"""
        update public.jobs
        set status = case when attempts >= %s then 'failed' else 'queued' end,
            locked_at = null,
            run_after = now(),
            error = coalesce(error || E'\\n', '') || 'worker stopped responding (locked > {STUCK_AFTER})'
        where status = 'running' and locked_at < now() - interval '{STUCK_AFTER}'
        """,
        (MAX_ATTEMPTS,),
    )
    return cur.rowcount
