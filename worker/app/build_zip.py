"""build_zip: zip an event's ready originals into storage for "Download all" (ADR-0018)."""
import os
import re
import tempfile
import zipfile

from app import jobs, storage

_BAD_CHARS = re.compile(r"[/\\\x00-\x1f\x7f]")


def zip_prefix(event_id: str) -> str:
    return f"events/{event_id}/zips/"


def entry_name(original_filename: str | None, photo_id: str, key: str) -> str:
    name = _BAD_CHARS.sub("", original_filename or "").strip()
    if not name or set(name) == {"."}:
        ext = os.path.splitext(key)[1]
        name = f"photo-{photo_id}{ext}"
    return name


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
            """select id, storage_key, original_filename from public.photos
               where event_id = %s and status = 'ready' order by created_at, id""",
            (event_id,),
        ).fetchall()
    finally:
        conn.close()
    if not photos:
        return

    fd, tmp = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        used: set[str] = set()
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
            for p in photos:
                name = unique_name(entry_name(p["original_filename"], str(p["id"]), p["storage_key"]), used)
                zf.writestr(zipfile.ZipInfo(name), storage.get_bytes(p["storage_key"]), zipfile.ZIP_STORED)
        new_key = f"{zip_prefix(event_id)}{job.id}.zip"
        storage.put_file(new_key, tmp, "application/zip")
    finally:
        os.remove(tmp)
    for key in storage.list_keys(zip_prefix(event_id)):
        if key != new_key:
            storage.delete(key)
