// Step 3 of an upload: after the browser PUT the original, record it. The photos row is inserted as the user
// (RLS checks membership and the key prefix); the job is inserted here with the service role, only for a row
// we just created (clients can't write jobs, ADR-0013).
import { headObject } from "@/lib/storage";
import { isUuid, STORAGE_BUSY, validateFile } from "@/lib/upload-rules";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const checked = b && typeof b === "object" ? validateFile(b) : null;
  if (!b || !checked || !checked.ok || !isUuid(b.eventId) || typeof b.key !== "string"
    || !new RegExp(`^events/${b.eventId}/originals/[A-Za-z0-9_-]+(\\.[A-Za-z0-9]+)?$`).test(b.key)) {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const { name, type, bytes, sha256 } = checked.file;
  const { eventId, key } = b;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });

  const { data: event } = await supabase.from("events").select("id").eq("id", eventId).maybeSingle();
  if (!event) return Response.json({ error: "Not found" }, { status: 404 });

  let size: number | null;
  try { size = await headObject(key); } catch { return Response.json({ error: STORAGE_BUSY }, { status: 503 }); }
  if (size === null || size !== bytes) {
    return Response.json({ error: "The upload didn't finish. Please retry." }, { status: 409 });
  }
  const { data: photo, error } = await supabase.from("photos").insert({
    event_id: eventId, uploader_id: user.id, storage_key: key, original_filename: name,
    mime_type: type, bytes, sha256,
  }).select("id").single();
  if (error?.code === "23505") {
    // Only the (event, sha256) clash means "this photo is already here". A storage_key clash (or any other
    // unique violation) is not a duplicate photo, so reporting "skipped" would hide a lost upload (ADR-0014).
    if (`${error.message} ${error.details ?? ""}`.includes("photos_event_id_sha256_key")) {
      return Response.json({ status: "skipped" });
    }
    return Response.json({ error: "Upload conflict. Please retry." }, { status: 409 });
  }
  // 403 only when RLS refuses (not a member / wrong key prefix); any other failure is worth a retry.
  if (error?.code === "42501") return Response.json({ error: "Couldn't save the photo." }, { status: 403 });
  // Data errors (class 22, e.g. a too-long value) and constraint errors (class 23, e.g. a missing event) won't
  // get better with a retry; only other failures are "busy, retry".
  if (error?.code?.startsWith("22")) return Response.json({ error: "This photo's details weren't accepted." }, { status: 400 });
  if (error?.code?.startsWith("23")) return Response.json({ error: "This photo can't be added to this event." }, { status: 409 });
  if (error || !photo) return Response.json({ error: STORAGE_BUSY }, { status: 503 });

  const { error: jobError } = await supabaseAdmin().from("jobs").insert({ type: "process_photo", payload: { photo_id: photo.id } });
  if (jobError) {
    // Don't leave a photo that will never be processed; deleting it lets the retry start clean.
    await supabase.from("photos").delete().eq("id", photo.id);
    return Response.json({ error: "Couldn't queue the photo. Please retry." }, { status: 503 });
  }
  return Response.json({ status: "done", photoId: photo.id });
}
