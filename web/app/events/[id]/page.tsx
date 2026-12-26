// Event page. Reads and writes as the signed-in user, so RLS decides: non-members get a 404, and a user
// can only add or remove their own attendance row (ADR-0013).
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { deleteObject, deletePrefix, headObject, presignThumb } from "@/lib/storage";
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";
import { GroupShell } from "../../group-shell";
import { EventSkeleton } from "../../page-skeletons";
import { EventActions } from "./actions";
import { Grid, type GridPhoto, type ZipState } from "./grid";
import { Uploader } from "./uploader";
import { DeleteEvent } from "./delete-event";
import { deleteEvent } from "./delete-event-action";
import { ErrorBanner } from "@/components/error-banner";
import { SubmitButton } from "@/components/submit-button";
import { EVENT_MAIN, EVENT_TITLE } from "@/lib/layout";
import Link from "next/link";
import {
  byParam, chunk, eventPath, parseBy, parseSelection, SELECTION_MAX, SELECTION_READ_CHUNK, selectionJobId, selectionKey,
  selectionState, type SelectionState,
} from "@/lib/selection";

type Attendee = { user_id: string; profiles: { display_name: string | null } | null };
type Person = { id: string; name: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PHONE_PEOPLE = 5;
const DESKTOP_PEOPLE = 10;
// A build_zip job pending longer than this is treated as stuck (worker down or crashed): shown as "Taking a while"
// with Try again, and a new job may be enqueued.
const ZIP_STUCK_MS = 10 * 60 * 1000;

// After a photo delete the rebuild waits this long, and a further delete pushes it back (ADR-0018).
const ZIP_REBUILD_DELAY_MS = 60 * 1000;

// Age of a pending job: from when it started running if it is running, else from when it was created or, for a
// rebuild queued by a delete (it can be pushed back again and again), from when it was due, so waiting never counts.
function pendingTooLong(job: { status: string; created_at: string; locked_at: string | null; run_after?: string; payload?: { after_delete?: boolean } | null }) {
  const since = job.status === "running" && job.locked_at ? job.locked_at
    : job.payload?.after_delete && job.run_after && job.run_after > job.created_at ? job.run_after : job.created_at;
  return Date.now() - Date.parse(since) > ZIP_STUCK_MS;
}

// From the YYYY-MM-DD string, so no timezone can shift the day.
function stampDate(date: string) {
  const [y, m, d] = date.split("-");
  return { stamp: `${d} ${m} ’${y.slice(2)}`, long: `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}` };
}

const initials = (name: string) => {
  const [a = "", b = ""] = Array.from(name.trim());
  return a.toUpperCase() + b;
};

function Initials({ person, className }: { person: Person; className: string }) {
  return (
    <li title={person.name} className={`size-11 items-center justify-center bg-ink font-semibold text-white ${className}`}>
      <span aria-hidden>{initials(person.name)}</span>
      <span className="sr-only">{person.name}</span>
    </li>
  );
}

async function setAttendance(eventId: string, present: boolean) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { error } = present
    ? await supabase.from("event_attendees").upsert(
        { event_id: eventId, user_id: user.id }, { onConflict: "event_id,user_id", ignoreDuplicates: true })
    : await supabase.from("event_attendees").delete().eq("event_id", eventId).eq("user_id", user.id);
  redirect(`/events/${eventId}${error ? "?error=attendance" : ""}`);
}

// Any group member may retry. Visibility is checked as the user (RLS); the status reset and the job insert
// need the service role (clients can't update photos or touch jobs). Does nothing unless the photo is failed,
// or ready with no thumbnail (the grid shows that as failed), or processing with no queued/running process_photo job. A double click can enqueue two jobs; the second is
// a no-op in the worker, which skips a photo that isn't processing (ADR-0017).
async function retryPhoto(eventId: string, photoId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { data: seen, error: seenError } = await supabase.from("photos").select("id").eq("id", photoId).eq("event_id", eventId).maybeSingle();
  if (seenError) { console.error("retry visibility read failed", seenError.message); redirect(`/events/${eventId}?error=retry`); }
  if (!seen) notFound();
  const admin = supabaseAdmin();
  const { data: photo } = await admin.from("photos").select("status, thumb_key").eq("id", photoId).maybeSingle();
  const noThumb = photo?.status === "ready" && !photo.thumb_key;
  let retry = photo?.status === "failed" || noThumb;
  if (photo?.status === "processing") {
    const { data: live } = await admin.from("jobs").select("id").eq("type", "process_photo")
      .in("status", ["queued", "running"]).eq("payload->>photo_id", photoId).limit(1);
    retry = (live ?? []).length === 0;
  }
  let failed = false;
  if (retry) {
    const move = admin.from("photos").update({ status: "processing" }).eq("id", photoId);
    // A ready photo only moves while it still has no thumbnail.
    const { data: moved, error: moveError } = await (noThumb ? move.eq("status", "ready").is("thumb_key", null) : move.in("status", ["failed", "processing"])).select("id");
    if (moveError) { console.error("retry status reset failed", moveError.message); failed = true; }
    else if (moved?.length) {
      const { error: jobError } = await admin.from("jobs").insert({ type: "process_photo", payload: { photo_id: photoId } });
      if (jobError) {
        // No job would ever pick it up: put the photo back to failed so Retry shows again.
        console.error("retry enqueue failed", jobError.message);
        // Conditional, so it can't overwrite the state a concurrent retry has already moved the photo to.
        const { error: undo } = await admin.from("photos").update({ status: "failed" }).eq("id", photoId).eq("status", "processing");
        if (undo) console.error("retry rollback failed", undo.message);
        failed = true;
      }
    }
  }
  redirect(`/events/${eventId}${failed ? "?error=retry" : ""}`);
}

// Any group member may ask for a zip. Visibility is checked as the user (RLS); the job insert needs the
// service role. Nothing is enqueued while a build_zip job for this event is queued or running, unless that job
// has been pending for over 10 minutes (stuck), when a new one is allowed (ADR-0018).
async function requestZip(eventId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { data: seen, error: seenError } = await supabase.from("events").select("id").eq("id", eventId).maybeSingle();
  if (seenError) { console.error("zip visibility read failed", seenError.message); redirect(`/events/${eventId}?error=zip`); }
  if (!seen) notFound();
  const admin = supabaseAdmin();
  const { data: live } = await admin.from("jobs").select("id, status, created_at, locked_at, run_after, payload").eq("type", "build_zip")
    .in("status", ["queued", "running"]).eq("payload->>event_id", eventId);
  let failed = false;
  if ((live ?? []).every(pendingTooLong)) {
    const { error } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId } });
    if (error) { console.error("zip enqueue failed", error.message); failed = true; }
  }
  redirect(`/events/${eventId}${failed ? "?error=zip" : ""}`);
}

// "Download N photos" (1.6g) and "Download these" (1.6h). The ids come from the form, so they are checked as the
// user (RLS): only ready photos of this event that the user can see are kept, read 100 ids at a time so the URL
// stays short. The job insert needs the service role; the worker checks every id again. Then the page shows that
// selection's state (?selection=<job id>), keeping the person filter (`by`, already validated by the page).
async function requestSelectionZip(eventId: string, by: string | null, form: FormData) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(eventPath(eventId, by))}`);
  if (form.getAll("photo").length > SELECTION_MAX) redirect(eventPath(eventId, by, { error: "selection-max" }));
  const ids = parseSelection(form.getAll("photo"));
  if (!ids) redirect(eventPath(eventId, by, { error: "selection" }));
  const reads = await Promise.all(chunk(ids, SELECTION_READ_CHUNK).map((part) =>
    supabase.from("photos").select("id").eq("event_id", eventId).eq("status", "ready").in("id", part)));
  const failed = reads.find((r) => r.error);
  if (failed) { console.error("selection read failed", failed.error?.message); redirect(eventPath(eventId, by, { error: "selection" })); }
  const photoIds = reads.flatMap((r) => (r.data ?? []).map((p) => p.id as string));
  if (photoIds.length === 0) redirect(eventPath(eventId, by, { error: "selection" }));
  const { data: job, error } = await supabaseAdmin().from("jobs")
    .insert({ type: "build_selection_zip", payload: { event_id: eventId, photo_ids: photoIds, requested_by: user.id } })
    .select("id").single();
  if (error || !job) { console.error("selection enqueue failed", error?.message); redirect(eventPath(eventId, by, { error: "selection" })); }
  redirect(eventPath(eventId, by, { selection: job.id }));
}

// The selection job named in the URL, only if it is this user's and this event's; anything else shows nothing.
async function selectionFor(eventId: string, userId: string, param: string | undefined): Promise<SelectionState | null> {
  const jobId = selectionJobId(param);
  if (jobId === null) return null;
  const jobs = readListOrThrow(await supabaseAdmin().from("jobs").select("id, status, created_at, payload")
    .eq("id", jobId).eq("type", "build_selection_zip").eq("payload->>event_id", eventId)
    .eq("payload->>requested_by", userId).limit(1), "selection job");
  const job = jobs[0];
  if (!job) return null;
  const stored = job.status === "done" && (await headObject(selectionKey(eventId, jobId))) !== null;
  return selectionState(job, stored, Date.now());
}

// The uploader or an owner of the event's group may delete. The row is deleted as the user, so the RLS policy
// "photos: uploader or group owner deletes" is the authoritative check (ADR-0013). Then, with the service role: photos that were near-duplicates of this
// one are re-evaluated (the FK has already nulled duplicate_of; the earliest becomes ready, the rest point at
// it, ADR-0016), a zip rebuild is queued 60 s later if a zip existed or a build is in flight (pushed back by later deletes, 1.6k), and the storage objects and the event's zips are
// removed (ADR-0018). Storage errors are only
// logged: the row is already gone and orphaned objects are acceptable (ADR-0014).
async function deletePhoto(eventId: string, photoId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { data: photo } = await supabase.from("photos").select("id, storage_key, thumb_key, event_id")
    .eq("id", photoId).eq("event_id", eventId).maybeSingle();
  // Already gone (a second submit, or someone else deleted it): back to the event, never a 404.
  if (!photo) redirect(`/events/${eventId}`);

  const admin = supabaseAdmin();
  const { data: gone, error: deleteError } = await supabase.from("photos").delete().eq("id", photoId).select("id");
  if (deleteError) { console.error("photo delete failed", deleteError.message); redirect(`/events/${eventId}?error=delete`); }
  // No error but no row: already gone, or RLS refused. Back to the event quietly.
  if (!gone?.length) redirect(`/events/${eventId}`);

  // The FK has just nulled duplicate_of on photos that pointed here. Reading after the delete means a duplicate
  // marked between a pre-read and the delete can't be stranded. `duplicate` with no target only arises this way.
  const { data: orphans } = await admin.from("photos").select("id").eq("event_id", eventId)
    .eq("status", "duplicate").is("duplicate_of", null).order("created_at").order("id");
  const [earliest, ...rest] = (orphans ?? []).map((d) => d.id as string);
  if (earliest) {
    const { error: e1 } = await admin.from("photos").update({ status: "ready", duplicate_of: null }).eq("id", earliest);
    if (e1) console.error("duplicate re-evaluation failed", e1.message);
    else if (rest.length) {
      const { error: e2 } = await admin.from("photos").update({ duplicate_of: earliest }).in("id", rest);
      if (e2) console.error("duplicate re-pointing failed", e2.message);
    }
  }

  // The old zip may contain this photo, so it is removed below at once. If there was a zip (the latest build_zip job
  // is done and its zip exists, checked before it is cleared), or a build is in flight (it may upload a zip with this
  // photo), queue ONE rebuild ZIP_REBUILD_DELAY_MS ahead; a further delete pushes that same job back, so several
  // deletes make one rebuild. A delayed job is reused only if no later build_zip job exists: a later in-flight
  // job would make it skip as superseded. Until the rebuild is done the download route serves nothing (ADR-0018).
  const { data: live } = await admin.from("jobs").select("id, status, run_after").eq("type", "build_zip")
    .in("status", ["queued", "running"]).eq("payload->>event_id", eventId).order("id", { ascending: false });
  let rebuild = (live ?? []).length > 0;
  if (!rebuild) {
    const { data: last } = await admin.from("jobs").select("id, status").eq("type", "build_zip")
      .eq("payload->>event_id", eventId).order("id", { ascending: false }).limit(1);
    rebuild = last?.[0]?.status === "done" && (await headObject(`events/${eventId}/zips/${last[0].id}.zip`)) !== null;
  }
  if (rebuild) {
    const runAfter = new Date(Date.now() + ZIP_REBUILD_DELAY_MS).toISOString();
    const newest = (live ?? [])[0];
    let pushed = false;
    if (newest && newest.status === "queued" && Date.parse(newest.run_after) > Date.now()) {
      const { data: moved, error } = await admin.from("jobs").update({ run_after: runAfter }).eq("id", newest.id)
        .eq("status", "queued").select("id");
      if (error) console.error("zip rebuild push-back failed", error.message);
      pushed = !!moved?.length;
    }
    if (!pushed) {
      const { error } = await admin.from("jobs").insert({
        type: "build_zip", payload: { event_id: eventId, after_delete: true }, run_after: runAfter,
      });
      if (error) console.error("zip rebuild enqueue failed", error.message);
    }
  }

  // Keep this order: the row is deleted above before zips/ is cleared here. A selection build re-checks its photos
  // after uploading, and relies on that order so no zip keeps a deleted photo (ADR-0018).
  const results = await Promise.allSettled([
    deleteObject(photo.storage_key),
    photo.thumb_key ? deleteObject(photo.thumb_key) : Promise.resolve(),
    deletePrefix(`events/${eventId}/zips/`),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("storage delete failed", r.reason);
  redirect(`/events/${eventId}`);
}

// Latest build_zip job decides: pending means preparing (or stuck after 10 minutes); failed means failed; done with the zip present in storage means ready.
async function zipState(eventId: string, photos: { status: string; created_at: string }[]): Promise<ZipState> {
  const jobs = readListOrThrow(await supabaseAdmin().from("jobs").select("id, status, updated_at, created_at, locked_at, run_after, payload")
    .eq("type", "build_zip").eq("payload->>event_id", eventId).order("id", { ascending: false }).limit(1), "zip job");
  const job = jobs[0];
  if (!job) return { state: "none" };
  if (job.status === "queued" || job.status === "running") {
    if (pendingTooLong(job)) return { state: "stuck" };
    // Waiting out the delay after a photo delete (1.6k): not "Making zip" yet.
    const waiting = job.status === "queued" && job.payload?.after_delete === true && Date.parse(job.run_after) > Date.now();
    return { state: waiting ? "updating" : "preparing" };
  }
  if (job.status === "done" && (await headObject(`events/${eventId}/zips/${job.id}.zip`)) !== null) {
    // No result field on the job, so "newer" = ready photos added after the zip job was requested (deleted photos
    // remove zips, ADR-0018). Counted from the photos this page already read as the user, so no extra query.
    // ISO timestamps from Postgres sort as strings, microseconds included, so this compares exactly.
    const newer = photos.filter((p) => p.status === "ready" && p.created_at > job.created_at).length;
    return { state: "ready", at: job.updated_at, newer };
  }
  if (job.status === "failed") return { state: "failed" };
  return { state: "none" };
}

async function Event({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; selection?: string; by?: string }>;
}) {
  const { id } = await params;
  const { error, selection: selectionParam, by: byRaw } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${id}`)}`);

  // The event, its attendees, its uploaders and its photos don't depend on each other: read them together. The
  // event check still comes first, so an event the user can't see is a 404 whatever the other reads returned.
  const [eventRes, attendeesRes, uploadersRes, rowsRes, ownedRes] = await Promise.all([
    supabase.from("events").select("id, title, date, group_id, groups(name)").eq("id", id).maybeSingle(),
    supabase.from("event_attendees").select("user_id, profiles(display_name)").eq("event_id", id).order("created_at"),
    supabase.from("photos").select("uploader_id, profiles(display_name)").eq("event_id", id),
    supabase
      .from("photos")
      .select("id, status, thumb_key, original_filename, width, height, created_at, taken_at_local, uploader_id, profiles(display_name)")
      .eq("event_id", id)
      .neq("status", "duplicate")
      .order("created_at", { ascending: false }),
    // The groups this user owns: owners see Delete on members' photos and "Delete event" (RLS decides anyway).
    supabase.from("group_members").select("group_id").eq("user_id", user.id).eq("role", "owner"),
  ]);
  const event = readOrThrow(eventRes, "event");
  if (!event) notFound();
  const isOwner = readListOrThrow(ownedRes, "owned groups").some((m) => m.group_id === event.group_id);
  const list = readListOrThrow(attendeesRes, "attendees") as unknown as Attendee[];
  const marked = list.some((a) => a.user_id === user.id);
  // Everyone with a photo here, in any status (duplicates included), plus everyone who marked themselves (ADR-0019).
  const uploaders = readListOrThrow(uploadersRes, "uploaders");
  const people = new Map<string, Person>();
  for (const u of uploaders as unknown as { uploader_id: string; profiles: { display_name: string | null } | null }[]) {
    people.set(u.uploader_id, { id: u.uploader_id, name: u.profiles?.display_name || "Someone" });
  }
  for (const a of list) if (!people.has(a.user_id)) people.set(a.user_id, { id: a.user_id, name: a.profiles?.display_name || "Someone" });
  const hasPhotos = uploaders.some((u) => u.uploader_id === user.id);
  const who = [...people.values()];
  // The person filter (1.6h): only people with a photo here, any status. Anything else shows Everyone.
  const uploaderIds = [...new Set(uploaders.map((u) => u.uploader_id as string))];
  const filterId = parseBy(byRaw, user.id, uploaderIds);
  const by = byParam(filterId, user.id);
  const others = uploaderIds.filter((u) => u !== user.id).map((u) => people.get(u)!);

  const rows = readListOrThrow(rowsRes, "photos");
  // "Stuck?" is measured from when processing started: the latest process_photo job per processing photo.
  const processingIds = rows.filter((p) => p.status === "processing").map((p) => p.id as string);
  const since = new Map<string, string>();
  if (processingIds.length > 0) {
    const jobs = readListOrThrow(await supabaseAdmin().from("jobs").select("payload, created_at")
      .eq("type", "process_photo").in("payload->>photo_id", processingIds).order("created_at"), "photo jobs");
    for (const j of jobs) since.set((j.payload as { photo_id: string }).photo_id, j.created_at as string); // later wins
  }
  // Many-to-one embed: PostgREST returns one profile object (untyped client infers an array). A deleted
  // uploader has no profile, so the name falls back to "Someone".
  const photos: GridPhoto[] = await Promise.all(rows.map(async (p) => ({
    id: p.id,
    status: p.status,
    name: p.original_filename,
    createdAt: p.created_at,
    takenAt: p.taken_at_local,
    processingSince: since.get(p.id) ?? null,
    uploaderId: p.uploader_id,
    uploaderName: (p.profiles as unknown as { display_name: string | null } | null)?.display_name || "Someone",
    thumbUrl: p.status === "ready" && p.thumb_key
      ? await presignThumb(p.thumb_key) : null,
  })));

  const [zip, selection] = await Promise.all([zipState(id, rows), selectionFor(id, user.id, selectionParam)]);
  const hasReady = photos.some((p) => p.status === "ready");
  const uploaderCount = new Set(photos.map((p) => p.uploaderId)).size;
  const count = photos.length === 0 ? "No photos yet"
    : `${photos.length} ${photos.length === 1 ? "photo" : "photos"} from ${uploaderCount} ${uploaderCount === 1 ? "person" : "people"}`;
  const { stamp, long } = stampDate(event.date);
  const phoneMore = who.length - PHONE_PEOPLE;
  const desktopMore = who.length - DESKTOP_PEOPLE;

  return (
    <GroupShell groupId={event.group_id} currentEventId={id}>
    <main className={EVENT_MAIN}>
      <header className="flex flex-col gap-4">
        <h1 data-testid="page-title" className={`break-words ${EVENT_TITLE} ${event.title.length > 24 ? "text-[40px]" : "text-[54px]"}`}>
          {event.title}
        </h1>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-3">
              <time dateTime={event.date} className="bg-ink px-2 font-stamp text-[26px] leading-9 text-stamp">
                <span aria-hidden>{stamp}</span>
                <span className="sr-only">{long}</span>
              </time>
              <span>{count}</span>
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {who.length > 0 && (
                <section aria-labelledby="attendees" className="flex items-center gap-3">
                  <h2 id="attendees" className="sr-only text-ink-2 lg:not-sr-only">Who was there</h2>
                  <ul className="flex gap-1">
                    {who.map((person, i) => (
                      <Initials key={person.id} person={person}
                        className={i < PHONE_PEOPLE ? "flex" : i < DESKTOP_PEOPLE ? "hidden lg:flex" : "hidden"} />
                    ))}
                    {phoneMore > 0 && (
                      <li aria-label={`${phoneMore} more`} className="flex h-11 items-center px-1 text-ink-2 lg:hidden">+{phoneMore}</li>
                    )}
                    {desktopMore > 0 && (
                      <li aria-label={`${desktopMore} more`} className="hidden h-11 items-center px-1 text-ink-2 lg:flex">+{desktopMore}</li>
                    )}
                  </ul>
                </section>
              )}
              {!hasPhotos && (
                <form action={setAttendance.bind(null, id, !marked)}>
                  <SubmitButton className="min-h-11 text-ink-2 underline-offset-4 hover:underline">
                    {marked ? "I wasn't there" : "+ I was there too"}
                  </SubmitButton>
                </form>
              )}
            </div>
          </div>
          <EventActions zip={zip} hasReady={hasReady} eventId={id} requestZip={requestZip.bind(null, id)} />
        </div>
      </header>
      {error === "attendance" && (
        <ErrorBanner>Couldn&apos;t update that just now. Please try again.</ErrorBanner>
      )}
      {error === "zip" && (
        <ErrorBanner>Couldn&apos;t start the zip. Please try again.</ErrorBanner>
      )}
      {error === "retry" && (
        <ErrorBanner>Couldn’t retry that photo. Please try again.</ErrorBanner>
      )}
      {error === "download" && (
        <ErrorBanner>That download isn’t available any more. Try again, or reload the page.</ErrorBanner>
      )}
      {error === "delete" && (
        <ErrorBanner>Couldn’t delete that photo. Please try again.</ErrorBanner>
      )}
      {error === "selection" && (
        <ErrorBanner>Couldn’t start that download. Please try again.</ErrorBanner>
      )}
      {error === "delete-event-name" && (
        <ErrorBanner>That name doesn’t match. Type the event name exactly to delete it.</ErrorBanner>
      )}
      {error === "delete-event" && (
        <ErrorBanner>Couldn’t delete the event. Please try again.</ErrorBanner>
      )}
      {error === "selection-max" && (
        <ErrorBanner>That’s too many photos for one zip. {SELECTION_MAX} at most.</ErrorBanner>
      )}
      {others.length > 0 || filterId !== null ? (
        <nav aria-label="Whose photos" className="flex flex-wrap gap-x-4 gap-y-1">
          {[
            { label: "Everyone", href: eventPath(id, null), current: filterId === null },
            ...(hasPhotos ? [{ label: "Mine", href: eventPath(id, "me"), current: filterId === user.id }] : []),
            ...others.map((p) => ({ label: p.name, href: eventPath(id, p.id), current: filterId === p.id })),
          ].map((o) => (
            <Link key={o.href} href={o.href} aria-current={o.current ? "true" : undefined}
              className={`inline-flex min-h-11 items-center underline-offset-4 ${o.current ? "font-semibold underline" : "text-ink-2 hover:underline"}`}>
              {o.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <Uploader eventId={id} title={event.title} />
      {/* A new selection job or a different filter remounts the grid, which leaves Select mode and clears the ticks. */}
      <Grid key={`${filterId ?? "all"}-${selection?.jobId ?? "none"}`} photos={photos} filterId={filterId} eventTitle={event.title} groupName={(event.groups as unknown as { name: string } | null)?.name ?? "your group"} retry={retryPhoto.bind(null, id)} zip={zip}
        selection={selection} requestSelectionZip={requestSelectionZip.bind(null, id, by)} eventId={id}
        currentUserId={user.id} isOwner={isOwner} deletePhoto={deletePhoto.bind(null, id)} />
      {/* Every photo row counts here, duplicates and failed ones included: all of them are deleted. */}
      {isOwner && <DeleteEvent title={event.title} photoCount={uploaders.length} action={deleteEvent.bind(null, id)} />}
    </main>
    </GroupShell>
  );
}

export default function EventPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; selection?: string; by?: string }>;
}) {
  return (
    <Suspense fallback={<EventSkeleton />}>
      <Event params={params} searchParams={searchParams} />
    </Suspense>
  );
}
