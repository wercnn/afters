// Event page. Reads and writes as the signed-in user, so RLS decides: non-members get a 404, and a user
// can only add or remove their own attendance row (ADR-0013).
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Suspense } from "react";
import { deleteObject, deletePrefix, gridKeyFor, headObject, presignThumb } from "@/lib/storage";
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";
import { GroupShell } from "../../group-shell";
import { EventSkeleton } from "../../page-skeletons";
import { EventActions, type Album } from "./actions";
import { PeopleFilter, type Person } from "./people-filter";
import { Grid, type GridPhoto } from "./grid";
import { Uploader } from "./uploader";
import { EventHeading } from "./event-heading";
import { DeleteEvent } from "./delete-event";
import { deleteEvent } from "./delete-event-action";
import { Message } from "@/components/message";
import { EVENT_MAIN } from "@/lib/layout";
import { stampDate } from "@/lib/stamp";
import { eventPath } from "@/lib/selection";
import { APP_NAME } from "@/lib/config";
import { dateRange } from "@/lib/edit-rules";

type Attendee = { user_id: string; profiles: { display_name: string | null } | null };

// After a photo delete the rebuild waits this long, and a further delete pushes it back (ADR-0018).
const ZIP_REBUILD_DELAY_MS = 60 * 1000;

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
    photo.thumb_key && gridKeyFor(photo.thumb_key) ? deleteObject(gridKeyFor(photo.thumb_key)!) : Promise.resolve(),
    deletePrefix(`events/${eventId}/zips/`),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("storage delete failed", r.reason);
  redirect(`/events/${eventId}`);
}

async function Event({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; by?: string }>;
}) {
  const { id } = await params;
  const { error, by: byRaw } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  // Keep a ?by= filter through sign-in, so a reload while signed out comes back to the same album.
  if (!user) redirect(`/signin?next=${encodeURIComponent(eventPath(id, typeof byRaw === "string" ? byRaw : null))}`);

  // The event, its attendees, its uploaders and its photos don't depend on each other: read them together. The
  // event check still comes first, so an event the user can't see is a 404 whatever the other reads returned.
  const [eventRes, attendeesRes, uploadersRes, rowsRes, ownedRes] = await Promise.all([
    supabase.from("events").select("id, title, date, group_id, groups(name)").eq("id", id).maybeSingle(),
    supabase.from("event_attendees").select("user_id, profiles(display_name)").eq("event_id", id).order("created_at"),
    supabase.from("photos").select("uploader_id, profiles(display_name)").eq("event_id", id),
    supabase
      .from("photos")
      .select("id, status, thumb_key, original_filename, mime_type, bytes, width, height, created_at, taken_at_local, uploader_id, profiles(display_name)")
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
  // The person filter (1.6h): only people with a photo here, any status. The browser picks who is shown (1.8qa).
  const uploaderIds = [...new Set(uploaders.map((u) => u.uploader_id as string))];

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
    bytes: (p.bytes as number | null) ?? null,
    mime: (p.mime_type as string | null) ?? null,
    createdAt: p.created_at,
    takenAt: p.taken_at_local,
    processingSince: since.get(p.id) ?? null,
    uploaderId: p.uploader_id,
    uploaderName: (p.profiles as unknown as { display_name: string | null } | null)?.display_name || "Someone",
    thumbUrl: p.status === "ready" && p.thumb_key
      ? await presignThumb(p.thumb_key) : null,
    // The grid's 400 px version (1.8q). A photo from before 1.8qb may not have one yet: the grid falls back to thumbUrl.
    gridUrl: p.status === "ready" && p.thumb_key && gridKeyFor(p.thumb_key)
      ? await presignThumb(gridKeyFor(p.thumb_key)!) : null,
  })));

  const uploaderCount = new Set(photos.map((p) => p.uploaderId)).size;
  const count = photos.length === 0 ? "No photos yet"
    : `${photos.length} ${photos.length === 1 ? "photo" : "photos"} from ${uploaderCount} ${uploaderCount === 1 ? "person" : "people"}`;
  const { stamp, long } = stampDate(event.date);
  const counts: Record<string, number> = {};
  for (const p of photos) counts[p.uploaderId] = (counts[p.uploaderId] ?? 0) + 1;
  // What the one download button covers for each person: their ready photos. The browser picks the one shown (1.8qa).
  const albums: Record<string, Album> = {};
  for (const uid of uploaderIds) {
    albums[uid] = { name: uid === user.id ? null : people.get(uid)?.name ?? "Someone",
      ids: photos.filter((p) => p.status === "ready" && p.thumbUrl && p.uploaderId === uid).map((p) => p.id) };
  }
  const names = Object.fromEntries([...people.values()].map((p) => [p.id, p.name]));
  const readyIds = photos.filter((p) => p.status === "ready").map((p) => p.id);

  return (
    <GroupShell groupId={event.group_id} currentEventId={id}>
    <main className={EVENT_MAIN}>
      <header className="flex flex-col gap-4">
        <EventHeading eventId={id} title={event.title} date={event.date} stamp={stamp} long={long} count={count} canEdit={isOwner} range={dateRange()}>
          <PeopleFilter eventId={id} people={who} counts={counts} total={photos.length} currentUserId={user.id} uploaderIds={uploaderIds}
            offerAttendance={!hasPhotos} marked={marked} setAttendance={setAttendance.bind(null, id, !marked)} />
        </EventHeading>
      </header>
      <EventActions readyIds={readyIds} eventId={id} albums={albums} userId={user.id} uploaderIds={uploaderIds}
        phonePhotos={photos.filter((p) => p.status === "ready" && p.thumbUrl).map((p) => ({ id: p.id, name: p.name, bytes: p.bytes ?? null, mime: p.mime ?? null }))} />
      {error === "attendance" && (
        <Message kind="error" clearParam="error">Couldn&apos;t update that just now. Please try again.</Message>
      )}
      {error === "retry" && (
        <Message kind="error" clearParam="error">Couldn’t retry that photo. Please try again.</Message>
      )}
      {error === "download" && (
        <Message kind="error" clearParam="error">That download isn’t available any more. Try again, or reload the page.</Message>
      )}
      {error === "delete" && (
        <Message kind="error" clearParam="error">Couldn’t delete that photo. Please try again.</Message>
      )}
      {error === "delete-event-name" && (
        <Message kind="error" clearParam="error">That name doesn’t match. Type the event name exactly to delete it.</Message>
      )}
      {error === "delete-event" && (
        <Message kind="error" clearParam="error">Couldn’t delete the event. Please try again.</Message>
      )}
      <Uploader eventId={id} title={event.title} />
      <Grid eventId={id} photos={photos} uploaderIds={uploaderIds} names={names} eventTitle={event.title} groupName={(event.groups as unknown as { name: string } | null)?.name ?? "your group"} retry={retryPhoto.bind(null, id)}
        currentUserId={user.id} isOwner={isOwner} deletePhoto={deletePhoto.bind(null, id)} />
      {/* Every photo row counts here, duplicates and failed ones included: all of them are deleted. */}
      {isOwner && <DeleteEvent title={event.title} photoCount={uploaders.length} action={deleteEvent.bind(null, id)} />}
    </main>
    </GroupShell>
  );
}

// The tab title is the event's name; it refreshes after an edit (1.8yd). A page the user can't read keeps the app name.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const supabase = await supabaseForUser();
  const { data } = await supabase.from("events").select("title").eq("id", id).maybeSingle();
  return { title: data?.title ? `${data.title} · ${APP_NAME}` : APP_NAME };
}

export default function EventPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; by?: string }>;
}) {
  return (
    <Suspense fallback={<EventSkeleton />}>
      <Event params={params} searchParams={searchParams} />
    </Suspense>
  );
}
