// Where to send someone who has just joined, or opened the app in a single group: the group's newest event that
// has at least one counted photo, otherwise the group page (1.8i). Newest = latest date, then created_at.
// Reads as the signed-in user, so RLS applies. A failed read falls back to the group page.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function landingPath(supabase: SupabaseClient, groupId: string): Promise<string> {
  // !inner keeps only events that have a matching photo; duplicates don't count (they are excluded everywhere).
  const { data, error } = await supabase
    .from("events").select("id, photos!inner(id)").eq("group_id", groupId).neq("photos.status", "duplicate")
    .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(1)
    .limit(1, { referencedTable: "photos" }); // one photo is enough to prove the event has any
  const id = (data as { id: string }[] | null)?.[0]?.id;
  return !error && id ? `/events/${id}` : `/groups/${groupId}`;
}
