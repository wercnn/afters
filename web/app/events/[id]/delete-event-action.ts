"use server";
// "Delete event" (task 1.6j, ADR-0022). The row is deleted as the signed-in user, so the RLS policy
// "events: owner deletes" is the check (photos, attendees and awards cascade). Then, with the service role:
// a purge_event job is queued for 15 minutes later (first, so it exists whatever fails next), the event's
// queued jobs are cancelled, and `events/<id>/` is cleared at once. Storage and job errors are only logged:
// the row is gone and the purge job removes what is left.
import { redirect } from "next/navigation";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";
import { namesMatch } from "@/lib/event-delete";
import { collectIds, purgeDeletedEvent } from "@/lib/purge-event";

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
  const photoIds = await collectIds((from, to) => admin.from("photos").select("id").eq("event_id", eventId).order("id").range(from, to));
  if (!photoIds) redirect(`${back}?error=delete-event`);

  const { data: gone, error: deleteError } = await supabase.from("events").delete().eq("id", eventId).select("id");
  if (deleteError) { console.error("event delete failed", deleteError.message); redirect(`${back}?error=delete-event`); }
  // No error but no row: RLS refused it (not an owner). Nothing was changed.
  if (!gone?.length) redirect(`${back}?error=delete-event`);

  await purgeDeletedEvent(eventId, photoIds);
  redirect(`/groups/${event.group_id}?done=event-deleted`);
}
