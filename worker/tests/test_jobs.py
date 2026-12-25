"""Job queue tests against the local Supabase Postgres (DATABASE_URL). Each test uses its own job type."""
import os
import uuid

import psycopg
import pytest

from app import jobs, main


@pytest.fixture
def conn():
    try:
        c = jobs.connect()
    except psycopg.OperationalError as e:
        if os.environ.get("CI"):
            raise
        pytest.skip(f"local Postgres unreachable: {e}")
    yield c
    c.close()


@pytest.fixture
def jtype(conn):
    t = f"test_{uuid.uuid4().hex[:12]}"
    yield t
    conn.execute("delete from public.jobs where type = %s", (t,))


def row(conn, job_id):
    return conn.execute("select * from public.jobs where id = %s", (job_id,)).fetchone()


def test_claim_complete(conn, jtype):
    jid = jobs.enqueue(conn, jtype, {"x": 1})
    job = jobs.claim(conn, [jtype])
    assert job is not None and job.id == jid and job.payload == {"x": 1} and job.attempts == 1
    r = row(conn, jid)
    assert r["status"] == "running" and r["locked_at"] is not None
    assert jobs.claim(conn, [jtype]) is None  # nothing else queued
    jobs.complete(conn, job)
    assert row(conn, jid)["status"] == "done"


def test_only_claims_requested_types(conn, jtype):
    jobs.enqueue(conn, jtype, {})
    assert jobs.claim(conn, [jtype + "_other"]) is None


def test_skip_locked_does_not_block_or_double_claim(conn, jtype):
    jid = jobs.enqueue(conn, jtype, {})
    other = jobs.connect()
    try:
        with other.transaction():
            other.execute("select id from public.jobs where id = %s for update", (jid,))
            # Row locked by another session: claim skips it immediately instead of waiting.
            conn.execute("set statement_timeout = '2s'")
            assert jobs.claim(conn, [jtype]) is None
        assert jobs.claim(conn, [jtype]).id == jid
    finally:
        conn.execute("reset statement_timeout")
        other.close()


def test_fail_backs_off_then_fails_after_max_attempts(conn, jtype):
    jid = jobs.enqueue(conn, jtype, {})
    for attempt in range(1, jobs.MAX_ATTEMPTS + 1):
        job = jobs.claim(conn, [jtype])
        assert job is not None and job.attempts == attempt
        jobs.fail(conn, job, f"boom {attempt}")
        r = row(conn, jid)
        assert r["error"] == f"boom {attempt}"
        if attempt < jobs.MAX_ATTEMPTS:
            assert r["status"] == "queued"
            assert jobs.claim(conn, [jtype]) is None  # backoff: not due yet
            conn.execute("update public.jobs set run_after = now() where id = %s", (jid,))
    assert row(conn, jid)["status"] == "failed"


def test_requeue_stuck(conn, jtype):
    stuck = jobs.enqueue(conn, jtype, {})
    dead = jobs.enqueue(conn, jtype, {})
    fresh = jobs.enqueue(conn, jtype, {})
    conn.execute(
        "update public.jobs set status = 'running', locked_at = now() - interval '11 minutes', attempts = 1 where id = %s",
        (stuck,))
    conn.execute(
        "update public.jobs set status = 'running', locked_at = now() - interval '11 minutes', attempts = %s where id = %s",
        (jobs.MAX_ATTEMPTS, dead))
    conn.execute("update public.jobs set status = 'running', locked_at = now(), attempts = 1 where id = %s", (fresh,))

    assert jobs.requeue_stuck(conn) >= 2
    assert row(conn, stuck)["status"] == "queued" and row(conn, stuck)["locked_at"] is None
    assert "stopped responding" in row(conn, stuck)["error"]
    assert row(conn, dead)["status"] == "failed"
    assert row(conn, fresh)["status"] == "running"  # still within the 10-minute window


def test_error_with_nul_bytes_is_recorded_not_fatal(conn, jtype):
    jid = jobs.enqueue(conn, jtype, {})

    def handler(_payload):
        raise ValueError("bad EXIF \x00\x00 in file")

    assert main.run_once(conn, {jtype: handler})
    r = row(conn, jid)
    assert r["status"] == "queued" and r["error"].startswith("ValueError: bad EXIF  in file")


def test_long_error_keeps_the_tail(conn, jtype):
    jobs.enqueue(conn, jtype, {})
    job = jobs.claim(conn, [jtype])
    jobs.fail(conn, job, "x" * 10_000 + "LAST FRAME")
    err = row(conn, job.id)["error"]
    assert len(err) == jobs.MAX_ERROR_CHARS and err.endswith("LAST FRAME")


def test_stale_worker_cannot_overwrite_newer_claim(conn, jtype):
    jid = jobs.enqueue(conn, jtype, {})
    stale = jobs.claim(conn, [jtype])
    conn.execute("update public.jobs set locked_at = now() - interval '11 minutes' where id = %s", (jid,))
    jobs.requeue_stuck(conn)
    fresh = jobs.claim(conn, [jtype])
    assert fresh.attempts == stale.attempts + 1
    jobs.complete(conn, stale)  # the old worker finally returns: ignored
    assert row(conn, jid)["status"] == "running"
    jobs.complete(conn, fresh)
    assert row(conn, jid)["status"] == "done"


def test_run_once_records_success_and_failure(conn, jtype):
    ok = jobs.enqueue(conn, jtype, {"ok": True})
    bad = jobs.enqueue(conn, jtype, {"ok": False})

    def handler(payload):
        if not payload["ok"]:
            raise ValueError("bad photo")

    assert main.run_once(conn, {jtype: handler})
    assert main.run_once(conn, {jtype: handler})
    assert not main.run_once(conn, {jtype: handler})
    assert row(conn, ok)["status"] == "done"
    r = row(conn, bad)
    assert r["status"] == "queued" and r["error"].startswith("ValueError: bad photo")
