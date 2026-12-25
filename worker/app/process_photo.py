"""process_photo job: turn an uploaded original into a ready photo (task 1.4c, ADR-0014, ADR-0016).

Steps: load row -> download original -> check sha256 -> decode/analyse -> upload thumbnail -> mark near-duplicate
-> update row. The original is never modified. Safe to run twice: a photo that is already ready/duplicate is skipped.
"""
import hashlib

from app import images, jobs, storage

DONE_STATUSES = ("ready", "duplicate")


def thumb_key(event_id: str, photo_id: str) -> str:
    return f"events/{event_id}/thumbs/{photo_id}.webp"


def _mark_failed(conn, photo_id: str, why: str) -> None:
    conn.execute("update public.photos set status = 'failed' where id = %s and status = 'processing'", (photo_id,))
    print(f"photo {photo_id} failed: {why}", flush=True)


def _near_duplicate_of(conn, photo: dict, phash: str) -> str | None:
    """Earliest ready photo in the same event whose pHash is within the threshold. Low-detail hashes never match."""
    if images.is_low_detail(phash):
        return None
    rows = conn.execute(
        """select id, phash from public.photos
           where event_id = %s and id <> %s and status = 'ready' and phash is not null
           order by created_at, id""",
        (photo["event_id"], photo["id"]),
    ).fetchall()
    for r in rows:
        if not images.is_low_detail(r["phash"]) and images.hamming(phash, r["phash"]) <= images.NEAR_DUPLICATE_MAX_DISTANCE:
            return str(r["id"])
    return None


def handle(job: jobs.Job) -> None:
    photo_id = job.payload["photo_id"]
    with jobs.connect() as conn:
        photo = conn.execute(
            "select id, event_id, storage_key, sha256, status from public.photos where id = %s", (photo_id,)
        ).fetchone()
        if photo is None or photo["status"] in DONE_STATUSES:
            return  # deleted meanwhile, or already processed (re-run after a lost `complete`)
        try:
            data = storage.get_bytes(photo["storage_key"])
        except Exception:
            # Storage trouble may be temporary: let the job retry, but don't leave the photo stuck on the last try.
            if job.attempts >= jobs.MAX_ATTEMPTS:
                _mark_failed(conn, photo_id, "original could not be downloaded")
            raise

        if hashlib.sha256(data).hexdigest() != photo["sha256"]:
            return _mark_failed(conn, photo_id, "stored bytes don't match the sha256 the browser sent (ADR-0014)")
        try:
            p = images.process(data)
        except images.ImageError as e:
            return _mark_failed(conn, photo_id, str(e))  # retrying can't fix an unreadable file

        key = thumb_key(str(photo["event_id"]), str(photo["id"]))
        storage.put_bytes(key, p.thumb_webp, "image/webp")
        dup_of = _near_duplicate_of(conn, photo, p.phash)
        conn.execute(
            """update public.photos
               set thumb_key = %s, width = %s, height = %s, taken_at_local = %s, taken_at_offset = %s,
                   phash = %s, blur_score = %s, status = %s, duplicate_of = %s
               where id = %s and status = 'processing'""",
            (key, p.width, p.height, p.taken_at_local, p.taken_at_offset, p.phash, p.blur_score,
             "duplicate" if dup_of else "ready", dup_of, photo_id),
        )
