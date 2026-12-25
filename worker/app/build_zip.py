"""build_zip: zip an event's ready originals into storage for "Download all" (ADR-0018)."""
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


_WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


def entry_name(original_filename: str | None, photo_id: str, key: str) -> str:
    name = _BAD_CHARS.sub("", original_filename or "").strip().lstrip(".").rstrip(". ")
    if name.split(".")[0].upper() in _WINDOWS_RESERVED:
        name = "_" + name
    if not name:
        ext = os.path.splitext(key)[1]
        name = f"photo-{photo_id}{ext}"
    return name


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
        candidate = f"{stem} ({n}){ext}"
    used.add(candidate.lower())
    return candidate


def handle(job: jobs.Job) -> None:
    event_id = str(job.payload["event_id"])
    conn = jobs.connect()
    try:
        photos = conn.execute(
            """select id, storage_key, original_filename, taken_at_local, created_at
               from public.photos
               where event_id = %s and status = 'ready' order by created_at, id""",
            (event_id,),
        ).fetchall()
    finally:
        conn.close()
    new_key = _write_zip(event_id, job.id, photos) if photos else None
    # Always prune: an event whose photos were all deleted or failed must not keep serving an old zip (ADR-0018).
    for key in storage.list_keys(zip_prefix(event_id)):
        if key != new_key:
            storage.delete(key)


def _write_zip(event_id: str, job_id: int, photos: list[dict]) -> str | None:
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
        key = f"{zip_prefix(event_id)}{job_id}.zip"
        storage.put_file(key, tmp, "application/zip")
        return key
    finally:
        os.remove(tmp)
