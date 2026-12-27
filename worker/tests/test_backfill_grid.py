"""backfill_grid against local Postgres + S3, with generated images only."""
import hashlib
import io
import os
import uuid

import psycopg
import pytest
from botocore.exceptions import EndpointConnectionError
from PIL import Image

from app import backfill_grid, jobs, storage
from test_images import scene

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
def old_photo(conn):
    made: list[str] = []

    def add(status="ready", with_thumb_object=True, with_grid=False) -> str:
        pid = str(uuid.uuid4())
        tkey = f"events/{EVENT}/thumbs/{pid}.webp"
        gkey = f"events/{EVENT}/grid/{pid}.webp"
        out = io.BytesIO()
        scene(1000, 750).save(out, format="WEBP")
        if with_thumb_object:
            storage.put_bytes(tkey, out.getvalue(), "image/webp")
        if with_grid:
            storage.put_bytes(gkey, b"existing", "image/webp")
        conn.execute(
            """insert into public.photos (id, event_id, uploader_id, storage_key, sha256, mime_type, bytes, status, thumb_key)
               values (%s, %s, %s, %s, %s, 'image/jpeg', 1, %s, %s)""",
            (pid, EVENT, ALEX, f"events/{EVENT}/originals/{pid}.jpg", hashlib.sha256(pid.encode()).hexdigest(), status, tkey),
        )
        made.append(pid)
        return gkey

    yield add
    for pid in made:
        for k in (f"events/{EVENT}/thumbs/{pid}.webp", f"events/{EVENT}/grid/{pid}.webp"):
            try:
                storage.delete(k)
            except Exception:  # noqa: BLE001 - best-effort cleanup
                pass
    if made:
        conn.execute("delete from public.photos where id = any(%s)", (made,))


def test_makes_missing_and_skips_existing(old_photo):
    missing = old_photo()
    dup_missing = old_photo(status="duplicate")
    existing = old_photo(with_grid=True)
    counts = backfill_grid.run(EVENT)
    assert counts == {"checked": 3, "made": 2, "skipped": 1, "failed": 0}
    assert Image.open(io.BytesIO(storage.get_bytes(missing))).size == (400, 300)
    assert storage.exists(dup_missing)
    assert storage.get_bytes(existing) == b"existing"
    assert backfill_grid.run(EVENT)["made"] == 0  # rerun is a no-op


def test_dry_run_writes_nothing(old_photo):
    gkey = old_photo()
    counts = backfill_grid.run(EVENT, dry_run=True)
    assert counts["made"] == 1 and not storage.exists(gkey)


def test_continues_past_a_failing_photo(old_photo):
    bad = old_photo(with_thumb_object=False)
    good = old_photo()
    counts = backfill_grid.run(EVENT)
    assert counts["failed"] == 1 and counts["made"] == 1
    assert storage.exists(good) and not storage.exists(bad)


def test_photo_deleted_while_backfilling_leaves_no_grid_object(conn, old_photo, monkeypatch):
    gkey = old_photo()
    real_put = storage.put_bytes

    def put_then_delete_row(key, data, content_type="application/octet-stream"):
        real_put(key, data, content_type)
        conn.execute("delete from public.photos where event_id = %s and thumb_key like '%%' || %s", (EVENT, key.split("/")[-1]))

    monkeypatch.setattr(storage, "put_bytes", put_then_delete_row)
    counts = backfill_grid.run(EVENT)
    assert counts["made"] == 0 and not storage.exists(gkey)
