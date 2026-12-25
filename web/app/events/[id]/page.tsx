// Event page. Reads and writes as the signed-in user, so RLS decides: non-members get a 404, and a user
// can only add or remove their own attendance row (ADR-0013).
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { deleteObject, deletePrefix, headObject, presignThumb } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";
import { GroupShell } from "../../group-shell";
import { Grid, type GridPhoto, type ZipState } from "./grid";
import { Uploader } from "./uploader";

type Attendee = { user_id: string; profiles: { display_name: string | null } | null };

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
// or processing with no queued/running process_photo job. A double click can enqueue two jobs; the second is
// a no-op in the worker, which skips a photo that isn't processing (ADR-0017).
async function retryPhoto(eventId: string, photoId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: seen } = await supabase.from("photos").select("id").eq("id", photoId).eq("event_id", eventId).maybeSingle();
  if (!seen) notFound();
  const admin = supabaseAdmin();
  const { data: photo } = await admin.from("photos").select("status").eq("id", photoId).maybeSingle();
  let retry = photo?.status === "failed";
  if (photo?.status === "processing") {
    const { data: live } = await admin.from("jobs").select("id").eq("type", "process_photo")
      .in("status", ["queued", "running"]).eq("payload->>photo_id", photoId).limit(1);
    retry = (live ?? []).length === 0;
  }
  if (retry) {
    const { data: moved } = await admin.from("photos").update({ status: "processing" })
      .eq("id", photoId).in("status", ["failed", "processing"]).select("id");
    if (moved?.length) await admin.from("jobs").insert({ type: "process_photo", payload: { photo_id: photoId } });
  }
  redirect(`/events/${eventId}`);
}

// Any group member may ask for a zip. Visibility is checked as the user (RLS); the job insert needs the
// service role. Nothing is enqueued while a build_zip job for this event is queued or running (ADR-0018).
async function requestZip(eventId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: seen } = await supabase.from("events").select("id").eq("id", eventId).maybeSingle();
  if (!seen) notFound();
  const admin = supabaseAdmin();
  const { data: live } = await admin.from("jobs").select("id").eq("type", "build_zip")
    .in("status", ["queued", "running"]).eq("payload->>event_id", eventId).limit(1);
  let failed = false;
  if ((live ?? []).length === 0) {
    const { error } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId } });
    if (error) { console.error("zip enqueue failed", error.message); failed = true; }
  }
  redirect(`/events/${eventId}${failed ? "?error=zip" : ""}`);
}

// Only the uploader may delete. The row is deleted as the user, so the RLS policy "photos: uploader deletes"
// is the authoritative check (ADR-0013). Then, with the service role: photos that were near-duplicates of this
// one are re-evaluated (the FK has already nulled duplicate_of; the earliest becomes ready, the rest point at
// it, ADR-0016), a zip rebuild is queued if one is in flight, and the storage objects and the event's zips are
// removed (ADR-0018). Storage errors are only
// logged: the row is already gone and orphaned objects are acceptable (ADR-0014).
async function deletePhoto(eventId: string, photoId: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { data: photo } = await supabase.from("photos").select("id, uploader_id, storage_key, thumb_key, event_id")
    .eq("id", photoId).eq("event_id", eventId).maybeSingle();
  if (!photo) notFound();
  if (photo.uploader_id !== user.id) redirect(`/events/${eventId}`);

  const admin = supabaseAdmin();
  const { data: gone } = await supabase.from("photos").delete().eq("id", photoId).select("id");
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

  // A build_zip already in flight may have read this photo and will upload a zip containing it. Queue a fresh
  // build (no "not while pending" dedupe): it runs after the in-flight one, sees only the remaining photos, and
  // its cleanup deletes the stale zip. Until it is done, the download route serves nothing (ADR-0018).
  const { data: live } = await admin.from("jobs").select("id").eq("type", "build_zip")
    .in("status", ["queued", "running"]).eq("payload->>event_id", eventId).limit(1);
  if ((live ?? []).length > 0) {
    const { error } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId } });
    if (error) console.error("zip rebuild enqueue failed", error.message);
  }

  const results = await Promise.allSettled([
    deleteObject(photo.storage_key),
    photo.thumb_key ? deleteObject(photo.thumb_key) : Promise.resolve(),
    deletePrefix(`events/${eventId}/zips/`),
  ]);
  for (const r of results) if (r.status === "rejected") console.error("storage delete failed", r.reason);
  redirect(`/events/${eventId}`);
}

// Latest build_zip job decides: pending means preparing; failed means failed; done with the zip present in storage means ready.
async function zipState(eventId: string): Promise<ZipState> {
  const { data: jobs } = await supabaseAdmin().from("jobs").select("id, status, updated_at")
    .eq("type", "build_zip").eq("payload->>event_id", eventId).order("id", { ascending: false }).limit(1);
  const job = jobs?.[0];
  if (!job) return { state: "none" };
  if (job.status === "queued" || job.status === "running") return { state: "preparing" };
  if (job.status === "done" && (await headObject(`events/${eventId}/zips/${job.id}.zip`)) !== null) {
    return { state: "ready", at: job.updated_at };
  }
  if (job.status === "failed") return { state: "failed" };
  return { state: "none" };
}

async function Event({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${id}`)}`);

  const { data: event } = await supabase
    .from("events").select("id, title, date, group_id, groups(name)").eq("id", id).maybeSingle();
  if (!event) notFound();
  const group = event.groups as unknown as { name: string } | null;
  const { data: attendees } = await supabase
    .from("event_attendees")
    .select("user_id, profiles(display_name)")
    .eq("event_id", id)
    .order("created_at");
  const list = (attendees ?? []) as unknown as Attendee[];
  const there = list.some((a) => a.user_id === user.id);

  const { data: rows } = await supabase
    .from("photos")
    .select("id, status, thumb_key, original_filename, width, height, created_at, uploader_id, profiles(display_name)")
    .eq("event_id", id)
    .neq("status", "duplicate")
    .order("created_at", { ascending: false });
  // "Stuck?" is measured from when processing started: the latest process_photo job per processing photo.
  const processingIds = (rows ?? []).filter((p) => p.status === "processing").map((p) => p.id as string);
  const since = new Map<string, string>();
  if (processingIds.length > 0) {
    const { data: jobs } = await supabaseAdmin().from("jobs").select("payload, created_at")
      .eq("type", "process_photo").in("payload->>photo_id", processingIds).order("created_at");
    for (const j of jobs ?? []) since.set((j.payload as { photo_id: string }).photo_id, j.created_at as string); // later wins
  }
  // Many-to-one embed: PostgREST returns one profile object (untyped client infers an array). A deleted
  // uploader has no profile, so the name falls back to "Someone".
  const photos: GridPhoto[] = await Promise.all((rows ?? []).map(async (p) => ({
    id: p.id,
    status: p.status,
    name: p.original_filename,
    createdAt: p.created_at,
    processingSince: since.get(p.id) ?? null,
    uploaderId: p.uploader_id,
    uploaderName: (p.profiles as unknown as { display_name: string | null } | null)?.display_name || "Someone",
    thumbUrl: p.status === "ready" && p.thumb_key
      ? await presignThumb(p.thumb_key) : null,
  })));

  const zip = await zipState(id);

  return (
    <GroupShell groupId={event.group_id} currentEventId={id}>
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-[14px] lg:p-7">
      <h1 className="text-2xl font-semibold">{event.title}</h1>
      <p className="text-ink-2">
        {event.date} · <Link className="underline" href={`/groups/${event.group_id}`}>{group?.name ?? "Group"}</Link>
      </p>
      {error === "attendance" && (
        <p role="alert" className="text-red-text">Couldn&apos;t update that just now. Please try again.</p>
      )}
      {error === "zip" && (
        <p role="alert" className="text-red-text">Couldn&apos;t start the zip. Please try again.</p>
      )}
      <form action={setAttendance.bind(null, id, !there)}>
        <button className="btn btn-secondary">{there ? "I wasn't there" : "I was there"}</button>
      </form>
      <section aria-labelledby="attendees">
        <h2 id="attendees" className="mb-2 font-medium">Who was there</h2>
        {list.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {list.map((a) => (
              <li key={a.user_id}>{a.profiles?.display_name ?? "Someone"}</li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-2">Nobody has said they were there yet. Tap &quot;I was there&quot; to go first.</p>
        )}
      </section>
      <Uploader eventId={id} />
      <Grid photos={photos} retry={retryPhoto.bind(null, id)} zip={zip} requestZip={requestZip.bind(null, id)} eventId={id}
        currentUserId={user.id} deletePhoto={deletePhoto.bind(null, id)} />
    </main>
    </GroupShell>
  );
}

export default function EventPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense fallback={<main className="p-[14px] lg:p-7">Loading…</main>}>
      <Event params={params} searchParams={searchParams} />
    </Suspense>
  );
}
