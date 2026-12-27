"""Make the 400 px grid thumbnail for photos processed before it existed (task 1.8qb).

    uv run python -m app.backfill_grid [--dry-run] [--event <uuid>]

Reads the existing 1000 px thumbnail (never the original), writes events/<event>/grid/<photo>.webp. Skips photos
that already have one, so it is safe to stop and rerun. A failing photo is counted and skipped.
"""
import argparse
import io
import uuid

from PIL import Image

from app import images, jobs, storage


def grid_key_for(thumb_key: str) -> str:
    return thumb_key.replace("/thumbs/", "/grid/", 1)


def run(event_id: str | None = None, dry_run: bool = False) -> dict[str, int]:
    counts = {"checked": 0, "made": 0, "skipped": 0, "failed": 0}
    with jobs.connect() as conn:
        rows = conn.execute(
            """select id, thumb_key from public.photos
               where status in ('ready', 'duplicate') and thumb_key is not null
                 and (%s::uuid is null or event_id = %s::uuid)
               order by created_at, id""",
            (event_id, event_id),
        ).fetchall()
    for r in rows:
        counts["checked"] += 1
        try:
            if "/thumbs/" not in r["thumb_key"]:
                raise ValueError(f"unexpected thumb key {r['thumb_key']}")
            key = grid_key_for(r["thumb_key"])
            if storage.exists(key):
                counts["skipped"] += 1
                continue
            if dry_run:
                counts["made"] += 1  # would make
                continue
            img = Image.open(io.BytesIO(storage.get_bytes(r["thumb_key"])))
            img.load()
            storage.put_bytes(key, images.grid_webp(img), "image/webp")
            counts["made"] += 1
            with jobs.connect() as conn:  # deleted while we worked: don't leave an orphaned grid object
                if conn.execute("select 1 from public.photos where id = %s", (r["id"],)).fetchone() is None:
                    storage.delete(key)
                    counts["made"] -= 1
        except Exception as e:  # noqa: BLE001 - keep going past one bad photo
            counts["failed"] += 1
            print(f"photo {r['id']}: {e}", flush=True)
    verb = "would make" if dry_run else "made"
    print(f"checked {counts['checked']}, {verb} {counts['made']}, skipped {counts['skipped']}, failed {counts['failed']}", flush=True)
    return counts


def main() -> None:
    ap = argparse.ArgumentParser(description="Make missing 400 px grid thumbnails")
    ap.add_argument("--dry-run", action="store_true", help="count what would be made; write nothing")
    ap.add_argument("--event", type=lambda v: str(uuid.UUID(v)), help="only this event")
    a = ap.parse_args()
    run(a.event, a.dry_run)


if __name__ == "__main__":
    main()
