"""build_zip against local Postgres + local S3, using a throwaway event in the seeded group."""
import io
import os
import uuid
import zipfile
from datetime import datetime

import psycopg
import pytest
from botocore.exceptions import EndpointConnectionError

from app import build_zip, jobs, storage

GROUP = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
ALEX = "11111111-1111-1111-1111-111111111111"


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
def event(conn):
    eid = str(uuid.uuid4())
    conn.execute(
        "insert into public.events (id, group_id, title, date) values (%s, %s, 'zip test', current_date)",
        (eid, GROUP),
    )
    yield eid
    for k in storage.list_keys(f"events/{eid}/"):
        storage.delete(k)
    conn.execute("delete from public.events where id = %s", (eid,))  # photos cascade


@pytest.fixture
def add_photo(conn, event):
    def add(data: bytes, filename: str | None, status: str = "ready") -> str:
        pid = str(uuid.uuid4())
        key = f"events/{event}/originals/{pid}.jpg"
        storage.put_bytes(key, data, "image/jpeg")
        conn.execute(
            """insert into public.photos (id, event_id, uploader_id, storage_key, original_filename, sha256,
                                          mime_type, bytes, status)
               values (%s, %s, %s, %s, %s, %s, 'image/jpeg', %s, %s)""",
            (pid, event, ALEX, key, filename, uuid.uuid4().hex, len(data), status),
        )
        return pid

    return add


def run(event: str, job_id: int = 1) -> None:
    build_zip.handle(jobs.Job(id=job_id, type="build_zip", payload={"event_id": event}, attempts=1))


def zips(event: str) -> list[str]:
    return storage.list_keys(build_zip.zip_prefix(event))


def open_zip(key: str) -> zipfile.ZipFile:
    return zipfile.ZipFile(io.BytesIO(storage.get_bytes(key)))


def test_zip_has_exactly_the_ready_photos_byte_for_byte(event, add_photo):
    add_photo(b"one-bytes", "a.jpg")
    add_photo(b"two-bytes", "b.jpg")
    for status in ("duplicate", "failed", "processing"):
        add_photo(b"nope-" + status.encode(), f"{status}.jpg", status)
    run(event, 7)
    assert zips(event) == [f"events/{event}/zips/7.zip"]
    z = open_zip(zips(event)[0])
    assert sorted(z.namelist()) == ["a.jpg", "b.jpg"]
    assert z.read("a.jpg") == b"one-bytes" and z.read("b.jpg") == b"two-bytes"
    assert all(i.compress_type == zipfile.ZIP_STORED for i in z.infolist())


def test_clashing_names_are_deduped_case_insensitively(event, add_photo):
    add_photo(b"1", "IMG_1.jpg")
    add_photo(b"2", "IMG_1.jpg")
    add_photo(b"3", "img_1.JPG")
    run(event)
    assert open_zip(zips(event)[0]).namelist() == ["IMG_1.jpg", "IMG_1 (2).jpg", "img_1 (3).JPG"]


def test_unsafe_and_missing_names_are_sanitised(event, add_photo):
    add_photo(b"1", "../../etc/passwd.jpg")
    add_photo(b"2", "a/b\\c\x01.jpg")
    add_photo(b"4", ".hidden.jpg")
    p3 = add_photo(b"3", None)
    run(event)
    names = open_zip(zips(event)[0]).namelist()
    assert names == ["etcpasswd.jpg", "abc.jpg", "hidden.jpg", f"photo-{p3}.jpg"]
    assert not any(n.startswith(".") for n in names)


def test_older_zip_is_deleted_after_a_new_one(event, add_photo):
    add_photo(b"1", "a.jpg")
    storage.put_bytes(f"events/{event}/zips/old.zip", b"old", "application/zip")
    run(event, 9)
    assert zips(event) == [f"events/{event}/zips/9.zip"]


def test_rerunning_the_same_job_rewrites_the_same_key(event, add_photo):
    add_photo(b"1", "a.jpg")
    run(event, 5)
    run(event, 5)
    assert zips(event) == [f"events/{event}/zips/5.zip"]


def test_no_ready_photos_means_no_zip(event, add_photo):
    add_photo(b"1", "a.jpg", "failed")
    run(event)
    assert zips(event) == []


def test_no_ready_photos_still_removes_an_old_zip(event, add_photo):
    add_photo(b"1", "a.jpg", "failed")
    storage.put_bytes(f"events/{event}/zips/old.zip", b"old", "application/zip")
    run(event)
    assert zips(event) == []


def test_all_originals_missing_publishes_no_zip(event, add_photo):
    gone = add_photo(b"1", "gone.jpg")
    storage.delete(f"events/{event}/originals/{gone}.jpg")
    storage.put_bytes(f"events/{event}/zips/old.zip", b"old", "application/zip")
    run(event)
    assert zips(event) == []


def test_windows_unsafe_names_are_made_safe():
    assert build_zip.entry_name('a:b*c?d"e<f>g|h.jpg', "x", "k.jpg") == "abcdefgh.jpg"
    assert build_zip.entry_name("photo. ", "x", "k.jpg") == "photo"
    assert build_zip.entry_name("CON.jpg", "x", "k.jpg") == "_CON.jpg"
    assert build_zip.entry_name("nul", "x", "k.jpg") == "_nul"
    assert build_zip.entry_name("CON .jpg", "x", "k.jpg") == "_CON .jpg"
    assert build_zip.entry_name("COM0.jpg", "x", "k.jpg") == "_COM0.jpg"
    assert build_zip.entry_name("lpt0", "x", "k.jpg") == "_lpt0"
    assert build_zip.entry_name("CONSOLE.jpg", "x", "k.jpg") == "CONSOLE.jpg"


def test_long_names_are_capped_at_255_bytes_keeping_the_extension():
    n = build_zip.entry_name("a" * 300 + ".jpg", "x", "k.jpg")
    assert len(n.encode()) == 255 and n.endswith(".jpg")
    m = build_zip.entry_name("é" * 200 + ".heic", "x", "k.jpg")  # 2 bytes each
    assert len(m.encode()) <= 255 and m.endswith(".heic")
    m.encode().decode("utf-8")  # no half characters
    e = build_zip.entry_name("😀" * 100 + ".jpg", "x", "k.jpg")  # 4 bytes each
    assert len(e.encode()) <= 255 and e.endswith(".jpg") and "\ufffd" not in e


def test_truncation_leaves_no_trailing_space_or_dot():
    n = build_zip.entry_name("a" * 254 + " b", "x", "k.jpg")  # cut lands right after the space
    assert n == "a" * 254


def test_over_long_extension_is_dropped_not_truncated():
    n = build_zip.entry_name("photo." + "x" * 300, "x", "k.jpg")
    assert n == "photo"


def test_dedupe_still_works_at_the_cap():
    used: set[str] = set()
    base = build_zip.entry_name("a" * 300 + ".jpg", "x", "k.jpg")
    names = [build_zip.unique_name(base, used) for _ in range(3)]
    assert len(set(names)) == 3
    assert all(len(n.encode()) <= 255 and n.endswith(".jpg") for n in names)
    assert names[1].endswith(" (2).jpg") and names[2].endswith(" (3).jpg")


def test_older_job_skips_publish_and_prune_when_a_newer_one_exists(event, conn, add_photo):
    add_photo(b"1", "a.jpg")
    storage.put_bytes(f"events/{event}/zips/newer.zip", b"newer", "application/zip")
    newer = jobs.enqueue(conn, "build_zip", {"event_id": event})
    try:
        # Safe: only jobs with a higher id count as newer, so newer - 1 is an older job than `newer`.
        run(event, newer - 1)
        assert zips(event) == [f"events/{event}/zips/newer.zip"]
    finally:
        conn.execute("delete from public.jobs where id = %s", (newer,))


def test_newer_job_arriving_mid_build_stops_publish_and_prune(event, conn, add_photo, monkeypatch):
    add_photo(b"1", "a.jpg")
    storage.put_bytes(f"events/{event}/zips/old.zip", b"old", "application/zip")
    job_id = conn.execute("select coalesce(max(id), 0) as m from public.jobs").fetchone()["m"]
    created: list[int] = []
    real_get = storage.get_bytes

    def get_and_enqueue(key):
        if not created:  # a newer build is requested while this one is reading originals
            created.append(jobs.enqueue(conn, "build_zip", {"event_id": event}))
        return real_get(key)

    monkeypatch.setattr(storage, "get_bytes", get_and_enqueue)
    try:
        run(event, job_id)
        assert zips(event) == [f"events/{event}/zips/old.zip"]  # nothing published, nothing pruned
    finally:
        conn.execute("delete from public.jobs where id = any(%s)", (created,))


def test_missing_original_is_skipped_not_fatal(event, conn, add_photo):
    add_photo(b"1", "a.jpg")
    gone = add_photo(b"2", "gone.jpg")
    add_photo(b"3", "c.jpg")
    storage.delete(f"events/{event}/originals/{gone}.jpg")
    run(event)
    assert sorted(open_zip(zips(event)[0]).namelist()) == ["a.jpg", "c.jpg"]


def test_entries_carry_the_photo_date(event, conn, add_photo):
    p1 = add_photo(b"1", "taken.jpg")
    add_photo(b"2", "created.jpg")
    conn.execute("update public.photos set taken_at_local = %s where id = %s", (datetime(2023, 5, 6, 7, 8, 10), p1))
    run(event)
    z = open_zip(zips(event)[0])
    assert z.getinfo("taken.jpg").date_time == (2023, 5, 6, 7, 8, 10)
    created = conn.execute(
        "select created_at from public.photos where event_id = %s and original_filename = 'created.jpg'", (event,)
    ).fetchone()["created_at"]
    assert z.getinfo("created.jpg").date_time[:3] == (created.year, created.month, created.day)


# --- Selection zips (1.6g) ---

def run_selection(event: str, ids: list, job_id: int = 1) -> None:
    build_zip.handle_selection(jobs.Job(id=job_id, type="build_selection_zip",
                                        payload={"event_id": event, "photo_ids": ids, "requested_by": ALEX}, attempts=1))


def selections(event: str) -> list[str]:
    return storage.list_keys(build_zip.selection_prefix(event))


def test_selection_zip_has_exactly_the_chosen_ready_photos(event, add_photo):
    a = add_photo(b"a-bytes", "a.jpg")
    add_photo(b"b-bytes", "b.jpg")  # not chosen
    c = add_photo(b"c-bytes", "c.jpg")
    dup = add_photo(b"dup", "dup.jpg", "duplicate")
    failed = add_photo(b"failed", "failed.jpg", "failed")
    run_selection(event, [a, c, dup, failed], 21)
    assert selections(event) == [f"events/{event}/zips/selections/21.zip"]
    z = open_zip(selections(event)[0])
    assert sorted(z.namelist()) == ["a.jpg", "c.jpg"]
    assert z.read("a.jpg") == b"a-bytes" and z.read("c.jpg") == b"c-bytes"


def test_selection_ignores_ids_from_another_event_and_junk(event, conn, add_photo):
    mine = add_photo(b"mine", "mine.jpg")
    other = str(uuid.uuid4())
    conn.execute("insert into public.events (id, group_id, title, date) values (%s, %s, 'other', current_date)", (other, GROUP))
    try:
        pid = str(uuid.uuid4())
        conn.execute(
            """insert into public.photos (id, event_id, uploader_id, storage_key, original_filename, sha256, mime_type, bytes, status)
               values (%s, %s, %s, %s, 'theirs.jpg', %s, 'image/jpeg', 1, 'ready')""",
            (pid, other, ALEX, f"events/{other}/originals/{pid}.jpg", uuid.uuid4().hex),
        )
        # Its original exists, so only the event check can keep it out (not a missing-file skip).
        storage.put_bytes(f"events/{other}/originals/{pid}.jpg", b"theirs", "image/jpeg")
        run_selection(event, [mine, pid, "not-a-uuid", "'; drop table photos; --", 42], 22)
        assert open_zip(selections(event)[0]).namelist() == ["mine.jpg"]
    finally:
        storage.delete(f"events/{other}/originals/{pid}.jpg")
        conn.execute("delete from public.events where id = %s", (other,))


def test_selection_with_nothing_valid_publishes_nothing(event, add_photo):
    failed = add_photo(b"1", "a.jpg", "failed")
    run_selection(event, [failed, str(uuid.uuid4())])
    run_selection(event, [])
    assert selections(event) == []


def test_download_all_build_leaves_selection_zips_alone(event, add_photo):
    a = add_photo(b"1", "a.jpg")
    run_selection(event, [a], 30)
    run(event, 31)
    assert sorted(zips(event)) == [f"events/{event}/zips/31.zip", f"events/{event}/zips/selections/30.zip"]


def test_expired_selection_zips_are_pruned(event, conn, add_photo):
    a = add_photo(b"1", "a.jpg")
    old = conn.execute(
        """insert into public.jobs (type, payload, status, created_at)
           values ('build_selection_zip', %s, 'done', now() - interval '25 hours') returning id""",
        (psycopg.types.json.Jsonb({"event_id": event, "photo_ids": [a]}),),
    ).fetchone()["id"]
    try:
        storage.put_bytes(f"events/{event}/zips/selections/{old}.zip", b"old", "application/zip")
        run_selection(event, [a], old + 1000)
        assert selections(event) == [f"events/{event}/zips/selections/{old + 1000}.zip"]
    finally:
        conn.execute("delete from public.jobs where id = %s", (old,))


def test_upper_case_ids_still_match(event, add_photo):
    a = add_photo(b"1", "a.jpg")
    run_selection(event, [a.upper()], 23)
    assert open_zip(selections(event)[0]).namelist() == ["a.jpg"]


def test_photo_deleted_mid_build_is_not_left_in_the_selection_zip(event, conn, add_photo, monkeypatch):
    a = add_photo(b"keep", "a.jpg")
    b = add_photo(b"gone", "b.jpg")
    real_put = storage.put_file
    deleted: list[str] = []

    def put_after_delete(key, path, content_type):
        if not deleted:  # the uploader deletes b while its bytes are already in the temp zip
            conn.execute("delete from public.photos where id = %s", (b,))
            for k in storage.list_keys(build_zip.zip_prefix(event)):  # what the web delete does (deletePrefix)
                storage.delete(k)
            deleted.append(b)
        return real_put(key, path, content_type)

    monkeypatch.setattr(storage, "put_file", put_after_delete)
    run_selection(event, [a, b], 24)
    assert open_zip(selections(event)[0]).namelist() == ["a.jpg"]


def test_every_photo_deleted_mid_build_publishes_nothing(event, conn, add_photo, monkeypatch):
    a = add_photo(b"gone", "a.jpg")
    real_put = storage.put_file

    def put_after_delete(key, path, content_type):
        conn.execute("delete from public.photos where id = %s", (a,))
        return real_put(key, path, content_type)

    monkeypatch.setattr(storage, "put_file", put_after_delete)
    run_selection(event, [a], 25)
    assert selections(event) == []
