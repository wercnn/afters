"use server";
// "Delete event" (task 1.6j, ADR-0022). The row is deleted as the signed-in user, so the RLS policy
// "events: owner deletes" is the check (photos, attendees and awards cascade). Then, with the service role:
// a purge_event job is queued for 15 minutes later (first, so it exists whatever fails next), the event's
// queued jobs are cancelled, and `events/<id>/` is cleared at once. Storage and job errors are only logged:
// the row is gone and the purge job removes what is left.
import { redirect } from "next/navigation";
import { deletePrefix } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";
import { namesMatch, PURGE_DELAY_MS } from "@/lib/event-delete";
import { chunk } from "@/lib/selection";

const ID_CHUNK = 100;
const ID_PAGE = 1000;

export async function deleteEvent(eventId: string, form: FormData) {
  const back = `/events/${eventId}`;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(back)}`);

  const { data: event, error: readError } = await supabase.from("events").select("id, title, group_id").eq("id", eventId).maybeSingle();
  if (readError) redirect(`${back}?error=delete-event`);
  if (!event) redirect("/"); // already gone (a second submit), or never visible
  if (!namesMatch(form.get("confirm"), event.title)) redirect(`${back}?error=delete-event-name`);

  // Photo jobs name only the photo, so collect the ids before the cascade removes the rows.
  const admin = supabaseAdmin();
  // Paged: the API returns at most 1000 rows per request (supabase/config max_rows).
  const photoIds: string[] = [];
  for (let from = 0; ; from += ID_PAGE) {
    const { data: page, error: idsError } = await admin.from("photos").select("id").eq("event_id", eventId)
      .order("id").range(from, from + ID_PAGE - 1);
    if (idsError) redirect(`${back}?error=delete-event`);
    photoIds.push(...(page ?? []).map((p) => p.id as string));
    if ((page ?? []).length < ID_PAGE) break;
  }

  const { data: gone, error: deleteError } = await supabase.from("events").delete().eq("id", eventId).select("id");
  if (deleteError) { console.error("event delete failed", deleteError.message); redirect(`${back}?error=delete-event`); }
  // No error but no row: RLS refused it (not an owner). Nothing was changed.
  if (!gone?.length) redirect(`${back}?error=delete-event`);

  const { error: purgeError } = await admin.from("jobs").insert({
    type: "purge_event", payload: { event_id: eventId, photo_ids: photoIds },
    run_after: new Date(Date.now() + PURGE_DELAY_MS).toISOString(),
  });
  if (purgeError) console.error("purge job enqueue failed", purgeError.message);

  const cancel = { status: "failed", error: "event deleted" };
  const cancels = [
    admin.from("jobs").update(cancel).eq("status", "queued").neq("type", "purge_event").eq("payload->>event_id", eventId),
    ...chunk(photoIds, ID_CHUNK).map((ids) =>
      admin.from("jobs").update(cancel).eq("status", "queued").eq("type", "process_photo").in("payload->>photo_id", ids)),
  ];
  for (const r of await Promise.all(cancels)) if (r.error) console.error("job cancel failed", r.error.message);

  try {
    await deletePrefix(`events/${eventId}/`);
  } catch (e) {
    console.error("event storage delete failed", e);
  }
  redirect(`/groups/${event.group_id}?done=event-deleted`);
}
