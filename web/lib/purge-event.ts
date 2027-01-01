// Shared by "Delete event" and "Delete group" (ADR-0022): what happens to one event's jobs and storage after its row is
// gone. Server only. Errors are logged, never thrown: the row is already deleted and the purge job is the backstop.
import { deletePrefix } from "@/lib/storage";
import { supabaseAdmin } from "@/lib/supabase-server";
import { PURGE_DELAY_MS } from "@/lib/event-delete";
import { chunk } from "@/lib/selection";

const ID_CHUNK = 100;
export const ID_PAGE = 1000;

/** Every id from a paged read: the API returns at most 1000 rows per request (supabase/config max_rows). */
export async function collectIds(
  page: (from: number, to: number) => PromiseLike<{ data: { id: string }[] | null; error: unknown }>,
): Promise<string[] | null> {
  const ids: string[] = [];
  for (let from = 0; ; from += ID_PAGE) {
    const { data, error } = await page(from, from + ID_PAGE - 1);
    if (error) return null;
    ids.push(...(data ?? []).map((p) => p.id));
    if ((data ?? []).length < ID_PAGE) return ids;
  }
}

/** After the event row is gone: queue its purge job (first, so it exists whatever fails next), cancel its queued jobs, clear its storage. */
export async function purgeDeletedEvent(eventId: string, photoIds: string[]) {
  const admin = supabaseAdmin();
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
}
