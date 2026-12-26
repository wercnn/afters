"""Worker loop: poll `jobs`, run the handler for each claimed job, record the outcome (ADR-0002, ADR-0015).

Idle sleep is 3s; polling also keeps the free Supabase project from pausing (ADR-0006).
"""
import time
import traceback
from collections.abc import Callable

import psycopg

from app import build_zip, jobs, process_photo, purge_event
from app.config import APP_NAME

IDLE_SLEEP_SECONDS = 3
STUCK_CHECK_EVERY_SECONDS = 60

Handler = Callable[[jobs.Job], None]  # gets the whole job (payload + attempts), so it can act on its last try

# Job type -> handler. Handlers must be safe to run twice (docs/worker.md).
HANDLERS: dict[str, Handler] = {
    "process_photo": process_photo.handle,
    "build_zip": build_zip.handle,
    "build_selection_zip": build_zip.handle_selection,
    "purge_event": purge_event.handle,
}


def run_once(conn: psycopg.Connection, handlers: dict[str, Handler]) -> bool:
    """Claim and run at most one job. Returns True if a job was processed."""
    job = jobs.claim(conn, list(handlers))
    if job is None:
        return False
    try:
        handlers[job.type](job)
    except Exception as e:  # noqa: BLE001 - any handler error is recorded on the job row
        jobs.fail(conn, job, f"{type(e).__name__}: {e}\n{traceback.format_exc(limit=5)}")
        print(f"job {job.id} ({job.type}) failed, attempt {job.attempts}: {e}", flush=True)
    else:
        jobs.complete(conn, job)
    return True


def main() -> None:
    print(f"{APP_NAME} worker started; handling {sorted(HANDLERS) or 'no job types yet'}", flush=True)
    conn: psycopg.Connection | None = None
    last_stuck_check = 0.0
    while True:
        try:
            if conn is None or conn.closed or conn.broken:
                conn = jobs.connect()
            if time.monotonic() - last_stuck_check > STUCK_CHECK_EVERY_SECONDS:
                if n := jobs.requeue_stuck(conn):
                    print(f"requeued {n} stuck job(s)", flush=True)
                last_stuck_check = time.monotonic()
            if not run_once(conn, HANDLERS):
                time.sleep(IDLE_SLEEP_SECONDS)
        except psycopg.Error as e:
            # Any database error (connection lost, bad data, ...) must not kill the worker: log, reconnect, retry.
            print(f"database error, reconnecting: {type(e).__name__}: {e}", flush=True)
            if conn is not None:
                conn.close()
            conn = None
            time.sleep(IDLE_SLEEP_SECONDS)


if __name__ == "__main__":
    main()
