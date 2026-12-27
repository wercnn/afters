"""process_photo end to end against local Postgres + local S3. Photos go into the seeded event and are removed after."""
import hashlib
import io
import os
import uuid

import psycopg
import pytest
from botocore.exceptions import EndpointConnectionError
from PIL import Image

from app import jobs, process_photo, storage
from test_images import jpeg, scene  # pytest puts tests/ on sys.path (no __init__.py)

EVENT = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"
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
def add_photo(conn):
    created: list[tuple[str, str]] = []

    def add(data: bytes, upload: bool = True, sha: str | None = None) -> str:
        pid = str(uuid.uuid4())
        key = f"events/{EVENT}/originals/{pid}.jpg"
        if upload:
            storage.put_bytes(key, data, "image/jpeg")
        conn.execute(
            """insert into public.photos (id, event_id, uploader_id, storage_key, sha256, mime_type, bytes)
               values (%s, %s, %s, %s, %s, 'image/jpeg', %s)""",
            (pid, EVENT, ALEX, key, sha or hashlib.sha256(data).hexdigest(), len(data)),
        )
        created.append((pid, key))
        return pid

    yield add
    for pid, key in created:
        for k in (key, process_photo.thumb_key(EVENT, pid), process_photo.grid_key(EVENT, pid)):
            try:
                storage.delete(k)
            except Exception:  # noqa: BLE001 - best-effort cleanup
                pass
    if created:
        conn.execute("delete from public.photos where id = any(%s)", ([pid for pid, _ in created],))


def run(pid: str, attempts: int = 1) -> None:
    process_photo.handle(jobs.Job(id=0, type="process_photo", payload={"photo_id": pid}, attempts=attempts))


def photo(conn, pid):
    return conn.execute("select * from public.photos where id = %s", (pid,)).fetchone()


def test_ready_with_thumbnail_and_metadata(conn, add_photo):
    pid = add_photo(jpeg(scene(1600, 1200)))
    run(pid)
    p = photo(conn, pid)
    assert p["status"] == "ready" and (p["width"], p["height"]) == (1600, 1200)
    assert p["phash"] and p["blur_score"] > 0 and p["duplicate_of"] is None
    thumb = Image.open(io.BytesIO(storage.get_bytes(p["thumb_key"])))
    assert thumb.format == "WEBP" and thumb.size == (1000, 750)


def test_near_duplicate_is_marked_and_points_at_the_first(conn, add_photo):
    first = add_photo(jpeg(scene(seed=7)))
    run(first)
    again = add_photo(jpeg(scene(seed=7).point(lambda v: min(255, int(v * 1.05))), quality=60))
    other = add_photo(jpeg(scene(seed=8)))
    run(again)
    run(other)
    assert photo(conn, again)["status"] == "duplicate" and str(photo(conn, again)["duplicate_of"]) == first
    assert photo(conn, other)["status"] == "ready"


def test_flat_images_are_not_near_duplicates(conn, add_photo):
    a = add_photo(jpeg(Image.new("RGB", (400, 300), (0, 0, 0))))
    b = add_photo(jpeg(Image.new("RGB", (400, 300), (3, 3, 3))))
    run(a)
    run(b)
    assert photo(conn, a)["status"] == "ready" and photo(conn, b)["status"] == "ready"


def test_sha256_mismatch_fails_the_photo(conn, add_photo):
    pid = add_photo(jpeg(scene()), sha="0" * 64)
    run(pid)
    assert photo(conn, pid)["status"] == "failed" and photo(conn, pid)["thumb_key"] is None


def test_unreadable_file_fails_without_retry(conn, add_photo):
    pid = add_photo(b"not an image at all")
    run(pid)  # no exception: retrying can't help
    assert photo(conn, pid)["status"] == "failed"


def test_missing_original_retries_then_fails_on_last_attempt(conn, add_photo):
    pid = add_photo(jpeg(scene()), upload=False)
    with pytest.raises(Exception):
        run(pid, attempts=1)
    assert photo(conn, pid)["status"] == "processing"  # will be retried
    with pytest.raises(Exception):
        run(pid, attempts=jobs.MAX_ATTEMPTS)
    assert photo(conn, pid)["status"] == "failed"


def test_truncated_heic_fails_without_retry(conn, add_photo):
    out = io.BytesIO()
    scene(640, 480).save(out, format="HEIF", quality=80)
    pid = add_photo(out.getvalue()[:-10])
    run(pid)
    assert photo(conn, pid)["status"] == "failed"


def test_any_error_on_last_attempt_fails_the_photo(conn, add_photo, monkeypatch):
    pid = add_photo(jpeg(scene(seed=4)))

    def broken_put(*_a, **_k):
        raise RuntimeError("storage write failed")

    monkeypatch.setattr(storage, "put_bytes", broken_put)
    with pytest.raises(RuntimeError):
        run(pid, attempts=1)
    assert photo(conn, pid)["status"] == "processing"
    with pytest.raises(RuntimeError):
        run(pid, attempts=jobs.MAX_ATTEMPTS)
    assert photo(conn, pid)["status"] == "failed"


def test_failed_photo_is_skipped(conn, add_photo):
    pid = add_photo(jpeg(scene(seed=5)))
    conn.execute("update public.photos set status = 'failed' where id = %s", (pid,))
    run(pid)
    assert photo(conn, pid)["thumb_key"] is None


def test_running_twice_is_harmless(conn, add_photo):
    pid = add_photo(jpeg(scene(seed=3)))
    run(pid)
    first = photo(conn, pid)
    run(pid)
    assert photo(conn, pid) == first


def test_deleted_photo_is_a_no_op(conn):
    run(str(uuid.uuid4()))


def test_grid_object_is_written_at_400px(conn, add_photo):
    pid = add_photo(jpeg(scene(1600, 1200)))
    run(pid)
    grid = Image.open(io.BytesIO(storage.get_bytes(process_photo.grid_key(EVENT, pid))))
    assert grid.format == "WEBP" and grid.size == (400, 300)
    assert photo(conn, pid)["thumb_key"].replace("/thumbs/", "/grid/") == process_photo.grid_key(EVENT, pid)


def test_grid_write_failure_still_makes_the_photo_ready(conn, add_photo, monkeypatch):
    pid = add_photo(jpeg(scene(seed=11)))
    real_put = storage.put_bytes

    def put(key, data, content_type="application/octet-stream"):
        if "/grid/" in key:
            raise RuntimeError("grid write failed")
        real_put(key, data, content_type)

    monkeypatch.setattr(storage, "put_bytes", put)
    run(pid, attempts=1)
    assert photo(conn, pid)["status"] == "ready"
    assert not storage.exists(process_photo.grid_key(EVENT, pid))


def test_photo_deleted_while_working_removes_thumb_and_grid(conn, add_photo, monkeypatch):
    pid = add_photo(jpeg(scene(seed=12)))

    def delete_row(c, *_a):
        c.execute("delete from public.photos where id = %s", (pid,))

    monkeypatch.setattr(process_photo, "_near_duplicate_of", lambda c, *_a: delete_row(c))
    run(pid)
    assert not storage.exists(process_photo.thumb_key(EVENT, pid))
    assert not storage.exists(process_photo.grid_key(EVENT, pid))
