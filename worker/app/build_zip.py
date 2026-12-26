"""build_zip: zip an event's ready originals into storage for "Download all" (ADR-0018).
build_selection_zip: the same for photos someone ticked (1.6g), kept apart under zips/selections/."""
import os
import re
import tempfile
import zipfile
from datetime import datetime

from botocore.exceptions import ClientError

from app import jobs, storage

# Path separators, control characters, and characters Windows can't extract (: * ? " < > |).
_BAD_CHARS = re.compile(r'[/\\\x00-\x1f\x7f:*?"<>|]')


def zip_prefix(event_id: str) -> str:
    return f"events/{event_id}/zips/"


def selection_prefix(event_id: str) -> str:
    """Selection zips live inside zips/, so deleting a photo (which clears zips/) removes them too (ADR-0018)."""
    return f"{zip_prefix(event_id)}selections/"


MAX_SELECTION = 500  # the web side caps it too
SELECTION_KEEP_HOURS = 24  # the web side serves a selection zip for this long; older ones are pruned
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


_WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(10)), *(f"LPT{i}" for i in range(10))}
MAX_NAME_BYTES = 255


def _truncate_utf8(text: str, max_bytes: int) -> str:
    """Cut to at most max_bytes of UTF-8 without splitting a multibyte character."""
    return text.encode("utf-8")[:max_bytes].decode("utf-8", errors="ignore")


def _fit(stem: str, ext: str, suffix: str = "") -> str:
    """stem + suffix + ext within MAX_NAME_BYTES, truncating the stem (the extension is kept)."""
    room = MAX_NAME_BYTES - len(suffix.encode()) - len(ext.encode())
    if room < 1:
        # An extension that leaves no room for the stem is dropped on purpose, not truncated.
        ext, room = "", MAX_NAME_BYTES - len(suffix.encode())
    stem = _truncate_utf8(stem, room)
    if not ext and not suffix:
        # Cutting can leave trailing dots/spaces, which Windows strips on extraction.
        stem = stem.rstrip(". ")
    return stem + suffix + ext


def entry_name(original_filename: str | None, photo_id: str, key: str) -> str:
    name = _BAD_CHARS.sub("", original_filename or "").strip().lstrip(".").rstrip(". ")
    # Windows treats "CON .jpg" like "CON.jpg", so ignore spaces before the first dot.
    if name.split(".")[0].rstrip(" ").upper() in _WINDOWS_RESERVED:
        name = "_" + name
    if not name:
        ext = os.path.splitext(key)[1]
        name = f"photo-{photo_id}{ext}"
    stem, ext = os.path.splitext(name)
    fitted = _fit(stem, ext)
    if not fitted.rstrip(". "):
        fitted = f"photo-{photo_id}{os.path.splitext(key)[1]}"
    return fitted


def entry_date(taken_at_local: datetime | None, created_at: datetime | None) -> tuple:
    """ZipInfo needs a 6-tuple with year >= 1980."""
    d = taken_at_local or created_at
    if d is None or d.year < 1980:
        return (1980, 1, 1, 0, 0, 0)
    return (d.year, d.month, d.day, d.hour, d.minute, d.second)


def unique_name(name: str, used: set[str]) -> str:
    """Case-insensitive dedupe: 'a.jpg', 'a (2).jpg', 'a (3).jpg'. `used` holds lowercased names."""
    stem, ext = os.path.splitext(name)
    candidate, n = name, 1
    while candidate.lower() in used:
        n += 1
        candidate = _fit(stem, ext, f" ({n})")
    used.add(candidate.lower())
    return candidate


def newer_job_exists(conn, event_id: str, job_id: int) -> bool:
    row = conn.execute(
        """select 1 from public.jobs
           where type = 'build_zip' and payload->>'event_id' = %s and id > %s
             and status in ('queued', 'running', 'done') limit 1""",
        (event_id, job_id),
    ).fetchone()
    return row is not None


def handle(job: jobs.Job) -> None:
    event_id = str(job.payload["event_id"])

    # A newer build owns the event's zip: a retried older job must not publish or prune (ADR-0018).
    # Checked before building to save work, and again before upload/prune in case one arrived meanwhile.
    # Each check uses its own short connection, so no connection sits idle during a long build (pooler timeouts).
    def superseded() -> bool:
        with jobs.connect() as conn:
            newer = newer_job_exists(conn, event_id, job.id)
        if newer:
            print(f"build_zip: newer job exists for event {event_id}, skipping job {job.id}", flush=True)
        return newer

    if superseded():
        return
    with jobs.connect() as conn:
        photos = conn.execute(
            """select id, storage_key, original_filename, taken_at_local, created_at
               from public.photos
               where event_id = %s and status = 'ready' order by created_at, id""",
            (event_id,),
        ).fetchall()
    new_key = _write_zip(event_id, job.id, photos, superseded) if photos else None
    if superseded():  # also covers the no-zip case, which prunes
        if new_key:
            storage.delete(new_key)  # never served; don't leave it for the next build to prune
        return
    # Always prune: an event whose photos were all deleted or failed must not keep serving an old zip (ADR-0018).
    # Selection zips are someone else's download and have their own expiry, so they are left alone.
    for key in storage.list_keys(zip_prefix(event_id)):
        if key != new_key and not key.startswith(selection_prefix(event_id)):
            storage.delete(key)


def _ready_photos(event_id: str, ids: list[str]) -> list[dict]:
    if not ids:
        return []
    with jobs.connect() as conn:
        return conn.execute(
            """select id, storage_key, original_filename, taken_at_local, created_at
               from public.photos
               where event_id = %s and status = 'ready' and id = any(%s::uuid[]) order by created_at, id""",
            (event_id, ids),
        ).fetchall()


def handle_selection(job: jobs.Job) -> None:
    """Zip the ticked photos. Each id is checked again here: it must be a ready photo of this event, so ids from
    another event, duplicates, failed or deleted photos are left out. Nothing is published if none qualify."""
    event_id = str(job.payload["event_id"])
    ids = [str(i).lower() for i in (job.payload.get("photo_ids") or []) if _UUID.match(str(i).lower())][:MAX_SELECTION]
    key = f"{selection_prefix(event_id)}{job.id}.zip"
    # A photo deleted while we build: its delete clears zips/ before our upload lands, so after uploading, check
    # the zipped photos are all still ready here; if not, rebuild without them (ADR-0018). A delete that happens
    # after this check runs its own clean-up after our upload, so either way no zip keeps a deleted photo.
    for _ in range(3):
        photos = _ready_photos(event_id, ids)
        if not photos or not _write_zip(event_id, job.id, photos, key=key):
            storage.delete(key)
            break
        zipped = {str(p["id"]) for p in photos}
        still = {str(p["id"]) for p in _ready_photos(event_id, sorted(zipped))}
        if still == zipped:
            break
        ids = sorted(still)
    else:
        storage.delete(key)  # photos kept vanishing: publish nothing rather than risk a stale zip
    with jobs.connect() as conn:
        old = conn.execute(
            """select id from public.jobs
               where type = 'build_selection_zip' and payload->>'event_id' = %s and id <> %s
                 and created_at < now() - make_interval(hours => %s)""",
            (event_id, job.id, SELECTION_KEEP_HOURS),
        ).fetchall()
    for row in old:  # expired selection zips of this event, pruned on its next selection build
        storage.delete(f"{selection_prefix(event_id)}{row['id']}.zip")


def _write_zip(event_id: str, job_id: int, photos: list[dict], superseded=lambda: False, key: str | None = None) -> str | None:
    """Zip the photos' originals and upload it. Returns the key, or None if no original could be read."""
    fd, tmp = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        used: set[str] = set()
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
            for p in photos:
                try:
                    data = storage.get_bytes(p["storage_key"])
                except ClientError as e:
                    if e.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                        print(f"build_zip: original missing for photo {p['id']}, skipping", flush=True)
                        continue
                    raise
                name = unique_name(entry_name(p["original_filename"], str(p["id"]), p["storage_key"]), used)
                info = zipfile.ZipInfo(name, entry_date(p["taken_at_local"], p["created_at"]))
                zf.writestr(info, data, zipfile.ZIP_STORED)
        if not used:  # every original was missing: don't publish an empty zip
            return None
        if superseded():
            return None
        key = key or f"{zip_prefix(event_id)}{job_id}.zip"
        storage.put_file(key, tmp, "application/zip")
        return key
    finally:
        os.remove(tmp)
