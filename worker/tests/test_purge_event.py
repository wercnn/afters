"""purge_event against local Postgres + local S3 (task 1.6j): only a deleted event's objects go, and only once
no job for it is still queued or running."""
import os
import uuid

import psycopg
import pytest
from botocore.exceptions import EndpointConnectionError
from psycopg.types.json import Jsonb

from app import jobs, purge_event, storage

GROUP = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


@pytest.fixture
def conn():
    try:
        c = jobs.connect()
        storage.ensure_bucket()
    except (psycopg.OperationalError, EndpointConnectionError) as e:
        if os.environ.get("CI"):
            raise
        pytest.skip(f"local Postgres/S3 unreachable: {e}")
    yield c
    c.close()


@pytest.fixture
def cleanup(conn):
    made: list[str] = []
    yield made
    for eid in made:
        storage.delete_keys(storage.list_keys(f"events/{eid}/"))
        conn.execute("delete from public.jobs where payload->>'event_id' = %s", (eid,))
        conn.execute("delete from public.events where id = %s", (eid,))


def _event(conn, cleanup, keep_row: bool) -> str:
    eid = str(uuid.uuid4())
    cleanup.append(eid)
    if keep_row:
        conn.execute("insert into public.events (id, group_id, title, date) values (%s, %s, 'purge test', current_date)",
                     (eid, GROUP))
    for k in ("originals/a.jpg", "thumbs/a.webp", "zips/1.zip", "zips/selections/2.zip"):
        storage.put_bytes(f"events/{eid}/{k}", b"x")
    return eid


def _run(eid, photo_ids=None):
    payload = {"event_id": eid, "photo_ids": [] if photo_ids is None else photo_ids}
    purge_event.handle(jobs.Job(id=0, type="purge_event", payload=payload, attempts=1))


def _purges(conn, eid):
    return conn.execute(
        """select run_after - now() as wait from public.jobs
           where type = 'purge_event' and status = 'queued' and payload->>'event_id' = %s""", (eid,)
    ).fetchall()


def test_deleted_event_loses_every_object_and_others_keep_theirs(conn, cleanup):
    gone = _event(conn, cleanup, keep_row=False)
    other = _event(conn, cleanup, keep_row=False)
    _run(gone)
    assert storage.list_keys(f"events/{gone}/") == []
    assert len(storage.list_keys(f"events/{other}/")) == 4


def test_refuses_an_event_that_still_exists(conn, cleanup):
    eid = _event(conn, cleanup, keep_row=True)
    _run(eid)
    assert len(storage.list_keys(f"events/{eid}/")) == 4
    assert _purges(conn, eid) == []


@pytest.mark.parametrize("status", ["queued", "running"])
def test_waits_while_a_zip_job_for_the_event_is_live(conn, cleanup, status):
    eid = _event(conn, cleanup, keep_row=False)
    conn.execute("insert into public.jobs (type, payload, status) values ('build_zip', %s, %s)",
                 (Jsonb({"event_id": eid}), status))
    _run(eid)
    assert len(storage.list_keys(f"events/{eid}/")) == 4
    later = _purges(conn, eid)
    assert len(later) == 1
    assert 14 * 60 < later[0]["wait"].total_seconds() <= 15 * 60


def test_waits_while_a_photo_job_for_one_of_its_photos_is_running(conn, cleanup):
    eid = _event(conn, cleanup, keep_row=False)
    pid = str(uuid.uuid4())
    conn.execute("insert into public.jobs (type, payload, status) values ('process_photo', %s, 'running')",
                 (Jsonb({"photo_id": pid}),))
    try:
        _run(eid, [pid])
        assert len(storage.list_keys(f"events/{eid}/")) == 4
        assert len(_purges(conn, eid)) == 1
    finally:
        conn.execute("delete from public.jobs where payload->>'photo_id' = %s", (pid,))


def test_finished_jobs_dont_hold_it_up(conn, cleanup):
    eid = _event(conn, cleanup, keep_row=False)
    for status in ("done", "failed"):
        conn.execute("insert into public.jobs (type, payload, status) values ('build_zip', %s, %s)",
                     (Jsonb({"event_id": eid}), status))
    _run(eid)
    assert storage.list_keys(f"events/{eid}/") == []


@pytest.mark.parametrize("bad", [None, "", "not-a-uuid", "../", 42])
def test_ignores_a_job_without_a_valid_event_id(conn, cleanup, bad):
    other = _event(conn, cleanup, keep_row=False)
    purge_event.handle(jobs.Job(id=0, type="purge_event", payload={"event_id": bad}, attempts=1))
    assert len(storage.list_keys(f"events/{other}/")) == 4


def test_gives_up_waiting_after_max_postpones(conn, cleanup):
    eid = _event(conn, cleanup, keep_row=False)
    conn.execute("insert into public.jobs (type, payload, status) values ('some_future_job', %s, 'queued')",
                 (Jsonb({"event_id": eid}),))
    purge_event.handle(jobs.Job(id=0, type="purge_event", payload={"event_id": eid, "postponed": 7}, attempts=1))
    later = conn.execute("""select payload from public.jobs where type = 'purge_event' and status = 'queued'
                            and payload->>'event_id' = %s""", (eid,)).fetchall()
    assert [r["payload"]["postponed"] for r in later] == [8]
    assert len(storage.list_keys(f"events/{eid}/")) == 4
    purge_event.handle(jobs.Job(id=0, type="purge_event", payload={"event_id": eid, "postponed": 8}, attempts=1))
    assert storage.list_keys(f"events/{eid}/") == []


@pytest.mark.parametrize("ids", ["abc", [None, 3, "x"], {"a": 1}])
def test_bad_photo_ids_are_ignored_not_split(conn, cleanup, ids):
    eid = _event(conn, cleanup, keep_row=False)
    conn.execute("insert into public.jobs (type, payload, status) values ('process_photo', %s, 'running')",
                 (Jsonb({"photo_id": "a"}),))
    try:
        _run(eid, ids)
        assert storage.list_keys(f"events/{eid}/") == []  # "abc" must not match the running job for photo "a"
    finally:
        conn.execute("delete from public.jobs where type = 'process_photo' and payload->>'photo_id' = 'a'")
