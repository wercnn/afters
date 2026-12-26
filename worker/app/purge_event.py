"""purge_event: delete everything an event left in storage, once its row is gone (task 1.6j, ADR-0022).

The web app deletes the event row, clears `events/<id>/` at once, and queues this job about 15 minutes later.
By then any upload link it handed out (10 min), and any thumbnail or zip a job was writing, has run out or
finished, so this second pass removes what landed after the first. It never touches an event that still exists,
and while a job for the event is still queued or running it puts itself off again instead of racing it.
"""
import uuid

from psycopg.types.json import Jsonb

from app import jobs, storage

PURGE_DELAY = "15 minutes"


def event_prefix(event_id: str) -> str:
    return f"events/{event_id}/"


def _valid_event_id(raw: object) -> str | None:
    try:
        return str(uuid.UUID(str(raw)))
    except ValueError:
        return None


def handle(job: jobs.Job) -> None:
    event_id = _valid_event_id(job.payload.get("event_id"))
    if event_id is None:
        print(f"purge_event: job {job.id} has no valid event id, nothing to do", flush=True)
        return
    with jobs.connect() as conn:
        if conn.execute("select 1 from public.events where id = %s", (event_id,)).fetchone():
            print(f"purge_event: event {event_id} still exists, refusing to purge", flush=True)
            return
        # Zip jobs name the event; photo jobs name only the photo, so the web passes the event's photo ids.
        photo_ids = [str(p) for p in (job.payload.get("photo_ids") or [])]
        busy = conn.execute(
            """select 1 from public.jobs
               where type <> 'purge_event' and status in ('queued', 'running')
                 and (payload->>'event_id' = %s or payload->>'photo_id' = any(%s))
               limit 1""",
            (event_id, photo_ids),
        ).fetchone()
        if busy:
            conn.execute(
                f"insert into public.jobs (type, payload, run_after) values ('purge_event', %s, now() + interval '{PURGE_DELAY}')",
                (Jsonb(job.payload),),
            )
            print(f"purge_event: event {event_id} still has jobs running, trying again later", flush=True)
            return
    keys = storage.list_keys(event_prefix(event_id))
    storage.delete_keys(keys)
    print(f"purge_event: removed {len(keys)} objects for event {event_id}", flush=True)
