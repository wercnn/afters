"use server";
// "Delete group" (task 1.8yhd). Follows "Delete event" (ADR-0022) for every event in the group: read the events and their
// photo ids as the user, delete the group row as the user (RLS "groups: owner deletes" is the check; events, photos and
// members cascade), then queue each event's purge job and clear its storage. Storage and job errors are only logged:
// the rows are gone and the purge jobs remove what is left.
import { redirect } from "next/navigation";
import { namesMatch } from "@/lib/event-delete";
import { collectIds, purgeDeletedEvent } from "@/lib/purge-event";
import { supabaseForUser } from "@/lib/supabase-server";

export async function deleteGroup(groupId: string, form: FormData) {
  const back = `/groups/${groupId}/settings`;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(back)}`);

  const { data: group, error: readError } = await supabase.from("groups").select("id, name").eq("id", groupId).maybeSingle();
  if (readError) redirect(`${back}?error=delete-group`);
  if (!group) redirect("/"); // already gone (a second submit), or never visible
  if (!namesMatch(form.get("confirm"), group.name)) redirect(`${back}?error=delete-group-name`);

  // Photo jobs name only the photo, so collect every event's photo ids before the cascade removes the rows.
  const eventIds = await collectIds((from, to) => supabase.from("events").select("id").eq("group_id", groupId).order("id").range(from, to));
  if (!eventIds) redirect(`${back}?error=delete-group`);
  const photos = new Map<string, string[]>();
  for (const eventId of eventIds) {
    const ids = await collectIds((from, to) => supabase.from("photos").select("id").eq("event_id", eventId).order("id").range(from, to));
    if (!ids) redirect(`${back}?error=delete-group`);
    photos.set(eventId, ids);
  }

  const { data: gone, error: deleteError } = await supabase.from("groups").delete().eq("id", groupId).select("id");
  if (deleteError) { console.error("group delete failed", deleteError.message); redirect(`${back}?error=delete-group`); }
  // No error but no row: RLS refused it (not an owner). Nothing was changed.
  if (!gone?.length) redirect(`${back}?error=delete-group-owner`);

  for (const [eventId, photoIds] of photos) await purgeDeletedEvent(eventId, photoIds);
  redirect("/?done=group-deleted");
}
